import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const HANDOFF_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_HANDOFFS = 5000;

interface PendingStateEntry {
  nonceHash: string;
  claimHash: string;
  expiresAt: number;
}

export interface OAuthHandoffEntry {
  user?: Record<string, unknown>;
  token?: string;
  error?: string;
  linkedKey?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oreaOAuthPendingStates?: Map<string, PendingStateEntry>;
  __oreaOAuthHandoffs?: Map<string, OAuthHandoffEntry>;
};

const pendingStates = (globalStore.__oreaOAuthPendingStates ??= new Map());
const pendingHandoffs = (globalStore.__oreaOAuthHandoffs ??= new Map());

export const OAUTH_STATE_COOKIE_NAME = 'oauth_state_nonce';
export const XACCOUNT_HANDOFF_COOKIE_NAME = 'orea_xaccount_handoff';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || `http://localhost:${process.env['PORT'] || '3000'}`;
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function getXaccountRedirectUri(): string {
  const explicit = (process.env['XPS_REDIRECT_URI'] || '').trim();
  if (explicit) {
    return explicit.replace(/\/+$/, '');
  }
  return `${getAppUrl()}/oauth/callback`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(): { state: string; nonce: string; claimSecret: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const claimSecret = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    claimHash: sha256Hex(claimSecret),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, claimSecret };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { ok: boolean; claimHash?: string; cookieVerified: boolean } {
  if (!incomingState) return { ok: false, cookieVerified: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { ok: false, cookieVerified: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { ok: false, cookieVerified: false };

  if (cookieNonce) {
    const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
    const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
    const matches =
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf);
    if (!matches) {
      return { ok: false, cookieVerified: false };
    }
    return { ok: true, claimHash: entry.claimHash, cookieVerified: true };
  }

  // Fallback when third-party cookies are blocked in the preview iframe:
  // state was minted by this server and single-use consumed, and the resulting
  // session can ONLY be claimed by the opener tab holding claimSecret in memory.
  return { ok: true, claimHash: entry.claimHash, cookieVerified: false };
}

function pruneAndBoundHandoffs(now: number): void {
  for (const [key, entry] of pendingHandoffs.entries()) {
    if (entry.expiresAt <= now) pendingHandoffs.delete(key);
  }
  while (pendingHandoffs.size >= MAX_HANDOFFS) {
    const oldestKey = pendingHandoffs.keys().next().value;
    if (!oldestKey) break;
    pendingHandoffs.delete(oldestKey);
  }
}

export function saveXaccountHandoff(
  options: {
    handoffId?: string;
    claimHash?: string;
    user: Record<string, unknown>;
    token: string;
  },
): void {
  const now = Date.now();
  pruneAndBoundHandoffs(now);

  const expiresAt = now + HANDOFF_TTL_MS;
  const handoffKey = options.handoffId ? `cookie:${options.handoffId}` : undefined;
  const claimKey = options.claimHash ? `claim:${options.claimHash}` : undefined;

  if (handoffKey) {
    pendingHandoffs.set(handoffKey, {
      user: options.user,
      token: options.token,
      linkedKey: claimKey,
      expiresAt,
    });
  }
  if (claimKey) {
    pendingHandoffs.set(claimKey, {
      user: options.user,
      token: options.token,
      linkedKey: handoffKey,
      expiresAt,
    });
  }
}

export function saveXaccountError(
  options: {
    handoffId?: string;
    claimHash?: string;
    error: string;
  },
): void {
  const now = Date.now();
  pruneAndBoundHandoffs(now);

  const expiresAt = now + HANDOFF_TTL_MS;
  const handoffKey = options.handoffId ? `cookie:${options.handoffId}` : undefined;
  const claimKey = options.claimHash ? `claim:${options.claimHash}` : undefined;

  if (handoffKey) {
    pendingHandoffs.set(handoffKey, {
      error: options.error,
      linkedKey: claimKey,
      expiresAt,
    });
  }
  if (claimKey) {
    pendingHandoffs.set(claimKey, {
      error: options.error,
      linkedKey: handoffKey,
      expiresAt,
    });
  }
}

export function getXaccountStatus(options: {
  handoffId?: string;
  claimSecret?: string;
}): { connected: boolean; error?: string } {
  const keys: string[] = [];
  if (options.handoffId) keys.push(`cookie:${options.handoffId}`);
  if (options.claimSecret) keys.push(`claim:${sha256Hex(options.claimSecret)}`);

  const now = Date.now();
  for (const key of keys) {
    const entry = pendingHandoffs.get(key);
    if (!entry) continue;
    if (entry.expiresAt <= now) {
      pendingHandoffs.delete(key);
      if (entry.linkedKey) pendingHandoffs.delete(entry.linkedKey);
      continue;
    }
    if (entry.error) {
      pendingHandoffs.delete(key);
      if (entry.linkedKey) pendingHandoffs.delete(entry.linkedKey);
      return { connected: false, error: entry.error };
    }
    if (entry.user && entry.token) {
      return { connected: true };
    }
  }
  return { connected: false };
}

export function consumeXaccountHandoff(options: {
  handoffId?: string;
  claimSecret?: string;
}): { user: Record<string, unknown>; token: string } | null {
  const keys: string[] = [];
  if (options.handoffId) keys.push(`cookie:${options.handoffId}`);
  if (options.claimSecret) keys.push(`claim:${sha256Hex(options.claimSecret)}`);

  const now = Date.now();
  for (const key of keys) {
    const entry = pendingHandoffs.get(key);
    if (!entry) continue;
    pendingHandoffs.delete(key);
    if (entry.linkedKey) pendingHandoffs.delete(entry.linkedKey);
    if (entry.expiresAt <= now || entry.error || !entry.user || !entry.token) return null;
    return { user: entry.user, token: entry.token };
  }
  return null;
}

export function sanitizeExternalAvatarUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid avatar URLs
  }
  return undefined;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage: string | undefined,
  scriptNonce: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window will close automatically.'
    : 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>OAuth Callback</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0a0a0c; color: #f5f5f7; text-align: center; padding: 24px; }
      .box { max-width: 360px; }
      p { font-size: 14px; line-height: 1.5; opacity: 0.85; }
      a { color: #fff; font-size: 13px; opacity: 0.7; }
    </style>
  </head>
  <body>
    <div class="box">
      <p>${statusText}</p>
      <p><a href="/">Close window</a></p>
    </div>
    <script nonce="${scriptNonce}">
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
          }
        } catch (e) {}
        try { window.close(); } catch (e) {}
      })();
    </script>
  </body>
</html>`;
}
