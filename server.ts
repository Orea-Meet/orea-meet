import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import fs from 'fs';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';

import http from 'http';
import https from 'https';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { db } from './server/db.js';
import { createRateLimiter, createSocketRateLimiter, getClientIp } from './server/rate-limit.js';
import {
  OAUTH_STATE_COOKIE_NAME,
  XACCOUNT_HANDOFF_COOKIE_NAME,
  consumeOAuthState,
  consumeXaccountHandoff,
  createOAuthState,
  getXaccountRedirectUri,
  getXaccountStatus,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  sanitizeExternalAvatarUrl,
  saveXaccountError,
  saveXaccountHandoff
} from './server/oauth.js';
import { deletePrivateObject } from './server/storage.js';
import { auditLog, pruneAuditLogs } from './server/audit.js';
import { isAllowedWsOrigin, isValidSignalPayload } from './server/ws-security.js';
import { hashMeetingPasscode, verifyPasscodeConstantTime } from './server/passcode.js';
import {
  describeSessionDevice,
  maskIpAddress,
  paramStr,
  sanitizeMeetingForBroadcast,
  sanitizeMeetingForClient,
  sanitizeMeetingSettings,
  sanitizeMessages,
  sanitizeParticipants,
  sanitizePollForClient,
  sanitizePollsForBroadcast,
  sanitizeQaForBroadcast,
  sanitizeQaForClient,
  toPublicMeetingSummary
} from './server/sanitize.js';
import { registerFileRoutes } from './server/routes/files.js';
import { clearSfuRoomSessions, registerSfuRoutes } from './server/routes/sfu.js';
import { registerCommunityRoutes } from './server/routes/community.js';
import { DEFAULT_MEETING_SETTINGS, MeetingSettings } from './src/types.js';

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
const googleOAuthClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

const XPS_ORIGIN = 'https://xps-global.site';
const XPS_CLIENT_ID = (process.env.XPS_CLIENT_ID || '255328604684070914').trim();
const XPS_CLIENT_SECRET = (process.env.XPS_CLIENT_SECRET || '').trim();

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function addScriptNonceToCsp(csp: string, nonce: string, removeUnsafeInline = false): string {
  const nonceSource = `'nonce-${nonce}'`;
  return csp.replace(/script-src\s+([^;]+)/, (_directive, sources: string) => {
    const allowedSources = sources.split(/\s+/).filter((source) =>
      source !== nonceSource && (!removeUnsafeInline || source !== "'unsafe-inline'")
    );
    return `script-src ${[...allowedSources, nonceSource].join(' ')}`;
  });
}

app.set('trust proxy', 1);
app.use(
  helmet({
    frameguard: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        scriptSrc: [
          "'self'",
          ...(IS_PRODUCTION ? [] : ["'unsafe-eval'"]),
          'https://accounts.google.com',
          'https://apis.google.com'
        ],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://accounts.google.com'
        ],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: [
          "'self'",
          'ws:',
          'wss:',
          'https://accounts.google.com',
          'https://oauth2.googleapis.com',
          'https://www.googleapis.com',
          'https://xps-global.site',
          'https://rtc.live.cloudflare.com'
        ],
        mediaSrc: ["'self'", 'blob:', 'mediastream:'],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        frameSrc: ["'self'", 'https://accounts.google.com', 'https://xps-global.site'],
        formAction: ["'self'"]
      }
    }
  })
);
app.use((_req, res, next) => {
  const scriptNonce = crypto.randomBytes(18).toString('base64');
  res.locals.scriptNonce = scriptNonce;

  const csp = res.getHeader('Content-Security-Policy');
  if (typeof csp === 'string') {
    res.setHeader('Content-Security-Policy', addScriptNonceToCsp(csp, scriptNonce));
  }
  next();
});
app.use((_req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()'
  );
  next();
});
app.use(cookieParser());
const isLargeCollaborativeJsonRoute = (req: http.IncomingMessage): boolean => {
  const pathname = new URL(req.url || '/', 'http://localhost').pathname;
  return (req.method === 'POST' && /^\/api\/meetings\/[^/]+\/whiteboard\/?$/.test(pathname)) ||
    ((req.method === 'POST' || req.method === 'PUT') && /^\/api\/meetings\/[^/]+\/notes\/?$/.test(pathname));
};
app.use(express.json({
  limit: '256kb',
  type: (req) => {
    const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    const isJson = contentType === 'application/json' || (contentType.startsWith('application/') && contentType.endsWith('+json'));
    return isJson && !isLargeCollaborativeJsonRoute(req);
  }
}));
app.use(express.urlencoded({ extended: true, limit: '256kb' }));
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON request body' });
  }
  return next(err);
});

// Express 5 natively forwards rejected async route promises to error middleware

// Tiered API Rate Limiters
const apiGeneralLimiter = createRateLimiter({
  keyPrefix: 'api_general',
  windowMs: 60 * 1000,
  max: 300,
  message: 'Too many requests. Please slow down and try again shortly.',
  skip: (req) => req.path === '/health'
});

const authLimiter = createRateLimiter({
  keyPrefix: 'auth',
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: 'Too many authentication attempts. Please wait a few minutes and try again.'
});

const oauthStatusLimiter = createRateLimiter({
  keyPrefix: 'oauth_status',
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: 'Too many OAuth status checks. Please wait a moment and try again.'
});

const meetingCreateLimiter = createRateLimiter({
  keyPrefix: 'meeting_create',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many meetings created recently. Please wait a few minutes.'
});

const meetingLookupLimiter = createRateLimiter({
  keyPrefix: 'meeting_lookup',
  windowMs: 5 * 60 * 1000,
  max: 60,
  message: 'Too many meeting code lookups. Please wait a moment.'
});

