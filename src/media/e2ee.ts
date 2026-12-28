/**
 * Client-side media frame encryption controller using WebRTC Encoded Transforms
 * (RTCRtpScriptTransform with createEncodedStreams Chromium fallback).
 *
 * Key establishment uses ephemeral ECDH P-256 keypairs + HKDF-SHA-256 pairwise wrapping keys
 * so raw media keys are never transmitted in plaintext over the signaling channel.
 * Active signaling-server MITM protection relies on peers verifying 128-bit safety fingerprints.
 */

export type E2EEStatus = 'off' | 'initializing' | 'active' | 'error';

export const MAX_E2EE_EPOCH = 0xffffffff;

export interface E2EEErrorInfo {
  operation: 'encrypt' | 'decrypt' | 'key-import' | 'worker';
  reason: string;
  count: number;
}

export interface E2EEState {
  supported: boolean;
  enabled: boolean;
  status: E2EEStatus;
  error: string | null;
  keyB64: string | null;
  epoch: number;
  fingerprint: string | null;
}

export interface E2EEKeyExchangeIdentity {
  privateKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
}

export interface WrappedRoomKeyEnvelope {
  ciphertextB64: string;
  ivB64: string;
  epoch: number;
  senderPubKeyJwk: JsonWebKey;
  coordinatorId?: string;
}

export interface MediaE2EEEventHandlers {
  onStatusChange?: (status: E2EEStatus, reason?: string) => void;
  onError?: (error: E2EEErrorInfo) => void;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function formatHexGroups(bytes: Uint8Array): string {
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return hex.match(/.{1,4}/g)?.join('-') || hex;
}

export function isValidP256Jwk(jwk: unknown): jwk is JsonWebKey {
  if (!jwk || typeof jwk !== 'object') return false;
  const candidate = jwk as JsonWebKey;
  const b64url = /^[A-Za-z0-9_-]{16,128}$/;
  return (
    candidate.kty === 'EC' &&
    candidate.crv === 'P-256' &&
    typeof candidate.x === 'string' &&
    typeof candidate.y === 'string' &&
    b64url.test(candidate.x) &&
    b64url.test(candidate.y) &&
    candidate.d === undefined
  );
}

export function isValidEpoch(epoch: unknown): epoch is number {
  return typeof epoch === 'number' && Number.isInteger(epoch) && epoch >= 1 && epoch <= MAX_E2EE_EPOCH;
}

export function nextSafeEpoch(currentEpoch: number): number {
  if (!isValidEpoch(currentEpoch)) return 1;
  if (currentEpoch >= MAX_E2EE_EPOCH) {
    throw new Error('Maximum E2EE key epoch reached; please start a new meeting session to re-key.');
  }
  return currentEpoch + 1;
}

/**
 * Deterministically elects a single room-key coordinator (lexicographically lowest participant ID).
 * All room key creation and rotation requests route through this coordinator to avoid split keys.
 */
export function getRoomKeyCoordinatorId(participantIds: string[], selfId: string): string {
  const candidates = new Set<string>();
  for (const raw of participantIds) {
    const clean = (raw || '').trim();
    if (clean && clean !== 'usr_me') candidates.add(clean);
  }
  const cleanSelf = (selfId || '').trim();
  if (cleanSelf && cleanSelf !== 'usr_me') candidates.add(cleanSelf);
  if (candidates.size === 0) return cleanSelf;
  return Array.from(candidates).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
}

export interface RoomKeyDecisionInput {
  hasCanonicalKey: boolean;
  currentEpoch: number;
  currentCoordinatorId: string | null;
  expectedCoordinatorId: string;
  incomingEpoch: number;
  incomingCoordinatorId: string;
}

/**
 * Deterministic acceptance & conflict-resolution rule for incoming wrapped room keys:
 * - Strictly higher epochs win so late-discovered rotations converge.
 * - On same-epoch ties, the lexicographically lower coordinatorId wins deterministically.
 * - Before any canonical key is installed, only the elected coordinator establishes it.
 */
export function shouldAcceptRoomKeyEnvelope(input: RoomKeyDecisionInput): boolean {
  if (!isValidEpoch(input.incomingEpoch)) return false;
  if (!input.hasCanonicalKey) {
    return input.incomingCoordinatorId === input.expectedCoordinatorId;
  }
  if (input.incomingEpoch > input.currentEpoch) {
    return true;
  }
  if (input.incomingEpoch < input.currentEpoch) {
    return false;
  }
  // Same-epoch conflict: break ties deterministically by lexicographically smaller coordinatorId
  if (!input.currentCoordinatorId) {
    return input.incomingCoordinatorId === input.expectedCoordinatorId;
  }
  return input.incomingCoordinatorId < input.currentCoordinatorId;
}

export function supportsMediaE2EE(): boolean {
  if (typeof window === 'undefined') return false;
  const hasScriptTransform = 'RTCRtpScriptTransform' in window;
  const hasLegacyEncodedStreams =
    typeof RTCRtpSender !== 'undefined' &&
    'createEncodedStreams' in RTCRtpSender.prototype;
  return hasScriptTransform || hasLegacyEncodedStreams;
}

export function requiresLegacyEncodedStreamsFlag(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    !('RTCRtpScriptTransform' in window) &&
    typeof RTCRtpSender !== 'undefined' &&
    'createEncodedStreams' in RTCRtpSender.prototype
  );
}

