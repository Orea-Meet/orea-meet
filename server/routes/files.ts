import type express from 'express';
import crypto from 'crypto';
import multer from 'multer';
import { db } from '../db.js';
import {
  buildStorageKey,
  deletePrivateObject,
  formatFileSize,
  getPrivateObject,
  putPrivateObject,
  validateUploadedFile
} from '../storage.js';
import { paramStr, sanitizeFileItemForClient } from '../sanitize.js';
import { DEFAULT_MEETING_SETTINGS } from '../../src/types.js';
import { createUploadConcurrencyGate } from '../upload-concurrency.js';

const uploadConcurrency = createUploadConcurrencyGate(4);

export interface FileRoutesDeps {
  verifyMeetingParticipant: (req: express.Request, meetingId: string) => Promise<any>;
  notifySubscribers: (meetingId: string, eventType: string, payload: unknown) => void;
  normalizeIdMatch: (a?: string, b?: string) => boolean;
  fileUploadLimiter: express.RequestHandler;
  maxUploadBytes: number;
  uploadConcurrencyGate?: ReturnType<typeof createUploadConcurrencyGate>;
  putPrivateObject?: typeof putPrivateObject;
  saveMeeting?: typeof db.saveMeeting;
}

export function registerFileRoutes(app: express.Express, deps: FileRoutesDeps) {
  const {
    verifyMeetingParticipant,
    notifySubscribers,
    normalizeIdMatch,
    fileUploadLimiter,
    maxUploadBytes,
    uploadConcurrencyGate = uploadConcurrency,
    putPrivateObject: putPrivateObjectFn = putPrivateObject,
    saveMeeting = db.saveMeeting.bind(db)
  } = deps;

  app.get('/api/meetings/:id/files', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting, authUser, isHost } = authCheck;
    const filesSettings = meeting.settings?.files || DEFAULT_MEETING_SETTINGS.files;

    if (!filesSettings.fileSharingEnabled && !isHost) {
      return res.status(403).json({ error: 'File sharing is disabled for this meeting' });
    }
    if (authUser.isGuest && filesSettings.guestAccess === false && !isHost) {
      return res.status(403).json({ error: 'Guests do not have access to shared files in this meeting' });
    }

    const sanitized = (meeting.files || []).map((f: any) => sanitizeFileItemForClient(f, meeting.id));
    res.json(sanitized);
  });

  app.post(
    '/api/meetings/:id/files',
    fileUploadLimiter,
    async (req, res, next) => {
      const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      const { meeting, authUser, participant, isHost, isModerator } = authCheck;

      if (meeting.status === 'ended') {
        return res.status(403).json({ error: 'Cannot upload files after the meeting has ended' });
      }

      const filesSettings = meeting.settings?.files || DEFAULT_MEETING_SETTINGS.files;
      const participantPerms = meeting.settings?.participants || DEFAULT_MEETING_SETTINGS.participants;

      if (!filesSettings.fileSharingEnabled && !isHost) {
        return res.status(403).json({ error: 'File sharing is disabled for this meeting' });
      }
      if (authUser.isGuest && filesSettings.guestAccess === false && !isHost) {
        return res.status(403).json({ error: 'Guests are not permitted to upload files in this meeting' });
      }
      if (filesSettings.whoCanUpload === 'host_moderator' && !isModerator) {
        return res.status(403).json({ error: 'Only hosts and moderators can upload files' });
      }
      if (participantPerms.uploadFiles === 'host_only' && !isHost) {
        return res.status(403).json({ error: 'Only the host can upload files' });
      }
      if (participantPerms.uploadFiles === 'disabled' && !isHost) {
        return res.status(403).json({ error: 'File uploads are disabled for participants' });
      }
      if (meeting.settings?.stage?.audienceMode && participant?.role === 'audience' && !isModerator) {
        return res.status(403).json({ error: 'Audience members cannot upload files' });
      }

      const limitMb = Math.min(Math.max(Number(filesSettings.fileSizeLimitMb) || 50, 1), 50);
      const maxBytes = Math.min(limitMb * 1024 * 1024, maxUploadBytes);
      const contentLength = Number(req.headers['content-length']);
      if (!Number.isNaN(contentLength) && contentLength > maxBytes + 1024 * 1024) {
        return res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed server size limit.' });
      }

      const releaseUploadSlot = uploadConcurrencyGate.tryAcquire();
      if (!releaseUploadSlot) {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({ error: 'File upload capacity is temporarily full. Please try again shortly.' });
      }
      // Hold the slot through validation and storage, and release it even if the
      // client disconnects or a later async handler fails.
      res.once('finish', releaseUploadSlot);
      res.once('close', releaseUploadSlot);

      (req as any)._fileUploadContext = { authCheck, maxBytes };

      const upload = multer({
        storage: multer.memoryStorage(),
        limits: {
          fileSize: maxBytes,
          files: 1
        }
      }).single('file');

      upload(req, res, (err: any) => {
        if (err) {
          releaseUploadSlot();
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed server size limit.' });
          }
          return res.status(400).json({ error: 'Invalid multipart file upload' });
        }
        next();
      });
    },
    async (req, res) => {
      const ctx = (req as any)._fileUploadContext as {
        authCheck: any;
        maxBytes: number;
      };
      const { meeting, authUser, participant } = ctx.authCheck;
      const maxBytes = ctx.maxBytes;

      if (!req.file) {
        return res.status(400).json({ error: 'Multipart file upload ("file" field) is required.' });
      }

      let validated;
      try {
        validated = validateUploadedFile({
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          buffer: req.file.buffer,
          maxBytes
        });
      } catch (validationErr: any) {
        const msg = validationErr?.message || 'File validation failed';
        const status = msg.toLowerCase().includes('size limit') ? 413 : 400;
        return res.status(status).json({ error: msg });
      }

      const fileId = `file_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const storageKey = buildStorageKey(meeting.id, validated.safeName);

      try {
        await putPrivateObjectFn({
          storageKey,
          meetingId: meeting.id,
          mimeType: validated.mimeType,
          data: req.file.buffer
        });
      } catch (storageErr: any) {
        console.error('[Files] Object storage write failed:', storageErr);
        return res.status(500).json({ error: 'Failed to store uploaded file securely' });
      }

      const fileItem = {
        id: fileId,
        name: validated.safeName,
        size: formatFileSize(validated.sizeBytes),
        sizeBytes: validated.sizeBytes,
        mimeType: validated.mimeType,
        sender: participant?.name || authUser.name || 'Participant',
        uploadedById: authUser.id,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        storageKey,
        url: `/api/meetings/${encodeURIComponent(meeting.id)}/files/${encodeURIComponent(fileId)}/download`
      };

      if (!meeting.files) meeting.files = [];
      meeting.files.unshift(fileItem);
      await saveMeeting(meeting);

      const sanitizedList = meeting.files.map((f: any) => sanitizeFileItemForClient(f, meeting.id));
      notifySubscribers(meeting.id, 'files_updated', sanitizedList);
      res.status(201).json(sanitizeFileItemForClient(fileItem, meeting.id));
    }
  );

  app.get('/api/meetings/:id/files/:fileId/download', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting, authUser, isHost, isModerator } = authCheck;
    const filesSettings = meeting.settings?.files || DEFAULT_MEETING_SETTINGS.files;

    if (!filesSettings.fileSharingEnabled && !isHost) {
      return res.status(403).json({ error: 'File sharing is disabled for this meeting' });
    }
    if (authUser.isGuest && filesSettings.guestAccess === false && !isHost) {
      return res.status(403).json({ error: 'Guests are not permitted to download files in this meeting' });
    }
    if (filesSettings.whoCanDownload === 'host_moderator' && !isModerator) {
      return res.status(403).json({ error: 'Only hosts and moderators can download files' });
    }

    const fileRecord = (meeting.files || []).find((f: any) => f.id === req.params.fileId);
    if (!fileRecord || !fileRecord.storageKey) {
      return res.status(404).json({ error: 'File not found' });
    }

    const obj = await getPrivateObject(fileRecord.storageKey);
    if (!obj) {
      return res.status(404).json({ error: 'Stored file object not found' });
    }

    const safeDownloadName = String(fileRecord.name || 'download').replace(/["\r\n\\]/g, '_');
    res.setHeader('Content-Type', fileRecord.mimeType || obj.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeDownloadName}"; filename*=UTF-8''${encodeURIComponent(fileRecord.name || 'download')}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(obj.data.length));
    res.send(obj.data);
  });

  app.delete('/api/meetings/:id/files/:fileId', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting, authUser, isModerator } = authCheck;
    const files = meeting.files || [];
    const fileRecord = files.find((f: any) => f.id === req.params.fileId);
    if (!fileRecord) {
      return res.status(404).json({ error: 'File not found' });
    }

    const isUploader = Boolean(
      fileRecord.uploadedById &&
      normalizeIdMatch(fileRecord.uploadedById, authUser.id)
    );
    if (!isModerator && !isUploader) {
      return res.status(403).json({ error: 'Forbidden: Only the uploader or a host/moderator can remove this file' });
    }

    meeting.files = files.filter((f: any) => f.id !== req.params.fileId);
    await db.saveMeeting(meeting);

    if (fileRecord.storageKey) {
      await deletePrivateObject(fileRecord.storageKey).catch(err => {
        console.warn('[Files] Failed to delete private object:', err);
      });
    }

    const sanitizedList = meeting.files.map((f: any) => sanitizeFileItemForClient(f, meeting.id));
    notifySubscribers(meeting.id, 'files_updated', sanitizedList);
    res.json({ success: true });
  });
}