const meetingPasswordLimiter = createRateLimiter({
  keyPrefix: 'meeting_pw',
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${getClientIp(req)}:${paramStr(req.params.id)}`,
  message: 'Too many incorrect passcode attempts. Please wait before trying again.'
});

const ideasCreateLimiter = createRateLimiter({
  keyPrefix: 'ideas_create',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many ideas submitted recently. Please wait a few minutes.'
});

const fileUploadLimiter = createRateLimiter({
  keyPrefix: 'file_upload',
  windowMs: 10 * 60 * 1000,
  max: 30,
  message: 'Upload rate limit reached. Please wait a few minutes before sharing more files.'
});

app.use('/api', apiGeneralLimiter);

interface PollOption {
  id: string;
  text: string;
  votes: number;
}

interface PollItem {
  id: string;
  question: string;
  options: PollOption[];
  createdBy: string;
  votedUserIds: string[];
  votesByUserId?: Record<string, string>;
  active: boolean;
  status?: 'active' | 'closed';
}

interface QAItem {
  id: string;
  question: string;
  askedBy: string;
  upvotes: number;
  upvotedUserIds: string[];
  answered: boolean;
  answer?: string;
  timestamp: string;
}

interface Participant {
  id: string;
  name: string;
  role: 'host' | 'co-host' | 'moderator' | 'speaker' | 'participant' | 'audience';
  isSpeaking: boolean;
  isMicOn: boolean;
  isVideoOn: boolean;
  isHandRaised: boolean;
  handRaisedAt?: number;
  isScreenSharing?: boolean;
  joinedAt: string;
  stageRequested?: boolean;
}

interface AgendaItem {
  id: string;
  title: string;
  durationMinutes: number;
  presenter: string;
  completed: boolean;
  notes?: string;
}

interface DecisionItem {
  id: string;
  topic: string;
  decision: string;
  madeBy: string;
  timestamp: string;
}

interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  dueDate: string;
  completed: boolean;
}

interface AttendanceRecord {
  id: string;
  participantId?: string;
  name: string;
  role: string;
  joinedAt: string;
  joinedAtIso?: string;
  leftAt?: string;
  leftAtIso?: string;
  durationMinutes: number;
}

interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
  isAnnouncement?: boolean;
}

interface WaitingParticipant {
  id: string;
  name: string;
  requestedAt: string;
  avatarUrl?: string;
  status: 'waiting' | 'approved' | 'denied';
  isMicOn?: boolean;
  isVideoOn?: boolean;
}

interface Meeting {
  id: string;
  code?: string;
  formattedCode?: string;
  passcode?: string;
  hasPasscode?: boolean;
  title: string;
  host_user_id?: string;
  host_guest_id?: string;
  status: 'live' | 'ended';
  access: 'anyone_link' | 'approved' | 'invite';
  durationSeconds: number;
  createdAt: string;
  started_at?: string;
  ended_at?: string;
  lastActivityAt?: string;
  participants: Participant[];
  waitingParticipants?: WaitingParticipant[];
  agenda: AgendaItem[];
  decisions: DecisionItem[];
  actions: ActionItem[];
  attendance: AttendanceRecord[];
  messages: ChatMessage[];
  polls: PollItem[];
  qa: QAItem[];
  notes?: string;
  files?: any[];
  whiteboardData?: string | null;
  stickyNotes?: any[];
  breakoutsCount?: number;
  breakoutsTimer?: number;
  breakoutsActive?: boolean;
  breakouts?: any[];
  settings?: MeetingSettings;
  blockedParticipantIds?: string[];
}

// In-memory active meetings cache synced with DB
const activeMeetings: Record<string, Meeting> = {};

// Auto meeting cleanup & activity tracking configuration
const PARTICIPANT_DISCONNECT_GRACE_MS = Math.max(
  2_000,
  (Number(process.env.PARTICIPANT_DISCONNECT_GRACE_SECONDS) || 25) * 1000
);
const MEETING_IDLE_TIMEOUT_MS = Math.max(
  60_000,
  (Number(process.env.MEETING_IDLE_TIMEOUT_MINUTES) || 30) * 60 * 1000
);
const EMPTY_MEETING_IDLE_TIMEOUT_MS = Math.max(
  10_000,
  (Number(process.env.EMPTY_MEETING_IDLE_TIMEOUT_SECONDS) || 120) * 1000
);
const ENDED_MEETING_RETENTION_MS = Math.max(
  60 * 60 * 1000,
  (Number(process.env.ENDED_MEETING_RETENTION_HOURS) || 24) * 60 * 60 * 1000
);
const MEETING_CLEANUP_INTERVAL_MS = 2 * 60 * 1000;

const meetingLastActivity = new Map<string, number>();
const disconnectCleanupTimers = new Map<string, NodeJS.Timeout>();

// WebSocket connections map: meetingId -> Set of ExtendedWebSocket
interface ExtendedWebSocket extends WebSocket {
  meetingId?: string;
  userId?: string;
  userName?: string;
  token?: string;
  isAlive?: boolean;
  skipDisconnectCleanup?: boolean;
}

const wsClients: Record<string, Set<ExtendedWebSocket>> = {};

interface BufferedSignal {
  from: string;
  to: string;
  signal: unknown;
  expiresAt: number;
}
const pendingSignals: Map<string, BufferedSignal[]> = new Map();
const MAX_PENDING_SIGNALS_PER_KEY = 30;
const MAX_PENDING_KEYS_PER_MEETING = 100;
const MAX_PENDING_SIGNALS_PER_MEETING = 500;
const MAX_PENDING_SIGNAL_KEYS_GLOBAL = 2000;

function normalizeIdMatch(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a === b;
}

function matchesAttendanceRecord(att: AttendanceRecord, participantId: string): boolean {
  if (!att || !participantId) return false;
  return (
    att.participantId === participantId ||
    att.id === `att_${participantId}` ||
    att.id === participantId ||
    att.id.startsWith(`att_${participantId}_`)
  );
}

function closeAttendanceRecord(att: AttendanceRecord, endMs = Date.now()) {
  if (!att || att.leftAtIso || att.leftAt) return;
  const endDate = new Date(endMs);
  att.leftAt = endDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  att.leftAtIso = endDate.toISOString();
  const joinedMs = att.joinedAtIso ? new Date(att.joinedAtIso).getTime() : NaN;
  if (!Number.isNaN(joinedMs)) {
    att.durationMinutes = Math.max(0, Math.round((endMs - joinedMs) / 60000));
  }
}

function closeAllOpenAttendanceRecords(meeting: Meeting, endMs = Date.now()) {
  if (!Array.isArray(meeting.attendance)) return;
  for (const att of meeting.attendance) {
    closeAttendanceRecord(att, endMs);
  }
}

function prunePendingSignals(meetingIdToClear?: string) {
  const now = Date.now();
  for (const [key, list] of pendingSignals.entries()) {
    if (meetingIdToClear && key.startsWith(`${meetingIdToClear}::`)) {
      pendingSignals.delete(key);
      continue;
    }
    const valid = list.filter(item => item.expiresAt > now);
    if (valid.length === 0) {
      pendingSignals.delete(key);
    } else if (valid.length !== list.length) {
      pendingSignals.set(key, valid);
    }
  }
}

function touchMeetingActivity(meetingId: string, meetingObj?: Meeting | null) {
  if (!meetingId) return;
  const now = Date.now();
  meetingLastActivity.set(meetingId, now);
  const target = meetingObj || activeMeetings[meetingId];
  if (target) {
    target.lastActivityAt = new Date(now).toISOString();
  }
}

function clearMeetingDisconnectTimers(meetingId: string) {
  const prefix = `${meetingId}::`;
  for (const [key, timer] of disconnectCleanupTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      disconnectCleanupTimers.delete(key);
    }
  }
}

function evictMeetingFromCache(meetingOrId: Meeting | string, extraKeys: string[] = []) {
  const canonicalId = typeof meetingOrId === 'string' ? meetingOrId : meetingOrId?.id;
  if (!canonicalId) return;

  const keysToDelete = new Set<string>([canonicalId, ...extraKeys.filter(Boolean)]);
  if (typeof meetingOrId !== 'string' && meetingOrId) {
    if (meetingOrId.code) keysToDelete.add(meetingOrId.code);
    if (meetingOrId.formattedCode) keysToDelete.add(meetingOrId.formattedCode);
  }
  for (const [k, cached] of Object.entries(activeMeetings)) {
    if (keysToDelete.has(k) || cached?.id === canonicalId) {
      delete activeMeetings[k];
    }
  }
  meetingLastActivity.delete(canonicalId);
  clearSfuRoomSessions(canonicalId);
  clearMeetingDisconnectTimers(canonicalId);
  prunePendingSignals(canonicalId);
}

function hasAnyActiveSocketInMeeting(meetingId: string): boolean {
  const clients = wsClients[meetingId];
  if (!clients || clients.size === 0) return false;
  for (const c of clients) {
    if (c.readyState === WebSocket.OPEN || c.readyState === WebSocket.CONNECTING) {
      return true;
    }
  }
  return false;
}

function hasActiveSocketForParticipant(meetingId: string, userId: string): boolean {
  const clients = wsClients[meetingId];
  if (!clients || clients.size === 0) return false;
  for (const c of clients) {
    if (
      normalizeIdMatch(c.userId, userId) &&
      (c.readyState === WebSocket.OPEN || c.readyState === WebSocket.CONNECTING)
    ) {
      return true;
    }
  }
  return false;
}

function cancelParticipantDisconnectCleanup(meetingId: string, userId: string) {
  if (!meetingId || !userId) return;
  const key = `${meetingId}::${userId}`;
  const existing = disconnectCleanupTimers.get(key);
  if (existing) {
    clearTimeout(existing);
    disconnectCleanupTimers.delete(key);
  }
}

async function finalizeEndedMeeting(
  meeting: Meeting,
  reason: string,
  extraKeys: string[] = []
): Promise<void> {
  if (!meeting) return;
  const meetingId = meeting.id;
  const endNow = Date.now();
  if (meeting.status !== 'ended') {
    closeAllOpenAttendanceRecords(meeting, endNow);
    meeting.status = 'ended';
    meeting.ended_at = new Date(endNow).toISOString();
    meeting.lastActivityAt = meeting.ended_at;
    await db.saveMeeting(meeting);
  }
  notifySubscribers(meetingId, 'meeting_ended', { meetingId, reason });
  evictMeetingFromCache(meeting, extraKeys);
  const closeReason = reason === 'ended' || reason === 'host_ended' ? 'Meeting ended by host' : 'Meeting ended';
  closeMeetingSockets([meetingId, meeting.code || '', ...extraKeys], closeReason);
}

function scheduleParticipantDisconnectCleanup(meetingId: string, userId: string) {
  if (!meetingId || !userId) return;
  if (hasActiveSocketForParticipant(meetingId, userId)) return;

  const key = `${meetingId}::${userId}`;
  const existing = disconnectCleanupTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }

  const timer = setTimeout(() => {
    disconnectCleanupTimers.delete(key);
    void (async () => {
      try {
        if (hasActiveSocketForParticipant(meetingId, userId)) return;
        const meeting = await getMeeting(meetingId);
        if (!meeting || meeting.status === 'ended') return;

        const beforeCount = meeting.participants?.length || 0;
        const remaining = (meeting.participants || []).filter(p => !normalizeIdMatch(p.id, userId));
        const wasInParticipants = remaining.length !== beforeCount;
        meeting.participants = remaining;

        let closedAtt = false;
        const openAtt = meeting.attendance?.find(
          a => matchesAttendanceRecord(a, userId) && !a.leftAtIso && !a.leftAt
        );
        if (openAtt) {
          closeAttendanceRecord(openAtt);
          closedAtt = true;
        }

        if (meeting.participants.length === 0 && !hasAnyActiveSocketInMeeting(meeting.id)) {
          console.log(`[Cleanup] All participants disconnected from meeting ${meeting.id}. Auto-ending meeting.`);
          await finalizeEndedMeeting(meeting, 'all_disconnected');
          return;
        }

        if (wasInParticipants || closedAtt) {
          touchMeetingActivity(meeting.id, meeting);
          await db.saveMeeting(meeting);
          if (wasInParticipants) {
            notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
          }
        }
      } catch (err) {
        console.error(`[Cleanup] Disconnect cleanup failed for ${meetingId}::${userId}:`, err);
      }
    })();
  }, PARTICIPANT_DISCONNECT_GRACE_MS);

  timer.unref?.();
  disconnectCleanupTimers.set(key, timer);
}

function enqueuePendingSignal(meetingId: string, toUserId: string, fromUserId: string, signal: unknown) {
  if (!meetingId || !toUserId || toUserId === fromUserId) return;
  const liveMeeting = activeMeetings[meetingId];
  if (!liveMeeting || liveMeeting.status === 'ended') return;
  const isKnownRecipient = Boolean(
    liveMeeting.participants?.some(p => normalizeIdMatch(p.id, toUserId)) ||
    normalizeIdMatch(liveMeeting.host_user_id, toUserId) ||
    normalizeIdMatch(liveMeeting.host_guest_id, toUserId)
  );
  if (!isKnownRecipient) return;

  prunePendingSignals();
  const key = `${meetingId}::${toUserId}`;
  const now = Date.now();
  const existing = (pendingSignals.get(key) || []).filter(item => item.expiresAt > now);

  if (!pendingSignals.has(key)) {
    if (pendingSignals.size >= MAX_PENDING_SIGNAL_KEYS_GLOBAL) return;
    let meetingKeys = 0;
    for (const k of pendingSignals.keys()) {
      if (k.startsWith(`${meetingId}::`)) meetingKeys++;
    }
    if (meetingKeys >= MAX_PENDING_KEYS_PER_MEETING) return;
  }

  let meetingSignalCount = 0;
  for (const [k, list] of pendingSignals.entries()) {
    if (k.startsWith(`${meetingId}::`)) {
      meetingSignalCount += list.length;
    }
  }
  if (meetingSignalCount >= MAX_PENDING_SIGNALS_PER_MEETING && existing.length === 0) {
    return;
  }

  existing.push({ from: fromUserId, to: toUserId, signal, expiresAt: now + 20000 });
  if (existing.length > MAX_PENDING_SIGNALS_PER_KEY) {
    existing.splice(0, existing.length - MAX_PENDING_SIGNALS_PER_KEY);
  }
  pendingSignals.set(key, existing);
}

function relaySignalToRoom(
  meetingId: string,
  fromUserId: string,
  targetTo: string,
  signal: unknown,
  senderWs?: ExtendedWebSocket
) {
  const cleanTarget = typeof targetTo === 'string' ? targetTo.trim() : '';
  if (!cleanTarget) return;

  const roomClients = wsClients[meetingId];
  const signalMsg = JSON.stringify({
    type: 'signal',
    data: { to: cleanTarget, from: fromUserId, signal }
  });
  let deliveredCount = 0;

  if (roomClients) {
    roomClients.forEach(client => {
      if (client !== senderWs && client.readyState === WebSocket.OPEN) {
        const cUser = client.userId || '';
        if (normalizeIdMatch(cUser, cleanTarget)) {
          try {
            client.send(signalMsg);
            deliveredCount++;
          } catch {}
        }
      }
    });
  }

  // If targeted at a verified meeting participant who hasn't finished opening their WS yet,
  // buffer the signal briefly so it flushes immediately when their WebSocket connects.
  if (deliveredCount === 0) {
    enqueuePendingSignal(meetingId, cleanTarget, fromUserId, signal);
  }
}

const tlsCertPath = process.env.TLS_CERT_FILE?.trim();
const tlsKeyPath = process.env.TLS_KEY_FILE?.trim();
if (Boolean(tlsCertPath) !== Boolean(tlsKeyPath)) {
  throw new Error('TLS_CERT_FILE and TLS_KEY_FILE must be configured together');
}

const httpServer = tlsCertPath && tlsKeyPath
  ? https.createServer({
      cert: fs.readFileSync(tlsCertPath),
      key: fs.readFileSync(tlsKeyPath),
    }, app)
  : http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

function notifySubscribers(meetingId: string, eventType: string, payload: unknown) {
  // 1. Notify WebSocket subscribers
  const wsSet = wsClients[meetingId];
  if (wsSet && wsSet.size > 0) {
    const wsMessage = JSON.stringify({ type: eventType, data: payload });
    wsSet.forEach(client => {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(wsMessage);
        } catch {
          // WS send error
        }
      }
    });
  }
}

function notifyHosts(meeting: Meeting, eventType: string, payload: unknown) {
  const wsSet = wsClients[meeting.id];
  if (!wsSet || wsSet.size === 0) return;
  const wsMessage = JSON.stringify({ type: eventType, data: payload });
  wsSet.forEach(client => {
    if (client.readyState !== WebSocket.OPEN) return;
    const isHostClient = Boolean(
      normalizeIdMatch(meeting.host_user_id, client.userId) ||
      normalizeIdMatch(meeting.host_guest_id, client.userId)
    );
    if (!isHostClient) return;
    try {
      client.send(wsMessage);
    } catch {
      // WS send error
    }
  });
}

async function closeRevokedSessionSockets(options: {
  userId?: string;
  onlyToken?: string;
  exceptToken?: string;
  verifyTokenInDb?: boolean;
  reason?: string;
}) {
  const reason = options.reason || 'Session revoked';
  const candidateSockets = new Set<ExtendedWebSocket>();
  wss.clients.forEach((client: ExtendedWebSocket) => candidateSockets.add(client));
  Object.values(wsClients).forEach(set => set.forEach(c => candidateSockets.add(c)));

  for (const client of candidateSockets) {
    if (options.onlyToken && client.token !== options.onlyToken) continue;
    if (options.userId && client.userId !== options.userId) continue;
    if (options.exceptToken && client.token === options.exceptToken) continue;

    if (options.verifyTokenInDb) {
      if (!client.token) continue;
      const activeUser = await db.getUserByToken(client.token).catch(() => null);
      if (activeUser) continue;
    }

    if (client.meetingId && wsClients[client.meetingId]) {
      wsClients[client.meetingId].delete(client);
      if (wsClients[client.meetingId].size === 0) {
        delete wsClients[client.meetingId];
      }
    }
    try {
      client.skipDisconnectCleanup = true;
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        client.close(4001, reason);
      }
    } catch {}
  }
}

// Attach WebSocket HTTP Upgrade handler
httpServer.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
  if (url.pathname === '/ws' || url.pathname === '/api/ws') {
    if (!isAllowedWsOrigin(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws: ExtendedWebSocket, request) => {
  const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
  const fallbackMeetingId = url.searchParams.get('meetingId') || '';

  ws.isAlive = true;
  const wsRateLimiter = createSocketRateLimiter(10 * 1000, 120);
  let authReady = false;
  let authStarted = false;
  let closedBeforeAuth = false;
  const earlyMessages: string[] = [];
  let authTimeout: NodeJS.Timeout | null = setTimeout(() => {
    authTimeout = null;
    if (!authReady && ws.readyState === WebSocket.OPEN) {
      ws.close(4001, 'Unauthorized: Authentication timeout');
    }
  }, 5000);

  const handleSocketMessage = async (rawText: string) => {
    if (!wsRateLimiter.allow()) {
      console.warn(`[WS] Rate limit exceeded by ${ws.userId || 'unknown'} in meeting ${ws.meetingId || 'unknown'}`);
      return;
    }

    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
        return;
      }

      if (parsed.type === 'ping') {
        if (ws.meetingId) {
          touchMeetingActivity(ws.meetingId);
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
        return;
      }

      // Check 1: Is socket authenticated?
      if (!ws.userId || !ws.meetingId) {
        ws.close(4001, 'Unauthorized');
        return;
      }

      // Check 2: Is participant still in meeting? Fetch live state from DB/cache
      const liveMeeting = await getMeeting(ws.meetingId);
      if (!liveMeeting || liveMeeting.status === 'ended') {
        console.warn(`[WS] Participant ${ws.userId} attempted action in inactive/ended meeting ${ws.meetingId}`);
        ws.close(4003, 'Meeting ended or unavailable');
        return;
      }

      if (liveMeeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, ws.userId))) {
        console.warn(`[WS] Blocked participant ${ws.userId} attempted action in meeting ${ws.meetingId}`);
        ws.close(4003, 'Participant blocked');
        return;
      }

      const participant = liveMeeting.participants?.find(p => normalizeIdMatch(p.id, ws.userId));
      const isHost = Boolean(
        normalizeIdMatch(liveMeeting.host_user_id, ws.userId) ||
        normalizeIdMatch(liveMeeting.host_guest_id, ws.userId)
      );

      if (!participant && !isHost) {
        console.warn(`[WS] Participant ${ws.userId} no longer in meeting ${ws.meetingId}`);
        if (ws.meetingId && wsClients[ws.meetingId]) {
          wsClients[ws.meetingId].delete(ws);
          if (wsClients[ws.meetingId].size === 0) {
            delete wsClients[ws.meetingId];
          }
        }
        ws.close(4003, 'Participant no longer in meeting');
        return;
      }

      // Check 3: Derive current live role & permissions dynamically from database/meeting state
      const currentRole = isHost ? 'host' : (participant?.role || 'participant');
      const senderName = participant?.name || ws.userName || 'Guest';

      // WebRTC signal relay with identity enforcement, recipient validation, and join-transition buffering
      if (parsed.type === 'signal' && ws.meetingId) {
        const { to, signal } = parsed;
        if (!isValidSignalPayload(signal)) return;
        const targetTo = typeof to === 'string' ? to.trim() : '';
        if (!targetTo || normalizeIdMatch(targetTo, ws.userId)) return;
        const targetIsMember = Boolean(
          normalizeIdMatch(liveMeeting.host_user_id, targetTo) ||
          normalizeIdMatch(liveMeeting.host_guest_id, targetTo) ||
          liveMeeting.participants?.some(p => normalizeIdMatch(p.id, targetTo))
        );
        if (!targetIsMember) return;
        relaySignalToRoom(ws.meetingId, ws.userId, targetTo, signal, ws);
        return;
      }

      // Event broadcast handling with strict action allowlist and role authorization
      if (parsed.type === 'broadcast' && ws.meetingId) {
        const rawAction = typeof parsed.action === 'string'
          ? parsed.action
          : typeof parsed.data?.action === 'string'
            ? parsed.data.action
            : '';
        const action = rawAction.trim();
        if (!action) return;

        const hostOnlyActions = new Set(['mute_all', 'turn_off_cameras', 'lock_meeting', 'participant_kicked', 'role_assigned']);
        const clientAllowedActions = new Set(['reaction', 'raise_hand', 'typing', 'cursor', 'whiteboard', 'sticky_note', 'audio_level']);
        const isHostAction = hostOnlyActions.has(action) || action.startsWith('host_');

        if (isHostAction && !isHost) {
          console.warn(`[WS] Unauthorized host action broadcast attempt '${action}' by ${ws.userId} in meeting ${ws.meetingId}`);
          return;
        }
        if (!isHostAction && !clientAllowedActions.has(action)) {
          return;
        }

        const roomClients = wsClients[ws.meetingId];
        if (roomClients) {
          const safeData =
            parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
              ? parsed.data
              : undefined;
          const payload = {
            type: 'broadcast',
            action,
            ...(safeData ? { data: { ...safeData, action } } : {}),
            _senderId: ws.userId,
            _senderName: senderName,
            _senderRole: currentRole
          };
          const broadcastMsg = JSON.stringify({ type: 'broadcast', data: payload });
          roomClients.forEach(client => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(broadcastMsg);
            }
          });
        }
        return;
      }
    } catch (e) {
      console.warn('[WS] Error handling socket message:', e);
    }
  };

  const authenticateSocket = async (authToken: string, authMeetingId: string) => {
    if (authTimeout) {
      clearTimeout(authTimeout);
      authTimeout = null;
    }
    try {
      // 1. Authenticate user from session token supplied in-band
      const user = await db.getUserByToken(authToken);
      if (!user) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4001, 'Unauthorized: Session authentication failed');
        }
        return;
      }

      // 2. Load meeting and verify state
      const meeting = await getMeeting(authMeetingId);
      if (!meeting) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4004, 'Meeting not found');
        }
        return;
      }

      if (meeting.status === 'ended') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4003, 'Meeting has ended');
        }
        return;
      }

      if (meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, user.id))) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4003, 'Participant is blocked from meeting');
        }
        return;
      }

      // 3. Verify active meeting membership before registering socket
      const participant = meeting.participants?.find(p => normalizeIdMatch(p.id, user.id));
      const isHost = Boolean(
        normalizeIdMatch(meeting.host_user_id, user.id) ||
        normalizeIdMatch(meeting.host_guest_id, user.id)
      );
      if (!participant && !isHost) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4003, 'Meeting membership required');
        }
        return;
      }

      if (closedBeforeAuth || ws.readyState !== WebSocket.OPEN) {
        return;
      }

      // Set authenticated socket identity using canonical meeting.id so code vs id URLs share the same room
      const canonicalMeetingId = meeting.id;
      ws.meetingId = canonicalMeetingId;
      ws.userId = user.id;
      ws.userName = user.name || 'Guest';
      ws.token = authToken;

      if (!wsClients[canonicalMeetingId]) {
        wsClients[canonicalMeetingId] = new Set();
      }
      wsClients[canonicalMeetingId].add(ws);
      cancelParticipantDisconnectCleanup(canonicalMeetingId, user.id);
      touchMeetingActivity(canonicalMeetingId, meeting);

      // Flush any buffered WebRTC signals addressed to this peer while they were transitioning into the room
      const now = Date.now();
      for (const [key, list] of pendingSignals.entries()) {
        if (!key.startsWith(`${canonicalMeetingId}::`)) continue;
        const keyTarget = key.slice(canonicalMeetingId.length + 2);
        if (normalizeIdMatch(user.id, keyTarget)) {
          const valid = list.filter(item => item.expiresAt > now);
          valid.forEach(item => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({
                  type: 'signal',
                  data: { to: item.to, from: item.from, signal: item.signal }
                }));
              } catch {}
            }
          });
          pendingSignals.delete(key);
        }
      }

      // Notify other peers that this participant's WebSocket signaling channel is now online
      const readyMsg = JSON.stringify({
        type: 'peer_ready',
        data: { peerId: user.id, name: ws.userName }
      });
      wsClients[canonicalMeetingId].forEach(client => {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          try {
            client.send(readyMsg);
          } catch {}
        }
      });

      authReady = true;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'auth_ok',
          data: { userId: user.id, meetingId: canonicalMeetingId }
        }));
      }

      while (earlyMessages.length > 0 && ws.readyState === WebSocket.OPEN) {
        const queued = earlyMessages.shift();
        if (queued !== undefined) {
          await handleSocketMessage(queued);
        }
      }
    } catch (err) {
      console.error('[WS] Connection initialization error:', err);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Internal server error');
      }
    }
  };

  // Register listeners synchronously before any awaits so immediate auth/messages on `open` are never lost
  ws.on('pong', () => {
    ws.isAlive = true;
    if (ws.meetingId) {
      touchMeetingActivity(ws.meetingId);
    }
  });

  ws.on('message', (data) => {
    const rawText = data.toString();
    if (!authReady) {
      if (!authStarted) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && parsed.type === 'auth') {
            authStarted = true;
            const authToken = typeof parsed.token === 'string' ? parsed.token : '';
            const authMeetingId = typeof parsed.meetingId === 'string' && parsed.meetingId.trim()
              ? parsed.meetingId.trim()
              : fallbackMeetingId;
            void authenticateSocket(authToken, authMeetingId);
            return;
          }
        } catch {}
      }
      if (earlyMessages.length < 64) {
        earlyMessages.push(rawText);
      }
      return;
    }
    if (ws.meetingId) {
      touchMeetingActivity(ws.meetingId);
    }
    void handleSocketMessage(rawText);
  });

  ws.on('close', () => {
    if (authTimeout) {
      clearTimeout(authTimeout);
      authTimeout = null;
    }
    if (!authReady) {
      closedBeforeAuth = true;
    }
    if (ws.meetingId && wsClients[ws.meetingId]) {
      wsClients[ws.meetingId].delete(ws);
      if (wsClients[ws.meetingId].size === 0) {
        delete wsClients[ws.meetingId];
      }
    }
    if (!ws.skipDisconnectCleanup && ws.meetingId && ws.userId) {
      scheduleParticipantDisconnectCleanup(ws.meetingId, ws.userId);
    }
  });
});

const wsInterval = setInterval(() => {
  prunePendingSignals();
  wss.clients.forEach((ws: ExtendedWebSocket) => {
    if (ws.isAlive === false) return ws.terminate();
    if (ws.token && ws.userId) {
      void db.getUserByToken(ws.token).then((activeUser) => {
        if (!activeUser) {
          if (ws.meetingId && wsClients[ws.meetingId]) {
            wsClients[ws.meetingId].delete(ws);
            if (wsClients[ws.meetingId].size === 0) {
              delete wsClients[ws.meetingId];
            }
          }
          try {
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close(4001, 'Session expired or revoked');
            }
          } catch {}
        }
      }).catch(() => {});
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 15000);

wss.on('close', () => {
  clearInterval(wsInterval);
});

// Helper to authenticate request against real DB sessions
async function getAuthenticatedUser(req: express.Request) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const user = await db.getUserByToken(token);
    if (user) {
      const isGuest = !!user.isGuest;
      return {
        id: user.id,
        name: user.name,
        email: user.email || '',
        handle: user.handle,
        avatar: user.avatar_url || undefined,
        createdAt: user.created_at,
        lastSeen: user.last_seen,
        isGuest
      };
    }
  }
  return null;
}

type HostPermissionResult =
  | { ok: false; status: number; error: string; meeting: null; authUser: null; participant: null }
  | { ok: true; status: 200; error: null; meeting: Meeting; authUser: any; participant: Participant | undefined };

// Helper to verify host action authority against authenticated session and meeting participant identity
async function verifyHostPermission(req: express.Request, meetingId: string): Promise<HostPermissionResult> {
  const meeting = await getMeeting(meetingId);
  if (!meeting) {
    return { ok: false, status: 404, error: 'Meeting not found', meeting: null, authUser: null, participant: null };
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return { ok: false, status: 401, error: 'Unauthorized: Session authentication required', meeting: null, authUser: null, participant: null };
  }

  const participant = meeting.participants?.find(
    p => normalizeIdMatch(p.id, authUser.id)
  );
  const isHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, authUser.id) ||
    normalizeIdMatch(meeting.host_guest_id, authUser.id)
  );

  if (!isHost) {
    return { ok: false, status: 403, error: 'Forbidden: Host privileges required', meeting: null, authUser: null, participant: null };
  }

  if (meeting.status !== 'ended') {
    touchMeetingActivity(meeting.id, meeting);
  }

  return { ok: true, status: 200, error: null, meeting, authUser, participant };
}

type ParticipantPermissionResult =
  | { ok: false; status: number; error: string; meeting: null; authUser: null; participant: null; isHost: false; isModerator: false }
  | { ok: true; status: 200, error: null; meeting: Meeting; authUser: any; participant: Participant | undefined; isHost: boolean; isModerator: boolean };

// Helper to verify authenticated meeting membership and derive server-side role/permissions
async function verifyMeetingParticipant(req: express.Request, meetingId: string): Promise<ParticipantPermissionResult> {
  const meeting = await getMeeting(meetingId);
  if (!meeting) {
    return { ok: false, status: 404, error: 'Meeting not found', meeting: null, authUser: null, participant: null, isHost: false, isModerator: false };
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return { ok: false, status: 401, error: 'Unauthorized: Session authentication required', meeting: null, authUser: null, participant: null, isHost: false, isModerator: false };
  }
  if (meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, authUser.id))) {
    return { ok: false, status: 403, error: 'Forbidden: Participant is blocked from this meeting', meeting: null, authUser: null, participant: null, isHost: false, isModerator: false };
  }

  const participant = meeting.participants?.find(
    p => normalizeIdMatch(p.id, authUser.id)
  );
  const isHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, authUser.id) ||
    normalizeIdMatch(meeting.host_guest_id, authUser.id)
  );
  const isModerator = Boolean(
    isHost ||
    participant?.role === 'co-host' ||
    participant?.role === 'moderator'
  );

  if (!participant && !isHost) {
    return { ok: false, status: 403, error: 'Forbidden: Active meeting membership required', meeting: null, authUser: null, participant: null, isHost: false, isModerator: false };
  }

  if (meeting.status !== 'ended') {
    touchMeetingActivity(meeting.id, meeting);
  }

  return { ok: true, status: 200, error: null, meeting, authUser, participant, isHost, isModerator };
}

// Meeting, file, participant, and message sanitization helpers live in ./server/sanitize.ts

// Helper to load meeting by ID or 6-digit code (NEVER auto-creates meetings)
async function getMeeting(rawId: string): Promise<Meeting | null> {
  if (!rawId) return null;
  const cleanId = rawId.trim();
  const digitsOnly = cleanId.replace(/[\s-]/g, '');

  // 1. Search in-memory active meetings
  for (const key of Object.keys(activeMeetings)) {
    const m = activeMeetings[key];
    if (m && (m.id === cleanId || m.code === digitsOnly || m.formattedCode === cleanId || m.id === digitsOnly)) {
      if (!m.settings) {
        m.settings = JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
      }
      m.participants = sanitizeParticipants(m.participants || []);
      m.messages = sanitizeMessages(m.messages || []);
      return m;
    }
  }

  // 2. Search database
  const stored = await db.getMeeting(cleanId) || (digitsOnly ? await db.getMeeting(digitsOnly) : null);
  if (stored) {
    if (!stored.settings) {
      stored.settings = JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
    }
    stored.participants = sanitizeParticipants(stored.participants || []);
    stored.messages = sanitizeMessages(stored.messages || []);
    if ((stored.status as string) === 'created') {
      stored.status = 'live';
    }
    if (stored.status === 'live') {
      activeMeetings[stored.id] = stored;
      if (stored.code) activeMeetings[stored.code] = stored;
      if (!meetingLastActivity.has(stored.id)) {
        const refTs = stored.lastActivityAt || stored.started_at || stored.createdAt;
        const parsed = refTs ? new Date(refTs).getTime() : Date.now();
        meetingLastActivity.set(stored.id, Number.isNaN(parsed) ? Date.now() : parsed);
      }
    }
    return stored;
  }

  return null;
}

// REST API Endpoints
app.get('/api/health', async (_req, res) => {
  const dbHealthy = await db.ping();
  if (!dbHealthy) {
    return res.status(503).json({
      status: 'error',
      database: 'unavailable',
      time: new Date().toISOString()
    });
  }
  res.json({
    status: 'ok',
    time: new Date().toISOString()
  });
});

// Authentication Endpoints (Google OAuth & Guest Identity)
// Google OAuth Authentication - Strict server-side ID token / OAuth access token verification with audience checks
app.post('/api/auth/google', authLimiter, async (req, res) => {
  try {
    if (!GOOGLE_CLIENT_ID || !googleOAuthClient) {
      return res.status(503).json({
        error: 'Google Sign-In is currently unavailable. Please continue as a guest.'
      });
    }

    const { credential, access_token } = req.body || {};

    let googleSub: string;
    let email: string;
    let name: string;
    let avatarUrl: string | undefined;

    if (credential && typeof credential === 'string' && credential.trim()) {
      const ticket = await googleOAuthClient.verifyIdToken({
        idToken: credential.trim(),
        audience: GOOGLE_CLIENT_ID
      });
      const payload = ticket.getPayload();
      if (!payload) {
        return res.status(401).json({ error: 'Invalid Google ID token payload' });
      }

      const audMatches = Array.isArray(payload.aud)
        ? payload.aud.includes(GOOGLE_CLIENT_ID)
        : payload.aud === GOOGLE_CLIENT_ID;
      if (!audMatches) {
        console.warn('[Security] Google ID token audience mismatch');
        return res.status(401).json({ error: 'Google token audience mismatch' });
      }

      if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
        console.warn('[Security] Google token issuer mismatch:', payload.iss);
        return res.status(401).json({ error: 'Invalid Google token issuer' });
      }

      const nowInSeconds = Math.floor(Date.now() / 1000);
      if (!payload.exp || payload.exp < nowInSeconds) {
        return res.status(401).json({ error: 'Google ID token has expired' });
      }

      if (!payload.email || payload.email_verified !== true) {
        return res.status(401).json({ error: 'Unverified Google email address' });
      }

      if (!payload.sub || typeof payload.sub !== 'string') {
        return res.status(401).json({ error: 'Invalid Google subject identifier' });
      }

      googleSub = payload.sub;
      email = payload.email;
      name = payload.name && payload.name.trim() ? payload.name.trim() : email.split('@')[0];
      avatarUrl = payload.picture || undefined;
    } else if (access_token && typeof access_token === 'string' && access_token.trim()) {
      const cleanToken = access_token.trim();

      // Verify OAuth access token audience/client-id binding via Google TokenInfo
      const tokenInfoRes = await fetch(
        `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(cleanToken)}`
      );
      if (!tokenInfoRes.ok) {
        return res.status(401).json({ error: 'Invalid or expired Google access token' });
      }
      const tokenInfo = await tokenInfoRes.json();
      const clientMatches =
        tokenInfo.aud === GOOGLE_CLIENT_ID || tokenInfo.azp === GOOGLE_CLIENT_ID;
      const expiresIn = Number(tokenInfo.expires_in);
      if (!clientMatches || Number.isNaN(expiresIn) || expiresIn <= 0) {
        console.warn('[Security] Google access token audience/expiry validation failed');
        return res.status(401).json({ error: 'Google access token audience mismatch or expired' });
      }

      const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${cleanToken}` }
      });
      if (!userInfoRes.ok) {
        return res.status(401).json({ error: 'Failed to verify Google user profile' });
      }
      const payload = await userInfoRes.json();
      if (!payload.email || (payload.email_verified !== 'true' && payload.email_verified !== true)) {
        return res.status(401).json({ error: 'Unverified Google email address' });
      }
      if (!payload.sub || typeof payload.sub !== 'string') {
        return res.status(401).json({ error: 'Invalid Google subject identifier' });
      }

      googleSub = payload.sub;
      email = payload.email;
      name = payload.name && payload.name.trim() ? payload.name.trim() : email.split('@')[0];
      avatarUrl = payload.picture || undefined;
    } else {
      return res.status(400).json({ error: 'Verified Google credential or access_token is required' });
    }

    const user = await db.createOrUpdateGoogleUser(name, email, avatarUrl, googleSub);
    const token = await db.createSession(user.id, {
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      ipAddress: getClientIp(req)
    });
    auditLog('auth.login_success', { actorId: user.id, ip: getClientIp(req) }, { provider: 'google' });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        display_name: user.name,
        email: user.email,
        handle: user.handle,
        avatar: user.avatar_url || undefined,
        avatar_url: user.avatar_url || undefined,
        createdAt: user.created_at,
        last_seen: user.last_seen,
        isGuest: false
      },
      token
    });
  } catch (err: any) {
    console.error('[Security] Google OAuth server verification error:', err);
    auditLog('auth.login_failed', req, { provider: 'google' });
    const msg = String(err?.message || '');
    if (msg.toLowerCase().includes('token') || msg.toLowerCase().includes('audience') || msg.toLowerCase().includes('jwt')) {
      return res.status(401).json({ error: 'Invalid or unverified Google credential' });
    }
    res.status(500).json({ error: 'Google authentication failed' });
  }
});

