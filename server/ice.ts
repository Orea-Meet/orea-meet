import crypto from 'crypto';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IssuedIceConfig {
  iceServers: IceServerEntry[];
  ttlSeconds: number;
  hasTurn: boolean;
}

const BASE_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

/**
 * Issues ephemeral STUN/TURN ICE server configuration while keeping TURN secrets server-side.
 */
export async function issueIceServerConfig(userId: string, ttlSeconds = 3600): Promise<IssuedIceConfig> {
  const iceServers: IceServerEntry[] = [...BASE_STUN_SERVERS];
  let hasTurn = false;

  const cfTurnKeyId = (process.env.CLOUDFLARE_TURN_TOKEN_ID || '').trim();
  const cfTurnApiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
  if (cfTurnKeyId && cfTurnApiToken) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTurnKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfTurnApiToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ ttl: ttlSeconds }),
          signal: controller.signal
        }
      );
      clearTimeout(timeout);
      if (cfRes.ok) {
        const cfJson = (await cfRes.json()) as { iceServers?: IceServerEntry[] };
        if (Array.isArray(cfJson?.iceServers) && cfJson.iceServers.length > 0) {
          for (const entry of cfJson.iceServers) {
            if (entry && entry.urls) {
              iceServers.push(entry);
              hasTurn = true;
            }
          }
        }
      }
    } catch (err) {
      console.warn('[ICE] Cloudflare TURN API request failed, falling back to STUN/local TURN:', err);
    }
  }

  const rawTurnUris = (process.env.TURN_URIS || '').trim();
  const turnUrls = rawTurnUris.split(',').map((s) => s.trim()).filter(Boolean);
  const turnSecret = (process.env.TURN_SHARED_SECRET || '').trim();
  if (!hasTurn && turnUrls.length > 0 && turnSecret) {
    const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
    const ephemeralUser = `${expiry}:${userId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const credential = crypto.createHmac('sha1', turnSecret).update(ephemeralUser).digest('base64');
    iceServers.push({
      urls: turnUrls,
      username: ephemeralUser,
      credential
    });
    hasTurn = true;
  } else if (!hasTurn && turnUrls.length > 0 && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    iceServers.push({
      urls: turnUrls,
      username: process.env.TURN_USERNAME.trim(),
      credential: process.env.TURN_CREDENTIAL.trim()
    });
    hasTurn = true;
  }

  return { iceServers, ttlSeconds, hasTurn };
}
