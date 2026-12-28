import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  deriveKeyFingerprint,
  derivePairwiseVerificationCode,
  derivePairwiseWrappingKey,
  generateKeyExchangeIdentity,
  generateRoomKeyBase64,
  getRoomKeyCoordinatorId,
  isValidP256Jwk,
  nextSafeEpoch,
  shouldAcceptRoomKeyEnvelope,
  unwrapRoomKeyFromPeer,
  wrapRoomKeyForPeer,
  MAX_E2EE_EPOCH
} from '../src/media/e2ee';

const WORKER_PATH = path.resolve(process.cwd(), 'public/e2ee-worker.js');
const workerCode = fs.readFileSync(WORKER_PATH, 'utf8');

function createWorkerHarness(options?: { failEncrypt?: boolean }) {
  const messages: any[] = [];
  const subtle = options?.failEncrypt
    ? {
        importKey: webcrypto.subtle.importKey.bind(webcrypto.subtle),
        decrypt: webcrypto.subtle.decrypt.bind(webcrypto.subtle),
        encrypt: async () => {
          throw new Error('Synthetic encryption failure');
        }
      }
    : webcrypto.subtle;

  const selfObj: any = {
    onmessage: null,
    onrtctransform: null,
    postMessage: (msg: any) => {
      messages.push(msg);
    }
  };

  const sandbox = {
    self: selfObj,
    crypto: {
      subtle,
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto)
    },
    atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
    btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
    TransformStream,
    Uint8Array,
    DataView,
    Map,
    Set,
    Date
  };

  vm.runInNewContext(workerCode, sandbox, { filename: 'public/e2ee-worker.js' });

  async function runTransform(operation: 'encrypt' | 'decrypt', frameData: Uint8Array) {
    const enqueued: Uint8Array[] = [];
    let completePipeline!: () => void;
    let failPipeline!: (reason: unknown) => void;
    const pipelineComplete = new Promise<void>((resolve, reject) => {
      completePipeline = resolve;
      failPipeline = reject;
    });
    const readable = new ReadableStream({
      start(controller) {
        controller.enqueue({
          data: frameData.buffer.slice(frameData.byteOffset, frameData.byteOffset + frameData.byteLength)
        });
        controller.close();
      }
    });
    const writable = new WritableStream({
      write(chunk: any) {
        enqueued.push(new Uint8Array(chunk.data));
      },
      close() {
        completePipeline();
      },
      abort(reason: unknown) {
        failPipeline(reason);
      }
    });

    await selfObj.onmessage({
      data: {
        type: 'encoded-stream',
        operation,
        readable,
        writable
      }
    });

    await pipelineComplete;
    return enqueued;
  }

  async function runTransformBatch(operation: 'encrypt' | 'decrypt', frames: Uint8Array[]) {
    const enqueued: Uint8Array[] = [];
    const readable = new ReadableStream({
      start(controller) {
        for (const frameData of frames) {
          controller.enqueue({
            data: frameData.buffer.slice(frameData.byteOffset, frameData.byteOffset + frameData.byteLength)
          });
        }
        controller.close();
      }
    });
    const writable = new WritableStream({
      write(chunk: any) {
        enqueued.push(new Uint8Array(chunk.data));
      }
    });

    await selfObj.onmessage({
      data: {
        type: 'encoded-stream',
        operation,
        readable,
        writable
      }
    });

    // Wait for readable/writable pipeline to flush all frames
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (enqueued.length >= frames.length) break;
    }
    return enqueued;
  }

  async function sendKey(enabled: boolean, keyB64: string | null, epoch?: number, allowReset = false) {
    await selfObj.onmessage({
      data: { type: 'set-key', enabled, keyB64, epoch, allowReset }
    });
  }

  function triggerRtcTransform(event: any) {
    return selfObj.onrtctransform(event);
  }

  return { messages, sendKey, runTransform, runTransformBatch, triggerRtcTransform };
}

function randomKeyB64(): string {
  const raw = new Uint8Array(16);
  webcrypto.getRandomValues(raw);
  return Buffer.from(raw).toString('base64');
}

