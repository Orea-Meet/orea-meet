/* Orea Meet Client-Side Media Frame Encryption Worker (RTCRtpScriptTransform + Encoded Streams)
 * Frame header format (18 bytes): [MAGIC_0(1), MAGIC_1(1), epoch_uint32_be(4), iv(12)]
 * AAD binds the 6-byte header [MAGIC_0, MAGIC_1, epoch(4)] into AES-128-GCM authentication.
 */

const MAGIC_0 = 0x4f; // 'O'
const MAGIC_1 = 0x45; // 'E'
const EPOCH_BYTES = 4;
const IV_BYTES = 12;
const AAD_LEN = 2 + EPOCH_BYTES; // 6 bytes
const HEADER_LEN = AAD_LEN + IV_BYTES; // 18 bytes
const MAX_UINT32 = 0xffffffff;
const ERROR_REPORT_INTERVAL_MS = 2000;
const PREVIOUS_KEY_GRACE_MS = 10000;
const MAX_SEEN_IVS_PER_EPOCH = 16384; // ~3.4 min at 80 fps (30 video + 50 audio), O(1) circular buffer

const state = {
  enabled: false,
  epoch: 0,
  currentKey: null,
  previousKey: null,
  previousEpoch: 0,
  previousKeyExpiresAt: 0,
  seenIvQueues: new Map(), // epoch -> { set: Set<string>, ring: string[] }
  encryptErrorCount: 0,
  decryptErrorCount: 0,
  lastEncryptReportAt: 0,
  lastDecryptReportAt: 0,
  keyImportQueue: Promise.resolve(),
  pendingKeyImport: null
};

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function isValidEpoch(val) {
  return typeof val === 'number' && Number.isInteger(val) && val >= 1 && val <= MAX_UINT32;
}

function writeHeaderPrefix(target, epoch) {
  target[0] = MAGIC_0;
  target[1] = MAGIC_1;
  target[2] = (epoch >>> 24) & 0xff;
  target[3] = (epoch >>> 16) & 0xff;
  target[4] = (epoch >>> 8) & 0xff;
  target[5] = epoch & 0xff;
}

function readEpochFromHeader(view) {
  return (((view[2] << 24) | (view[3] << 16) | (view[4] << 8) | view[5]) >>> 0);
}

function getEpochIvCache(epoch) {
  let cache = state.seenIvQueues.get(epoch);
  if (!cache) {
    // Keep caches bounded to at most current + previous epoch
    if (state.seenIvQueues.size >= 4) {
      for (const cachedEpoch of state.seenIvQueues.keys()) {
        if (cachedEpoch !== state.epoch && cachedEpoch !== state.previousEpoch) {
          state.seenIvQueues.delete(cachedEpoch);
        }
      }
    }
    cache = { set: new Set(), ring: new Array(MAX_SEEN_IVS_PER_EPOCH), cursor: 0, count: 0 };
    state.seenIvQueues.set(epoch, cache);
  }
  return cache;
}

function isReplayAndRecordIv(epoch, ivHex) {
  const cache = getEpochIvCache(epoch);
  if (cache.set.has(ivHex)) {
    return true;
  }
  if (cache.count >= MAX_SEEN_IVS_PER_EPOCH) {
    const oldest = cache.ring[cache.cursor];
    if (oldest !== undefined) {
      cache.set.delete(oldest);
    }
  } else {
    cache.count += 1;
  }
  cache.ring[cache.cursor] = ivHex;
  cache.set.add(ivHex);
  cache.cursor = (cache.cursor + 1) % MAX_SEEN_IVS_PER_EPOCH;
  return false;
}

function pruneExpiredPreviousKey() {
  if (state.previousKey && state.previousKeyExpiresAt > 0 && Date.now() > state.previousKeyExpiresAt) {
    state.seenIvQueues.delete(state.previousEpoch);
    state.previousKey = null;
    state.previousEpoch = 0;
    state.previousKeyExpiresAt = 0;
  }
}

function reportStatus(status, reason) {
  try {
    self.postMessage({
      type: 'e2ee-status',
      status,
      epoch: state.epoch,
      ...(reason ? { reason: String(reason) } : {})
    });
  } catch {
    // Ignore messaging errors if worker context is closing
  }
}