// Xaccount OAuth 2.0 Authentication (https://xps-global.site)
export interface XaccountUser {
  id: string;
  sub: string;
  username: string;
  display_name: string;
  global_name: string;
  avatar_url: string | null;
  email?: string;
  verified?: boolean;
  role?: 'owner' | 'member';
  bio?: string;
}

const XACCOUNT_STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/'
};

const XACCOUNT_HANDOFF_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/api/auth/xaccount'
};

// 1. Return Xaccount authorization URL and set browser-bound state nonce cookie
app.get('/api/auth/xaccount/url', authLimiter, (_req, res) => {
  if (!XPS_CLIENT_ID || !XPS_CLIENT_SECRET) {
    return res.status(503).json({
      error: 'Xaccount Sign-In is currently unavailable.'
    });
  }

  const { state, nonce, claimSecret } = createOAuthState();
  res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
    ...XACCOUNT_STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000
  });

  const authUrl = new URL('/oauth/authorize', XPS_ORIGIN);
  authUrl.searchParams.set('client_id', XPS_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', getXaccountRedirectUri());
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'email identify profile');
  authUrl.searchParams.set('state', state);

  return res.json({ url: authUrl.toString(), claimSecret });
});

// 2. Handle OAuth callback (both with and without trailing slash) -> exchange code -> fetch user -> postMessage to opener
app.get(['/oauth/callback', '/oauth/callback/', '/api/auth/xaccount/callback', '/api/auth/xaccount/callback/'], authLimiter, async (req, res) => {
  const callbackScriptNonce = typeof res.locals.scriptNonce === 'string'
    ? res.locals.scriptNonce
    : crypto.randomBytes(18).toString('base64');
  res.setHeader('Cache-Control', 'no-store');
  const currentCsp = String(res.getHeader('Content-Security-Policy') || '');
  const nonceCsp = addScriptNonceToCsp(currentCsp, callbackScriptNonce, true);
  if (nonceCsp !== currentCsp) {
    res.setHeader('Content-Security-Policy', nonceCsp);
  }
  const error = typeof req.query.error === 'string' ? req.query.error : undefined;
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const stateNonce = typeof req.cookies?.[OAUTH_STATE_COOKIE_NAME] === 'string'
    ? req.cookies[OAUTH_STATE_COOKIE_NAME]
    : undefined;

  res.clearCookie(OAUTH_STATE_COOKIE_NAME, XACCOUNT_STATE_COOKIE_BASE);

  const stateResult = consumeOAuthState(state, stateNonce);

  const sendCallbackError = (statusCode: number, errMsg: string) => {
    if (stateResult.claimHash || stateResult.cookieVerified) {
      const errHandoffId = stateResult.cookieVerified ? crypto.randomBytes(32).toString('hex') : undefined;
      saveXaccountError({
        handoffId: errHandoffId,
        claimHash: stateResult.claimHash,
        error: errMsg
      });
      if (errHandoffId) {
        res.cookie(XACCOUNT_HANDOFF_COOKIE_NAME, errHandoffId, {
          ...XACCOUNT_HANDOFF_COOKIE_BASE,
          maxAge: 5 * 60 * 1000
        });
      }
    }
    return res.status(statusCode).type('html').send(renderOAuthCallbackHtml(false, errMsg, callbackScriptNonce));
  };

  if (error || !code || !stateResult.ok) {
    const friendlyError =
      error === 'access_denied'
        ? 'Xaccount sign-in was cancelled.'
        : error || 'Invalid or expired OAuth state';
    return sendCallbackError(400, friendlyError);
  }

  if (!XPS_CLIENT_ID || !XPS_CLIENT_SECRET) {
    return sendCallbackError(500, 'Xaccount OAuth is not configured on this server');
  }

  try {
    const tokenRes = await fetch(`${XPS_ORIGIN}/api/oauth/token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        client_id: XPS_CLIENT_ID,
        client_secret: XPS_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: getXaccountRedirectUri()
      })
    });

    const tokenRawText = await tokenRes.text();
    let tokens: {
      access_token?: string;
      refresh_token?: string;
      error?: string;
      error_description?: string;
      message?: string;
    } | null = null;
    try {
      tokens = JSON.parse(tokenRawText);
    } catch {
      tokens = null;
    }

    if (!tokenRes.ok || !tokens?.access_token) {
      const isCfChallenge =
        tokenRes.headers.get('cf-mitigated') === 'challenge' ||
        tokenRawText.includes('cf-mitigated') ||
        tokenRawText.includes('challenges.cloudflare.com');
      console.error(
        `[OAuth:Xaccount] Token exchange failed: status=${tokenRes.status}, cfChallenge=${isCfChallenge}, body=${tokenRawText.slice(0, 200)}`
      );
      const errDetail = isCfChallenge
        ? 'Xaccount (xps-global.site) blocked the server token exchange with a Cloudflare challenge (HTTP 403). Please exempt /api/oauth/token and /api/users/@me in Cloudflare WAF/Bot settings.'
        : (tokens?.error_description || tokens?.error || tokens?.message || `Token exchange failed (HTTP ${tokenRes.status})`);
      return sendCallbackError(500, errDetail);
    }

    const userRes = await fetch(`${XPS_ORIGIN}/api/users/@me`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${tokens.access_token}`
      }
    });

    const userRawText = await userRes.text();
    let xaccountUser: (XaccountUser & { error?: string; message?: string }) | null = null;
    try {
      xaccountUser = JSON.parse(userRawText);
    } catch {
      xaccountUser = null;
    }

    if (!userRes.ok || !xaccountUser) {
      const isCfChallenge =
        userRes.headers.get('cf-mitigated') === 'challenge' ||
        userRawText.includes('challenges.cloudflare.com');
      console.error(
        `[OAuth:Xaccount] Userinfo failed: status=${userRes.status}, cfChallenge=${isCfChallenge}, body=${userRawText.slice(0, 200)}`
      );
      const errDetail = isCfChallenge
        ? 'Xaccount (xps-global.site) blocked /api/users/@me with a Cloudflare challenge (HTTP 403).'
        : (xaccountUser?.message || xaccountUser?.error || `Failed to fetch Xaccount user profile (HTTP ${userRes.status})`);
      return sendCallbackError(500, errDetail);
    }

    const xaccountId = String(xaccountUser.sub || xaccountUser.id || '').trim();
    if (!xaccountId) {
      return sendCallbackError(500, 'Invalid Xaccount user identifier');
    }

    const displayName = (
      xaccountUser.display_name ||
      xaccountUser.global_name ||
      xaccountUser.username ||
      (xaccountUser.email ? xaccountUser.email.split('@')[0] : '') ||
      'Xaccount User'
    ).trim();
    const avatarUrl = sanitizeExternalAvatarUrl(xaccountUser.avatar_url);

    const user = await db.createOrUpdateXaccountUser({
      xaccountId,
      name: displayName,
      username: xaccountUser.username,
      email: xaccountUser.email || null,
      avatarUrl: avatarUrl || null,
      verified: xaccountUser.verified
    });

    const token = await db.createSession(user.id, {
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      ipAddress: getClientIp(req)
    });

    const serializedUser = {
      id: user.id,
      name: user.name,
      display_name: user.name,
      email: user.email || '',
      handle: user.handle,
      avatar: user.avatar_url || undefined,
      avatar_url: user.avatar_url || undefined,
      createdAt: user.created_at,
      last_seen: user.last_seen,
      isGuest: false
    };

    const handoffId = stateResult.cookieVerified ? crypto.randomBytes(32).toString('hex') : undefined;
    saveXaccountHandoff({
      handoffId,
      claimHash: stateResult.claimHash,
      user: serializedUser,
      token
    });
    if (handoffId) {
      res.cookie(XACCOUNT_HANDOFF_COOKIE_NAME, handoffId, {
        ...XACCOUNT_HANDOFF_COOKIE_BASE,
        maxAge: 5 * 60 * 1000
      });
    }

    auditLog('auth.login_success', { actorId: user.id, ip: getClientIp(req) }, { provider: 'xaccount' });
    return res.type('html').send(renderOAuthCallbackHtml(true, undefined, callbackScriptNonce));
  } catch (err) {
    console.error('[Security] Xaccount OAuth error:', err);
    auditLog('auth.login_failed', req, { provider: 'xaccount' });
    return sendCallbackError(500, 'Xaccount authentication failed');
  }
});