export function generateRoomKeyBase64(): string {
  const bytes = new Uint8Array(16); // AES-128-GCM media frame key
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

export async function generateKeyExchangeIdentity(): Promise<E2EEKeyExchangeIdentity> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicKeyJwk
  };
}

export async function derivePairwiseWrappingKey(
  localPrivateKey: CryptoKey,
  peerPublicKeyJwk: JsonWebKey,
  roomContext = ''
): Promise<CryptoKey> {
  if (!isValidP256Jwk(peerPublicKeyJwk)) {
    throw new Error('Invalid peer ECDH public key');
  }
  const peerKey = await crypto.subtle.importKey(
    'jwk',
    peerPublicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    localPrivateKey,
    256
  );
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const encoder = new TextEncoder();
  const saltBytes = encoder.encode(`orea-meet-e2ee-salt:${roomContext}`);
  const infoBytes = encoder.encode('orea-meet-e2ee-key-wrap-v1');
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: infoBytes },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapRoomKeyForPeer(
  roomKeyB64: string,
  wrappingKey: CryptoKey,
  epoch: number,
  senderPubKeyJwk: JsonWebKey,
  coordinatorId?: string
): Promise<WrappedRoomKeyEnvelope> {
  if (!isValidEpoch(epoch)) {
    throw new Error('Invalid key epoch for wrapping');
  }
  const rawRoomKey = base64ToBytes(roomKeyB64);
  if (rawRoomKey.byteLength !== 16) {
    throw new Error('Room media key must be 16 bytes');
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = new Uint8Array(4);
  new DataView(aad.buffer).setUint32(0, epoch, false);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    wrappingKey,
    rawRoomKey.buffer as ArrayBuffer
  );
  return {
    ciphertextB64: bytesToBase64(new Uint8Array(encrypted)),
    ivB64: bytesToBase64(iv),
    epoch,
    senderPubKeyJwk,
    ...(coordinatorId ? { coordinatorId } : {})
  };
}

export async function unwrapRoomKeyFromPeer(
  envelope: WrappedRoomKeyEnvelope,
  wrappingKey: CryptoKey
): Promise<{ keyB64: string; epoch: number }> {
  if (!envelope || !isValidEpoch(envelope.epoch)) {
    throw new Error('Invalid wrapped room key epoch');
  }
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const aad = new Uint8Array(4);
  new DataView(aad.buffer).setUint32(0, envelope.epoch, false);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer>, additionalData: aad },
    wrappingKey,
    ciphertext as Uint8Array<ArrayBuffer>
  );
  const rawKey = new Uint8Array(decrypted);
  if (rawKey.byteLength !== 16) {
    throw new Error('Unwrapped room media key has invalid length');
  }
  return { keyB64: bytesToBase64(rawKey), epoch: envelope.epoch };
}