function reportError(operation, reason, count) {
  const now = Date.now();
  const isEncrypt = operation === 'encrypt' || operation === 'key-import';
  const lastAt = isEncrypt ? state.lastEncryptReportAt : state.lastDecryptReportAt;
  if (count > 1 && now - lastAt < ERROR_REPORT_INTERVAL_MS) {
    return;
  }
  if (isEncrypt) {
    state.lastEncryptReportAt = now;
  } else {
    state.lastDecryptReportAt = now;
  }
  try {
    self.postMessage({
      type: 'e2ee-error',
      operation,
      reason: String(reason || 'Media frame transform failed'),
      count
    });
  } catch {
    // Ignore messaging errors if worker context is closing
  }
}

function applyKeyConfig(msg) {
  const run = async () => {
    if (typeof msg.enabled === 'boolean') {
      state.enabled = msg.enabled;
    }
    if (!msg.keyB64) {
      if (msg.enabled === false) {
        state.currentKey = null;
        state.previousKey = null;
        state.previousEpoch = 0;
        state.previousKeyExpiresAt = 0;
        state.epoch = 0;
        state.seenIvQueues.clear();
        state.encryptErrorCount = 0;
        state.decryptErrorCount = 0;
        reportStatus('off');
      } else {
        state.currentKey = null;
        reportStatus('error', 'Missing media encryption key');
        reportError('key-import', 'Missing media encryption key', 1);
      }
      return;
    }

    const incomingEpoch = msg.epoch === undefined ? (state.epoch > 0 ? state.epoch : 1) : msg.epoch;
    if (!isValidEpoch(incomingEpoch)) {
      reportStatus('error', 'Invalid key epoch (must be uint32 between 1 and 4294967295)');
      reportError('key-import', 'Invalid key epoch', 1);
      return;
    }

    // Prevent unsafe epoch rollover or downgrade unless explicitly resetting context
    if (!msg.allowReset && state.epoch > 0 && incomingEpoch < state.epoch) {
      reportError('key-import', `Rejected stale key epoch ${incomingEpoch} (current ${state.epoch})`, 1);
      return;
    }

    try {
      const raw = base64ToBytes(msg.keyB64);
      if (raw.byteLength !== 16) {
        throw new Error('AES-128-GCM key must be exactly 16 bytes');
      }
      const imported = await crypto.subtle.importKey(
        'raw',
        raw,
        { name: 'AES-GCM', length: 128 },
        false,
        ['encrypt', 'decrypt']
      );

      if (msg.allowReset) {
        state.previousKey = null;
        state.previousEpoch = 0;
        state.previousKeyExpiresAt = 0;
        state.seenIvQueues.clear();
      } else if (state.currentKey && incomingEpoch !== state.epoch) {
        state.previousKey = state.currentKey;
        state.previousEpoch = state.epoch;
        state.previousKeyExpiresAt = Date.now() + PREVIOUS_KEY_GRACE_MS;
      }

      state.currentKey = imported;
      state.epoch = incomingEpoch;
      state.encryptErrorCount = 0;
      state.decryptErrorCount = 0;
      state.lastEncryptReportAt = 0;
      state.lastDecryptReportAt = 0;
      reportStatus(state.enabled ? 'active' : 'off');
    } catch (err) {
      state.currentKey = null;
      const reason = (err && err.message) || 'Failed to import media encryption key';
      reportStatus('error', reason);
      reportError('key-import', reason, 1);
    }
  };

  const task = state.keyImportQueue.catch(() => {}).then(run);
  state.pendingKeyImport = task;
  state.keyImportQueue = task.finally(() => {
    if (state.pendingKeyImport === task) {
      state.pendingKeyImport = null;
    }
  });
  return task;
}