describe('public/e2ee-worker.js fail-closed encryption, 32-bit epoch & replay defense', () => {
  it('encrypts and decrypts frames with a 32-bit big-endian epoch header bound via AAD', async () => {
    const harness = createWorkerHarness();
    const key = randomKeyB64();
    const highEpoch = 0x10203040;
    const plaintext = new TextEncoder().encode('hello-encrypted-frame');

    await harness.sendKey(true, key, highEpoch);
    expect(harness.messages).toContainEqual({ type: 'e2ee-status', status: 'active', epoch: highEpoch });

    const encryptedFrames = await harness.runTransform('encrypt', plaintext);
    expect(encryptedFrames).toHaveLength(1);
    const enc = encryptedFrames[0];
    expect(enc[0]).toBe(0x4f);
    expect(enc[1]).toBe(0x45);
    expect(new DataView(enc.buffer, enc.byteOffset, enc.byteLength).getUint32(2, false)).toBe(highEpoch);
    expect(Buffer.from(enc).includes(Buffer.from(plaintext))).toBe(false);

    // First decrypt succeeds
    const decryptedFrames = await harness.runTransform('decrypt', enc);
    expect(decryptedFrames).toHaveLength(1);
    expect(new TextDecoder().decode(decryptedFrames[0])).toBe('hello-encrypted-frame');

    // Exact replay of the same encrypted frame is dropped
    const replayedFrames = await harness.runTransform('decrypt', enc);
    expect(replayedFrames).toHaveLength(0);
  });

  it('rejects frames whose 32-bit epoch header was tampered with', async () => {
    const harness = createWorkerHarness();
    const key = randomKeyB64();
    const plaintext = new TextEncoder().encode('integrity-check-frame');

    await harness.sendKey(true, key, 100);
    const [enc] = await harness.runTransform('encrypt', plaintext);
    const tampered = new Uint8Array(enc);
    tampered[5] ^= 0x01; // flip lowest bit of epoch

    const decrypted = await harness.runTransform('decrypt', tampered);
    expect(decrypted).toHaveLength(0);
  });

  it('supports key rotation with previous-epoch grace and rejects stale epoch downgrades', async () => {
    const harness = createWorkerHarness();
    const key1 = randomKeyB64();
    const key2 = randomKeyB64();

    await harness.sendKey(true, key1, 5);
    const [frameOld] = await harness.runTransform('encrypt', new TextEncoder().encode('old-epoch-frame'));

    // Rotate forward to epoch 6
    await harness.sendKey(true, key2, 6);
    const [frameNew] = await harness.runTransform('encrypt', new TextEncoder().encode('new-epoch-frame'));

    // Previous epoch still decrypts inside grace window
    const decOld = await harness.runTransform('decrypt', frameOld);
    expect(decOld).toHaveLength(1);
    expect(new TextDecoder().decode(decOld[0])).toBe('old-epoch-frame');

    // New epoch decrypts normally
    const decNew = await harness.runTransform('decrypt', frameNew);
    expect(decNew).toHaveLength(1);
    expect(new TextDecoder().decode(decNew[0])).toBe('new-epoch-frame');

    // Stale epoch downgrade rejected without allowReset
    await harness.sendKey(true, key1, 4);
    expect(harness.messages.some((m) => m.type === 'e2ee-error' && /Rejected stale key epoch 4/.test(m.reason))).toBe(true);
  });

  it('drops frames and reports an error if encryption throws (no fail-open plaintext)', async () => {
    const harness = createWorkerHarness({ failEncrypt: true });
    const key = randomKeyB64();

    await harness.sendKey(true, key, 1);
    const output = await harness.runTransform('encrypt', new TextEncoder().encode('secret-audio-frame'));

    expect(output).toHaveLength(0);
    expect(
      harness.messages.some(
        (m) => m.type === 'e2ee-error' && m.operation === 'encrypt' && /Synthetic encryption failure/.test(m.reason)
      )
    ).toBe(true);
  });

  it('drops frames when enabled with missing/invalid key and drops unencrypted incoming frames', async () => {
    const harness = createWorkerHarness();
    const plaintext = new TextEncoder().encode('secret-video-frame');

    await harness.sendKey(true, null, 1);
    expect(await harness.runTransform('encrypt', plaintext)).toHaveLength(0);

    await harness.sendKey(true, 'invalid-short-key', 1);
    expect(await harness.runTransform('encrypt', plaintext)).toHaveLength(0);

    await harness.sendKey(true, randomKeyB64(), 2, true);
    expect(await harness.runTransform('decrypt', plaintext)).toHaveLength(0);
  });
});