// 3. Status probe for popup-closed fallback when COOP severs window.opener
app.get('/api/auth/xaccount/status', oauthStatusLimiter, (req, res) => {
  const handoffId = typeof req.cookies?.[XACCOUNT_HANDOFF_COOKIE_NAME] === 'string'
    ? req.cookies[XACCOUNT_HANDOFF_COOKIE_NAME]
    : undefined;
  const claimSecret = typeof req.headers['x-oauth-claim'] === 'string'
    ? req.headers['x-oauth-claim']
    : undefined;
  const status = getXaccountStatus({ handoffId, claimSecret });
  if (status.error && handoffId) {
    res.clearCookie(XACCOUNT_HANDOFF_COOKIE_NAME, XACCOUNT_HANDOFF_COOKIE_BASE);
  }
  res.json(status);
});

// 4. Exchange single-use handoff cookie or opener claimSecret for Orea Meet Bearer session (Origin-verified)
app.post('/api/auth/xaccount/complete', authLimiter, (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  const handoffId = typeof req.cookies?.[XACCOUNT_HANDOFF_COOKIE_NAME] === 'string'
    ? req.cookies[XACCOUNT_HANDOFF_COOKIE_NAME]
    : undefined;
  const claimSecret = typeof req.body?.claimSecret === 'string'
    ? req.body.claimSecret
    : undefined;

  res.clearCookie(XACCOUNT_HANDOFF_COOKIE_NAME, XACCOUNT_HANDOFF_COOKIE_BASE);

  const handoff = consumeXaccountHandoff({ handoffId, claimSecret });
  if (!handoff) {
    return res.status(401).json({ error: 'Xaccount authentication session expired or not found' });
  }
  return res.json(handoff);
});

// Guest User Authentication (Temporary session, 72h lifecycle)
app.post('/api/auth/guest', authLimiter, async (req, res) => {
  try {
    const { username, name, display_name } = req.body || {};
    const candidateName = [display_name, name, username].find(
      (val): val is string => typeof val === 'string' && val.trim().length > 0
    );
    const rawName = candidateName ? candidateName.trim().slice(0, 80) : '';
    if (!rawName) {
      return res.status(400).json({ error: 'Please enter a display name to continue as guest' });
    }

    const { user, token } = await db.createGuestUser(rawName);
    auditLog('auth.login_success', { actorId: user.id, ip: getClientIp(req) }, { provider: 'guest' });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        display_name: user.name,
        email: '',
        handle: user.handle,
        createdAt: user.created_at,
        last_seen: user.last_seen,
        lastSeen: user.last_seen,
        isGuest: true
      },
      token
    });
  } catch (err: any) {
    console.error('Guest auth error:', err);
    res.status(500).json({ error: 'Failed to authenticate guest' });
  }
});

// Heartbeat - updates last_seen timestamp
app.post('/api/auth/heartbeat', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const touched = await db.touchHeartbeat(token);
    if (touched) {
      return res.json({ success: true, timestamp: new Date().toISOString() });
    }
  }
  res.status(401).json({ error: 'Session invalid or expired' });
});

app.get('/api/auth/me', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  res.json({ user });
});

// Explicit Logout - invalidates session and deletes temporary guest identity
app.post('/api/auth/logout', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const user = await db.getUserByToken(token).catch(() => null);
    await db.deleteSession(token);
    await closeRevokedSessionSockets({ onlyToken: token, reason: 'Session logged out' });
    if (user) {
      auditLog('auth.logout', { actorId: user.id, ip: getClientIp(req) });
    }
  }
  res.json({ success: true });
});

// describeSessionDevice lives in ./server/sanitize.ts

// Active Sessions for Signed-in Google (Gmail) Users
app.get('/api/auth/sessions', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (user.isGuest) {
    return res.status(403).json({ error: 'Active session management is only available for Google accounts.' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : '';
    const sessions = await db.getUserSessions(user.id, rawToken);
    const enriched = sessions
      .map((s) => {
        const parsed = describeSessionDevice(s.userAgent);
        return {
          id: s.id,
          deviceLabel: parsed.deviceLabel,
          deviceType: parsed.deviceType,
          ipAddress: maskIpAddress(s.ipAddress),
          createdAt: s.createdAt,
          lastSeenAt: s.lastSeenAt,
          expiresAt: s.expiresAt,
          isCurrent: s.isCurrent
        };
      })
      .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
    res.json(enriched);
  } catch (err) {
    console.error('[API] GET /api/auth/sessions error:', err);
    res.status(500).json({ error: 'Failed to load sessions' });
  }
});

app.delete('/api/auth/sessions', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (user.isGuest) {
    return res.status(403).json({ error: 'Active session management is only available for Google accounts.' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : '';
    const revokedCount = await db.revokeOtherUserSessions(user.id, rawToken);
    await closeRevokedSessionSockets({
      userId: user.id,
      exceptToken: rawToken,
      reason: 'Session revoked'
    });
    auditLog('auth.sessions_revoked_other', { actorId: user.id, ip: getClientIp(req) }, { revokedCount });
    res.json({ success: true, revokedCount });
  } catch (err) {
    console.error('[API] DELETE /api/auth/sessions error:', err);
    res.status(500).json({ error: 'Failed to revoke other sessions' });
  }
});

app.delete('/api/auth/sessions/:id', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (user.isGuest) {
    return res.status(403).json({ error: 'Active session management is only available for Google accounts.' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : '';
    const result = await db.revokeUserSessionById(user.id, req.params.id, rawToken);
    if (result === 'not_found') {
      return res.status(404).json({ error: 'Session not found' });
    }
    if (result === 'is_current') {
      return res.status(400).json({ error: 'Use Sign Out to end your current session.' });
    }
    await closeRevokedSessionSockets({
      userId: user.id,
      exceptToken: rawToken,
      verifyTokenInDb: true,
      reason: 'Session revoked'
    });
    auditLog('auth.session_revoked', { actorId: user.id, ip: getClientIp(req) }, { targetSessionId: req.params.id });
    res.json({ success: true });
  } catch (err) {
    console.error('[API] DELETE /api/auth/sessions/:id error:', err);
    res.status(500).json({ error: 'Failed to revoke session' });
  }
});

// User Profile
app.get('/api/user', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  res.json(user);
});

app.put('/api/user', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!rawName) {
    return res.status(400).json({ error: 'Display name is required' });
  }
  const updated = await db.updateUser(user.id, { name: rawName });
  if (!updated) {
    return res.status(400).json({ error: 'Could not update user' });
  }
  const isGuest = Boolean(updated.isGuest ?? user.isGuest);
  res.json({
    id: updated.id,
    name: updated.name,
    email: updated.email || '',
    handle: updated.handle,
    avatar: updated.avatar_url || undefined,
    createdAt: updated.created_at,
    lastSeen: updated.last_seen,
    isGuest
  });
});

app.delete('/api/user', async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  try {
    const result = await db.deleteUserAccountAndRelatedData(user.id, user.email || null);
    if (!result.deleted) {
      return res.status(404).json({ error: 'Account not found or could not be deleted.' });
    }
    await closeRevokedSessionSockets({ userId: user.id, reason: 'Account deleted' });
    auditLog(
      'user.account_deleted',
      { actorId: user.id, ip: getClientIp(req) },
      {
        isGuest: Boolean(user.isGuest),
        deletedNewsletterSubscriptions: result.deletedNewsletterSubscriptions
      }
    );
    res.json({
      success: true,
      deletedNewsletterSubscriptions: result.deletedNewsletterSubscriptions
    });
  } catch (err) {
    console.error('[API] DELETE /api/user error:', err);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

// Meetings
app.get('/api/meetings', async (req, res) => {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  const list = await db.getAllMeetings();
  const visible = list.filter((m: Meeting) =>
    m.host_user_id === authUser.id ||
    m.host_guest_id === authUser.id ||
    m.participants?.some(p => normalizeIdMatch(p.id, authUser.id))
  );
  res.json(
    visible.map((m: Meeting) => {
      const isHost =
        normalizeIdMatch(m.host_user_id, authUser.id) ||
        normalizeIdMatch(m.host_guest_id, authUser.id);
      return sanitizeMeetingForClient(m, { isHost, isParticipantOrHost: true });
    })
  );
});

app.post('/api/meetings', meetingCreateLimiter, async (req, res) => {
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Valid session required to create a meeting' });
  }
  const hostName = authUser.name || 'Host';
  const hostId = authUser.id;
  const { title, access = 'anyone_link', passcode, password } = req.body || {};
  const rawPw = passcode !== undefined ? passcode : password;
  if (access === 'invite') {
    return res.status(400).json({ error: 'Invite-only meetings are not supported yet. Use anyone_link or approved.' });
  }
  const validAccess: 'anyone_link' | 'approved' =
    access === 'approved' ? 'approved' : 'anyone_link';

  let sixDigitCode = Math.floor(100000 + Math.random() * 900000).toString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await getMeeting(sixDigitCode);
    if (!existing) break;
    sixDigitCode = Math.floor(100000 + Math.random() * 900000).toString();
  }
  const formattedCode = `${sixDigitCode.slice(0, 3)}-${sixDigitCode.slice(3)}`;
  const id = sixDigitCode;

  const newMeeting: Meeting = {
    id,
    code: sixDigitCode,
    formattedCode,
    passcode: rawPw && typeof rawPw === 'string' && rawPw.trim() ? hashMeetingPasscode(rawPw) : undefined,
    title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 160) : `Meeting ${sixDigitCode}`,
    host_user_id: authUser.isGuest ? undefined : hostId,
    host_guest_id: authUser.isGuest ? hostId : undefined,
    status: 'live',
    access: validAccess,
    durationSeconds: 0,
    createdAt: new Date().toISOString(),
    participants: sanitizeParticipants([
      {
        id: hostId,
        name: hostName,
        role: 'host',
        isSpeaking: false,
        isMicOn: true,
        isVideoOn: true,
        isHandRaised: false,
        joinedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    ]),
    agenda: [],
    decisions: [],
    actions: [],
    attendance: [
      {
        id: `att_${hostId}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        participantId: hostId,
        name: hostName,
        role: 'Host',
        joinedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        joinedAtIso: new Date().toISOString(),
        durationMinutes: 1
      }
    ],
    messages: [
      {
        id: `msg_init_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        senderId: 'system',
        senderName: 'Orea Meet',
        text: 'Session started. Collaboration ready.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isAnnouncement: true
      }
    ],
    polls: [],
    qa: [],
    notes: ''
  };

  activeMeetings[id] = newMeeting;
  touchMeetingActivity(id, newMeeting);
  await db.saveMeeting(newMeeting);
  res.status(201).json(sanitizeMeetingForClient(newMeeting, { isHost: true, isParticipantOrHost: true }));
});

app.patch('/api/meetings/:id', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const { title, access, passcode, password } = req.body || {};
  if (title !== undefined && typeof title === 'string') {
    const cleanTitle = title.trim().slice(0, 160);
    if (cleanTitle) meeting.title = cleanTitle;
  }
  if (access !== undefined) {
    if (access === 'invite') {
      return res.status(400).json({ error: 'Invite-only meetings are not supported yet. Use anyone_link or approved.' });
    }
    if (!['anyone_link', 'approved'].includes(access)) {
      return res.status(400).json({ error: 'Invalid meeting access mode' });
    }
    meeting.access = access;
    const settings: MeetingSettings = meeting.settings || JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
    const isApprovedAccess = access === 'approved';
    settings.access.waitingRoom = isApprovedAccess;
    settings.access.requireApproval = isApprovedAccess;
    settings.security.waitingRoom = isApprovedAccess;
    meeting.settings = settings;
  }
  if (passcode !== undefined || password !== undefined) {
    const rawPw = passcode !== undefined ? passcode : password;
    meeting.passcode = rawPw && typeof rawPw === 'string' && rawPw.trim() ? hashMeetingPasscode(rawPw) : '';
  }
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'meeting_updated', sanitizeMeetingForBroadcast(meeting));
  res.json(sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }));
});

// Check meeting existence and passcode requirement without auto-creating
app.get('/api/meetings/:id/check', meetingLookupLimiter, async (req, res) => {
  const meeting = await getMeeting(paramStr(req.params.id));
  if (!meeting) {
    return res.status(200).json({
      exists: false,
      error: 'The meeting code does not exist or has expired.'
    });
  }
  if (meeting.status === 'ended') {
    return res.status(200).json({
      exists: true,
      ended: true,
      error: 'This meeting has ended.'
    });
  }
  const requiresPassword = Boolean(meeting.passcode && meeting.passcode.trim().length > 0);
  return res.json({
    exists: true,
    ended: false,
    requiresPassword,
    code: meeting.code || meeting.id
  });
});

