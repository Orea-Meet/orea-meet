import express from 'express';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_MEETING_SETTINGS } from '../src/types';
import { registerFileRoutes } from '../server/routes/files';
import { createUploadConcurrencyGate } from '../server/upload-concurrency';

const servers: Array<ReturnType<typeof createServer>> = [];

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

function createFileRouteFixture(options?: {
  maxConcurrent?: number;
  putPrivateObject?: (input: { storageKey: string; meetingId: string; mimeType: string; data: Buffer }) => Promise<void>;
  settings?: typeof DEFAULT_MEETING_SETTINGS;
  verifyMeetingParticipant?: (meeting: any) => Promise<any>;
}) {
  const gate = createUploadConcurrencyGate(options?.maxConcurrent ?? 1);
  const meeting: any = {
    id: 'meeting_test',
    status: 'live',
    settings: options?.settings ?? DEFAULT_MEETING_SETTINGS,
    files: []
  };
  const app = express();
  registerFileRoutes(app, {
    verifyMeetingParticipant: options?.verifyMeetingParticipant
      ? async () => options.verifyMeetingParticipant!(meeting)
      : async () => ({
        ok: true,
        meeting,
        authUser: { id: 'host_test', name: 'Test Host', isGuest: false },
        participant: { id: 'host_test', name: 'Test Host', role: 'host' },
        isHost: true,
        isModerator: true
      }),
    notifySubscribers: () => {},
    normalizeIdMatch: (a, b) => Boolean(a && b && a === b),
    fileUploadLimiter: (_req, _res, next) => next(),
    maxUploadBytes: 50 * 1024 * 1024,
    uploadConcurrencyGate: gate,
    putPrivateObject: options?.putPrivateObject || (async () => {}),
    saveMeeting: async () => {}
  });

  const server = createServer(app);
  servers.push(server);
  return new Promise<{ baseUrl: string; gate: ReturnType<typeof createUploadConcurrencyGate> }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ baseUrl: `http://127.0.0.1:${address.port}`, gate });
    });
  });
}

async function uploadFile(
  baseUrl: string,
  fieldName = 'file',
  content: BlobPart = 'safe test file',
  filename = 'test.txt',
  contentType = 'text/plain'
) {
  const body = new FormData();
  body.append(fieldName, new Blob([content], { type: contentType }), filename);
  return fetch(`${baseUrl}/api/meetings/meeting_test/files`, { method: 'POST', body });
}

async function waitUntil(predicate: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(predicate()).toBe(true);
}

describe('file upload concurrency', () => {
  it('rejects uploads from nonparticipants and participants denied by meeting permissions', async () => {
    const outsiderFixture = await createFileRouteFixture({
      verifyMeetingParticipant: async () => ({
        ok: false,
        status: 403,
        error: 'Forbidden'
      })
    });
    expect((await uploadFile(outsiderFixture.baseUrl)).status).toBe(403);
    expect(outsiderFixture.gate.activeCount).toBe(0);

    const settings = {
      ...DEFAULT_MEETING_SETTINGS,
      participants: { ...DEFAULT_MEETING_SETTINGS.participants, uploadFiles: 'host_only' as const }
    };
    const restrictedFixture = await createFileRouteFixture({
      settings,
      verifyMeetingParticipant: async (meeting) => ({
        ok: true,
        meeting,
        authUser: { id: 'guest_test', name: 'Test Guest', isGuest: true },
        participant: { id: 'guest_test', name: 'Test Guest', role: 'participant' },
        isHost: false,
        isModerator: false
      })
    });
    expect((await uploadFile(restrictedFixture.baseUrl)).status).toBe(403);
    expect(restrictedFixture.gate.activeCount).toBe(0);
  });

  it('rejects executable content disguised as a permitted text file', async () => {
    let stored = false;
    const fixture = await createFileRouteFixture({
      putPrivateObject: async () => { stored = true; }
    });

    const response = await uploadFile(fixture.baseUrl, 'file', 'MZ executable payload', 'notes.txt');
    expect(response.status).toBe(400);
    expect(stored).toBe(false);
  });

  it('returns HTTP 503 at capacity and accepts another upload after storage completes', async () => {
    let finishStorage!: () => void;
    const storagePending = new Promise<void>((resolve) => { finishStorage = resolve; });
    let storageStarted!: () => void;
    const started = new Promise<void>((resolve) => { storageStarted = resolve; });
    const fixture = await createFileRouteFixture({
      putPrivateObject: async () => {
        storageStarted();
        await storagePending;
      }
    });

    const firstUpload = uploadFile(fixture.baseUrl);
    await started;
    const atCapacity = await uploadFile(fixture.baseUrl);
    expect(atCapacity.status).toBe(503);
    expect(atCapacity.headers.get('retry-after')).toBe('5');
    expect(fixture.gate.activeCount).toBe(1);

    finishStorage();
    expect((await firstUpload).status).toBe(201);
    expect(fixture.gate.activeCount).toBe(0);
    expect((await uploadFile(fixture.baseUrl)).status).toBe(201);
  });

  it('releases capacity after a client disconnects during multipart upload', async () => {
    const fixture = await createFileRouteFixture();
    const address = new URL(fixture.baseUrl);
    const req = httpRequest({
      hostname: address.hostname,
      port: address.port,
      path: '/api/meetings/meeting_test/files',
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=orea-test-boundary' }
    });
    req.on('error', () => {});
    req.write('--orea-test-boundary\r\nContent-Disposition: form-data; name="file"; filename="partial.txt"\r\nContent-Type: text/plain\r\n\r\npartial');
    await waitUntil(() => fixture.gate.activeCount === 1);
    req.destroy();
    await waitUntil(() => fixture.gate.activeCount === 0);
    expect((await uploadFile(fixture.baseUrl)).status).toBe(201);
  });

  it('releases capacity after Multer rejects an unexpected file field', async () => {
    const fixture = await createFileRouteFixture();
    expect((await uploadFile(fixture.baseUrl, 'unexpected')).status).toBe(400);
    expect(fixture.gate.activeCount).toBe(0);
    expect((await uploadFile(fixture.baseUrl)).status).toBe(201);
    expect(fixture.gate.activeCount).toBe(0);
  });

  it('releases capacity after storage rejects a file', async () => {
    let failStorage = true;
    const fixture = await createFileRouteFixture({
      putPrivateObject: async () => {
        if (failStorage) throw new Error('synthetic storage failure');
      }
    });

    expect((await uploadFile(fixture.baseUrl)).status).toBe(500);
    expect(fixture.gate.activeCount).toBe(0);
    failStorage = false;
    expect((await uploadFile(fixture.baseUrl)).status).toBe(201);
    expect(fixture.gate.activeCount).toBe(0);
  });
});