describe('ECDH P-256 + HKDF-SHA-256 key wrapping & 128-bit safety fingerprints', () => {
  it('wraps and unwraps a room key between two peers without exposing raw key material', async () => {
    const alice = await generateKeyExchangeIdentity();
    const bob = await generateKeyExchangeIdentity();
    const roomKey = generateRoomKeyBase64();
    const epoch = 42;

    const aliceWrapKey = await derivePairwiseWrappingKey(alice.privateKey, bob.publicKeyJwk, 'room-123');
    const envelope = await wrapRoomKeyForPeer(roomKey, aliceWrapKey, epoch, alice.publicKeyJwk);

    expect(envelope.ciphertextB64).not.toBe(roomKey);
    expect(envelope.epoch).toBe(epoch);

    const bobWrapKey = await derivePairwiseWrappingKey(bob.privateKey, alice.publicKeyJwk, 'room-123');
    const unwrapped = await unwrapRoomKeyFromPeer(envelope, bobWrapKey);
    expect(unwrapped).toEqual({ keyB64: roomKey, epoch });

    // 128-bit fingerprints (32 hex characters formatted in 8 groups of 4)
    const roomFp = await deriveKeyFingerprint(roomKey);
    expect(roomFp).toMatch(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/);

    // Pairwise safety code is symmetric for both peers
    const aliceCode = await derivePairwiseVerificationCode(alice.publicKeyJwk, bob.publicKeyJwk);
    const bobCode = await derivePairwiseVerificationCode(bob.publicKeyJwk, alice.publicKeyJwk);
    expect(aliceCode).toBe(bobCode);
    expect(aliceCode).toMatch(/^([0-9A-F]{4}-){7}[0-9A-F]{4}$/);

    // Safe epoch rollover guard rejects incrementing beyond uint32 max
    expect(() => nextSafeEpoch(MAX_E2EE_EPOCH)).toThrow(/Maximum E2EE key epoch/);
  });

  it('drops replayed frames well beyond the previous 512-IV limit using the 16,384-IV ring buffer', async () => {
    const harness = createWorkerHarness();
    const key = randomKeyB64();
    await harness.sendKey(true, key, 10);

    const totalFrames = 1100;
    const plaintexts = Array.from({ length: totalFrames }, (_, i) =>
      new TextEncoder().encode(`frame-${i}`)
    );

    const encrypted = await harness.runTransformBatch('encrypt', plaintexts);
    expect(encrypted).toHaveLength(totalFrames);

    // Decrypt all 1,100 distinct frames — all should succeed
    const decrypted = await harness.runTransformBatch('decrypt', encrypted);
    expect(decrypted).toHaveLength(totalFrames);

    // Replay frame #0 (well past the old 512-IV cache limit) — must still be dropped
    const replayed = await harness.runTransform('decrypt', encrypted[0]);
    expect(replayed).toHaveLength(0);
  });

  it('elects one deterministic room-key coordinator and resolves same-epoch conflicts cleanly', async () => {
    // Independent of input order, lowest lexicographical ID wins (excluding empty & usr_me)
    expect(getRoomKeyCoordinatorId(['usr_charlie', 'usr_me', '', 'usr_bob'], 'usr_alice')).toBe('usr_alice');
    expect(getRoomKeyCoordinatorId(['usr_bob', 'usr_alice'], 'usr_charlie')).toBe('usr_alice');
    expect(getRoomKeyCoordinatorId(['usr_me'], 'usr_alice')).toBe('usr_alice');

    // Before a canonical key exists, only the elected coordinator can establish it
    expect(
      shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: false,
        currentEpoch: 0,
        currentCoordinatorId: null,
        expectedCoordinatorId: 'usr_alice',
        incomingEpoch: 1,
        incomingCoordinatorId: 'usr_bob'
      })
    ).toBe(false);

    expect(
      shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: false,
        currentEpoch: 0,
        currentCoordinatorId: null,
        expectedCoordinatorId: 'usr_alice',
        incomingEpoch: 1,
        incomingCoordinatorId: 'usr_alice'
      })
    ).toBe(true);

    // Higher epoch always wins once canonical key exists
    expect(
      shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: true,
        currentEpoch: 2,
        currentCoordinatorId: 'usr_alice',
        expectedCoordinatorId: 'usr_alice',
        incomingEpoch: 3,
        incomingCoordinatorId: 'usr_alice'
      })
    ).toBe(true);

    // Lower epoch is always rejected
    expect(
      shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: true,
        currentEpoch: 3,
        currentCoordinatorId: 'usr_alice',
        expectedCoordinatorId: 'usr_alice',
        incomingEpoch: 2,
        incomingCoordinatorId: 'usr_alice'
      })
    ).toBe(false);

    // Same-epoch conflict breaks ties in favor of lexicographically lower coordinatorId
    expect(
      shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: true,
        currentEpoch: 3,
        currentCoordinatorId: 'usr_charlie',
        expectedCoordinatorId: 'usr_alice',
        incomingEpoch: 3,
        incomingCoordinatorId: 'usr_alice'
      })
    ).toBe(true);

    expect(
      shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: true,
        currentEpoch: 3,
        currentCoordinatorId: 'usr_alice',
        expectedCoordinatorId: 'usr_alice',
        incomingEpoch: 3,
        incomingCoordinatorId: 'usr_charlie'
      })
    ).toBe(false);
  });

  it('validates P-256 public JWKs strictly and rejects private or malformed keys', async () => {
    const id = await generateKeyExchangeIdentity();
    expect(isValidP256Jwk(id.publicKeyJwk)).toBe(true);
    expect(isValidP256Jwk({ ...id.publicKeyJwk, d: 'secret-private-scalar' })).toBe(false);
    expect(isValidP256Jwk({ kty: 'EC', crv: 'P-384', x: id.publicKeyJwk.x, y: id.publicKeyJwk.y })).toBe(false);
    expect(isValidP256Jwk({ kty: 'EC', crv: 'P-256', x: 'short', y: 'short' })).toBe(false);
    expect(isValidP256Jwk(null)).toBe(false);
  });

  it('resets replay cache on same-epoch allowReset and prevents onrtctransform from overwriting active epochs', async () => {
    const harness = createWorkerHarness();
    const key1 = generateRoomKeyBase64();
    const key2 = generateRoomKeyBase64();

    await harness.sendKey(true, key1, 1);
    await harness.sendKey(true, key2, 2);

    // Attaching a new RTCRtpScriptTransform with stale epoch 1 options must NOT overwrite epoch 2
    const outChunks: Uint8Array[] = [];
    const readable = new ReadableStream({
      start(c) {
        c.enqueue({ data: new TextEncoder().encode('frame-epoch-2').buffer });
        c.close();
      }
    });
    const writable = new WritableStream({
      write(chunk: any) {
        outChunks.push(new Uint8Array(chunk.data));
      }
    });
    harness.triggerRtcTransform({
      transformer: {
        options: { operation: 'encrypt', enabled: true, keyB64: key1, epoch: 1 },
        readable,
        writable
      }
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(outChunks).toHaveLength(1);
    const header = outChunks[0];
    const headerEpoch =
      ((header[2] << 24) | (header[3] << 16) | (header[4] << 8) | header[5]) >>> 0;
    expect(headerEpoch).toBe(2);

    // allowReset at same epoch cleanly replaces key and drops previousKey
    const canonicalKey = generateRoomKeyBase64();
    await harness.sendKey(true, canonicalKey, 2, true);
    const decryptOld = await harness.runTransform('decrypt', outChunks[0]);
    expect(decryptOld).toHaveLength(0);
  });
});