// Verify meeting passcode
app.post('/api/meetings/:id/verify-password', meetingPasswordLimiter, async (req, res) => {
  const meeting = await getMeeting(paramStr(req.params.id));
  if (!meeting) {
    return res.status(404).json({ valid: false, error: 'The meeting code does not exist or has expired.' });
  }
  if (meeting.status === 'ended') {
    return res.status(410).json({ valid: false, error: 'This meeting has ended.' });
  }
  const { password } = req.body || {};
  if (verifyPasscodeConstantTime(password, meeting.passcode)) {
    return res.json({ valid: true });
  }
  auditLog('meeting.passcode_failed', req, { meetingId: meeting.id });
  return res.status(401).json({ valid: false, error: 'Incorrect meeting password.' });
});

app.get('/api/meetings/:id', async (req, res) => {
  const meeting = await getMeeting(req.params.id);
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  if (meeting.createdAt) {
    const endMs = meeting.status === 'ended' && meeting.ended_at ? new Date(meeting.ended_at).getTime() : Date.now();
    meeting.durationSeconds = Math.max(0, Math.floor((endMs - new Date(meeting.createdAt).getTime()) / 1000));
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.json(toPublicMeetingSummary(meeting));
  }

  const isBlocked = Boolean(
    meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, authUser.id))
  );
  if (isBlocked) {
    return res.json(toPublicMeetingSummary(meeting));
  }

  const participant = meeting.participants?.find(p => normalizeIdMatch(p.id, authUser.id));
  const isHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, authUser.id) ||
    normalizeIdMatch(meeting.host_guest_id, authUser.id)
  );
  const wasEndedAttendee = Boolean(
    meeting.status === 'ended' &&
    meeting.attendance?.some(a => matchesAttendanceRecord(a, authUser.id))
  );
  const isParticipantOrHost = Boolean(isHost || participant || wasEndedAttendee);

  if (!isParticipantOrHost) {
    return res.json(toPublicMeetingSummary(meeting));
  }

  const hasPasscode = Boolean(meeting.passcode && meeting.passcode.trim().length > 0);
  if (hasPasscode && !isHost && !participant) {
    const suppliedPasscode =
      typeof req.headers['x-meeting-passcode'] === 'string' ? req.headers['x-meeting-passcode'] : '';
    if (!verifyPasscodeConstantTime(suppliedPasscode, meeting.passcode)) {
      return res.json(toPublicMeetingSummary(meeting));
    }
  }

  res.json(sanitizeMeetingForClient(meeting, { isHost, isParticipantOrHost: true, viewerUserId: authUser.id }));
});

// Join meeting
app.post('/api/meetings/:id/join', meetingPasswordLimiter, async (req, res) => {
  const meeting = await getMeeting(paramStr(req.params.id));
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended', ended: true });
  }

  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Valid Google or guest session required before joining' });
  }

  const { password, name, isMicOn = true, isVideoOn = true } = req.body || {};
  const targetId = authUser.id;
  const isExplicitHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, targetId) ||
    normalizeIdMatch(meeting.host_guest_id, targetId)
  );
  if (meeting.passcode && meeting.passcode.trim().length > 0) {
    if (!isExplicitHost && !verifyPasscodeConstantTime(password, meeting.passcode)) {
      return res.status(401).json({ error: 'Incorrect meeting password', requiresPassword: true });
    }
  }

  const cleanName = (typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : authUser.name || 'Guest');
  const cleanMicOn = Boolean(isMicOn);
  const cleanVideoOn = Boolean(isVideoOn);

  if (meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, targetId))) {
    return res.status(403).json({ error: 'You have been removed from this meeting by the host.', blocked: true });
  }

  if (!meeting.waitingParticipants) meeting.waitingParticipants = [];

  const isWaitingRoomActive = Boolean(
    meeting.access === 'approved' ||
    meeting.settings?.access?.waitingRoom ||
    meeting.settings?.security?.waitingRoom ||
    meeting.settings?.access?.requireApproval
  );

  // Match existing participant ONLY by authenticated session targetId
  const existingIdx = meeting.participants.findIndex(p => normalizeIdMatch(p.id, targetId));

  // Check if participant was approved in waiting room by authenticated targetId
  const waitingIndex = meeting.waitingParticipants.findIndex(w => normalizeIdMatch(w.id, targetId));
  const waitingEntry = waitingIndex >= 0 ? meeting.waitingParticipants[waitingIndex] : null;

  const isCallerHost = isExplicitHost;

  if (meeting.access === 'invite' && !isCallerHost && existingIdx < 0) {
    return res.status(403).json({ error: 'You are not invited to this meeting', inviteOnly: true });
  }

  const isMeetingLocked = Boolean(
    meeting.settings?.access?.locked ||
    meeting.settings?.security?.meetingLock
  );
  if (isMeetingLocked && !isCallerHost && existingIdx < 0 && waitingEntry?.status !== 'approved') {
    return res.status(403).json({ error: 'This meeting has been locked by the host.', locked: true });
  }

  // If waiting room is active, user is not the host, and not already in room and not approved:
  if (isWaitingRoomActive && !isCallerHost && existingIdx < 0 && waitingEntry?.status !== 'approved') {
    let wp = waitingEntry;
    if (!wp) {
      wp = {
        id: targetId,
        name: cleanName,
        requestedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        status: 'waiting',
        isMicOn: cleanMicOn,
        isVideoOn: cleanVideoOn
      };
      meeting.waitingParticipants.push(wp);
    } else if (wp.status === 'denied') {
      return res.status(403).json({ success: false, waiting: true, status: 'denied', message: 'Host denied access' });
    }

    touchMeetingActivity(meeting.id, meeting);
    await db.saveMeeting(meeting);
    notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
    return res.json({
      success: false,
      waiting: true,
      status: wp.status,
      requestId: wp.id,
      meetingTitle: meeting.title,
      code: meeting.code
    });
  }

  // If was previously approved in waiting list, remove from waiting list
  if (waitingIndex >= 0) {
    meeting.waitingParticipants.splice(waitingIndex, 1);
    notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
  }

  let assignedId = targetId;

  if (existingIdx >= 0) {
    meeting.participants[existingIdx].isMicOn = cleanMicOn;
    meeting.participants[existingIdx].isVideoOn = cleanVideoOn;
    meeting.participants[existingIdx].name = cleanName;
    if (isCallerHost) {
      meeting.participants[existingIdx].role = 'host';
    }
    assignedId = meeting.participants[existingIdx].id;
  } else {
    meeting.participants.push({
      id: assignedId,
      name: cleanName,
      role: isCallerHost ? 'host' : 'speaker',
      isSpeaking: false,
      isMicOn: cleanMicOn,
      isVideoOn: cleanVideoOn,
      isHandRaised: false,
      joinedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });
  }

  meeting.participants = sanitizeParticipants(meeting.participants);

  const hasOpenAttendance = meeting.attendance.some(
    a => matchesAttendanceRecord(a, assignedId) && !a.leftAtIso && !a.leftAt
  );
  if (!hasOpenAttendance) {
    const joinDate = new Date();
    meeting.attendance.push({
      id: `att_${assignedId}_${joinDate.getTime()}`,
      participantId: assignedId,
      name: cleanName,
      role: meeting.participants.find(p => p.id === assignedId)?.role || 'Participant',
      joinedAt: joinDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      joinedAtIso: joinDate.toISOString(),
      durationMinutes: 1
    });
  }

  cancelParticipantDisconnectCleanup(meeting.id, assignedId);
  touchMeetingActivity(meeting.id, meeting);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
  res.json({
    success: true,
    waiting: false,
    participantId: assignedId,
    meeting: sanitizeMeetingForClient(meeting, { isHost: isCallerHost, isParticipantOrHost: true })
  });
});

// Waiting Room: Request to join
app.post('/api/meetings/:id/waiting-room/request', meetingPasswordLimiter, async (req, res) => {
  const meeting = await getMeeting(paramStr(req.params.id));
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended', ended: true });
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  const targetId = authUser.id;
  if (meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, targetId))) {
    return res.status(403).json({ error: 'You have been removed from this meeting by the host.', blocked: true });
  }
  const isMeetingLocked = Boolean(meeting.settings?.access?.locked || meeting.settings?.security?.meetingLock);
  const isCallerHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, targetId) ||
    normalizeIdMatch(meeting.host_guest_id, targetId)
  );
  const isExistingParticipant = Boolean(meeting.participants?.some(p => normalizeIdMatch(p.id, targetId)));
  if (meeting.passcode && meeting.passcode.trim().length > 0 && !isCallerHost && !isExistingParticipant) {
    if (!verifyPasscodeConstantTime(req.body?.password, meeting.passcode)) {
      return res.status(401).json({ error: 'Incorrect meeting password', requiresPassword: true });
    }
  }
  if (meeting.access === 'invite' && !isCallerHost && !isExistingParticipant) {
    return res.status(403).json({ error: 'You are not invited to this meeting', inviteOnly: true });
  }
  if (isMeetingLocked && !isCallerHost && !isExistingParticipant) {
    return res.status(403).json({ error: 'This meeting has been locked by the host.', locked: true });
  }

  const { name, isMicOn = true, isVideoOn = true } = req.body || {};
  const cleanName = typeof name === 'string' && name.trim()
    ? name.trim().slice(0, 80)
    : (authUser.name || 'Guest');
  const cleanMicOn = Boolean(isMicOn);
  const cleanVideoOn = Boolean(isVideoOn);

  if (!meeting.waitingParticipants) meeting.waitingParticipants = [];

  let wp = meeting.waitingParticipants.find(w => normalizeIdMatch(w.id, targetId));
  if (!wp) {
    wp = {
      id: targetId,
      name: cleanName,
      requestedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'waiting',
      isMicOn: cleanMicOn,
      isVideoOn: cleanVideoOn
    };
    meeting.waitingParticipants.push(wp);
  } else {
    wp.name = cleanName;
    wp.isMicOn = cleanMicOn;
    wp.isVideoOn = cleanVideoOn;
  }

  touchMeetingActivity(meeting.id, meeting);
  await db.saveMeeting(meeting);
  notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
  res.json({ success: true, status: wp.status, requestId: wp.id });
});

// Waiting Room: Check status for a waiting participant
app.get('/api/meetings/:id/waiting-room/status/:requestId', async (req, res) => {
  const meeting = await getMeeting(req.params.id);
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended', ended: true });
  }
  const reqId = req.params.requestId;
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  const isMeetingHost = normalizeIdMatch(meeting.host_user_id, authUser.id) || normalizeIdMatch(meeting.host_guest_id, authUser.id);
  if (!isMeetingHost && !normalizeIdMatch(reqId, authUser.id)) {
    return res.status(403).json({ error: 'Forbidden: Cannot inspect another participant' });
  }
  const wp = (meeting.waitingParticipants || []).find(w => normalizeIdMatch(w.id, reqId));
  if (!wp) {
    // Check if participant is already inside the meeting by ID
    const inside = meeting.participants.some(p => normalizeIdMatch(p.id, reqId));
    if (inside) {
      return res.json({ status: 'approved' });
    }
    return res.json({ status: 'unknown' });
  }
  res.json({ status: wp.status, requestId: wp.id, name: wp.name });
});

// Waiting Room: Host admits participant
app.post('/api/meetings/:id/waiting-room/admit', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  const { requestId } = req.body || {};
  const cleanRequestId = typeof requestId === 'string' ? requestId.trim() : '';
  if (!cleanRequestId) {
    return res.status(400).json({ error: 'Valid requestId is required' });
  }

  if (!meeting.waitingParticipants) meeting.waitingParticipants = [];

  const wp = meeting.waitingParticipants.find(w => normalizeIdMatch(w.id, cleanRequestId));
  if (wp) {
    wp.status = 'approved';
    await db.saveMeeting(meeting);
    notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
    return res.json({ success: true, participant: wp, waitingParticipants: meeting.waitingParticipants });
  }

  res.status(404).json({ error: 'Waiting participant not found' });
});

// Waiting Room: Host admits ALL waiting participants
app.post('/api/meetings/:id/waiting-room/admit-all', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (!meeting.waitingParticipants) meeting.waitingParticipants = [];

  meeting.waitingParticipants.forEach(w => {
    w.status = 'approved';
  });

  await db.saveMeeting(meeting);
  notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
  res.json({ success: true, waitingParticipants: meeting.waitingParticipants });
});

// Waiting Room: Host denies participant
app.post('/api/meetings/:id/waiting-room/deny', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  const { requestId } = req.body || {};
  const cleanRequestId = typeof requestId === 'string' ? requestId.trim() : '';
  if (!cleanRequestId) {
    return res.status(400).json({ error: 'Valid requestId is required' });
  }

  if (!meeting.waitingParticipants) meeting.waitingParticipants = [];

  const wp = meeting.waitingParticipants.find(w => normalizeIdMatch(w.id, cleanRequestId));
  if (wp) {
    wp.status = 'denied';
    await db.saveMeeting(meeting);
    notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
    return res.json({ success: true, requestId: wp.id });
  }

  res.status(404).json({ error: 'Waiting participant not found' });
});

// Waiting Room: Cancel waiting request
app.post('/api/meetings/:id/waiting-room/cancel', async (req, res) => {
  const meeting = await getMeeting(req.params.id);
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  const isMeetingHost = normalizeIdMatch(meeting.host_user_id, authUser.id) || normalizeIdMatch(meeting.host_guest_id, authUser.id);
  const { requestId } = req.body || {};
  const cleanRequestId = typeof requestId === 'string' ? requestId.trim() : '';
  const canCancel = isMeetingHost || Boolean(cleanRequestId && normalizeIdMatch(cleanRequestId, authUser.id));
  if (!canCancel) {
    return res.status(403).json({ error: 'Forbidden: Cannot cancel another participant' });
  }

  if (meeting.waitingParticipants && cleanRequestId) {
    meeting.waitingParticipants = meeting.waitingParticipants.filter(w => !normalizeIdMatch(w.id, cleanRequestId));
    await db.saveMeeting(meeting);
    notifyHosts(meeting, 'waiting_room_updated', meeting.waitingParticipants);
  }

  res.json({ success: true });
});

// Update participant live state (strictly verified against authenticated session identity)
app.post('/api/meetings/:id/participant-state', async (req, res) => {
  const meeting = await getMeeting(req.params.id);
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  if (meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, authUser.id))) {
    return res.status(403).json({ error: 'Forbidden: Participant is blocked from this meeting' });
  }

  const targetId = authUser.id;
  const participant = meeting.participants.find(p => normalizeIdMatch(p.id, targetId));
  if (!participant) {
    return res.status(403).json({ error: 'Active meeting membership required' });
  }

  const { isMicOn, isVideoOn, isSpeaking, isHandRaised, isScreenSharing } = req.body || {};
  if (typeof isMicOn === 'boolean') participant.isMicOn = isMicOn;
  if (typeof isVideoOn === 'boolean') participant.isVideoOn = isVideoOn;
  if (typeof isSpeaking === 'boolean') participant.isSpeaking = isSpeaking;
  if (typeof isHandRaised === 'boolean') {
    if (isHandRaised && !participant.isHandRaised) {
      participant.handRaisedAt = Date.now();
    } else if (!isHandRaised) {
      participant.handRaisedAt = undefined;
    }
    participant.isHandRaised = isHandRaised;
  }
  if (typeof isScreenSharing === 'boolean') participant.isScreenSharing = isScreenSharing;
  await db.updateParticipantState(meeting.id, participant.id, {
    isMicOn: participant.isMicOn,
    isVideoOn: participant.isVideoOn,
    isSpeaking: participant.isSpeaking,
    isHandRaised: participant.isHandRaised,
    handRaisedAt: participant.isHandRaised ? (participant.handRaisedAt || Date.now()) : null,
    isScreenSharing: participant.isScreenSharing
  });
  notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
  res.json({ success: true, participants: meeting.participants });
});

// Ephemeral ICE/TURN & Cloudflare Calls SFU proxy routes live in ./server/routes/sfu.ts
registerSfuRoutes(app, {
  getAuthenticatedUser,
  verifyMeetingParticipant,
  notifySubscribers
});

