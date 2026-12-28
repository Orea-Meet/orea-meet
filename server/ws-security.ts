import type http from 'http';
import { isAllowedRequestOrigin } from './oauth.js';

export const MAX_SIGNAL_PAYLOAD_BYTES = 64 * 1024;

function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

/**
 * Validates WebSocket upgrade Origin headers strictly:
 * - Unexpected browser Origins are always rejected.
 * - Missing Origin headers are rejected in production (or when WS_REQUIRE_ORIGIN=true),
 *   and rejected for non-loopback connections even in development.
 */
export function isAllowedWsOrigin(
  request: http.IncomingMessage,
  options?: { isProduction?: boolean; requireOrigin?: boolean; trustForwardedHost?: boolean }
): boolean {
  const isProduction = options?.isProduction ?? process.env.NODE_ENV === 'production';
  const requireOrigin = options?.requireOrigin ?? (isProduction || process.env.WS_REQUIRE_ORIGIN === 'true');
  const trustForwardedHost = options?.trustForwardedHost ?? process.env.TRUST_PROXY_HOST === 'true';
  const originHeader = request.headers.origin;

  if (!originHeader) {
    if (requireOrigin) return false;
    return isLoopbackRemoteAddress(request.socket?.remoteAddress);
  }

  if (typeof originHeader !== 'string' || originHeader === 'null') {
    return false;
  }

  if (isAllowedRequestOrigin(originHeader)) {
    return true;
  }

  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      return false;
    }
    const forwardedHost =
      trustForwardedHost && typeof request.headers['x-forwarded-host'] === 'string'
        ? request.headers['x-forwarded-host'].split(',')[0].trim()
        : '';
    const hostHeader =
      forwardedHost || (typeof request.headers.host === 'string' ? request.headers.host.trim() : '');
    return Boolean(hostHeader && parsedOrigin.host === hostHeader);
  } catch {
    return false;
  }
}

export function isValidSignalPayload(signal: unknown): boolean {
  if (!signal || typeof signal !== 'object') return false;
  try {
    return Buffer.byteLength(JSON.stringify(signal), 'utf8') <= MAX_SIGNAL_PAYLOAD_BYTES;
  } catch {
    return false;
  }
}