/**
 * Derives a 128-bit (16-byte / 32-hex-char) SHA-256 fingerprint for out-of-band verification.
 */
export async function deriveKeyFingerprint(keyB64: string): Promise<string> {
  try {
    const bytes = base64ToBytes(keyB64);
    const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
    return formatHexGroups(new Uint8Array(digest).slice(0, 16));
  } catch {
    return '';
  }
}

/**
 * Derives a 128-bit symmetric safety code from two peers' ephemeral ECDH P-256 public keys.
 * If both peers see the exact same code, no signaling-server MITM altered either public key.
 */
export async function derivePairwiseVerificationCode(
  localPubKeyJwk: JsonWebKey,
  peerPubKeyJwk: JsonWebKey
): Promise<string> {
  const serialize = (k: JsonWebKey) => `${k.crv || ''}:${k.x || ''}:${k.y || ''}`;
  const ordered = [serialize(localPubKeyJwk), serialize(peerPubKeyJwk)].sort().join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ordered));
  return formatHexGroups(new Uint8Array(digest).slice(0, 16));
}

export class MediaE2EEController {
  private worker: Worker | null = null;
  private attachedSenders = new WeakSet<RTCRtpSender>();
  private attachedReceivers = new WeakSet<RTCRtpReceiver>();
  private enabled = false;
  private keyB64: string | null = null;
  private epoch = 1;
  private status: E2EEStatus = 'off';
  private lastError: string | null = null;
  private handlers: MediaE2EEEventHandlers = {};

  constructor(handlers: MediaE2EEEventHandlers = {}) {
    this.handlers = handlers;
    if (supportsMediaE2EE() && typeof Worker !== 'undefined') {
      try {
        const worker = new Worker('/e2ee-worker.js');
        worker.onmessage = (event: MessageEvent) => {
          const data = event.data || {};
          if (data.type === 'e2ee-status') {
            const nextStatus: E2EEStatus =
              data.status === 'active' || data.status === 'error' || data.status === 'off'
                ? data.status
                : 'initializing';
            this.status = nextStatus;
            this.lastError = nextStatus === 'error' ? String(data.reason || 'Media encryption error') : null;
            this.handlers.onStatusChange?.(nextStatus, this.lastError || undefined);
          } else if (data.type === 'e2ee-error') {
            const op: E2EEErrorInfo['operation'] =
              data.operation === 'encrypt' || data.operation === 'decrypt' || data.operation === 'key-import'
                ? data.operation
                : 'worker';
            const reason = String(data.reason || 'Media frame encryption failed');
            const count = typeof data.count === 'number' ? data.count : 1;
            if (op === 'encrypt' || op === 'key-import') {
              this.status = 'error';
              this.lastError = reason;
              this.handlers.onStatusChange?.('error', reason);
            }
            this.handlers.onError?.({ operation: op, reason, count });
          }
        };
        worker.onerror = (event: ErrorEvent) => {
          const reason = event?.message || 'Media encryption worker failed';
          this.status = 'error';
          this.lastError = reason;
          this.handlers.onStatusChange?.('error', reason);
          this.handlers.onError?.({ operation: 'worker', reason, count: 1 });
        };
        this.worker = worker;
      } catch (err: any) {
        const reason = err?.message || 'Media encryption worker initialization failed';
        console.warn('[E2EE] Worker initialization failed:', err);
        this.worker = null;
        this.status = 'error';
        this.lastError = reason;
        this.handlers.onStatusChange?.('error', reason);
      }
    }
  }

  public setEventHandlers(handlers: MediaE2EEEventHandlers) {
    this.handlers = handlers;
  }

