import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { getClientIp } from './rate-limit.js';

export interface AuditLogEntry {
  ts: string;
  event: string;
  actorId?: string;
  ip?: string;
  [key: string]: unknown;
}

export interface AuditPolicy {
  retentionDays: number;
  maxBufferedEntries: number;
  durableStorageEnabled: boolean;
  durableStoragePath: string | null;
  stdoutEnabled: boolean;
  externalLogNote: string;
  accessControl: string;
  excludedData: string[];
}

const DEFAULT_RETENTION_DAYS = 30;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;
const MAX_BUFFERED_ENTRIES = 5000;

function parseRetentionDays(): number {
  const raw = Number(process.env.AUDIT_LOG_RETENTION_DAYS);
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_RETENTION_DAYS;
  }
  return Math.max(MIN_RETENTION_DAYS, Math.min(MAX_RETENTION_DAYS, Math.floor(raw)));
}

function resolveDefaultAuditFilePath(): string | null {
  const explicit = (process.env.AUDIT_LOG_FILE || '').trim();
  if (explicit) {
    const lower = explicit.toLowerCase();
    if (lower === 'off' || lower === 'false' || lower === 'none' || lower === '0') {
      return null;
    }
    return path.resolve(explicit);
  }
  if (process.env.VITEST) return null;
  if (process.env.NODE_ENV === 'production') {
    return path.join(process.cwd(), 'data', 'audit.log');
  }
  return null;
}

const auditBuffer: AuditLogEntry[] = [];
let auditFilePath: string | null = resolveDefaultAuditFilePath();
let auditFileLoaded = false;

function ensureParentDir(filePath: string) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function persistAuditBufferAtomically(filePath: string) {
  try {
    ensureParentDir(filePath);
    const tmpPath = `${filePath}.tmp`;
    const body = auditBuffer.map((e) => JSON.stringify(e)).join('\n') + (auditBuffer.length > 0 ? '\n' : '');
    fs.writeFileSync(tmpPath, body, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn('[AUDIT] Failed to compact durable audit log:', err);
  }
}

function appendAuditEntryToFile(filePath: string, entry: AuditLogEntry) {
  try {
    ensureParentDir(filePath);
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod failures on filesystems that do not support POSIX modes
    }
  } catch (err) {
    console.warn('[AUDIT] Failed to append durable audit log entry:', err);
  }
}

function loadAuditBufferFromFile() {
  if (auditFileLoaded) return;
  auditFileLoaded = true;
  if (!auditFilePath || !fs.existsSync(auditFilePath)) return;
  try {
    const raw = fs.readFileSync(auditFilePath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const cutoffMs = Date.now() - getAuditRetentionDays() * 24 * 60 * 60 * 1000;
    let expiredOnLoad = false;
    auditBuffer.length = 0;
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as AuditLogEntry;
        if (!parsed || typeof parsed.ts !== 'string' || typeof parsed.event !== 'string') continue;
        const tsMs = Date.parse(parsed.ts);
        if (Number.isNaN(tsMs) || tsMs < cutoffMs) {
          expiredOnLoad = true;
          continue;
        }
        auditBuffer.push(parsed);
      } catch {
        expiredOnLoad = true;
      }
    }
    while (auditBuffer.length > MAX_BUFFERED_ENTRIES) {
      auditBuffer.shift();
      expiredOnLoad = true;
    }
    if (expiredOnLoad) {
      persistAuditBufferAtomically(auditFilePath);
    }
  } catch (err) {
    console.warn('[AUDIT] Failed to load durable audit log on startup:', err);
  }
}

/**
 * Configures or resets durable JSONL audit-log persistence (owner-only 0600 permissions).
 * Primarily useful for tests or explicit runtime initialization.
 */
export function configureAuditLogFile(filePath: string | null, options?: { clearBuffer?: boolean }) {
  auditFilePath = filePath ? path.resolve(filePath) : null;
  auditFileLoaded = false;
  if (options?.clearBuffer) {
    auditBuffer.length = 0;
  }
  loadAuditBufferFromFile();
}