// WebRTC signal relay between peers (authenticated; sender identity is server-enforced)
app.post('/api/meetings/:id/signal', async (req, res) => {
  const meeting = await getMeeting(req.params.id);
  if (!meeting || meeting.status === 'ended') {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  const isBlocked = Boolean(meeting.blockedParticipantIds?.some(b => normalizeIdMatch(b, authUser.id)));
  if (isBlocked) {
    return res.status(403).json({ error: 'Participant is blocked from this meeting' });
  }
  const participant = meeting.participants?.find(p => normalizeIdMatch(p.id, authUser.id));
  const isHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, authUser.id) ||
    normalizeIdMatch(meeting.host_guest_id, authUser.id)
  );
  if (!participant && !isHost) {
    return res.status(403).json({ error: 'Only active participants may relay signals' });
  }
  const { to, signal } = req.body || {};
  if (!isValidSignalPayload(signal)) {
    return res.status(400).json({ error: 'Valid signal payload (<= 64KB) is required' });
  }
  const targetTo = typeof to === 'string' ? to.trim() : '';
  if (!targetTo) {
    return res.status(400).json({ error: 'Target recipient ID is required' });
  }
  if (normalizeIdMatch(targetTo, authUser.id)) {
    return res.status(400).json({ error: 'Cannot relay signal to self' });
  }
  const targetIsMember = Boolean(
    normalizeIdMatch(meeting.host_user_id, targetTo) ||
    normalizeIdMatch(meeting.host_guest_id, targetTo) ||
    meeting.participants?.some(p => normalizeIdMatch(p.id, targetTo))
  );
  if (!targetIsMember) {
    return res.status(403).json({ error: 'Target recipient is not in this meeting' });
  }
  relaySignalToRoom(meeting.id, authUser.id, targetTo, signal);
  res.json({ success: true });
});

function closeMeetingSockets(meetingKeys: string[], reason = 'Meeting ended') {
  const socketsToClose = new Set<ExtendedWebSocket>();
  for (const key of new Set(meetingKeys.filter(Boolean))) {
    prunePendingSignals(key);
    const clients = wsClients[key];
    if (clients) {
      clients.forEach(c => socketsToClose.add(c));
      delete wsClients[key];
    }
  }
  if (socketsToClose.size === 0) return;
  setTimeout(() => {
    socketsToClose.forEach(client => {
      try {
        client.skipDisconnectCleanup = true;
        if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
          client.close(4003, reason);
        }
      } catch {}
    });
  }, 100);
}

// Leave meeting (strictly verified against authenticated session identity)
app.post('/api/meetings/:id/leave', async (req, res) => {
  const meetingId = req.params.id;
  const meeting = await getMeeting(meetingId);
  if (!meeting) {
    return res.status(404).json({ error: 'Meeting not found' });
  }
  const authUser = await getAuthenticatedUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  if (meeting.status === 'ended') {
    return res.json({ success: true, ended: true });
  }

  const targetId = authUser.id;
  const isMeetingHost =
    normalizeIdMatch(meeting.host_user_id, targetId) ||
    normalizeIdMatch(meeting.host_guest_id, targetId);
  const isActiveParticipant = meeting.participants?.some(p => normalizeIdMatch(p.id, targetId));
  if (!isMeetingHost && !isActiveParticipant) {
    return res.status(403).json({ error: 'Active meeting membership required' });
  }
  const isUnload = req.body?.reason === 'unload';

  if (targetId && isUnload) {
    // Tab unload / page refresh: arm disconnect grace timer instead of killing solo rooms on reload
    if (meeting.participants?.some(p => normalizeIdMatch(p.id, targetId))) {
      scheduleParticipantDisconnectCleanup(meeting.id, targetId);
    }
    return res.json({ success: true, ended: false, pendingDisconnect: true });
  }

  if (targetId) {
    cancelParticipantDisconnectCleanup(meeting.id, targetId);
    meeting.participants = (meeting.participants || []).filter(p => !normalizeIdMatch(p.id, targetId));

    const openAtt = meeting.attendance?.find(a => matchesAttendanceRecord(a, targetId) && !a.leftAtIso && !a.leftAt);
    if (openAtt) {
      closeAttendanceRecord(openAtt);
    }

    if (meeting.participants.length === 0) {
      console.log(`[DB] All participants left meeting ${meeting.id}. Marking meeting as ended.`);
      await finalizeEndedMeeting(meeting, 'all_left', [meetingId]);
      return res.json({ success: true, ended: true });
    }

    touchMeetingActivity(meeting.id, meeting);
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    disconnectKickedSockets(meeting.id, targetId, 'Left meeting', 0);
  }

  res.json({ success: true, ended: false });
});

// Explicit Host Action: Mute All
app.post('/api/meetings/:id/mute-all', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  meeting.participants.forEach(p => {
    p.isMicOn = false;
  });
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
  notifySubscribers(meeting.id, 'host_action', { action: 'mute_all' });
  res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
});

// Explicit Host Action: Lock / Unlock Meeting
app.post('/api/meetings/:id/lock', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const settings: MeetingSettings = meeting.settings || JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
  meeting.settings = settings;
  const reqLocked = req.body?.locked;
  const locked = typeof reqLocked === 'boolean' ? reqLocked : !settings.access.locked;
  settings.access.locked = locked;
  settings.security.meetingLock = locked;
  await db.saveMeeting(meeting);
  auditLog('meeting.lock_changed', { actorId: authCheck.authUser.id, ip: getClientIp(req) }, { meetingId: meeting.id, locked });
  notifySubscribers(meeting.id, 'settings_updated', settings);
  notifySubscribers(meeting.id, 'host_action', { action: 'lock_meeting', locked });
  res.json({ success: true, locked, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
});

// Explicit Host Action: End Meeting
app.post('/api/meetings/:id/end', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  const meetingId = meeting.id;

  console.log(`[DB] Host ending meeting ${meetingId} and preserving status='ended'`);
  auditLog('meeting.ended', { actorId: authCheck.authUser.id, ip: getClientIp(req) }, { meetingId });
  await finalizeEndedMeeting(meeting, 'ended', [req.params.id]);

  res.json({ success: true, message: 'Meeting ended and preserved in history' });
});

// Explicit Host Action: Update Participant Role / Transfer Host
const updateRoleHandler: express.RequestHandler = async (req, res) => {
  const authCheck = await verifyHostPermission(req, paramStr(req.params.id));
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    res.status(410).json({ error: 'This meeting has ended' });
    return;
  }
  const body = req.body || {};
  const paramPid = paramStr(req.params.pId);
  const targetId = paramPid || (typeof body.targetId === 'string' ? body.targetId.trim() : '');
  const { role } = body;

  if (!role || !['host', 'co-host', 'moderator', 'speaker', 'participant', 'audience'].includes(role)) {
    res.status(400).json({ error: 'Valid role is required' });
    return;
  }

  const target = meeting.participants.find(p => normalizeIdMatch(p.id, targetId));
  if (!target) {
    res.status(404).json({ error: 'Participant not found' });
    return;
  }

  if (role === 'host') {
    meeting.participants.forEach(p => {
      if (p.role === 'host') p.role = 'co-host';
    });
    if (target.id.startsWith('guest_')) {
      meeting.host_guest_id = target.id;
      meeting.host_user_id = undefined;
    } else {
      meeting.host_user_id = target.id;
      meeting.host_guest_id = undefined;
    }
  }

  target.role = role;
  await db.saveMeeting(meeting);
  auditLog('meeting.role_updated', { actorId: authCheck.authUser.id, ip: getClientIp(req) }, { meetingId: meeting.id, targetId: target.id, role });
  notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
  notifySubscribers(meeting.id, 'host_action', {
    action: role === 'host' ? 'host_transferred' : 'role_assigned',
    targetId: target.id,
    targetName: target.name,
    role
  });
  const callerId = authCheck.authUser.id;
  const callerIsHost = Boolean(
    normalizeIdMatch(meeting.host_user_id, callerId) ||
    normalizeIdMatch(meeting.host_guest_id, callerId)
  );
  const callerIsParticipant = meeting.participants.some(p => normalizeIdMatch(p.id, callerId));
  res.json({
    success: true,
    participants: meeting.participants,
    meeting: sanitizeMeetingForClient(meeting, {
      isHost: callerIsHost,
      isParticipantOrHost: callerIsHost || callerIsParticipant
    })
  });
};

app.patch('/api/meetings/:id/participants/:pId/role', updateRoleHandler);
app.post('/api/meetings/:id/participants/:pId/role', updateRoleHandler);

function disconnectKickedSockets(
  meetingId: string,
  kickedId: string,
  reason = 'Removed from meeting by host',
  delayMs = 150
) {
  const clients = wsClients[meetingId];
  if (!clients) return;
  const toClose: ExtendedWebSocket[] = [];
  clients.forEach(client => {
    if (normalizeIdMatch(client.userId, kickedId)) {
      clients.delete(client);
      toClose.push(client);
    }
  });
  if (clients.size === 0) {
    delete wsClients[meetingId];
  }
  if (toClose.length === 0) return;

  const closeAll = () => {
    toClose.forEach(client => {
      try {
        client.skipDisconnectCleanup = true;
        if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
          client.close(4003, reason);
        }
      } catch {}
    });
  };
  if (delayMs > 0) {
    setTimeout(closeAll, delayMs);
  } else {
    closeAll();
  }
}

// Explicit Host Action: Remove / Kick Participant
app.post('/api/meetings/:id/participants/:pId/remove', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const targetId = req.params.pId;
  const { block = false } = req.body || {};

  const target = meeting.participants.find(p => normalizeIdMatch(p.id, targetId));
  if (!target) {
    return res.status(404).json({ error: 'Participant not found' });
  }

  cancelParticipantDisconnectCleanup(meeting.id, target.id);
  meeting.participants = meeting.participants.filter(p => !normalizeIdMatch(p.id, targetId));
  const kickedAtt = meeting.attendance?.find(a => matchesAttendanceRecord(a, target.id) && !a.leftAtIso && !a.leftAt);
  if (kickedAtt) {
    closeAttendanceRecord(kickedAtt);
  }
  if (block) {
    meeting.blockedParticipantIds = meeting.blockedParticipantIds || [];
    if (!meeting.blockedParticipantIds.some(b => normalizeIdMatch(b, target.id))) {
      meeting.blockedParticipantIds.push(target.id);
    }
  }

  await db.saveMeeting(meeting);
  auditLog('meeting.participant_removed', { actorId: authCheck.authUser.id, ip: getClientIp(req) }, { meetingId: meeting.id, targetId: target.id, blocked: Boolean(block) });
  notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
  notifySubscribers(meeting.id, 'host_action', { action: 'participant_kicked', targetId: target.id, targetName: target.name });
  disconnectKickedSockets(meeting.id, target.id);
  res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
});

// Backward-compatible generic host action router delegating to verified operations
app.post('/api/meetings/:id/host-action', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const { action, targetId, role, value } = req.body || {};

  if (action === 'mute_all') {
    meeting.participants.forEach(p => { p.isMicOn = false; });
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', { action: 'mute_all' });
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'turn_off_cameras') {
    meeting.participants.forEach(p => { p.isVideoOn = false; });
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', { action: 'turn_off_cameras' });
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'lock_meeting' || action === 'unlock_meeting') {
    const settings: MeetingSettings = meeting.settings || JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
    meeting.settings = settings;
    const locked = action === 'unlock_meeting'
      ? false
      : (typeof value === 'boolean' ? value : true);
    settings.access.locked = locked;
    settings.security.meetingLock = locked;
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'settings_updated', settings);
    notifySubscribers(meeting.id, 'host_action', { action: 'lock_meeting', locked });
    return res.json({ success: true, locked, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'mute_participant' && typeof targetId === 'string' && targetId.trim()) {
    const cleanTargetId = targetId.trim();
    const target = meeting.participants.find(p => normalizeIdMatch(p.id, cleanTargetId));
    if (!target) return res.status(404).json({ error: 'Target participant not found' });
    target.isMicOn = false;
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', {
      action: 'mute_participant',
      targetId: target.id,
      targetName: target.name
    });
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'stop_video_participant' && typeof targetId === 'string' && targetId.trim()) {
    const cleanTargetId = targetId.trim();
    const target = meeting.participants.find(p => normalizeIdMatch(p.id, cleanTargetId));
    if (!target) return res.status(404).json({ error: 'Target participant not found' });
    target.isVideoOn = false;
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', {
      action: 'stop_video_participant',
      targetId: target.id,
      targetName: target.name
    });
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'transfer_host' || action === 'assign_role') {
    const cleanTargetId = typeof targetId === 'string' ? targetId.trim() : '';
    const target = meeting.participants.find(p => normalizeIdMatch(p.id, cleanTargetId));
    if (!target) return res.status(404).json({ error: 'Target participant not found' });
    const targetRole = action === 'transfer_host' ? 'host' : role;
    if (!['host', 'co-host', 'moderator', 'speaker', 'participant', 'audience'].includes(targetRole)) {
      return res.status(400).json({ error: 'Valid role is required' });
    }
    if (targetRole === 'host') {
      meeting.participants.forEach(p => { if (p.role === 'host') p.role = 'co-host'; });
      if (target.id.startsWith('guest_')) {
        meeting.host_guest_id = target.id;
        meeting.host_user_id = undefined;
      } else {
        meeting.host_user_id = target.id;
        meeting.host_guest_id = undefined;
      }
    }
    target.role = targetRole;
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', {
      action: action === 'transfer_host' ? 'host_transferred' : 'role_assigned',
      targetId: target.id,
      targetName: target.name,
      role: targetRole
    });
    const callerId = authCheck.authUser.id;
    const callerIsHost = Boolean(
      normalizeIdMatch(meeting.host_user_id, callerId) ||
      normalizeIdMatch(meeting.host_guest_id, callerId)
    );
    const callerIsParticipant = meeting.participants.some(p => normalizeIdMatch(p.id, callerId));
    return res.json({
      success: true,
      meeting: sanitizeMeetingForClient(meeting, {
        isHost: callerIsHost,
        isParticipantOrHost: callerIsHost || callerIsParticipant
      })
    });
  }

  if (action === 'kick_participant' && typeof targetId === 'string' && targetId.trim()) {
    const cleanTargetId = targetId.trim();
    const target = meeting.participants.find(p => normalizeIdMatch(p.id, cleanTargetId));
    if (!target) return res.status(404).json({ error: 'Target participant not found' });
    cancelParticipantDisconnectCleanup(meeting.id, target.id);
    meeting.participants = meeting.participants.filter(p => !normalizeIdMatch(p.id, target.id));
    const kickedAtt = meeting.attendance?.find(a => matchesAttendanceRecord(a, target.id) && !a.leftAtIso && !a.leftAt);
    if (kickedAtt) {
      closeAttendanceRecord(kickedAtt);
    }
    if (value?.block) {
      meeting.blockedParticipantIds = meeting.blockedParticipantIds || [];
      if (!meeting.blockedParticipantIds.some(b => normalizeIdMatch(b, target.id))) {
        meeting.blockedParticipantIds.push(target.id);
      }
    }
    await db.saveMeeting(meeting);
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', { action: 'participant_kicked', targetId: target.id, targetName: target.name });
    disconnectKickedSockets(meeting.id, target.id);
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'lower_hand' && typeof targetId === 'string' && targetId.trim()) {
    const cleanTargetId = targetId.trim();
    const target = meeting.participants.find(p => normalizeIdMatch(p.id, cleanTargetId));
    if (!target) return res.status(404).json({ error: 'Target participant not found' });
    target.isHandRaised = false;
    target.handRaisedAt = undefined;
    await db.updateParticipantState(meeting.id, target.id, {
      isHandRaised: false,
      handRaisedAt: null
    });
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', {
      action: 'lower_hand',
      targetId: target.id,
      targetName: target.name
    });
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'lower_all_hands') {
    for (const p of meeting.participants) {
      if (p.isHandRaised) {
        p.isHandRaised = false;
        p.handRaisedAt = undefined;
        await db.updateParticipantState(meeting.id, p.id, {
          isHandRaised: false,
          handRaisedAt: null
        });
      }
    }
    notifySubscribers(meeting.id, 'participants_updated', meeting.participants);
    notifySubscribers(meeting.id, 'host_action', { action: 'lower_all_hands' });
    return res.json({ success: true, meeting: sanitizeMeetingForClient(meeting, { isHost: true, isParticipantOrHost: true }) });
  }

  if (action === 'end_meeting_all') {
    await finalizeEndedMeeting(meeting, 'host_ended', [paramStr(req.params.id)]);
    return res.json({ success: true });
  }

  res.status(400).json({ error: 'Unsupported host action' });
});

// Delete meeting (Host authorization required)
app.delete('/api/meetings/:id', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  const meetingId = meeting.id;
  notifySubscribers(meetingId, 'meeting_ended', { meetingId, reason: 'deleted' });
  for (const f of meeting.files || []) {
    if (f?.storageKey) {
      await deletePrivateObject(f.storageKey).catch(() => {});
    }
  }
  await db.deleteMeeting(meetingId);
  auditLog('meeting.deleted', { actorId: authCheck.authUser.id, ip: getClientIp(req) }, { meetingId });
  evictMeetingFromCache(meeting, [req.params.id]);
  closeMeetingSockets([meetingId, req.params.id, meeting.code || ''], 'Meeting deleted by host');
  res.json({ success: true });
});