async function encryptFrame(encodedFrame, controller) {
  if (state.pendingKeyImport) {
    await state.pendingKeyImport.catch(() => {});
  }
  if (!state.enabled) {
    controller.enqueue(encodedFrame);
    return;
  }

  if (!encodedFrame || !encodedFrame.data || encodedFrame.data.byteLength === 0) {
    return;
  }

  // Fail closed: never forward plaintext frames when encryption is enabled without an active key
  if (!state.currentKey || !isValidEpoch(state.epoch)) {
    state.encryptErrorCount += 1;
    reportError('encrypt', 'Encryption key unavailable; frame dropped', state.encryptErrorCount);
    return;
  }

  try {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const aad = new Uint8Array(AAD_LEN);
    writeHeaderPrefix(aad, state.epoch);

    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      state.currentKey,
      encodedFrame.data
    );
    const cipherBytes = new Uint8Array(encrypted);
    const output = new Uint8Array(HEADER_LEN + cipherBytes.length);
    output.set(aad, 0);
    output.set(iv, AAD_LEN);
    output.set(cipherBytes, HEADER_LEN);
    encodedFrame.data = output.buffer;
    controller.enqueue(encodedFrame);
  } catch (err) {
    // Fail closed: drop the frame instead of sending an unencrypted frame
    state.encryptErrorCount += 1;
    const reason = (err && err.message) || 'Frame encryption failed; frame dropped';
    reportError('encrypt', reason, state.encryptErrorCount);
  }
}

async function decryptFrame(encodedFrame, controller) {
  if (state.pendingKeyImport) {
    await state.pendingKeyImport.catch(() => {});
  }
  if (!state.enabled) {
    controller.enqueue(encodedFrame);
    return;
  }

  if (!encodedFrame || !encodedFrame.data || encodedFrame.data.byteLength <= HEADER_LEN) {
    return;
  }

  const view = new Uint8Array(encodedFrame.data);
  if (view[0] !== MAGIC_0 || view[1] !== MAGIC_1) {
    // Fail closed: drop unencrypted frames while frame encryption is enabled
    return;
  }

  if (!state.currentKey) {
    return;
  }

  pruneExpiredPreviousKey();

  const frameEpoch = readEpochFromHeader(view);
  let candidateKey = null;
  if (frameEpoch === state.epoch) {
    candidateKey = state.currentKey;
  } else if (state.previousKey && frameEpoch === state.previousEpoch) {
    candidateKey = state.previousKey;
  } else {
    state.decryptErrorCount += 1;
    reportError('decrypt', `Rejected frame with unknown or expired epoch ${frameEpoch}`, state.decryptErrorCount);
    return;
  }

  const aad = view.subarray(0, AAD_LEN);
  const iv = view.subarray(AAD_LEN, HEADER_LEN);
  const ivHex = bytesToHex(iv);
  if (isReplayAndRecordIv(frameEpoch, ivHex)) {
    state.decryptErrorCount += 1;
    reportError('decrypt', 'Dropped replayed media frame', state.decryptErrorCount);
    return;
  }

  const ciphertext = view.subarray(HEADER_LEN);

  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      candidateKey,
      ciphertext
    );
    encodedFrame.data = decrypted;
    controller.enqueue(encodedFrame);
  } catch (err) {
    // Drop frames encrypted with an unknown or invalid key/tag or tampered epoch header
    state.decryptErrorCount += 1;
    const reason = (err && err.message) || 'Frame decryption failed; frame dropped';
    reportError('decrypt', reason, state.decryptErrorCount);
  }
}

function attachStreamTransform(readable, writable, operation) {
  const transform = new TransformStream({
    transform(chunk, controller) {
      if (operation === 'encrypt') {
        return encryptFrame(chunk, controller);
      }
      return decryptFrame(chunk, controller);
    }
  });
  readable.pipeThrough(transform).pipeTo(writable).catch(() => {});
}

self.onmessage = async (event) => {
  const data = event.data || {};
  if (data.type === 'set-key') {
    await applyKeyConfig(data);
    return;
  }
  if (data.type === 'encoded-stream' && data.readable && data.writable) {
    attachStreamTransform(data.readable, data.writable, data.operation === 'encrypt' ? 'encrypt' : 'decrypt');
  }
};

self.onrtctransform = (event) => {
  const transformer = event.transformer;
  const options = (transformer && transformer.options) || {};
  if (options.keyB64 && !state.currentKey && !state.pendingKeyImport && state.epoch === 0) {
    applyKeyConfig({
      enabled: options.enabled !== false,
      keyB64: options.keyB64,
      epoch: options.epoch || 1
    }).catch(() => {});
  }
  const operation = options.operation === 'encrypt' ? 'encrypt' : 'decrypt';
  attachStreamTransform(transformer.readable, transformer.writable, operation);
};