export function getAuditRetentionDays(): number {
  return parseRetentionDays();
}

export function isAuditStdoutEnabled(): boolean {
  if (process.env.VITEST) return false;
  const val = (process.env.AUDIT_LOG_STDOUT || '').trim().toLowerCase();
  return val === 'true' || val === '1' || val === 'on';
}

export function getAuditPolicy(): AuditPolicy {
  loadAuditBufferFromFile();
  const retentionDays = getAuditRetentionDays();
  const stdoutEnabled = isAuditStdoutEnabled();
  const durableStorageEnabled = Boolean(auditFilePath);
  return {
    retentionDays,
    maxBufferedEntries: MAX_BUFFERED_ENTRIES,
    durableStorageEnabled,
    durableStoragePath: durableStorageEnabled ? 'configured (owner-only 0600)' : null,
    stdoutEnabled,
    externalLogNote: stdoutEnabled
      ? `Stdout audit mirroring is enabled. Configure external log-shipper/host rotation to delete logs after ${retentionDays} days.`
      : 'Stdout audit mirroring is disabled; entries exist only inside the pruned audit buffer' +
        (durableStorageEnabled ? ' and the compacted 0600 audit log file.' : '.'),
    accessControl: 'Restricted to deployment infrastructure operators',
    excludedData: [
      'passwords',
      'meeting passcodes',
      'session tokens',
      'OAuth secrets',
      'chat messages',
      'shared notes',
      'uploaded files',
      'audio/video media'
    ]
  };
}

export function pruneAuditLogs(nowMs = Date.now()): number {
  loadAuditBufferFromFile();
  const cutoffMs = nowMs - getAuditRetentionDays() * 24 * 60 * 60 * 1000;
  let removed = 0;
  while (auditBuffer.length > 0) {
    const oldestMs = Date.parse(auditBuffer[0].ts);
    if (Number.isNaN(oldestMs) || oldestMs < cutoffMs) {
      auditBuffer.shift();
      removed += 1;
    } else {
      break;
    }
  }
  if (removed > 0 && auditFilePath) {
    persistAuditBufferAtomically(auditFilePath);
  }
  return removed;
}

export function auditLog(
  event: string,
  reqOrActor: express.Request | { actorId?: string | null; ip?: string | null } | null,
  details: Record<string, unknown> = {}
): AuditLogEntry {
  loadAuditBufferFromFile();
  let actorId: string | null = null;
  let ip: string | null = null;
  if (reqOrActor && 'headers' in reqOrActor) {
    ip = getClientIp(reqOrActor as express.Request);
  } else if (reqOrActor) {
    const actor = reqOrActor as { actorId?: string | null; ip?: string | null };
    actorId = actor.actorId ?? null;
    ip = actor.ip ?? null;
  }

  const entry: AuditLogEntry = {
    ts: new Date().toISOString(),
    event,
    ...(actorId ? { actorId } : {}),
    ...(ip ? { ip } : {}),
    ...details
  };

  pruneAuditLogs();
  auditBuffer.push(entry);
  let overflowed = false;
  while (auditBuffer.length > MAX_BUFFERED_ENTRIES) {
    auditBuffer.shift();
    overflowed = true;
  }

  if (auditFilePath) {
    if (overflowed) {
      persistAuditBufferAtomically(auditFilePath);
    } else {
      appendAuditEntryToFile(auditFilePath, entry);
    }
  }

  if (isAuditStdoutEnabled()) {
    console.info(`[AUDIT] ${JSON.stringify(entry)}`);
  }

  return entry;
}

export function getRecentAuditLogs(options?: {
  limit?: number;
  eventPrefix?: string;
}): AuditLogEntry[] {
  loadAuditBufferFromFile();
  pruneAuditLogs();
  const limit = Math.max(1, Math.min(500, Math.floor(options?.limit ?? 100)));
  const prefix = options?.eventPrefix?.trim();
  const filtered = prefix
    ? auditBuffer.filter((e) => e.event.startsWith(prefix))
    : auditBuffer;
  return filtered.slice(-limit).reverse();
}