// Meeting Settings (Requires authenticated membership; update requires Host authorization)
app.get('/api/meetings/:id/settings', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  res.json(sanitizeMeetingSettings(authCheck.meeting.settings));
});

app.put('/api/meetings/:id/settings', async (req, res) => {
  const authCheck = await verifyHostPermission(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }

  const baseDefaults: MeetingSettings = JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
  const currentSettings: any = sanitizeMeetingSettings(meeting.settings);

  const rawBody = req.body;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return res.status(400).json({ error: 'Settings payload must be a JSON object' });
  }

  const allowedSections = new Set(Object.keys(baseDefaults));
  for (const key of Object.keys(rawBody)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (!allowedSections.has(key)) continue;

    const sectionPatch = (rawBody as Record<string, unknown>)[key];
    if (typeof sectionPatch !== 'object' || sectionPatch === null || Array.isArray(sectionPatch)) continue;

    const allowedFields = new Set(Object.keys((baseDefaults as any)[key]));
    const nextSection = { ...(currentSettings[key] || {}) };
    for (const fieldKey of Object.keys(sectionPatch)) {
      if (fieldKey === '__proto__' || fieldKey === 'constructor' || fieldKey === 'prototype') continue;
      if (!allowedFields.has(fieldKey)) continue;
      nextSection[fieldKey] = (sectionPatch as Record<string, unknown>)[fieldKey];
    }
    currentSettings[key] = nextSection;
  }

  // Synchronize mirrored waiting-room & lock flags across sections
  const incomingAccess = (rawBody as any).access;
  const incomingSecurity = (rawBody as any).security;
  const waitingRoomUpdate =
    typeof incomingAccess?.waitingRoom === 'boolean'
      ? incomingAccess.waitingRoom
      : typeof incomingAccess?.requireApproval === 'boolean'
        ? incomingAccess.requireApproval
        : typeof incomingSecurity?.waitingRoom === 'boolean'
          ? incomingSecurity.waitingRoom
          : undefined;
  if (typeof waitingRoomUpdate === 'boolean') {
    meeting.access = waitingRoomUpdate ? 'approved' : 'anyone_link';
    currentSettings.access.waitingRoom = waitingRoomUpdate;
    currentSettings.access.requireApproval = waitingRoomUpdate;
    currentSettings.security.waitingRoom = waitingRoomUpdate;
  }

  const lockedUpdate =
    typeof incomingAccess?.locked === 'boolean'
      ? incomingAccess.locked
      : typeof incomingSecurity?.meetingLock === 'boolean'
        ? incomingSecurity.meetingLock
        : undefined;
  if (typeof lockedUpdate === 'boolean') {
    currentSettings.access.locked = lockedUpdate;
    currentSettings.security.meetingLock = lockedUpdate;
  }

  meeting.settings = currentSettings as MeetingSettings;
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'settings_updated', meeting.settings);
  res.json(meeting.settings);
});

// Chat messages (requires authenticated membership)
app.get(['/api/meetings/:id/messages', '/api/meetings/:id/chat'], async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  res.json(authCheck.meeting.messages || []);
});

app.post(['/api/meetings/:id/messages', '/api/meetings/:id/chat'], async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant, isHost, isModerator } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(403).json({ error: 'Cannot send messages after the meeting has ended' });
  }

  const chatSettings = meeting.settings?.chat || DEFAULT_MEETING_SETTINGS.chat;
  const sendChatPerm = meeting.settings?.participants?.sendChat || DEFAULT_MEETING_SETTINGS.participants.sendChat;
  if (!isHost && (chatSettings.chatEnabled === false || sendChatPerm === 'disabled')) {
    return res.status(403).json({ error: 'Chat is disabled by the host' });
  }
  if (!isModerator && (chatSettings.whoCanSend === 'host_moderator' || sendChatPerm === 'host_only')) {
    return res.status(403).json({ error: 'Only hosts and moderators can send chat messages' });
  }
  if (meeting.settings?.stage?.audienceMode && participant?.role === 'audience' && !meeting.settings.stage.audienceChat && !isModerator) {
    return res.status(403).json({ error: 'Audience chat is disabled for this meeting' });
  }

  const { text } = req.body || {};
  const cleanText = typeof text === 'string' ? text.trim() : '';
  if (!cleanText) return res.status(400).json({ error: 'Message text required' });

  // Sender identity is derived from the authenticated session (in-meeting display
  // name is used when available); client-supplied sender fields are not trusted.
  const msg: ChatMessage = {
    id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    senderId: authUser.id,
    senderName: participant?.name || authUser.name || 'User',
    text: cleanText.slice(0, 4000),
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  if (!meeting.messages) meeting.messages = [];
  meeting.messages.push(msg);
  meeting.messages = sanitizeMessages(meeting.messages);

  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'new_message', msg);
  res.status(201).json(msg);
});

// Agenda
app.post('/api/meetings/:id/agenda', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const { title, durationMinutes = 15, presenter = participant?.name || authUser?.name || 'Team' } = req.body || {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle) return res.status(400).json({ error: 'Agenda item title is required' });

  const item: AgendaItem = {
    id: `ag_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    title: cleanTitle.slice(0, 200),
    durationMinutes: Math.min(Math.max(Number(durationMinutes) || 15, 1), 480),
    presenter: typeof presenter === 'string' && presenter.trim() ? presenter.trim().slice(0, 100) : (participant?.name || authUser?.name || 'Team'),
    completed: false
  };
  meeting.agenda.push(item);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'agenda_updated', meeting.agenda);
  res.status(201).json(item);
});

app.put('/api/meetings/:id/agenda/:itemId', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const item = meeting.agenda.find(a => a.id === req.params.itemId);
  if (!item) return res.status(404).json({ error: 'Agenda item not found' });

  const { title, durationMinutes, presenter, completed, notes } = req.body || {};
  if (typeof title === 'string' && title.trim()) item.title = title.trim().slice(0, 200);
  if (durationMinutes !== undefined && !Number.isNaN(Number(durationMinutes))) {
    item.durationMinutes = Math.min(Math.max(Number(durationMinutes) || 15, 1), 480);
  }
  if (typeof presenter === 'string') item.presenter = presenter.trim().slice(0, 100);
  if (typeof completed === 'boolean') item.completed = completed;
  if (typeof notes === 'string') item.notes = notes.slice(0, 2000);

  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'agenda_updated', meeting.agenda);
  res.json(item);
});

// Decisions
app.post('/api/meetings/:id/decisions', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const { topic, decision } = req.body || {};
  const cleanDecision = typeof decision === 'string' ? decision.trim() : '';
  if (!cleanDecision) return res.status(400).json({ error: 'Decision text is required' });

  const item: DecisionItem = {
    id: `dec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    topic: typeof topic === 'string' && topic.trim() ? topic.trim().slice(0, 160) : 'Decision',
    decision: cleanDecision.slice(0, 1000),
    madeBy: participant?.name || authUser?.name || 'Team',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  meeting.decisions.push(item);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'decisions_updated', meeting.decisions);
  res.status(201).json(item);
});

// Actions
app.post('/api/meetings/:id/actions', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const { task, assignee = participant?.name || authUser?.name || 'Assignee', dueDate = 'Next Week' } = req.body || {};
  const cleanTask = typeof task === 'string' ? task.trim() : '';
  if (!cleanTask) return res.status(400).json({ error: 'Action task is required' });

  const item: ActionItem = {
    id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    task: cleanTask.slice(0, 300),
    assignee: typeof assignee === 'string' && assignee.trim() ? assignee.trim().slice(0, 100) : (participant?.name || authUser?.name || 'Assignee'),
    dueDate: typeof dueDate === 'string' && dueDate.trim() ? dueDate.trim().slice(0, 64) : 'Next Week',
    completed: false
  };
  meeting.actions.push(item);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'actions_updated', meeting.actions);
  res.status(201).json(item);
});

app.put('/api/meetings/:id/actions/:actionId', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const item = meeting.actions.find(a => a.id === req.params.actionId);
  if (!item) return res.status(404).json({ error: 'Action item not found' });

  const { task, assignee, dueDate, completed } = req.body || {};
  if (typeof task === 'string' && task.trim()) item.task = task.trim().slice(0, 300);
  if (typeof assignee === 'string') item.assignee = assignee.trim().slice(0, 100);
  if (typeof dueDate === 'string') item.dueDate = dueDate.trim().slice(0, 64);
  if (typeof completed === 'boolean') item.completed = completed;

  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'actions_updated', meeting.actions);
  res.json(item);
});

// Polls
app.post('/api/meetings/:id/polls', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  if (!authCheck.isModerator) {
    return res.status(403).json({ error: 'Host or moderator privileges required' });
  }
  const { meeting, authUser, participant, isHost } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  if (!isHost && meeting.settings?.polls?.enablePolls === false) {
    return res.status(403).json({ error: 'Polls are disabled for this meeting' });
  }
  const { question, options } = req.body || {};
  const cleanQuestion = typeof question === 'string' ? question.trim() : '';
  if (!cleanQuestion) {
    return res.status(400).json({ error: 'Poll question is required' });
  }
  const cleanOptions = Array.isArray(options)
    ? options
        .filter((o): o is string => typeof o === 'string')
        .map(o => o.trim())
        .filter(Boolean)
        .slice(0, 10)
    : [];
  if (cleanOptions.length < 2) {
    return res.status(400).json({ error: 'At least 2 non-empty poll options are required' });
  }

  const now = Date.now();
  const pollSuffix = crypto.randomBytes(3).toString('hex');
  const poll: PollItem = {
    id: `poll_${now}_${pollSuffix}`,
    question: cleanQuestion.slice(0, 300),
    options: cleanOptions.map((opt, i) => ({
      id: `opt_${i}_${now}_${pollSuffix}`,
      text: opt.slice(0, 160),
      votes: 0
    })),
    createdBy: participant?.name || authUser?.name || 'Host',
    votedUserIds: [],
    active: true
  };
  meeting.polls.unshift(poll);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'polls_updated', sanitizePollsForBroadcast(meeting.polls));
  res.status(201).json(sanitizePollForClient(poll, authUser.id));
});

app.post('/api/meetings/:id/polls/:pollId/vote', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, isHost } = authCheck;
  if (meeting.status === 'ended') return res.status(410).json({ error: 'This meeting has ended' });
  if (!isHost && (meeting.settings?.polls?.enablePolls === false || meeting.settings?.participants?.answerPolls === 'disabled')) {
    return res.status(403).json({ error: 'Poll voting is disabled for this meeting' });
  }
  if (!isHost && meeting.settings?.participants?.answerPolls === 'host_only') {
    return res.status(403).json({ error: 'Only the host can vote in polls' });
  }
  const { optionId } = req.body || {};
  const voterId = authUser.id;
  const poll = meeting.polls.find(p => p.id === req.params.pollId);
  if (!poll) return res.status(404).json({ error: 'Poll not found' });
  if (poll.status === 'closed' || poll.active === false) return res.status(400).json({ error: 'Poll is closed' });

  if (poll.votedUserIds.some(id => normalizeIdMatch(id, voterId))) {
    return res.status(400).json({ error: 'You have already voted in this poll' });
  }

  const opt = poll.options.find(o => o.id === optionId);
  if (!opt) {
    return res.status(400).json({ error: 'Valid poll optionId is required' });
  }
  opt.votes += 1;
  poll.votedUserIds.push(voterId);
  poll.votesByUserId = poll.votesByUserId || {};
  poll.votesByUserId[voterId] = opt.id;
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'polls_updated', sanitizePollsForBroadcast(meeting.polls));
  res.json(sanitizePollForClient(poll, voterId));
});

app.post('/api/meetings/:id/polls/:pollId/close', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  if (!authCheck.isModerator) {
    return res.status(403).json({ error: 'Forbidden: Moderator or host privileges required to close polls' });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const poll = meeting.polls.find(p => p.id === req.params.pollId);
  if (!poll) return res.status(404).json({ error: 'Poll not found' });
  poll.status = 'closed';
  poll.active = false;
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'polls_updated', sanitizePollsForBroadcast(meeting.polls));
  res.json(sanitizePollForClient(poll, authCheck.authUser.id));
});

app.delete('/api/meetings/:id/polls/:pollId', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  if (!authCheck.isModerator) {
    return res.status(403).json({ error: 'Forbidden: Moderator or host privileges required to delete polls' });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  meeting.polls = meeting.polls.filter(p => p.id !== req.params.pollId);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'polls_updated', sanitizePollsForBroadcast(meeting.polls));
  res.json({ success: true });
});

