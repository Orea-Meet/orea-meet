import type express from 'express';
import { issueIceServerConfig } from '../ice.js';
import { paramStr } from '../sanitize.js';

export interface SfuRoutesDeps {
  getAuthenticatedUser: (req: express.Request) => Promise<any>;
  verifyMeetingParticipant: (req: express.Request, meetingId: string) => Promise<any>;
  notifySubscribers: (meetingId: string, eventType: string, payload: unknown) => void;
}

const sfuRoomSessions = new Map<
  string,
  Map<string, { sessionId: string; tracks: Array<{ trackName: string; mid?: string; kind?: string }> }>
>();

export function clearSfuRoomSessions(meetingId: string): void {
  sfuRoomSessions.delete(meetingId);
}

export function registerSfuRoutes(app: express.Express, deps: SfuRoutesDeps) {
  const { getAuthenticatedUser, verifyMeetingParticipant, notifySubscribers } = deps;

  app.get('/api/ice-servers', async (req, res) => {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Unauthorized: Valid session required' });
    }
    const config = await issueIceServerConfig(authUser.id);
    res.setHeader('Cache-Control', 'no-store');
    res.json(config);
  });

  app.get('/api/meetings/:id/sfu/config', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting } = authCheck;
    if (meeting.status === 'ended') {
      return res.status(404).json({ error: 'Meeting not found' });
    }
    const appId = (process.env.CLOUDFLARE_CALLS_APP_ID || '').trim();
    const appSecret = (process.env.CLOUDFLARE_CALLS_APP_SECRET || '').trim();
    const sfuAvailable = Boolean(appId && appSecret);
    const existingTracks: Array<{ participantId: string; sessionId: string; trackName: string; kind?: string }> = [];
    const roomMap = sfuRoomSessions.get(meeting.id);
    if (roomMap) {
      for (const [participantId, info] of roomMap.entries()) {
        for (const tr of info.tracks) {
          existingTracks.push({ participantId, sessionId: info.sessionId, trackName: tr.trackName, kind: tr.kind });
        }
      }
    }
    res.json({
      sfuAvailable,
      provider: sfuAvailable ? 'cloudflare-calls' : 'mesh-adaptive',
      meshThreshold: 4,
      tracks: existingTracks
    });
  });

  app.post('/api/meetings/:id/sfu/session', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting, authUser } = authCheck;
    if (meeting.status === 'ended') {
      return res.status(404).json({ error: 'Meeting not found' });
    }
    const appId = (process.env.CLOUDFLARE_CALLS_APP_ID || '').trim();
    const appSecret = (process.env.CLOUDFLARE_CALLS_APP_SECRET || '').trim();
    if (!appId || !appSecret) {
      return res.json({ available: false, fallback: 'mesh-adaptive' });
    }
    try {
      const cfRes = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(appId)}/sessions/new`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${appSecret}`
        }
      });
      const data = await cfRes.json();
      if (!cfRes.ok) {
        console.warn('[SFU] Cloudflare session creation error:', cfRes.status, data);
        return res.status(cfRes.status >= 400 && cfRes.status < 500 ? 400 : 502).json({
          available: false,
          error: 'SFU session creation failed'
        });
      }
      if (typeof data?.sessionId !== 'string' || !data.sessionId.trim()) {
        console.warn('[SFU] Cloudflare session creation returned no session ID');
        return res.status(502).json({ available: false, error: 'SFU session creation failed' });
      }
      if (!sfuRoomSessions.has(meeting.id)) {
        sfuRoomSessions.set(meeting.id, new Map());
      }
      sfuRoomSessions.get(meeting.id)!.set(authUser.id, { sessionId: data.sessionId, tracks: [] });
      return res.json({ available: true, ...data });
    } catch (err) {
      console.warn('[SFU] Session proxy failed:', err);
      return res.status(502).json({ available: false, error: 'SFU gateway unavailable' });
    }
  });

  app.post('/api/meetings/:id/sfu/tracks', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting, authUser } = authCheck;
    if (meeting.status === 'ended') {
      return res.status(404).json({ error: 'Meeting not found' });
    }
    const appId = (process.env.CLOUDFLARE_CALLS_APP_ID || '').trim();
    const appSecret = (process.env.CLOUDFLARE_CALLS_APP_SECRET || '').trim();
    const { sessionId, tracks, sessionDescription } = req.body || {};
    if (!appId || !appSecret || typeof sessionId !== 'string' || !sessionId.trim()) {
      return res.status(400).json({ error: 'SFU sessionId and server credentials required' });
    }
    const ownedSession = sfuRoomSessions.get(meeting.id)?.get(authUser.id);
    if (!ownedSession || ownedSession.sessionId !== sessionId.trim()) {
      return res.status(403).json({ error: 'Forbidden: SFU session ownership mismatch' });
    }
    if (!Array.isArray(tracks) || tracks.length > 32) {
      return res.status(400).json({ error: 'Invalid SFU tracks payload' });
    }
    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(appId)}/sessions/${encodeURIComponent(ownedSession.sessionId)}/tracks/new`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${appSecret}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ tracks, sessionDescription })
        }
      );
      const data = await cfRes.json();
      if (!cfRes.ok) {
        console.warn('[SFU] Cloudflare tracks error:', cfRes.status, data);
        return res.status(cfRes.status >= 400 && cfRes.status < 500 ? 400 : 502).json({
          error: 'SFU tracks negotiation failed'
        });
      }
      const localPublished = tracks.filter((t: any) => t?.location === 'local' && t?.trackName);
      if (localPublished.length > 0) {
        if (!sfuRoomSessions.has(meeting.id)) {
          sfuRoomSessions.set(meeting.id, new Map());
        }
        const entry = sfuRoomSessions.get(meeting.id)!.get(authUser.id) || { sessionId: ownedSession.sessionId, tracks: [] };
        for (const t of localPublished) {
          if (!entry.tracks.some(x => x.trackName === t.trackName)) {
            entry.tracks.push({ trackName: String(t.trackName), mid: t.mid, kind: t.kind });
          }
        }
        sfuRoomSessions.get(meeting.id)!.set(authUser.id, entry);
        notifySubscribers(meeting.id, 'sfu_tracks_updated', {
          participantId: authUser.id,
          sessionId: ownedSession.sessionId,
          tracks: entry.tracks
        });
      }
      return res.json(data);
    } catch (err) {
      console.warn('[SFU] Tracks proxy failed:', err);
      return res.status(502).json({ error: 'SFU tracks negotiation failed' });
    }
  });

  app.put('/api/meetings/:id/sfu/renegotiate', async (req, res) => {
    const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { meeting, authUser } = authCheck;
    if (meeting.status === 'ended') {
      return res.status(404).json({ error: 'Meeting not found' });
    }
    const appId = (process.env.CLOUDFLARE_CALLS_APP_ID || '').trim();
    const appSecret = (process.env.CLOUDFLARE_CALLS_APP_SECRET || '').trim();
    const { sessionId, sessionDescription } = req.body || {};
    if (!appId || !appSecret || typeof sessionId !== 'string' || !sessionId.trim()) {
      return res.status(400).json({ error: 'SFU sessionId and server credentials required' });
    }
    const ownedSession = sfuRoomSessions.get(meeting.id)?.get(authUser.id);
    if (!ownedSession || ownedSession.sessionId !== sessionId.trim()) {
      return res.status(403).json({ error: 'Forbidden: SFU session ownership mismatch' });
    }
    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(appId)}/sessions/${encodeURIComponent(ownedSession.sessionId)}/renegotiate`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${appSecret}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ sessionDescription })
        }
      );
      const data = await cfRes.json();
      if (!cfRes.ok) {
        console.warn('[SFU] Cloudflare renegotiate error:', cfRes.status, data);
        return res.status(cfRes.status >= 400 && cfRes.status < 500 ? 400 : 502).json({
          error: 'SFU renegotiation failed'
        });
      }
      return res.json(data);
    } catch (err) {
      console.warn('[SFU] Renegotiate proxy failed:', err);
      return res.status(502).json({ error: 'SFU renegotiation failed' });
    }
  });
}
