import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AddressInfo } from 'net';
import { db } from '../server/db';
import { startServer } from '../server';
import { isAllowedWsOrigin } from '../server/ws-security';
import {
  auditLog,
  configureAuditLogFile,
  getAuditPolicy,
  getRecentAuditLogs,
  pruneAuditLogs
} from '../server/audit';
import { hashMeetingPasscode, verifyPasscodeConstantTime } from '../server/passcode';

let baseUrl = '';
let wsBaseUrl = '';
let serverInstance: Awaited<ReturnType<typeof startServer>> | null = null;

beforeAll(async () => {
  serverInstance = await startServer({ port: 0, skipVite: true });
  const addr = serverInstance.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
});

afterAll(async () => {
  if (serverInstance) {
    await new Promise<void>((resolve) => {
      serverInstance!.close(() => resolve());
    });
  }
});

async function createGuest(name: string) {
  const res = await fetch(`${baseUrl}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: name })
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { token: string; user: { id: string; name: string; isGuest: boolean } };
}

describe('Orea Meet API & Signaling Smoke Suite', () => {
  it('serves the early theme initializer as an external same-origin script', async () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('<script src="/theme-init.js"></script>');
    expect(html).not.toMatch(/<script\s*>([\s\S]*?)<\/script>/i);

    const response = await fetch(`${baseUrl}/theme-init.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('javascript');
    expect(await response.text()).toContain("localStorage.getItem('orea_theme')");
  });

  it('does not let a nonmember leave or end another meeting', async () => {
    const host = await createGuest('LeaveBoundaryHost');
    const outsider = await createGuest('LeaveBoundaryOutsider');
    const createRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ title: 'Leave Boundary Meeting' })
    });
    expect(createRes.status).toBe(201);
    const meeting = await createRes.json();

    const leaveRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${outsider.token}` },
      body: JSON.stringify({ reason: 'leave' })
    });
    expect(leaveRes.status).toBe(403);

    const meetingRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}`, {
      headers: { Authorization: `Bearer ${host.token}` }
    });
    expect(meetingRes.status).toBe(200);
    const meetingJson = await meetingRes.json();
    expect(meetingJson.status).toBe('live');
    expect(meetingJson.participants.some((participant: { id: string }) => participant.id === host.user.id)).toBe(true);
  });

  it('uses a per-response CSP nonce for the OAuth callback inline script', async () => {
    const nonces: string[] = [];
    for (const callbackPath of ['/oauth/callback?error=access_denied', '/api/auth/xaccount/callback?error=access_denied']) {
      const response = await fetch(`${baseUrl}${callbackPath}`);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const html = await response.text();
      const nonce = html.match(/<script nonce="([^"]+)"/i)?.[1];
      const csp = response.headers.get('content-security-policy') || '';
      const scriptSrc = csp.match(/(?:^|;)\s*script-src\s+([^;]+)/i)?.[1] || '';
      expect(nonce).toBeTruthy();
      expect(scriptSrc).toContain(`'nonce-${nonce}'`);
      expect(scriptSrc).not.toContain("'unsafe-inline'");
      nonces.push(nonce!);
    }
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it('adds a fresh CSP nonce to each response for Cloudflare-injected scripts', async () => {
    const responses = await Promise.all([
      fetch(`${baseUrl}/api/health`),
      fetch(`${baseUrl}/api/health`)
    ]);
    const nonces = responses.map((response) => {
      const csp = response.headers.get('content-security-policy') || '';
      const scriptSrc = csp.match(/(?:^|;)\s*script-src\s+([^;]+)/i)?.[1] || '';
      return scriptSrc.match(/'nonce-([^']+)'/)?.[1];
    });

    expect(nonces[0]).toBeTruthy();
    expect(nonces[1]).toBeTruthy();
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it('limits ordinary JSON bodies while preserving larger collaborative payloads', async () => {
    const oversizedOrdinaryBody = await fetch(`${baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'x'.repeat(300_000) })
    });
    expect(oversizedOrdinaryBody.status).toBe(413);

    const host = await createGuest('LargeBoardHost');
    const createRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ title: 'Large Whiteboard' })
    });
    const meeting = await createRes.json();
    const boardRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/whiteboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ whiteboardData: 'x'.repeat(300_000) })
    });
    expect(boardRes.status).toBe(200);

    const notesRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/notes`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ notes: '\u0000'.repeat(50_000) })
    });
    expect(notesRes.status).toBe(200);
  });

  it('returns Express 5 security headers, health check, and JSON 404 wildcard', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health.status).toBe('ok');
    expect(healthRes.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(healthRes.headers.get('permissions-policy')).toContain('microphone=(self)');

    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist/nested/route`);
    expect(notFoundRes.status).toBe(404);
    const notFoundJson = await notFoundRes.json();
    expect(notFoundJson.error).toBe('API endpoint not found');
  });

  it('supports guest authentication, session lookup, and OAuth route validation', async () => {
    const guest = await createGuest('SmokeGuest');
    expect(guest.token).toBeTruthy();
    expect(guest.user.name).toBe('SmokeGuest');

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${guest.token}` }
    });
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.user.id).toBe(guest.user.id);

    // OAuth validation checks
    const badGoogleRes = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    expect([400, 401, 503]).toContain(badGoogleRes.status);

    const xStatusRes = await fetch(`${baseUrl}/api/auth/xaccount/status`);
    expect(xStatusRes.status).toBe(200);
    const xStatusJson = await xStatusRes.json();
    expect(xStatusJson.connected).toBe(false);

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${guest.token}` }
    });
    expect(logoutRes.status).toBe(200);

    const revokedMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${guest.token}` }
    });
    expect(revokedMeRes.status).toBe(401);
  });

  it('hashes stored meeting passcodes and enforces passcode + waiting-room admission flow', async () => {
    const host = await createGuest('HostAlice');
    const attendee = await createGuest('AttendeeBob');

    const createRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({
        title: 'Protected Sync',
        access: 'approved',
        passcode: 'correct-horse-99'
      })
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.hasPasscode).toBe(true);
    expect(created.passcode).toBeUndefined();

    const hostViewRes = await fetch(`${baseUrl}/api/meetings/${created.id}`, {
      headers: { Authorization: `Bearer ${host.token}` }
    });
    const hostView = await hostViewRes.json();
    expect(hostView.hasPasscode).toBe(true);
    expect(hostView.passcode).toBeUndefined();

    // Stored record in DB must be scrypt-hashed, never plaintext
    const storedRow = await db.getMeeting(created.id);
    expect(storedRow?.passcode).toMatch(/^scrypt:[0-9a-f]+:[0-9a-f]+$/);
    expect(storedRow?.passcode).not.toContain('correct-horse-99');

    // Public lookup reports requiresPassword without exposing secret
    const checkRes = await fetch(`${baseUrl}/api/meetings/${created.id}/check`);
    expect(checkRes.status).toBe(200);
    const checkJson = await checkRes.json();
    expect(checkJson.requiresPassword).toBe(true);

    // Wrong passcode rejected on verify-password & join & waiting-room/request
    const badVerify = await fetch(`${baseUrl}/api/meetings/${created.id}/verify-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' })
    });
    expect(badVerify.status).toBe(401);

    const badJoin = await fetch(`${baseUrl}/api/meetings/${created.id}/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${attendee.token}`
      },
      body: JSON.stringify({ name: 'AttendeeBob', password: 'wrong-password' })
    });
    expect(badJoin.status).toBe(401);

    // Valid passcode enters waiting room first
    const goodVerify = await fetch(`${baseUrl}/api/meetings/${created.id}/verify-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'correct-horse-99' })
    });
    expect(goodVerify.status).toBe(200);

    const waitJoin = await fetch(`${baseUrl}/api/meetings/${created.id}/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${attendee.token}`
      },
      body: JSON.stringify({ name: 'AttendeeBob', password: 'correct-horse-99' })
    });
    expect(waitJoin.status).toBe(200);
    const waitJson = await waitJoin.json();
    expect(waitJson.waiting).toBe(true);
    expect(waitJson.requestId).toBe(attendee.user.id);

    // Host admits waiting participant
    const admitRes = await fetch(`${baseUrl}/api/meetings/${created.id}/waiting-room/admit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({ requestId: attendee.user.id })
    });
    expect(admitRes.status).toBe(200);

    // Attendee joins successfully now that admission was approved
    const admittedJoin = await fetch(`${baseUrl}/api/meetings/${created.id}/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${attendee.token}`
      },
      body: JSON.stringify({ name: 'AttendeeBob', password: 'correct-horse-99' })
    });
    expect(admittedJoin.status).toBe(200);
    const admittedJson = await admittedJoin.json();
    expect(admittedJson.waiting).toBe(false);
    expect(admittedJson.meeting.participants.some((p: any) => p.id === attendee.user.id)).toBe(true);
  });

  it('creates Cloudflare Calls sessions without sending SDP to sessions/new', async () => {
    const originalFetch = globalThis.fetch;
    const previousAppId = process.env.CLOUDFLARE_CALLS_APP_ID;
    const previousAppSecret = process.env.CLOUDFLARE_CALLS_APP_SECRET;
    let cloudflareRequestBody: BodyInit | null | undefined;

    process.env.CLOUDFLARE_CALLS_APP_ID = 'test-app-id';
    process.env.CLOUDFLARE_CALLS_APP_SECRET = 'test-app-secret';
    globalThis.fetch = async (input, init) => {
      const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (requestUrl.includes('rtc.live.cloudflare.com')) {
        cloudflareRequestBody = init?.body;
        return new Response(JSON.stringify({ sessionId: 'test-sfu-session' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return originalFetch(input, init);
    };

    try {
      const host = await createGuest('SfuSessionHost');
      const createRes = await fetch(`${baseUrl}/api/meetings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${host.token}`
        },
        body: JSON.stringify({ title: 'SFU Session API Test' })
      });
      const meeting = await createRes.json();
      const sessionRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/sfu/session`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${host.token}` }
      });

      expect(sessionRes.status).toBe(200);
      expect(await sessionRes.json()).toMatchObject({
        available: true,
        sessionId: 'test-sfu-session'
      });
      expect(cloudflareRequestBody).toBeUndefined();
    } finally {
      globalThis.fetch = originalFetch;
      if (previousAppId === undefined) delete process.env.CLOUDFLARE_CALLS_APP_ID;
      else process.env.CLOUDFLARE_CALLS_APP_ID = previousAppId;
      if (previousAppSecret === undefined) delete process.env.CLOUDFLARE_CALLS_APP_SECRET;
      else process.env.CLOUDFLARE_CALLS_APP_SECRET = previousAppSecret;
    }
  });

  it('maintains chronological hand-raise timestamps and host lower controls, plus ICE/SFU & WebSocket signaling', async () => {
    const host = await createGuest('SignalHost');
    const peer = await createGuest('SignalPeer');

    const createRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({ title: 'Signal & Queue Room' })
    });
    const meeting = await createRes.json();

    await fetch(`${baseUrl}/api/meetings/${meeting.id}/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${peer.token}`
      },
      body: JSON.stringify({ name: 'SignalPeer' })
    });

    // ICE & SFU endpoints
    const iceRes = await fetch(`${baseUrl}/api/ice-servers`, {
      headers: { Authorization: `Bearer ${peer.token}` }
    });
    expect(iceRes.status).toBe(200);
    const iceJson = await iceRes.json();
    expect(Array.isArray(iceJson.iceServers)).toBe(true);
    expect(iceJson.iceServers.length).toBeGreaterThan(0);

    const sfuRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/sfu/config`, {
      headers: { Authorization: `Bearer ${peer.token}` }
    });
    expect(sfuRes.status).toBe(200);
    const sfuJson = await sfuRes.json();
    expect(sfuJson.meshThreshold).toBe(4);

    // Chronological hand-raise queue: peer raises first, host raises second
    const pRaise = await fetch(`${baseUrl}/api/meetings/${meeting.id}/participant-state`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${peer.token}`
      },
      body: JSON.stringify({ name: 'SignalPeer', isHandRaised: true })
    });
    expect(pRaise.status).toBe(200);
    await new Promise((r) => setTimeout(r, 15));

    const hRaise = await fetch(`${baseUrl}/api/meetings/${meeting.id}/participant-state`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({ name: 'SignalHost', isHandRaised: true })
    });
    expect(hRaise.status).toBe(200);
    const hRaiseJson = await hRaise.json();
    const sortedQueue = hRaiseJson.participants
      .filter((p: any) => p.isHandRaised)
      .sort((a: any, b: any) => a.handRaisedAt - b.handRaisedAt);
    expect(sortedQueue.map((p: any) => p.id)).toEqual([peer.user.id, host.user.id]);

    // Host lowers peer's hand, then lowers all remaining hands
    const lowerOneRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/host-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({ action: 'lower_hand', targetId: peer.user.id })
    });
    expect(lowerOneRes.status).toBe(200);
    const lowerOneJson = await lowerOneRes.json();
    expect(lowerOneJson.meeting.participants.find((p: any) => p.id === peer.user.id)?.isHandRaised).toBe(false);
    expect(lowerOneJson.meeting.participants.find((p: any) => p.id === host.user.id)?.isHandRaised).toBe(true);

    const lowerAllRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/host-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({ action: 'lower_all_hands' })
    });
    expect(lowerAllRes.status).toBe(200);
    const lowerAllJson = await lowerAllRes.json();
    expect(lowerAllJson.meeting.participants.some((p: any) => p.isHandRaised)).toBe(false);

    // Real-time WebSocket auth & signal relay test
    const connectWs = (token: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`${wsBaseUrl}?meetingId=${encodeURIComponent(meeting.id)}`);
        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'auth', token }));
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'auth_ok') resolve(ws);
        });
        ws.on('error', reject);
      });

    const hostWs = await connectWs(host.token);
    const peerWs = await connectWs(peer.token);

    try {
      const relayedPromise = new Promise<any>((resolve) => {
        hostWs.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'signal' && msg.data?.from === peer.user.id) {
            resolve(msg.data);
          }
        });
      });

      peerWs.send(
        JSON.stringify({
          type: 'signal',
          to: host.user.id,
          from: peer.user.id,
          signal: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' }
        })
      );

      const relayed = await relayedPromise;
      expect(relayed.to).toBe(host.user.id);
      expect(relayed.signal?.type).toBe('offer');
    } finally {
      hostWs.close();
      peerWs.close();
    }
  });

  it('enforces SFU meeting membership, signal payload bounds, and WebSocket Origin validation', async () => {
    const host = await createGuest('SecHost');
    const outsider = await createGuest('SecOutsider');

    const createRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({ title: 'Locked SFU Room' })
    });
    expect(createRes.status).toBe(201);
    const meeting = await createRes.json();

    // Non-participant must be blocked from enumerating or manipulating SFU sessions
    const outsiderSfuCfg = await fetch(`${baseUrl}/api/meetings/${meeting.id}/sfu/config`, {
      headers: { Authorization: `Bearer ${outsider.token}` }
    });
    expect(outsiderSfuCfg.status).toBe(403);

    const outsiderSfuTracks = await fetch(`${baseUrl}/api/meetings/${meeting.id}/sfu/tracks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${outsider.token}`
      },
      body: JSON.stringify({ sessionId: 'forged-session', tracks: [] })
    });
    expect(outsiderSfuTracks.status).toBe(403);

    const outsiderReneg = await fetch(`${baseUrl}/api/meetings/${meeting.id}/sfu/renegotiate`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${outsider.token}`
      },
      body: JSON.stringify({ sessionId: 'forged-session', sessionDescription: {} })
    });
    expect(outsiderReneg.status).toBe(403);

    // Oversized WebRTC signal (> 64KB) rejected cleanly
    const hugeSignalRes = await fetch(`${baseUrl}/api/meetings/${meeting.id}/signal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.token}`
      },
      body: JSON.stringify({
        to: outsider.user.id,
        signal: { sdp: 'x'.repeat(70 * 1024) }
      })
    });
    expect(hugeSignalRes.status).toBe(400);

    // Third-party cross-origin WebSocket upgrade rejected with 403
    const crossOriginRejected = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`${wsBaseUrl}?meetingId=${encodeURIComponent(meeting.id)}`, {
        headers: { Origin: 'https://untrusted.example' }
      });
      ws.on('unexpected-response', (_req, res) => {
        resolve(res.statusCode === 403);
      });
      ws.on('error', () => resolve(true));
      ws.on('open', () => {
        ws.close();
        resolve(false);
      });
    });
    expect(crossOriginRejected).toBe(true);
  });

  it('enforces strict WebSocket Origin policy and explicit audit-log retention pruning', () => {
    const fakeReq = (
      origin: string | undefined,
      host: string,
      remoteAddress: string,
      forwardedHost?: string
    ) =>
      ({
        headers: {
          ...(origin !== undefined ? { origin } : {}),
          host,
          ...(forwardedHost !== undefined ? { 'x-forwarded-host': forwardedHost } : {})
        },
        socket: { remoteAddress }
      }) as any;

    // Production rejects missing Origin even from loopback
    expect(isAllowedWsOrigin(fakeReq(undefined, 'orea.xps-global.site', '127.0.0.1'), { isProduction: true })).toBe(false);
    // Development rejects missing Origin from non-loopback remote addresses
    expect(isAllowedWsOrigin(fakeReq(undefined, 'orea.xps-global.site', '203.0.113.10'), { isProduction: false })).toBe(false);
    // Development allows missing Origin only from loopback when WS_REQUIRE_ORIGIN is unset
    expect(isAllowedWsOrigin(fakeReq(undefined, '127.0.0.1:3000', '127.0.0.1'), { isProduction: false })).toBe(true);
    // Null and untrusted origins are always rejected
    expect(isAllowedWsOrigin(fakeReq('null', 'orea.xps-global.site', '127.0.0.1'), { isProduction: true })).toBe(false);
    expect(isAllowedWsOrigin(fakeReq('https://evil.example', 'orea.xps-global.site', '127.0.0.1'), { isProduction: true })).toBe(false);
    // Matching origin is allowed
    expect(isAllowedWsOrigin(fakeReq('https://orea.xps-global.site', 'orea.xps-global.site', '203.0.113.10'), { isProduction: true })).toBe(true);
    // Spoofed X-Forwarded-Host is rejected by default and accepted only with explicit opt-in
    expect(
      isAllowedWsOrigin(
        fakeReq('https://spoofed.example', 'orea.xps-global.site', '203.0.113.10', 'spoofed.example'),
        { isProduction: true }
      )
    ).toBe(false);
    expect(
      isAllowedWsOrigin(
        fakeReq('https://proxy.example', '127.0.0.1:3000', '127.0.0.1', 'proxy.example'),
        { isProduction: true, trustForwardedHost: true }
      )
    ).toBe(true);

    // Audit log policy and retention pruning
    const policy = getAuditPolicy();
    expect(policy.retentionDays).toBeGreaterThanOrEqual(1);
    expect(policy.excludedData).toContain('passwords');
    expect(policy.stdoutEnabled).toBe(false);
    expect(typeof policy.externalLogNote).toBe('string');
    auditLog('test.retention_check', { actorId: 'usr_test', ip: '127.0.0.1' }, { ok: true });
    expect(getRecentAuditLogs({ limit: 10, eventPrefix: 'test.retention_check' }).length).toBeGreaterThanOrEqual(1);

    const farFutureMs = Date.now() + (policy.retentionDays + 5) * 24 * 60 * 60 * 1000;
    expect(pruneAuditLogs(farFutureMs)).toBeGreaterThanOrEqual(1);
    expect(getRecentAuditLogs({ limit: 10, eventPrefix: 'test.retention_check' })).toHaveLength(0);

    // Extracted passcode module hashes with scrypt and verifies in constant time
    const hashed = hashMeetingPasscode('room-secret-42');
    expect(hashed).toMatch(/^scrypt:[0-9a-f]+:[0-9a-f]+$/);
    expect(verifyPasscodeConstantTime('room-secret-42', hashed)).toBe(true);
    expect(verifyPasscodeConstantTime('wrong-secret', hashed)).toBe(false);
    expect(verifyPasscodeConstantTime('room-secret-42', 'invalid-stored-format')).toBe(false);
  });

  it('persists audit logs durably with 0600 permissions, reloads across restarts, and compacts on retention prune', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orea-audit-test-'));
    const logPath = path.join(tmpDir, 'audit.log');

    try {
      configureAuditLogFile(logPath, { clearBuffer: true });
      const policy = getAuditPolicy();
      expect(policy.durableStorageEnabled).toBe(true);
      expect(policy.durableStoragePath).toBe('configured (owner-only 0600)');

      auditLog('test.durable_event', { actorId: 'usr_persist', ip: '127.0.0.1' }, { note: 'kept-across-restart' });
      expect(fs.existsSync(logPath)).toBe(true);

      // Owner-only file permissions on POSIX filesystems
      if (process.platform !== 'win32') {
        const mode = fs.statSync(logPath).mode & 0o777;
        expect(mode).toBe(0o600);
      }

      // Simulate restart: clear in-memory buffer and reload from disk
      configureAuditLogFile(logPath, { clearBuffer: true });
      const reloaded = getRecentAuditLogs({ limit: 10, eventPrefix: 'test.durable_event' });
      expect(reloaded).toHaveLength(1);
      expect(reloaded[0].actorId).toBe('usr_persist');

      // Prune past retention window and verify file on disk is compacted
      const farFutureMs = Date.now() + (policy.retentionDays + 5) * 24 * 60 * 60 * 1000;
      expect(pruneAuditLogs(farFutureMs)).toBeGreaterThanOrEqual(1);
      expect(getRecentAuditLogs({ limit: 10, eventPrefix: 'test.durable_event' })).toHaveLength(0);
      expect(fs.readFileSync(logPath, 'utf8').trim()).toBe('');
    } finally {
      configureAuditLogFile(null, { clearBuffer: true });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports instant self-service DELETE /api/user and anonymizes authored ideas', async () => {
    const guest = await createGuest('DeleteMeUser');

    // Submit an idea under this account so we can confirm author anonymization on delete
    const ideaRes = await fetch(`${baseUrl}/api/ideas`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guest.token}`
      },
      body: JSON.stringify({
        title: 'Temporary Delete Test Idea',
        description: 'Should be anonymized when author deletes account',
        category: 'Feature'
      })
    });
    expect(ideaRes.status).toBe(201);
    const createdIdea = await ideaRes.json();

    // Delete account directly
    const delRes = await fetch(`${baseUrl}/api/user`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${guest.token}` }
    });
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.success).toBe(true);
    expect(delJson.deletedNewsletterSubscriptions).toBe(0);

    // Session token is immediately invalidated
    const meAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${guest.token}` }
    });
    expect(meAfter.status).toBe(401);

    // Community idea remains but personal author identity is stripped
    const ideasRes = await fetch(`${baseUrl}/api/ideas`);
    expect(ideasRes.status).toBe(200);
    const ideasList = (await ideasRes.json()) as Array<{ id: string; authorId: string | null; authorName: string }>;
    const updatedIdea = ideasList.find((item) => item.id === createdIdea.id);
    expect(updatedIdea?.authorId).toBeNull();
    expect(updatedIdea?.authorName).toBe('Deleted User');
  });

  it('does not expose built-in /api/admin routes and allows registered users to self-delete with newsletter cleanup', async () => {
    const user = await db.createOrUpdateGoogleUser('Standard User', 'standard-user@example.com');
    const token = await db.createSession(user.id);

    for (const adminPath of ['/api/admin/status', '/api/admin/users', '/api/admin/meetings', '/api/admin/admins']) {
      const res = await fetch(`${baseUrl}${adminPath}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      expect(res.status).toBe(404);
    }

    // Profile payload no longer exposes admin privilege flags
    const meJson = await (
      await fetch(`${baseUrl}/api/user`, {
        headers: { Authorization: `Bearer ${token}` }
      })
    ).json();
    expect(meJson.isAdmin).toBeUndefined();
    expect(meJson.isMasterAdmin).toBeUndefined();

    // Registered user with matching newsletter subscription purges it on DELETE /api/user
    await db.upsertNewsletterSubscription('standard-user@example.com', user.id);
    const delRes = await fetch(`${baseUrl}/api/user`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.success).toBe(true);
    expect(delJson.deletedNewsletterSubscriptions).toBe(1);
  });

  it('prevents data leaks across meeting summaries, signaling, broadcasts, polls, Q&A, and health checks', async () => {
    const host = await createGuest('LeakHost');
    const peer = await createGuest('LeakPeer');
    const outsider = await createGuest('LeakOutsider');

    // Health endpoint does not expose internal database engine string
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    expect(health.status).toBe('ok');
    expect(health.database).toBeUndefined();

    const secretTitle = 'Secret Executive Acquisition';
    const created = await (
      await fetch(`${baseUrl}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
        body: JSON.stringify({ title: secretTitle })
      })
    ).json();

    // Unauthenticated /check and outsider GET must not expose private meeting title
    const checkJson = await (await fetch(`${baseUrl}/api/meetings/${created.id}/check`)).json();
    expect(checkJson.exists).toBe(true);
    expect(checkJson.title).toBeUndefined();

    const outsiderGet = await (
      await fetch(`${baseUrl}/api/meetings/${created.id}`, {
        headers: { Authorization: `Bearer ${outsider.token}` }
      })
    ).json();
    expect(outsiderGet.title).not.toBe(secretTitle);
    expect(outsiderGet.notes).toBeUndefined();

    await fetch(`${baseUrl}/api/meetings/${created.id}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${peer.token}` },
      body: JSON.stringify({ name: 'LeakPeer' })
    });

    // Empty `to` (broadcast leak) and non-member `to` rejected on HTTP signal endpoint
    const emptyToRes = await fetch(`${baseUrl}/api/meetings/${created.id}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ to: '', signal: { type: 'offer', sdp: 'v=0' } })
    });
    expect(emptyToRes.status).toBe(400);

    const outsiderToRes = await fetch(`${baseUrl}/api/meetings/${created.id}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ to: outsider.user.id, signal: { type: 'offer', sdp: 'v=0' } })
    });
    expect(outsiderToRes.status).toBe(403);

    // Poll and Q&A responses strip voter identity arrays/maps while reporting caller hasVoted/hasUpvoted
    const pollCreated = await (
      await fetch(`${baseUrl}/api/meetings/${created.id}/polls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
        body: JSON.stringify({ question: 'Ship today?', options: ['Yes', 'Wait'] })
      })
    ).json();
    const voted = await (
      await fetch(`${baseUrl}/api/meetings/${created.id}/polls/${pollCreated.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${peer.token}` },
        body: JSON.stringify({ optionId: pollCreated.options[0].id })
      })
    ).json();
    expect(voted.hasVoted).toBe(true);
    expect(voted.votedUserIds).toBeUndefined();
    expect(voted.votesByUserId).toBeUndefined();

    const hostMeetingView = await (
      await fetch(`${baseUrl}/api/meetings/${created.id}`, {
        headers: { Authorization: `Bearer ${host.token}` }
      })
    ).json();
    expect(hostMeetingView.polls[0].votedUserIds).toBeUndefined();
    expect(hostMeetingView.polls[0].votesByUserId).toBeUndefined();
    expect(hostMeetingView.polls[0].hasVoted).toBe(false);

    const qaCreated = await (
      await fetch(`${baseUrl}/api/meetings/${created.id}/qa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${peer.token}` },
        body: JSON.stringify({ question: 'Is E2EE active?' })
      })
    ).json();
    expect(qaCreated.hasUpvoted).toBe(true);
    expect(qaCreated.upvotedUserIds).toBeUndefined();
  });
});