// Q&A
app.post('/api/meetings/:id/qa', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant, isHost, isModerator } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const qaSettings = meeting.settings?.qa || DEFAULT_MEETING_SETTINGS.qa;
  const askPerm = meeting.settings?.participants?.askQuestions || DEFAULT_MEETING_SETTINGS.participants.askQuestions;
  if (!isHost && (qaSettings.enableQA === false || askPerm === 'disabled')) {
    return res.status(403).json({ error: 'Q&A is disabled for this meeting' });
  }
  if (!isModerator && qaSettings.whoCanAsk === 'moderators') {
    return res.status(403).json({ error: 'Only hosts and moderators can submit questions' });
  }
  if (!isHost && askPerm === 'host_only') {
    return res.status(403).json({ error: 'Only the host can submit questions' });
  }
  if (meeting.settings?.stage?.audienceMode && participant?.role === 'audience' && !meeting.settings.stage.audienceQA && !isModerator) {
    return res.status(403).json({ error: 'Audience Q&A is disabled for this meeting' });
  }

  const { question } = req.body || {};
  const cleanQuestion = typeof question === 'string' ? question.trim() : '';
  if (!cleanQuestion) return res.status(400).json({ error: 'Question text is required' });

  const qaItem: QAItem = {
    id: `qa_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    question: cleanQuestion.slice(0, 500),
    askedBy: participant?.name || authUser?.name || 'Participant',
    upvotes: 1,
    upvotedUserIds: [authUser.id],
    answered: false,
    timestamp: 'Just now'
  };
  meeting.qa.unshift(qaItem);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'qa_updated', sanitizeQaForBroadcast(meeting.qa));
  res.status(201).json(sanitizeQaForClient(qaItem, authUser.id));
});

app.post('/api/meetings/:id/qa/:qaId/upvote', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, isHost } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const qaSettings = meeting.settings?.qa || DEFAULT_MEETING_SETTINGS.qa;
  if (!isHost && (qaSettings.enableQA === false || qaSettings.allowUpvotes === false)) {
    return res.status(403).json({ error: 'Question upvoting is disabled for this meeting' });
  }
  const voterId = authUser.id;
  const item = meeting.qa.find(q => q.id === req.params.qaId);
  if (!item) return res.status(404).json({ error: 'Question not found' });

  if (item.upvotedUserIds.some(id => normalizeIdMatch(id, voterId))) {
    item.upvotedUserIds = item.upvotedUserIds.filter(id => !normalizeIdMatch(id, voterId));
    item.upvotes = Math.max(0, item.upvotes - 1);
  } else {
    item.upvotedUserIds.push(voterId);
    item.upvotes += 1;
  }
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'qa_updated', sanitizeQaForBroadcast(meeting.qa));
  res.json(sanitizeQaForClient(item, voterId));
});

app.post('/api/meetings/:id/qa/:qaId/answer', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, isHost, isModerator } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const qaSettings = meeting.settings?.qa || DEFAULT_MEETING_SETTINGS.qa;
  if (!isHost && qaSettings.enableQA === false) {
    return res.status(403).json({ error: 'Q&A is disabled for this meeting' });
  }
  if (!isModerator && qaSettings.whoCanAnswer === 'moderators') {
    return res.status(403).json({ error: 'Only hosts and moderators can answer questions' });
  }
  const item = meeting.qa.find(q => q.id === req.params.qaId);
  if (!item) return res.status(404).json({ error: 'Question not found' });

  const { answer } = req.body || {};
  item.answered = true;
  if (typeof answer === 'string' && answer.trim()) item.answer = answer.trim().slice(0, 1000);
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'qa_updated', sanitizeQaForBroadcast(meeting.qa));
  res.json(sanitizeQaForClient(item, authCheck.authUser.id));
});

// Reactions
app.post('/api/meetings/:id/reactions', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant, isHost, isModerator } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const reactionSettings = meeting.settings?.reactions || DEFAULT_MEETING_SETTINGS.reactions;
  const reactPerm = meeting.settings?.participants?.sendReactions || DEFAULT_MEETING_SETTINGS.participants.sendReactions;
  if (!isHost && (reactionSettings.enableReactions === false || reactPerm === 'disabled')) {
    return res.status(403).json({ error: 'Reactions are disabled for this meeting' });
  }
  if (!isHost && reactPerm === 'host_only') {
    return res.status(403).json({ error: 'Only the host can send reactions' });
  }
  if (meeting.settings?.stage?.audienceMode && participant?.role === 'audience' && !meeting.settings.stage.audienceReactions && !isModerator) {
    return res.status(403).json({ error: 'Audience reactions are disabled for this meeting' });
  }

  const { emoji } = req.body || {};
  const cleanEmoji = typeof emoji === 'string' && emoji.trim() ? emoji.trim().slice(0, 16) : '👍';
  notifySubscribers(meeting.id, 'reaction', {
    emoji: cleanEmoji,
    sender: participant?.name || authUser?.name || 'Participant',
    senderId: authUser.id,
    timestamp: Date.now()
  });
  res.json({ success: true });
});

// Notes (strictly requires authenticated meeting membership and editing permissions)
app.get('/api/meetings/:id/notes', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  res.json({ notes: authCheck.meeting.notes || '' });
});

const saveNotesHandler: express.RequestHandler = async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, paramStr(req.params.id));
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }
  const { meeting, participant, isHost, isModerator } = authCheck;
  if (meeting.status === 'ended') {
    res.status(403).json({ error: 'Cannot edit notes after the meeting has ended' });
    return;
  }

  if (meeting.settings?.stage?.audienceMode && participant?.role === 'audience' && !isModerator) {
    res.status(403).json({ error: 'Forbidden: Audience members cannot edit meeting notes' });
    return;
  }
  const notesSettings = meeting.settings?.notes || DEFAULT_MEETING_SETTINGS.notes;
  if (!isHost && notesSettings.notesEnabled === false) {
    res.status(403).json({ error: 'Shared notes are disabled for this meeting' });
    return;
  }
  const notesWhoCanEdit = notesSettings.whoCanEdit;
  if (notesWhoCanEdit === 'host_only' && !isHost) {
    res.status(403).json({ error: 'Forbidden: Only the host can edit meeting notes' });
    return;
  }
  if (notesWhoCanEdit === 'host_moderator' && !isModerator) {
    res.status(403).json({ error: 'Forbidden: Only hosts or moderators can edit meeting notes' });
    return;
  }

  const { notes } = req.body || {};
  if (typeof notes !== 'string') {
    res.status(400).json({ error: 'Notes content must be a string' });
    return;
  }
  if (notes.length > 200_000) {
    res.status(413).json({ error: 'Notes exceed the maximum length of 200,000 characters' });
    return;
  }

  meeting.notes = notes;
  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'notes_updated', { notes: meeting.notes });
  res.json({ success: true, notes: meeting.notes });
};

const collaborativeNotesJsonParser = express.json({ limit: '2mb' });
app.post('/api/meetings/:id/notes', collaborativeNotesJsonParser, saveNotesHandler);
app.put('/api/meetings/:id/notes', collaborativeNotesJsonParser, saveNotesHandler);

// File sharing routes live in ./server/routes/files.ts
registerFileRoutes(app, {
  verifyMeetingParticipant,
  notifySubscribers,
  normalizeIdMatch,
  fileUploadLimiter,
  maxUploadBytes: MAX_UPLOAD_BYTES
});

// Whiteboard (requires authenticated meeting membership)
app.get('/api/meetings/:id/whiteboard', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  res.json({
    whiteboardData: authCheck.meeting.whiteboardData || null,
    stickyNotes: authCheck.meeting.stickyNotes || []
  });
});

app.post('/api/meetings/:id/whiteboard', express.json({ limit: '5mb' }), async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting, authUser, participant, isHost, isModerator } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const wbSettings = meeting.settings?.whiteboard || DEFAULT_MEETING_SETTINGS.whiteboard;
  const wbPerm = meeting.settings?.participants?.useWhiteboard || DEFAULT_MEETING_SETTINGS.participants.useWhiteboard;
  if (!isHost && (wbSettings.enableWhiteboard === false || wbPerm === 'disabled')) {
    return res.status(403).json({ error: 'Whiteboard editing is disabled for this meeting' });
  }
  if (!isHost && authUser.isGuest && wbSettings.allowGuests === false) {
    return res.status(403).json({ error: 'Guests are not permitted to edit the whiteboard' });
  }
  if (!isModerator && wbSettings.whoCanEdit === 'host_moderator') {
    return res.status(403).json({ error: 'Only hosts and moderators can edit the whiteboard' });
  }
  if (!isHost && wbPerm === 'host_only') {
    return res.status(403).json({ error: 'Only the host can edit the whiteboard' });
  }
  if (meeting.settings?.stage?.audienceMode && participant?.role === 'audience' && !isModerator) {
    return res.status(403).json({ error: 'Audience members cannot edit the whiteboard' });
  }

  const { whiteboardData, stickyNotes } = req.body || {};

  if (whiteboardData !== undefined) {
    if (typeof whiteboardData === 'string' && whiteboardData.length > 1_500_000) {
      return res.status(413).json({ error: 'Whiteboard payload exceeds maximum allowed size' });
    }
    meeting.whiteboardData = typeof whiteboardData === 'string' || whiteboardData === null ? whiteboardData : '';
  }
  if (stickyNotes !== undefined && Array.isArray(stickyNotes)) {
    const cleanNotes = stickyNotes
      .filter((n: any) => n && typeof n === 'object' && !Array.isArray(n))
      .slice(0, 100);
    if (Buffer.byteLength(JSON.stringify(cleanNotes), 'utf8') > 200_000) {
      return res.status(413).json({ error: 'Sticky notes payload exceeds maximum allowed size' });
    }
    meeting.stickyNotes = cleanNotes;
  }

  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'whiteboard_updated', {
    whiteboardData: meeting.whiteboardData,
    stickyNotes: meeting.stickyNotes,
    updatedBy: authUser?.name || 'Participant'
  });
  res.json({ success: true });
});

// Breakout Rooms (requires authenticated meeting membership)
app.get('/api/meetings/:id/breakouts', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  const { meeting } = authCheck;
  res.json({
    count: meeting.breakoutsCount || (meeting.breakouts?.length || 2),
    timer: meeting.breakoutsTimer || 15,
    active: meeting.breakoutsActive || false,
    rooms: meeting.breakouts || []
  });
});

app.post('/api/meetings/:id/breakouts', async (req, res) => {
  const authCheck = await verifyMeetingParticipant(req, req.params.id);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }
  if (!authCheck.isModerator) {
    return res.status(403).json({ error: 'Forbidden: Host or moderator privileges required' });
  }
  const { meeting } = authCheck;
  if (meeting.status === 'ended') {
    return res.status(410).json({ error: 'This meeting has ended' });
  }
  const { count = 2, timer, durationMinutes, active = false, rooms } = req.body || {};
  const cleanCount = Math.min(Math.max(Math.floor(Number(count) || 2), 1), 20);
  const rawTimer = timer !== undefined ? timer : durationMinutes;
  const cleanTimer = Math.min(Math.max(Math.floor(Number(rawTimer) || 15), 1), 180);
  const cleanActive = Boolean(active);

  const normalizedRooms = Array.isArray(rooms) && rooms.length > 0
    ? rooms.map((r: any, idx: number) => ({
        id: typeof r?.id === 'string' && r.id.trim() ? r.id.trim() : `br_${meeting.id}_${idx + 1}`,
        name: typeof r?.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : `Room ${idx + 1}`,
        roomIndex: Number(r?.roomIndex) || idx + 1,
        status: cleanActive ? 'active' : 'draft'
      }))
    : Array.from({ length: cleanCount }, (_, idx) => ({
        id: `br_${meeting.id}_${idx + 1}`,
        name: `Room ${idx + 1}`,
        roomIndex: idx + 1,
        status: cleanActive ? 'active' : 'draft'
      }));

  meeting.breakoutsCount = cleanCount;
  meeting.breakoutsTimer = cleanTimer;
  meeting.breakoutsActive = cleanActive;
  meeting.breakouts = normalizedRooms;

  await db.saveMeeting(meeting);
  notifySubscribers(meeting.id, 'breakouts_updated', {
    count: meeting.breakoutsCount,
    timer: meeting.breakoutsTimer,
    active: meeting.breakoutsActive,
    rooms: meeting.breakouts
  });
  res.json({
    success: true,
    active: meeting.breakoutsActive,
    count: meeting.breakoutsCount,
    timer: meeting.breakoutsTimer,
    rooms: meeting.breakouts
  });
});

// Public ideas/changelog routes live in ./server/routes/community.ts
registerCommunityRoutes(app, {
  getAuthenticatedUser,
  ideasCreateLimiter
});

let isMeetingCleanupRunning = false;

async function runMeetingCleanupSweep(): Promise<{ endedIds: string[]; purgedIds: string[] }> {
  if (isMeetingCleanupRunning) {
    return { endedIds: [], purgedIds: [] };
  }
  isMeetingCleanupRunning = true;
  try {
    prunePendingSignals();

    const activeWsMeetingIds: string[] = [];
    for (const mId of Object.keys(wsClients)) {
      if (hasAnyActiveSocketInMeeting(mId)) {
        activeWsMeetingIds.push(mId);
        touchMeetingActivity(mId, activeMeetings[mId]);
      } else if (wsClients[mId]?.size === 0) {
        delete wsClients[mId];
      }
    }

    if (activeWsMeetingIds.length > 0) {
      await db.touchMeetingsActivity(activeWsMeetingIds);
    }

    const activeWsSet = new Set(activeWsMeetingIds);
    const now = Date.now();
    const seenCachedIds = new Set<string>();
    const cacheEndedIds: string[] = [];

    for (const m of Object.values(activeMeetings)) {
      if (!m || !m.id || seenCachedIds.has(m.id)) continue;
      seenCachedIds.add(m.id);

      if (m.status === 'ended') {
        evictMeetingFromCache(m);
        continue;
      }

      if (activeWsSet.has(m.id)) continue;

      const refTs =
        meetingLastActivity.get(m.id) ??
        (m.lastActivityAt ? new Date(m.lastActivityAt).getTime() : undefined) ??
        (m.started_at ? new Date(m.started_at).getTime() : undefined) ??
        (m.createdAt ? new Date(m.createdAt).getTime() : now);
      const lastActMs = Number.isNaN(refTs) ? now : refTs;
      const idleMs = now - lastActMs;

      const isEmptyIdle = (m.participants?.length || 0) === 0 && idleMs >= EMPTY_MEETING_IDLE_TIMEOUT_MS;
      const isStaleIdle = idleMs >= MEETING_IDLE_TIMEOUT_MS;

      if (isEmptyIdle || isStaleIdle) {
        const clampedEndMs = Math.max(
          m.createdAt ? new Date(m.createdAt).getTime() : lastActMs,
          Math.min(now, lastActMs)
        );
        closeAllOpenAttendanceRecords(m, clampedEndMs);
        m.participants = [];
        m.status = 'ended';
        m.ended_at = new Date(clampedEndMs).toISOString();
        m.lastActivityAt = m.ended_at;
        await db.saveMeeting(m);
        evictMeetingFromCache(m);
        closeMeetingSockets([m.id, m.code || ''], 'Meeting ended due to inactivity');
        cacheEndedIds.push(m.id);
      }
    }

    const { endedIds: dbEndedIds, purgedIds } = await db.cleanupMeetings({
      activeWsMeetingIds,
      staleLiveIdleMs: MEETING_IDLE_TIMEOUT_MS,
      emptyLiveIdleMs: EMPTY_MEETING_IDLE_TIMEOUT_MS,
      endedRetentionMs: ENDED_MEETING_RETENTION_MS
    });

    const allEndedIds = Array.from(new Set([...cacheEndedIds, ...dbEndedIds]));
    for (const id of [...allEndedIds, ...purgedIds]) {
      evictMeetingFromCache(id);
      closeMeetingSockets([id], 'Meeting ended due to inactivity');
    }

    if (allEndedIds.length > 0 || purgedIds.length > 0) {
      console.log(
        `[Background Task] Auto meeting cleanup completed: ended=${allEndedIds.length}, purged=${purgedIds.length}`
      );
    }

    return { endedIds: allEndedIds, purgedIds };
  } catch (err) {
    console.error('[Background Task] Meeting cleanup error:', err);
    return { endedIds: [], purgedIds: [] };
  } finally {
    isMeetingCleanupRunning = false;
  }
}

async function startServer(options?: { port?: number; skipVite?: boolean }) {
  // Ensure authoritative database schema is ready before serving traffic
  await db.init();

  // Background Task: Auto meeting cleanup (graceful initial delay so reconnecting tabs keep sessions across restarts)
  const initialMeetingCleanupTimer = setTimeout(() => {
    void runMeetingCleanupSweep();
  }, 30 * 1000);
  initialMeetingCleanupTimer.unref?.();

  const meetingCleanupInterval = setInterval(() => {
    void runMeetingCleanupSweep();
  }, MEETING_CLEANUP_INTERVAL_MS);
  meetingCleanupInterval.unref?.();

  // Background Task: Periodic 72-hour guest cleanup (runs every 15 minutes)
  const guestCleanupInterval = setInterval(async () => {
    try {
      const activeGuestIds = new Set<string>();

      // 1. Collect active connected WebSocket guests if wss is available
      if (typeof wss !== 'undefined' && wss && wss.clients) {
        wss.clients.forEach((ws: any) => {
          if (ws.userId && (ws.userId.startsWith('guest_') || ws.userId.startsWith('usr_'))) {
            activeGuestIds.add(ws.userId);
          }
        });
      }

      // 2. Collect participants in live active meetings
      if (typeof activeMeetings !== 'undefined' && activeMeetings) {
        const allActive = Object.values(activeMeetings).filter((m: any) => m && m.status === 'live');
        for (const m of allActive) {
          if (Array.isArray(m.participants)) {
            for (const p of m.participants) {
              if (p && p.id && p.id.startsWith('guest_')) {
                activeGuestIds.add(p.id);
              }
            }
          }
        }
      }

      await db.cleanupExpiredGuests(Array.from(activeGuestIds));
      await db.cleanupExpiredSessions();
      pruneAuditLogs();
    } catch (err) {
      console.error('[Background Task] Guest/session cleanup error:', err);
    }
  }, 15 * 60 * 1000);
  guestCleanupInterval.unref?.();

  const publicDir = path.join(process.cwd(), 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir, {
      dotfiles: 'deny',
      maxAge: '1d',
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store');
        }
      }
    }));
  }
  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const p = path.join(process.cwd(), 'public', 'robots.txt');
    if (fs.existsSync(p)) return res.sendFile(p);
    res.send("User-agent: *\nAllow: /\n\nSitemap: https://orea.xps-global.site/sitemap.xml");
  });
  app.get('/sitemap.xml', (_req, res) => {
    res.type('application/xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const p = path.join(process.cwd(), 'public', 'sitemap.xml');
    if (fs.existsSync(p)) return res.sendFile(p);
    res.status(404).send('Not found');
  });
  app.get('/llms.txt', (_req, res) => {
    res.type('text/plain');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const p = path.join(process.cwd(), 'public', 'llms.txt');
    if (fs.existsSync(p)) return res.sendFile(p);
    res.status(404).send('Not found');
  });

  app.all('/api/{*splat}', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (process.env.NODE_ENV !== 'production' && !options?.skipVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(process.cwd(), 'config/vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (process.env.NODE_ENV === 'production') {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, {
      dotfiles: 'deny',
      maxAge: '1y',
      immutable: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store');
        } else if (filePath.endsWith('.txt') || filePath.endsWith('.xml') || filePath.endsWith('.json')) {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      }
    }));
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global error handler for API/Express routes
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    console.error('[Server] Unhandled route error:', err);
    const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
    res.status(status).json({ error: status < 500 && err?.message ? err.message : 'Internal server error' });
  });

  const listenPort = options?.port !== undefined ? options.port : PORT;
  const protocol = tlsCertPath ? 'https' : 'http';
  await new Promise<void>((resolve) => {
    httpServer.listen(listenPort, '0.0.0.0', () => {
      console.log(`Orea Meet server listening on all interfaces at ${protocol}://localhost:${listenPort}`);
      resolve();
    });
  });
  return httpServer;
}

process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled promise rejection:', reason);
});

export { app, httpServer, startServer };

if (!process.env.VITEST) {
  startServer().catch((err) => {
    console.error('[Server] Startup failed; refusing to serve without a ready database:', err);
    process.exit(1);
  });
}