  public getStatus(): E2EEStatus {
    return this.status;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getEpoch(): number {
    return this.epoch;
  }

  public isAvailable(): boolean {
    return Boolean(this.worker && supportsMediaE2EE());
  }

  public isEncryptionActive(): boolean {
    return this.isAvailable() && this.enabled && this.status === 'active';
  }

  public updateKey(enabled: boolean, keyB64: string | null, epoch = 1, allowReset = false) {
    this.enabled = enabled;
    this.keyB64 = keyB64;
    if (isValidEpoch(epoch)) {
      this.epoch = epoch;
    }
    if (!enabled) {
      this.status = 'off';
      this.lastError = null;
      this.handlers.onStatusChange?.('off');
    } else if (!this.worker) {
      this.status = 'error';
      this.lastError = 'Media encryption worker unavailable';
      this.handlers.onStatusChange?.('error', this.lastError);
      return;
    } else if (!keyB64) {
      this.status = 'error';
      this.lastError = 'Missing media encryption key';
      this.handlers.onStatusChange?.('error', this.lastError);
    } else {
      this.status = 'initializing';
      this.lastError = null;
      this.handlers.onStatusChange?.('initializing');
    }

    if (this.worker) {
      this.worker.postMessage({
        type: 'set-key',
        enabled,
        keyB64,
        epoch,
        allowReset
      });
    }
  }

  public attachSender(sender: RTCRtpSender) {
    if (!this.worker || !this.enabled || !this.keyB64 || this.attachedSenders.has(sender)) return;
    this.attachedSenders.add(sender);

    try {
      const Win = window as any;
      if ('RTCRtpScriptTransform' in window && 'transform' in sender) {
        (sender as any).transform = new Win.RTCRtpScriptTransform(this.worker, {
          operation: 'encrypt',
          enabled: this.enabled,
          keyB64: this.keyB64,
          epoch: this.epoch
        });
      } else if (typeof (sender as any).createEncodedStreams === 'function') {
        const streams = (sender as any).createEncodedStreams();
        this.worker.postMessage(
          {
            type: 'encoded-stream',
            operation: 'encrypt',
            readable: streams.readable,
            writable: streams.writable
          },
          [streams.readable, streams.writable]
        );
      }
    } catch (err: any) {
      const reason = err?.message || 'Sender frame encryption transform could not be attached';
      console.warn('[E2EE] Sender transform attach failed:', err);
      this.status = 'error';
      this.lastError = reason;
      this.handlers.onStatusChange?.('error', reason);
      this.handlers.onError?.({ operation: 'encrypt', reason, count: 1 });
    }
  }

  public attachReceiver(receiver: RTCRtpReceiver) {
    if (!this.worker || !this.enabled || !this.keyB64 || this.attachedReceivers.has(receiver)) return;
    this.attachedReceivers.add(receiver);

    try {
      const Win = window as any;
      if ('RTCRtpScriptTransform' in window && 'transform' in receiver) {
        (receiver as any).transform = new Win.RTCRtpScriptTransform(this.worker, {
          operation: 'decrypt',
          enabled: this.enabled,
          keyB64: this.keyB64,
          epoch: this.epoch
        });
      } else if (typeof (receiver as any).createEncodedStreams === 'function') {
        const streams = (receiver as any).createEncodedStreams();
        this.worker.postMessage(
          {
            type: 'encoded-stream',
            operation: 'decrypt',
            readable: streams.readable,
            writable: streams.writable
          },
          [streams.readable, streams.writable]
        );
      }
    } catch (err: any) {
      const reason = err?.message || 'Receiver frame decryption transform could not be attached';
      console.warn('[E2EE] Receiver transform attach failed:', err);
      this.handlers.onError?.({ operation: 'decrypt', reason, count: 1 });
    }
  }

  public attachPeerConnection(pc: RTCPeerConnection) {
    if (!this.worker || !this.enabled || !this.keyB64) return;
    try {
      pc.getSenders().forEach((s) => this.attachSender(s));
      pc.getReceivers().forEach((r) => this.attachReceiver(r));
    } catch {}
  }

  public destroy() {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {}
      this.worker = null;
    }
    this.status = 'off';
    this.lastError = null;
  }
}
