import type express from 'express';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyPrefix?: string;
  keyGenerator?: (req: express.Request) => string;
  skipSuccessfulRequests?: boolean;
  skip?: (req: express.Request) => boolean;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const MAX_STORE_ENTRIES = 25000;

export function getClientIp(req: express.Request): string {
  if (req.ip) return req.ip;
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimitOptions): express.RequestHandler {
  const {
    windowMs,
    max,
    message = 'Too many requests. Please wait a moment and try again.',
    keyPrefix = 'rl',
    keyGenerator = getClientIp,
    skipSuccessfulRequests = false,
    skip
  } = options;

  const store = new Map<string, RateLimitEntry>();

  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }, Math.min(Math.max(windowMs, 30_000), 5 * 60_000));
  cleanupInterval.unref?.();

  return (req, res, next) => {
    if (skip && skip(req)) {
      return next();
    }

    const now = Date.now();
    const rawKey = keyGenerator(req) || 'unknown';
    const key = `${keyPrefix}:${rawKey}`;

    let entry = store.get(key);
    if (!entry || entry.resetAt <= now) {
      if (store.size >= MAX_STORE_ENTRIES) {
        for (const [k, v] of store.entries()) {
          if (v.resetAt <= now) store.delete(k);
        }
        if (store.size >= MAX_STORE_ENTRIES) {
          const oldestKey = store.keys().next().value;
          if (oldestKey) store.delete(oldestKey);
        }
      }
      entry = { count: 0, resetAt: now + windowMs };
      store.set(key, entry);
    }

    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(resetSeconds));
      return res.status(429).json({
        error: message,
        retryAfterSeconds: resetSeconds
      });
    }

    if (skipSuccessfulRequests) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          const current = store.get(key);
          if (current && current.count > 0) {
            current.count -= 1;
            if (current.count === 0) {
              store.delete(key);
            }
          }
        }
      });
    }

    next();
  };
}

export function createSocketRateLimiter(windowMs: number, max: number) {
  let count = 0;
  let resetAt = Date.now() + windowMs;

  return {
    allow(): boolean {
      const now = Date.now();
      if (now >= resetAt) {
        count = 0;
        resetAt = now + windowMs;
      }
      count += 1;
      return count <= max;
    }
  };
}
