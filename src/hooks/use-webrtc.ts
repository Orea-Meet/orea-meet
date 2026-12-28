import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Participant } from '../types';
import { MeetingWSClient } from '../lib/ws';
import {
  E2EEKeyExchangeIdentity,
  E2EEStatus,
  MAX_E2EE_EPOCH,
  MediaE2EEController,
  WrappedRoomKeyEnvelope,
  deriveKeyFingerprint,
  derivePairwiseVerificationCode,
  derivePairwiseWrappingKey,
  generateKeyExchangeIdentity,
  generateRoomKeyBase64,
  getRoomKeyCoordinatorId,
  isValidEpoch,
  isValidP256Jwk,
  nextSafeEpoch,
  requiresLegacyEncodedStreamsFlag,
  shouldAcceptRoomKeyEnvelope,
  supportsMediaE2EE,
  unwrapRoomKeyFromPeer,
  wrapRoomKeyForPeer
} from '../media/e2ee';

export type NetworkQualityTier = 'normal' | 'reduced' | 'low';
export type TransportMode = 'mesh' | 'mesh-adaptive' | 'sfu';

const SFU_THRESHOLD = 4; // Switch above 4 participants (>= 5)

/**
 * WebRTC room transport manager with:
 * - Ephemeral TURN / ICE server fetching from /api/ice-servers
 * - Full-mesh P2P for <= 4 participants and automatic SFU / adaptive multi-peer fallback above 4
 * - Ephemeral ECDH P-256 + HKDF-SHA-256 peer key wrapping with AES-128-GCM frames & 128-bit safety codes
 * - Audio packet prioritization & automatic getStats() packet-loss bitrate/resolution adaptation
 */
export interface UseWebRtcMeshArgs {
  id: string | undefined;
  myParticipantId: string;
  participants: Participant[] | undefined;
  localStreamRef: { current: MediaStream | null };
  screenStreamRef: { current: MediaStream | null };
  localStreamState: MediaStream | null;
  isScreenSharing: boolean;
  wsClientRef: { current: MeetingWSClient | null };
  lowBandwidth?: boolean;
  e2eeEnabled?: boolean;
  onNetworkTierChange?: (tier: NetworkQualityTier) => void;
}

const VIDEO_TIER_PARAMS: Record<NetworkQualityTier, { maxBitrate: number; maxFramerate: number; scaleResolutionDownBy: number }> = {
  normal: { maxBitrate: 1_500_000, maxFramerate: 30, scaleResolutionDownBy: 1 },
  reduced: { maxBitrate: 450_000, maxFramerate: 20, scaleResolutionDownBy: 1.5 },
  low: { maxBitrate: 180_000, maxFramerate: 15, scaleResolutionDownBy: 2 }
};

function isSameUser(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

function findTransceiverByKind(pc: RTCPeerConnection, kind: 'audio' | 'video'): RTCRtpTransceiver | undefined {
  const transceivers = pc.getTransceivers();
  const associated = transceivers.find(
    (t) =>
      (t.mid !== null || t.currentDirection !== null) &&
      (t.receiver?.track?.kind === kind || t.sender?.track?.kind === kind)
  );
  if (associated) return associated;
  return transceivers.find(
    (t) => t.receiver?.track?.kind === kind || t.sender?.track?.kind === kind
  );
}

function waitForIceGatheringComplete(pc: RTCPeerConnection, timeoutMs = 10000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      pc.removeEventListener('icegatheringstatechange', handleStateChange);
    };
    const handleStateChange = () => {
      if (pc.iceGatheringState === 'complete') {
        cleanup();
        resolve();
      }
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('ICE candidate gathering timed out'));
    }, timeoutMs);

    pc.addEventListener('icegatheringstatechange', handleStateChange);
    handleStateChange();
  });
}

const DEFAULT_STUN_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

export function useWebRtcMesh({
  id,
  myParticipantId,
  participants,
  localStreamRef,
  screenStreamRef,
  localStreamState,
  isScreenSharing,
  wsClientRef,
  lowBandwidth = false,
  e2eeEnabled = true,
  onNetworkTierChange
}: UseWebRtcMeshArgs) {
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [networkTier, setNetworkTier] = useState<NetworkQualityTier>(() => (lowBandwidth ? 'low' : 'normal'));
  const [transportMode, setTransportMode] = useState<TransportMode>('mesh');
  const [hasTurn, setHasTurn] = useState(false);
  const [e2eeActive, setE2eeActive] = useState(false);
  const [e2eeStatus, setE2eeStatus] = useState<E2EEStatus>('off');
  const [e2eeError, setE2eeError] = useState<string | null>(null);
  const [e2eeFingerprint, setE2eeFingerprint] = useState<string | null>(null);
  const [e2eePeerFingerprints, setE2eePeerFingerprints] = useState<Record<string, string>>({});
  const e2eeSupported = supportsMediaE2EE();

  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const pendingRenegotiationRef = useRef<Set<string>>(new Set());
  const iceRestartAttemptedRef = useRef<Set<string>>(new Set());
  const signalQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const prevStatsRef = useRef<Map<string, { sent: number; lost: number }>>(new Map());
  const degradedStreakRef = useRef(0);
  const healthyStreakRef = useRef(0);

  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_STUN_ICE_SERVERS);
  const sfuAvailableRef = useRef(false);
  const sfuPcRef = useRef<RTCPeerConnection | null>(null);
  const sfuSessionIdRef = useRef<string | null>(null);
  const sfuSubscribedTracksRef = useRef<Set<string>>(new Set());
  const sfuMidToParticipantRef = useRef<Map<string, string>>(new Map());
  const sfuMutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const sfuStartPromiseRef = useRef<Promise<boolean> | null>(null);
  const sfuGenerationRef = useRef(0);
  const transportModeRef = useRef<TransportMode>('mesh');

  const e2eeControllerRef = useRef<MediaE2EEController | null>(null);
  const e2eeIdentityRef = useRef<E2EEKeyExchangeIdentity | null>(null);
  const e2eeIdentityPromiseRef = useRef<Promise<E2EEKeyExchangeIdentity> | null>(null);
  const e2eePeerPubKeysRef = useRef<Map<string, JsonWebKey>>(new Map());
  const e2eeKeyRef = useRef<string | null>(null);
  const e2eeEpochRef = useRef(1);
  const e2eeKeyCoordinatorRef = useRef<string | null>(null);
  const e2eeHasCanonicalKeyRef = useRef(false);
  const e2eeLastElectedCoordinatorRef = useRef<string | null>(null);
  const e2eeRotationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const e2eeEnabledRef = useRef(e2eeEnabled);
  e2eeEnabledRef.current = e2eeEnabled;
  const normalizedMeetingId = (id || '').trim().replace(/[\s-]+/g, '').toLowerCase();
  const meetingIdRef = useRef(normalizedMeetingId);
  meetingIdRef.current = normalizedMeetingId;

  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  const isScreenSharingRef = useRef(isScreenSharing);
  isScreenSharingRef.current = isScreenSharing;
  const myParticipantIdRef = useRef(myParticipantId);
  myParticipantIdRef.current = myParticipantId;
  const lowBandwidthRef = useRef(lowBandwidth);
  lowBandwidthRef.current = lowBandwidth;
  const networkTierRef = useRef<NetworkQualityTier>(networkTier);
  networkTierRef.current = networkTier;
  const onNetworkTierChangeRef = useRef(onNetworkTierChange);
  onNetworkTierChangeRef.current = onNetworkTierChange;

  // Initialize E2EE worker & key (only report active once worker confirms key import)
  useEffect(() => {
    if (!e2eeSupported) {
      setE2eeActive(false);
      setE2eeStatus('off');
      setE2eeError(null);
      return;
    }
    if (!e2eeControllerRef.current) {
      e2eeControllerRef.current = new MediaE2EEController({
        onStatusChange: (status, reason) => {
          setE2eeStatus(status);
          setE2eeActive(status === 'active');
          setE2eeError(status === 'error' ? reason || 'Media encryption error' : null);
        },
        onError: (errInfo) => {
          if (errInfo.operation === 'encrypt' || errInfo.operation === 'key-import' || errInfo.operation === 'worker') {
            setE2eeStatus('error');
            setE2eeActive(false);
            setE2eeError(errInfo.reason);
          }
        }
      });
    }
    if (!e2eeKeyRef.current) {
      e2eeKeyRef.current = generateRoomKeyBase64();
    }
    if (!e2eeIdentityPromiseRef.current) {
      e2eeIdentityPromiseRef.current = generateKeyExchangeIdentity().then((identity) => {
        e2eeIdentityRef.current = identity;
        return identity;
      });
    }
    const controller = e2eeControllerRef.current;
    const enabledNow = Boolean(e2eeEnabled && controller.isAvailable());
    controller.updateKey(enabledNow, e2eeKeyRef.current, e2eeEpochRef.current);

    if (enabledNow && e2eeKeyRef.current) {
      deriveKeyFingerprint(e2eeKeyRef.current).then(setE2eeFingerprint).catch(() => {});
      peersRef.current.forEach((pc) => controller.attachPeerConnection(pc));
      if (sfuPcRef.current) controller.attachPeerConnection(sfuPcRef.current);
    } else {
      setE2eeActive(false);
      setE2eeFingerprint(null);
      if (e2eeEnabled && !controller.isAvailable()) {
        setE2eeStatus('error');
        setE2eeError(controller.getLastError() || 'Media encryption worker unavailable');
      }
    }
  }, [e2eeEnabled, e2eeSupported]);

  useEffect(() => {
    return () => {
      e2eeControllerRef.current?.destroy();
      e2eeControllerRef.current = null;
      e2eeIdentityRef.current = null;
      e2eeIdentityPromiseRef.current = null;
      e2eePeerPubKeysRef.current.clear();
    };
  }, []);

  // Fetch ephemeral TURN/STUN credentials from backend and refresh before TTL expires
  useEffect(() => {
    let cancelled = false;
    const refreshIceServers = async () => {
      try {
        const res = await api.getIceServers();
        if (!cancelled && Array.isArray(res?.iceServers) && res.iceServers.length > 0) {
          iceServersRef.current = res.iceServers;
          setHasTurn(Boolean(res.hasTurn));
        }
      } catch {
        // Fallback silently to STUN defaults
      }
    };
    void refreshIceServers();
    const timer = window.setInterval(refreshIceServers, 40 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const createRtcConfig = useCallback((): RTCConfiguration => {
    const config: RTCConfiguration & { encodedInsertableStreams?: boolean } = {
      iceServers: iceServersRef.current
    };
    if (e2eeEnabledRef.current && requiresLegacyEncodedStreamsFlag()) {
      config.encodedInsertableStreams = true;
    }
    return config;
  }, []);

  const configurePeerSenderParameters = useCallback(async (pc: RTCPeerConnection, tierOverride?: NetworkQualityTier) => {
    if (pc.connectionState === 'closed') return;
    const effectiveTier: NetworkQualityTier = lowBandwidthRef.current ? 'low' : (tierOverride || networkTierRef.current);
    const videoLimits = VIDEO_TIER_PARAMS[effectiveTier];
    const remoteCount = Math.max(1, (participantsRef.current?.length || 1) - 1);
    const isAdaptiveMesh = transportModeRef.current === 'mesh-adaptive';

    const senders = pc.getSenders();
    for (const sender of senders) {
      const kind = sender.track?.kind;
      if (!kind || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') continue;

      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }

        if (kind === 'audio') {
          params.encodings[0].priority = 'high';
          (params.encodings[0] as any).networkPriority = 'high';
          params.encodings[0].maxBitrate = 48_000;
        } else if (kind === 'video') {
          const isScreen = isScreenSharingRef.current;
          params.degradationPreference = isScreen ? 'maintain-resolution' : 'balanced';
          params.encodings[0].priority = 'low';
          (params.encodings[0] as any).networkPriority = 'low';

          if (isScreen) {
            params.encodings[0].maxBitrate = Math.max(videoLimits.maxBitrate, 900_000);
            params.encodings[0].maxFramerate = 15;
            params.encodings[0].scaleResolutionDownBy = 1;
          } else if (isAdaptiveMesh && remoteCount > SFU_THRESHOLD - 1) {
            // Distribute upload headroom fairly across >4 P2P peers when SFU backend keys aren't set
            params.encodings[0].maxBitrate = Math.max(140_000, Math.min(videoLimits.maxBitrate, Math.floor(1_100_000 / remoteCount)));
            params.encodings[0].maxFramerate = Math.min(videoLimits.maxFramerate, 15);
            params.encodings[0].scaleResolutionDownBy = Math.max(videoLimits.scaleResolutionDownBy, 1.5);
          } else {
            params.encodings[0].maxBitrate = videoLimits.maxBitrate;
            params.encodings[0].maxFramerate = videoLimits.maxFramerate;
            params.encodings[0].scaleResolutionDownBy = videoLimits.scaleResolutionDownBy;
          }
        }

        await sender.setParameters(params).catch(() => {});
      } catch {}
    }
  }, []);

  const applyTierToAllPeers = useCallback((tier: NetworkQualityTier) => {
    peersRef.current.forEach((pc) => {
      void configurePeerSenderParameters(pc, tier);
    });
    if (sfuPcRef.current) {
      void configurePeerSenderParameters(sfuPcRef.current, tier);
    }
  }, [configurePeerSenderParameters]);

  // Sync manual lowBandwidth toggle immediately across active senders
  useEffect(() => {
    const nextTier: NetworkQualityTier = lowBandwidth ? 'low' : 'normal';
    setNetworkTier(nextTier);
    networkTierRef.current = nextTier;
    degradedStreakRef.current = 0;
    healthyStreakRef.current = 0;
    applyTierToAllPeers(nextTier);
  }, [lowBandwidth, applyTierToAllPeers]);

  // Monitor WebRTC packet loss & RTT every 3s to adapt video resolution/bitrate and protect audio
  useEffect(() => {
    const interval = window.setInterval(async () => {
      if (lowBandwidthRef.current) return;
      const activePeers: Array<[string, RTCPeerConnection]> = Array.from(peersRef.current.entries()).filter(
        ([, pc]) => pc.connectionState === 'connected'
      );
      if (sfuPcRef.current && sfuPcRef.current.connectionState === 'connected') {
        activePeers.push(['sfu', sfuPcRef.current]);
      }
      if (activePeers.length === 0) return;

      let totalDeltaSent = 0;
      let totalDeltaLost = 0;
      let maxFractionLost = 0;
      let maxRtt = 0;

      for (const [peerId, pc] of activePeers) {
        try {
          const stats = await pc.getStats();
          let sent = 0;
          let lost = 0;

          stats.forEach((report: any) => {
            if (report.type === 'outbound-rtp' && report.kind === 'video' && !report.isRemote) {
              sent += Number(report.packetsSent || 0);
            } else if (report.type === 'remote-inbound-rtp' && report.kind === 'video') {
              lost += Number(report.packetsLost || 0);
              if (typeof report.fractionLost === 'number') {
                maxFractionLost = Math.max(maxFractionLost, report.fractionLost);
              }
              if (typeof report.roundTripTime === 'number') {
                maxRtt = Math.max(maxRtt, report.roundTripTime);
              }
            } else if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
              maxRtt = Math.max(maxRtt, report.currentRoundTripTime);
            }
          });

          const prev = prevStatsRef.current.get(peerId);
          prevStatsRef.current.set(peerId, { sent, lost });
          if (prev) {
            const dSent = Math.max(0, sent - prev.sent);
            const dLost = Math.max(0, lost - prev.lost);
            totalDeltaSent += dSent;
            totalDeltaLost += dLost;
          }
        } catch {}
      }

      const deltaLossRatio =
        totalDeltaSent + totalDeltaLost > 10
          ? totalDeltaLost / (totalDeltaSent + totalDeltaLost)
          : 0;
      const effectiveLoss = Math.max(deltaLossRatio, maxFractionLost);
      const current = networkTierRef.current;

      if (effectiveLoss > 0.05 || maxRtt > 0.45) {
        degradedStreakRef.current += 1;
        healthyStreakRef.current = 0;

        if (degradedStreakRef.current >= 2) {
          degradedStreakRef.current = 0;
          const next: NetworkQualityTier = current === 'normal' ? 'reduced' : 'low';
          if (next !== current) {
            setNetworkTier(next);
            networkTierRef.current = next;
            applyTierToAllPeers(next);
            onNetworkTierChangeRef.current?.(next);
          }
        }
      } else if (effectiveLoss < 0.015 && maxRtt < 0.25) {
        degradedStreakRef.current = 0;
        healthyStreakRef.current += 1;

        if (healthyStreakRef.current >= 4 && current !== 'normal') {
          healthyStreakRef.current = 0;
          const next: NetworkQualityTier = current === 'low' ? 'reduced' : 'normal';
          setNetworkTier(next);
          networkTierRef.current = next;
          applyTierToAllPeers(next);
          onNetworkTierChangeRef.current?.(next);
        }
      } else {
        degradedStreakRef.current = 0;
        healthyStreakRef.current = 0;
      }
    }, 3000);

    return () => window.clearInterval(interval);
  }, [applyTierToAllPeers]);

  const resolveCanonicalPeerId = useCallback((rawPeerId: string): string => {
    const matched = participantsRef.current?.find((p) => isSameUser(p.id, rawPeerId));
    return matched ? matched.id : rawPeerId;
  }, []);

  const sendSignalPayload = useCallback((toPeerId: string, signalData: any) => {
    const selfId = myParticipantIdRef.current;
    if (!id || !selfId) return;
    let sent = false;
    if (wsClientRef.current && wsClientRef.current.isConnected()) {
      sent = wsClientRef.current.sendSignal(toPeerId, selfId, signalData);
    }
    if (!sent) {
      api.sendSignal(id, { to: toPeerId, from: selfId, signal: signalData }).catch(() => {});
    }
  }, [id, wsClientRef]);

  const getActiveLocalAudioTrack = useCallback((): MediaStreamTrack | null => {
    return localStreamRef.current?.getAudioTracks().find((t) => t.readyState === 'live') || null;
  }, [localStreamRef]);

  const getActiveLocalVideoTrack = useCallback((): { track: MediaStreamTrack | null; stream: MediaStream | null } => {
    if (isScreenSharingRef.current && screenStreamRef.current) {
      const sTrack = screenStreamRef.current.getVideoTracks().find((t) => t.readyState === 'live') || null;
      if (sTrack) return { track: sTrack, stream: screenStreamRef.current };
    }
    const camTrack = localStreamRef.current?.getVideoTracks().find((t) => t.readyState === 'live') || null;
    return { track: camTrack, stream: localStreamRef.current };
  }, [localStreamRef, screenStreamRef]);

  const ensureE2eeIdentity = useCallback(async (): Promise<E2EEKeyExchangeIdentity | null> => {
    if (e2eeIdentityRef.current) return e2eeIdentityRef.current;
    if (!e2eeIdentityPromiseRef.current) {
      e2eeIdentityPromiseRef.current = generateKeyExchangeIdentity().then((identity) => {
        e2eeIdentityRef.current = identity;
        return identity;
      });
    }
    try {
      return await e2eeIdentityPromiseRef.current;
    } catch {
      return null;
    }
  }, []);

  const getExpectedCoordinatorId = useCallback((): string => {
    const ids = (participantsRef.current || []).map((p) => p.id);
    return getRoomKeyCoordinatorId(ids, myParticipantIdRef.current);
  }, []);

  const sendWrappedRoomKeyToPeer = useCallback(async (peerId: string, peerPubKeyJwk: JsonWebKey) => {
    if (!e2eeEnabledRef.current || !e2eeKeyRef.current || !e2eeControllerRef.current?.isAvailable()) return;
    const identity = await ensureE2eeIdentity();
    if (!identity) return;
    const coordinatorId = e2eeKeyCoordinatorRef.current || getExpectedCoordinatorId();
    try {
      const wrappingKey = await derivePairwiseWrappingKey(identity.privateKey, peerPubKeyJwk, meetingIdRef.current);
      const envelope = await wrapRoomKeyForPeer(
        e2eeKeyRef.current,
        wrappingKey,
        e2eeEpochRef.current,
        identity.publicKeyJwk,
        coordinatorId
      );
      sendSignalPayload(peerId, {
        type: 'e2ee-key-wrapped',
        envelope
      });
    } catch (err) {
      console.warn('[E2EE] Failed to wrap room key for peer:', err);
    }
  }, [ensureE2eeIdentity, getExpectedCoordinatorId, sendSignalPayload]);

  const broadcastWrappedRoomKeyToAllPeers = useCallback(async () => {
    if (!e2eeEnabledRef.current || !e2eeKeyRef.current || !e2eeControllerRef.current?.isAvailable()) return;
    const entries = Array.from(e2eePeerPubKeysRef.current.entries());
    await Promise.all(entries.map(([peerId, pubKey]) => sendWrappedRoomKeyToPeer(peerId, pubKey)));
  }, [sendWrappedRoomKeyToPeer]);

  const performSerializedCoordinatorRotation = useCallback((requestedEpoch?: number): Promise<string | null> => {
    let resolvedFingerprint: string | null = null;
    const run = async () => {
      if (!e2eeEnabledRef.current || !e2eeControllerRef.current?.isAvailable()) return;
      const expectedCoordinatorId = getExpectedCoordinatorId();
      if (expectedCoordinatorId !== myParticipantIdRef.current) return;
      // Ignore stale duplicate rotation requests already satisfied by an earlier rotation
      if (typeof requestedEpoch === 'number' && requestedEpoch <= e2eeEpochRef.current) {
        resolvedFingerprint = e2eeKeyRef.current ? await deriveKeyFingerprint(e2eeKeyRef.current) : null;
        return;
      }
      try {
        const nextEpoch = nextSafeEpoch(e2eeEpochRef.current);
        const nextKey = generateRoomKeyBase64();
        e2eeEpochRef.current = nextEpoch;
        e2eeKeyRef.current = nextKey;
        e2eeKeyCoordinatorRef.current = myParticipantIdRef.current;
        e2eeHasCanonicalKeyRef.current = true;
        e2eeControllerRef.current.updateKey(true, nextKey, nextEpoch);
        const fp = await deriveKeyFingerprint(nextKey);
        resolvedFingerprint = fp;
        setE2eeFingerprint(fp);
        await broadcastWrappedRoomKeyToAllPeers();
      } catch (err: any) {
        setE2eeStatus('error');
        setE2eeError(err?.message || 'Failed to rotate encryption key');
      }
    };
    const nextTask = e2eeRotationQueueRef.current.catch(() => {}).then(run);
    e2eeRotationQueueRef.current = nextTask;
    return nextTask.then(() => resolvedFingerprint);
  }, [broadcastWrappedRoomKeyToAllPeers, getExpectedCoordinatorId]);

  const shareE2eeKeyWithPeer = useCallback((peerId: string) => {
    if (!e2eeEnabledRef.current || !e2eeControllerRef.current?.isAvailable()) return;
    void ensureE2eeIdentity().then((identity) => {
      if (!identity) return;
      const expectedCoordinatorId = getExpectedCoordinatorId();
      sendSignalPayload(peerId, {
        type: 'e2ee-pubkey',
        pubKeyJwk: identity.publicKeyJwk,
        epoch: e2eeEpochRef.current,
        coordinatorId: expectedCoordinatorId
      });
      // Only the single deterministic room-key coordinator distributes wrapped room keys
      const cachedPeerPub = e2eePeerPubKeysRef.current.get(peerId);
      if (
        cachedPeerPub &&
        expectedCoordinatorId === myParticipantIdRef.current &&
        e2eeEnabledRef.current &&
        e2eeKeyRef.current &&
        e2eeControllerRef.current?.isAvailable()
      ) {
        e2eeKeyCoordinatorRef.current = myParticipantIdRef.current;
        e2eeHasCanonicalKeyRef.current = true;
        void sendWrappedRoomKeyToPeer(peerId, cachedPeerPub);
      }
    });
  }, [ensureE2eeIdentity, getExpectedCoordinatorId, sendSignalPayload, sendWrappedRoomKeyToPeer]);

  const rotateE2eeKey = useCallback(async (): Promise<string | null> => {
    if (!e2eeEnabledRef.current || !e2eeControllerRef.current?.isAvailable()) return null;
    const expectedCoordinatorId = getExpectedCoordinatorId();
    if (expectedCoordinatorId === myParticipantIdRef.current) {
      return performSerializedCoordinatorRotation();
    }
    // Route rotation request through the deterministic coordinator to avoid split-key races
    const requestedEpoch = e2eeEpochRef.current < MAX_E2EE_EPOCH ? e2eeEpochRef.current + 1 : MAX_E2EE_EPOCH;
    sendSignalPayload(expectedCoordinatorId, {
      type: 'e2ee-rotate-request',
      requestedEpoch,
      requestId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    });
    return null;
  }, [getExpectedCoordinatorId, performSerializedCoordinatorRotation, sendSignalPayload]);

  // Coordinator failover: if we become the elected coordinator (e.g. previous coordinator left),
  // rotate forward once and broadcast the authoritative room key to all remaining peers.
  const hasLoadedParticipants = Array.isArray(participants) && participants.length > 0;
  const e2eeCoordinatorId = hasLoadedParticipants
    ? getRoomKeyCoordinatorId(
        participants.map((p) => p.id),
        myParticipantId
      )
    : '';
  const isE2eeCoordinator = Boolean(hasLoadedParticipants && myParticipantId && e2eeCoordinatorId === myParticipantId);

  useEffect(() => {
    if (!e2eeEnabled || !e2eeSupported || !myParticipantId || !hasLoadedParticipants || !e2eeCoordinatorId) return;
    const prevCoordinator = e2eeLastElectedCoordinatorRef.current;
    e2eeLastElectedCoordinatorRef.current = e2eeCoordinatorId;
    if (e2eeCoordinatorId === myParticipantId) {
      if (prevCoordinator && prevCoordinator !== myParticipantId) {
        // Previous coordinator departed — serialize a fresh key epoch & rebroadcast to all peers
        void performSerializedCoordinatorRotation();
      } else if (!e2eeHasCanonicalKeyRef.current && e2eeKeyRef.current) {
        e2eeKeyCoordinatorRef.current = myParticipantId;
        e2eeHasCanonicalKeyRef.current = true;
        void broadcastWrappedRoomKeyToAllPeers();
      }
    }
  }, [hasLoadedParticipants, e2eeCoordinatorId, e2eeEnabled, e2eeSupported, myParticipantId, performSerializedCoordinatorRotation, broadcastWrappedRoomKeyToAllPeers]);

  const attachE2eeTransforms = useCallback((pc: RTCPeerConnection) => {
    if (e2eeEnabledRef.current && e2eeControllerRef.current?.isAvailable()) {
      e2eeControllerRef.current.attachPeerConnection(pc);
    }
  }, []);

  const sendOffer = useCallback(async (peerId: string, pc: RTCPeerConnection, iceRestart = false) => {
    try {
      if (pc.signalingState !== 'stable') return;
      shareE2eeKeyWithPeer(peerId);
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      sendSignalPayload(peerId, { type: 'offer', sdp: pc.localDescription });
    } catch (err) {
      console.warn('[WebRTC] Offer error:', err);
    }
  }, [sendSignalPayload, shareE2eeKeyWithPeer]);

  const createBasePeerConnection = useCallback((peerId: string): RTCPeerConnection => {
    const existing = peersRef.current.get(peerId);
    if (existing && existing.connectionState !== 'closed') return existing;

    const pc = new RTCPeerConnection(createRtcConfig());
    peersRef.current.set(peerId, pc);
    iceRestartAttemptedRef.current.delete(peerId);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignalPayload(peerId, { type: 'candidate', candidate: event.candidate });
      }
    };

    pc.ontrack = (event) => {
      if (event.receiver && e2eeEnabledRef.current) {
        e2eeControllerRef.current?.attachReceiver(event.receiver);
      }
      const incomingTrack = event.track;
      setRemoteStreams((prev) => {
        const existingStream = prev[peerId];
        let targetStream: MediaStream;

        if (existingStream) {
          existingStream
            .getTracks()
            .filter((t) => t.kind === incomingTrack.kind && t.id !== incomingTrack.id)
            .forEach((oldTrack) => {
              oldTrack.onmute = null;
              oldTrack.onunmute = null;
              oldTrack.onended = null;
              try { existingStream.removeTrack(oldTrack); } catch {}
            });
          if (!existingStream.getTracks().some((t) => t.id === incomingTrack.id)) {
            existingStream.addTrack(incomingTrack);
            targetStream = new MediaStream(existingStream.getTracks());
          } else {
            targetStream = existingStream;
          }
        } else if (event.streams && event.streams[0]) {
          targetStream = new MediaStream(event.streams[0].getTracks());
        } else {
          targetStream = new MediaStream([incomingTrack]);
        }

        incomingTrack.onended = () => {
          incomingTrack.onended = null;
          setRemoteStreams((curr) => {
            const s = curr[peerId];
            if (!s) return curr;
            const updated = s.getTracks().filter((t) => t.id !== incomingTrack.id);
            if (updated.length === s.getTracks().length) return curr;
            return { ...curr, [peerId]: new MediaStream(updated) };
          });
        };

        if (targetStream === existingStream) return prev;
        return { ...prev, [peerId]: targetStream };
      });
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed' && !iceRestartAttemptedRef.current.has(peerId)) {
        iceRestartAttemptedRef.current.add(peerId);
        const selfId = myParticipantIdRef.current;
        if (selfId.localeCompare(peerId) > 0 && pc.signalingState === 'stable') {
          sendOffer(peerId, pc, true);
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        iceRestartAttemptedRef.current.delete(peerId);
        attachE2eeTransforms(pc);
        void configurePeerSenderParameters(pc);
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (peersRef.current.get(peerId) === pc) {
          peersRef.current.delete(peerId);
          pendingCandidatesRef.current.delete(peerId);
          pendingRenegotiationRef.current.delete(peerId);
          iceRestartAttemptedRef.current.delete(peerId);
          signalQueueRef.current.delete(peerId);
          prevStatsRef.current.delete(peerId);
          setRemoteStreams((prev) => {
            const next = { ...prev };
            delete next[peerId];
            return next;
          });
        }
      }
    };

    return pc;
  }, [createRtcConfig, sendSignalPayload, sendOffer, configurePeerSenderParameters, attachE2eeTransforms]);

  const initiatePeerConnection = useCallback((peerId: string): RTCPeerConnection => {
    const existing = peersRef.current.get(peerId);
    if (existing && existing.connectionState !== 'closed') return existing;

    const pc = createBasePeerConnection(peerId);

    const audioTrack = getActiveLocalAudioTrack();
    if (audioTrack && localStreamRef.current) {
      try {
        const sender = pc.addTrack(audioTrack, localStreamRef.current);
        if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(sender);
      } catch {}
    } else {
      try {
        const t = pc.addTransceiver('audio', { direction: 'sendrecv' });
        if (e2eeEnabledRef.current) {
          e2eeControllerRef.current?.attachSender(t.sender);
          e2eeControllerRef.current?.attachReceiver(t.receiver);
        }
      } catch {}
    }

    const { track: videoTrack, stream: videoStream } = getActiveLocalVideoTrack();
    if (videoTrack && videoStream) {
      try {
        const sender = pc.addTrack(videoTrack, videoStream);
        if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(sender);
      } catch {}
    } else {
      try {
        const t = pc.addTransceiver('video', { direction: 'sendrecv' });
        if (e2eeEnabledRef.current) {
          e2eeControllerRef.current?.attachSender(t.sender);
          e2eeControllerRef.current?.attachReceiver(t.receiver);
        }
      } catch {}
    }

    attachE2eeTransforms(pc);
    void configurePeerSenderParameters(pc);
    sendOffer(peerId, pc);
    return pc;
  }, [createBasePeerConnection, getActiveLocalAudioTrack, getActiveLocalVideoTrack, localStreamRef, configurePeerSenderParameters, sendOffer, attachE2eeTransforms]);

  const syncAnswerTransceivers = useCallback(async (pc: RTCPeerConnection) => {
    const audioTrack = getActiveLocalAudioTrack();
    const audioTransceiver = findTransceiverByKind(pc, 'audio');
    if (audioTransceiver) {
      audioTransceiver.direction = 'sendrecv';
      if (audioTrack) {
        try { await audioTransceiver.sender.replaceTrack(audioTrack); } catch {}
      }
      if (e2eeEnabledRef.current) {
        e2eeControllerRef.current?.attachSender(audioTransceiver.sender);
        e2eeControllerRef.current?.attachReceiver(audioTransceiver.receiver);
      }
    } else if (audioTrack && localStreamRef.current) {
      try {
        const s = pc.addTrack(audioTrack, localStreamRef.current);
        if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(s);
      } catch {}
    }

    const { track: videoTrack, stream: videoStream } = getActiveLocalVideoTrack();
    const videoTransceiver = findTransceiverByKind(pc, 'video');
    if (videoTransceiver) {
      videoTransceiver.direction = 'sendrecv';
      if (videoTrack) {
        try { await videoTransceiver.sender.replaceTrack(videoTrack); } catch {}
      }
      if (e2eeEnabledRef.current) {
        e2eeControllerRef.current?.attachSender(videoTransceiver.sender);
        e2eeControllerRef.current?.attachReceiver(videoTransceiver.receiver);
      }
    } else if (videoTrack && videoStream) {
      try {
        const s = pc.addTrack(videoTrack, videoStream);
        if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(s);
      } catch {}
    }

    attachE2eeTransforms(pc);
    await configurePeerSenderParameters(pc);
  }, [getActiveLocalAudioTrack, getActiveLocalVideoTrack, localStreamRef, configurePeerSenderParameters, attachE2eeTransforms]);

  // SFU helper: subscribe to remote SFU tracks when Cloudflare Calls SFU mode is active
  const subscribeSfuTracks = useCallback(async (remoteTracks: Array<{ participantId: string; sessionId: string; trackName: string }>) => {
    const operation = sfuMutationQueueRef.current.catch(() => {}).then(async () => {
      const sfuPc = sfuPcRef.current;
      const sessionId = sfuSessionIdRef.current;
      if (!id || !sfuPc || !sessionId) return;
      const generation = sfuGenerationRef.current;

      const toSubscribe = remoteTracks.filter((tr) => {
        if (isSameUser(tr.participantId, myParticipantIdRef.current)) return false;
        const key = `${tr.sessionId}:${tr.trackName}`;
        return !sfuSubscribedTracksRef.current.has(key);
      });
      if (toSubscribe.length === 0) return;

      const trackDescriptors = toSubscribe.map((track) => ({
        location: 'remote',
        sessionId: track.sessionId,
        trackName: track.trackName
      }));

      const res = await api.negotiateSfuTracks(id, {
        sessionId,
        tracks: trackDescriptors
      });
      if (generation !== sfuGenerationRef.current || sfuPcRef.current !== sfuPc || sfuSessionIdRef.current !== sessionId) return;
      if (Array.isArray(res?.tracks)) {
        res.tracks.forEach((rt: any, idx: number) => {
          const source = toSubscribe[idx];
          if (rt?.mid && source?.participantId) {
            sfuMidToParticipantRef.current.set(String(rt.mid), source.participantId);
          }
        });
      }
      if (res?.requiresImmediateRenegotiation && res?.sessionDescription) {
        await sfuPc.setRemoteDescription(new RTCSessionDescription(res.sessionDescription));
        const answer = await sfuPc.createAnswer();
        await sfuPc.setLocalDescription(answer);
        await waitForIceGatheringComplete(sfuPc);
        if (generation !== sfuGenerationRef.current || sfuPcRef.current !== sfuPc || sfuSessionIdRef.current !== sessionId) return;
        await api.renegotiateSfu(id, {
          sessionId,
          sessionDescription: sfuPc.localDescription!
        });
      } else if (res?.sessionDescription) {
        await sfuPc.setRemoteDescription(new RTCSessionDescription(res.sessionDescription));
      } else {
        throw new Error('Cloudflare did not return a session description for the subscription');
      }
      if (generation !== sfuGenerationRef.current || sfuPcRef.current !== sfuPc || sfuSessionIdRef.current !== sessionId) return;
      toSubscribe.forEach((track) => {
        sfuSubscribedTracksRef.current.add(`${track.sessionId}:${track.trackName}`);
      });
    });

    sfuMutationQueueRef.current = operation.then(() => undefined, () => undefined);
    return operation;
  }, [id]);

  // Automatic SFU activation (> 4 participants) when Cloudflare Calls is configured
  const startSfuSession = useCallback((initialRemoteTracks: Array<{ participantId: string; sessionId: string; trackName: string }>): Promise<boolean> => {
    if (!id) return Promise.resolve(false);
    if (sfuStartPromiseRef.current) return sfuStartPromiseRef.current;
    if (sfuPcRef.current && sfuSessionIdRef.current) return Promise.resolve(true);

    const startPromise = (async () => {
      const generation = sfuGenerationRef.current;
      try {
        const pc = new RTCPeerConnection(createRtcConfig());
        sfuPcRef.current = pc;
        const isCurrentSession = () => generation === sfuGenerationRef.current && sfuPcRef.current === pc;

        pc.ontrack = (event) => {
          if (event.receiver && e2eeEnabledRef.current) {
            e2eeControllerRef.current?.attachReceiver(event.receiver);
          }
          const mid = event.transceiver?.mid ? String(event.transceiver.mid) : '';
          const peerId = sfuMidToParticipantRef.current.get(mid);
          if (!peerId) return;
          const incomingTrack = event.track;
          setRemoteStreams((prev) => {
            const existing = prev[peerId];
            const tracks = existing ? existing.getTracks().filter((t) => t.kind !== incomingTrack.kind) : [];
            return { ...prev, [peerId]: new MediaStream([...tracks, incomingTrack]) };
          });
        };

        const sessionRes = await api.createSfuSession(id);
        if (!isCurrentSession()) return false;
        if (!sessionRes.available || !sessionRes.sessionId) {
          throw new Error('Cloudflare Calls did not create an SFU session');
        }
        sfuSessionIdRef.current = sessionRes.sessionId;

        const audioTrack = getActiveLocalAudioTrack();
        const { track: videoTrack } = getActiveLocalVideoTrack();
        const publishTracks: Array<{ transceiver: RTCRtpTransceiver; trackName: string; kind: 'audio' | 'video' }> = [];
        if (audioTrack && localStreamRef.current) {
          const transceiver = pc.addTransceiver(audioTrack, { direction: 'sendonly' });
          if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(transceiver.sender);
          publishTracks.push({
            transceiver,
            trackName: `${myParticipantIdRef.current}-audio`,
            kind: 'audio'
          });
        }
        if (videoTrack) {
          const transceiver = pc.addTransceiver(videoTrack, { direction: 'sendonly' });
          if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(transceiver.sender);
          publishTracks.push({
            transceiver,
            trackName: `${myParticipantIdRef.current}-video`,
            kind: 'video'
          });
        }

        if (publishTracks.length > 0) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await waitForIceGatheringComplete(pc);
          if (!isCurrentSession()) return false;
          const publication = await api.negotiateSfuTracks(id, {
            sessionId: sessionRes.sessionId,
            sessionDescription: pc.localDescription!,
            tracks: publishTracks.map(({ transceiver, trackName, kind }) => ({
              location: 'local',
              mid: transceiver.mid,
              trackName,
              kind
            }))
          });
          if (!isCurrentSession()) return false;
          if (!publication?.sessionDescription) {
            throw new Error('Cloudflare did not return an answer for published media');
          }
          await pc.setRemoteDescription(new RTCSessionDescription(publication.sessionDescription));
          attachE2eeTransforms(pc);
          void configurePeerSenderParameters(pc);
        }

        if (initialRemoteTracks.length > 0) {
          await subscribeSfuTracks(initialRemoteTracks);
        }
        return isCurrentSession();
      } catch (err) {
        console.warn('[SFU] Failed to initialize Cloudflare Calls SFU session; keeping mesh fallback:', err);
        if (sfuPcRef.current && generation === sfuGenerationRef.current) {
          try { sfuPcRef.current.close(); } catch {}
          sfuPcRef.current = null;
          sfuSessionIdRef.current = null;
          sfuSubscribedTracksRef.current.clear();
          sfuMidToParticipantRef.current.clear();
        }
        return false;
      }
    })();

    sfuStartPromiseRef.current = startPromise;
    void startPromise.then(() => {
      if (sfuStartPromiseRef.current === startPromise) sfuStartPromiseRef.current = null;
    });
    return startPromise;
  }, [id, createRtcConfig, getActiveLocalAudioTrack, getActiveLocalVideoTrack, localStreamRef, attachE2eeTransforms, configurePeerSenderParameters, subscribeSfuTracks]);

  const stopSfuSession = useCallback(() => {
    sfuGenerationRef.current += 1;
    if (sfuPcRef.current) {
      try { sfuPcRef.current.close(); } catch {}
      sfuPcRef.current = null;
    }
    sfuSessionIdRef.current = null;
    sfuSubscribedTracksRef.current.clear();
    sfuMidToParticipantRef.current.clear();
    sfuStartPromiseRef.current = null;
  }, []);

  const handleSfuTracksUpdated = useCallback((payload: { participantId: string; sessionId: string; tracks: Array<{ trackName: string; kind?: string }> }) => {
    if (transportModeRef.current !== 'sfu' || !payload?.tracks) return;
    void subscribeSfuTracks(
      payload.tracks.map((tr) => ({
        participantId: payload.participantId,
        sessionId: payload.sessionId,
        trackName: tr.trackName
      }))
    ).catch((err) => console.warn('[SFU] Track subscription error:', err));
  }, [subscribeSfuTracks]);

  const handleReceiveSignal = useCallback((rawFromPeerId: string, signal: any) => {
    if (!signal || !rawFromPeerId) return Promise.resolve();
    const fromPeerId = resolveCanonicalPeerId(rawFromPeerId);
    const selfId = myParticipantIdRef.current;
    if (isSameUser(fromPeerId, selfId)) return Promise.resolve();

    // Step 1: Receive peer ephemeral ECDH P-256 public key & compute 128-bit safety code
    if (signal.type === 'e2ee-pubkey' && isValidP256Jwk(signal.pubKeyJwk)) {
      const peerPubKeyJwk = signal.pubKeyJwk;
      e2eePeerPubKeysRef.current.set(fromPeerId, peerPubKeyJwk);
      void ensureE2eeIdentity().then(async (identity) => {
        if (!identity) return;
        try {
          const safetyCode = await derivePairwiseVerificationCode(identity.publicKeyJwk, peerPubKeyJwk);
          setE2eePeerFingerprints((prev) => (prev[fromPeerId] === safetyCode ? prev : { ...prev, [fromPeerId]: safetyCode }));
        } catch {
          // Ignore malformed peer key fingerprint errors
        }
        const expectedCoordinatorId = getExpectedCoordinatorId();
        // Always acknowledge with our public key so pairwise safety codes exist on both sides
        sendSignalPayload(fromPeerId, {
          type: 'e2ee-pubkey-ack',
          pubKeyJwk: identity.publicKeyJwk,
          epoch: e2eeEpochRef.current,
          coordinatorId: expectedCoordinatorId
        });
        // Only the deterministic coordinator distributes wrapped room keys when active
        if (
          expectedCoordinatorId === selfId &&
          e2eeEnabledRef.current &&
          e2eeKeyRef.current &&
          e2eeControllerRef.current?.isAvailable()
        ) {
          e2eeKeyCoordinatorRef.current = selfId;
          e2eeHasCanonicalKeyRef.current = true;
          await sendWrappedRoomKeyToPeer(fromPeerId, peerPubKeyJwk);
        }
      });
      return Promise.resolve();
    }

    if (signal.type === 'e2ee-pubkey-ack' && isValidP256Jwk(signal.pubKeyJwk)) {
      const peerPubKeyJwk = signal.pubKeyJwk;
      e2eePeerPubKeysRef.current.set(fromPeerId, peerPubKeyJwk);
      void ensureE2eeIdentity().then(async (identity) => {
        if (!identity) return;
        try {
          const safetyCode = await derivePairwiseVerificationCode(identity.publicKeyJwk, peerPubKeyJwk);
          setE2eePeerFingerprints((prev) => (prev[fromPeerId] === safetyCode ? prev : { ...prev, [fromPeerId]: safetyCode }));
        } catch {}
        // Non-coordinators never push wrapped keys; only the coordinator distributes when active
        const expectedCoordinatorId = getExpectedCoordinatorId();
        if (
          expectedCoordinatorId === selfId &&
          e2eeEnabledRef.current &&
          e2eeKeyRef.current &&
          e2eeControllerRef.current?.isAvailable()
        ) {
          e2eeKeyCoordinatorRef.current = selfId;
          e2eeHasCanonicalKeyRef.current = true;
          await sendWrappedRoomKeyToPeer(fromPeerId, peerPubKeyJwk);
        }
      });
      return Promise.resolve();
    }

    // Serialized key-rotation request forwarded to the elected coordinator
    if (signal.type === 'e2ee-rotate-request') {
      const expectedCoordinatorId = getExpectedCoordinatorId();
      if (expectedCoordinatorId === selfId) {
        const requestedEpoch = isValidEpoch(signal.requestedEpoch) ? signal.requestedEpoch : undefined;
        void performSerializedCoordinatorRotation(requestedEpoch);
      }
      return Promise.resolve();
    }

    // Step 2: Receive AES-GCM-256 wrapped room media key derived from ECDH + HKDF-SHA-256
    if (signal.type === 'e2ee-key-wrapped' && signal.envelope) {
      const envelope = signal.envelope as WrappedRoomKeyEnvelope;
      const incomingEpoch = envelope.epoch;
      if (!isValidEpoch(incomingEpoch) || !isValidP256Jwk(envelope.senderPubKeyJwk)) {
        return Promise.resolve();
      }
      const expectedCoordinatorId = getExpectedCoordinatorId();
      // Never trust a spoofed coordinatorId that differs from the authenticated signaling sender
      if (
        typeof envelope.coordinatorId === 'string' &&
        envelope.coordinatorId.trim() &&
        !isSameUser(envelope.coordinatorId.trim(), fromPeerId)
      ) {
        return Promise.resolve();
      }
      const incomingCoordinatorId = fromPeerId;

      const accepted = shouldAcceptRoomKeyEnvelope({
        hasCanonicalKey: e2eeHasCanonicalKeyRef.current,
        currentEpoch: e2eeEpochRef.current,
        currentCoordinatorId: e2eeKeyCoordinatorRef.current,
        expectedCoordinatorId,
        incomingEpoch,
        incomingCoordinatorId
      });

      if (!accepted) {
        // Conflict recovery: if we are the elected coordinator and saw a conflicting lower-authority key,
        // rebroadcast our authoritative room key so every participant converges.
        if (expectedCoordinatorId === selfId && e2eeHasCanonicalKeyRef.current) {
          void broadcastWrappedRoomKeyToAllPeers();
        }
        return Promise.resolve();
      }

      void ensureE2eeIdentity().then(async (identity) => {
        if (!identity) return;
        try {
          const wrappingKey = await derivePairwiseWrappingKey(
            identity.privateKey,
            envelope.senderPubKeyJwk,
            meetingIdRef.current
          );
          const unwrapped = await unwrapRoomKeyFromPeer(envelope, wrappingKey);
          // Re-check acceptance after async unwrap so slower stale envelopes never overwrite newer epochs
          const latestExpectedCoordinatorId = getExpectedCoordinatorId();
          const stillAccepted = shouldAcceptRoomKeyEnvelope({
            hasCanonicalKey: e2eeHasCanonicalKeyRef.current,
            currentEpoch: e2eeEpochRef.current,
            currentCoordinatorId: e2eeKeyCoordinatorRef.current,
            expectedCoordinatorId: latestExpectedCoordinatorId,
            incomingEpoch: unwrapped.epoch,
            incomingCoordinatorId
          });
          if (!stillAccepted) {
            return;
          }
          const wasNonCanonical = !e2eeHasCanonicalKeyRef.current;
          const sameEpochOverride = unwrapped.epoch === e2eeEpochRef.current;
          e2eePeerPubKeysRef.current.set(fromPeerId, envelope.senderPubKeyJwk);
          e2eeKeyRef.current = unwrapped.keyB64;
          e2eeEpochRef.current = unwrapped.epoch;
          e2eeKeyCoordinatorRef.current = incomingCoordinatorId;
          e2eeHasCanonicalKeyRef.current = true;
          const safetyCode = await derivePairwiseVerificationCode(identity.publicKeyJwk, envelope.senderPubKeyJwk);
          setE2eePeerFingerprints((prev) => (prev[fromPeerId] === safetyCode ? prev : { ...prev, [fromPeerId]: safetyCode }));
          const enabledNow = Boolean(e2eeEnabledRef.current && e2eeControllerRef.current?.isAvailable());
          e2eeControllerRef.current?.updateKey(
            enabledNow,
            unwrapped.keyB64,
            unwrapped.epoch,
            wasNonCanonical || sameEpochOverride
          );
          if (enabledNow) {
            deriveKeyFingerprint(unwrapped.keyB64).then(setE2eeFingerprint).catch(() => {});
            peersRef.current.forEach((pc) => e2eeControllerRef.current?.attachPeerConnection(pc));
            if (sfuPcRef.current) e2eeControllerRef.current?.attachPeerConnection(sfuPcRef.current);
          } else {
            setE2eeActive(false);
          }
          // If we are the coordinator accepting a higher-epoch update, rebroadcast it to ALL peers
          if (latestExpectedCoordinatorId === selfId) {
            e2eeKeyCoordinatorRef.current = selfId;
            await broadcastWrappedRoomKeyToAllPeers();
          }
        } catch (err: any) {
          setE2eeStatus('error');
          setE2eeActive(false);
          setE2eeError(err?.message || 'Failed to unwrap peer encryption key');
        }
      });
      return Promise.resolve();
    }

    // Legacy plaintext e2ee-key messages are intentionally ignored to prevent downgrade attacks
    if (signal.type === 'e2ee-key') {
      return Promise.resolve();
    }

    const prevTask = signalQueueRef.current.get(fromPeerId) || Promise.resolve();
    const nextTask = prevTask
      .catch(() => {})
      .then(async () => {
        try {
          if (signal.type === 'offer' && signal.sdp) {
            const pc = createBasePeerConnection(fromPeerId);
            const isPolite = selfId.localeCompare(fromPeerId) < 0;

            if (pc.signalingState !== 'stable') {
              if (!isPolite) {
                return;
              }
              try {
                await pc.setLocalDescription({ type: 'rollback' });
              } catch {
                return;
              }
            }

            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));

            const queued = pendingCandidatesRef.current.get(fromPeerId) || [];
            for (const candidate of queued) {
              try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
            }
            pendingCandidatesRef.current.delete(fromPeerId);

            await syncAnswerTransceivers(pc);

            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            shareE2eeKeyWithPeer(fromPeerId);
            sendSignalPayload(fromPeerId, { type: 'answer', sdp: pc.localDescription });
          } else if (signal.type === 'answer' && signal.sdp) {
            const pc = peersRef.current.get(fromPeerId);
            if (pc && pc.signalingState === 'have-local-offer') {
              await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
              const queued = pendingCandidatesRef.current.get(fromPeerId) || [];
              for (const candidate of queued) {
                try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
              }
              pendingCandidatesRef.current.delete(fromPeerId);

              if (pendingRenegotiationRef.current.has(fromPeerId)) {
                pendingRenegotiationRef.current.delete(fromPeerId);
                sendOffer(fromPeerId, pc);
              }
            }
          } else if (signal.type === 'candidate' && signal.candidate) {
            const pc = peersRef.current.get(fromPeerId);
            if (pc && pc.remoteDescription && pc.remoteDescription.type) {
              try { await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)); } catch {}
            } else {
              const list = pendingCandidatesRef.current.get(fromPeerId) || [];
              list.push(signal.candidate);
              pendingCandidatesRef.current.set(fromPeerId, list);
            }
          }
        } catch (err) {
          console.warn('[WebRTC] Signal handling error:', err);
        }
      });

    signalQueueRef.current.set(fromPeerId, nextTask);
    return nextTask;
  }, [
    resolveCanonicalPeerId,
    createBasePeerConnection,
    syncAnswerTransceivers,
    sendSignalPayload,
    sendOffer,
    shareE2eeKeyWithPeer,
    ensureE2eeIdentity,
    getExpectedCoordinatorId,
    sendWrappedRoomKeyToPeer,
    performSerializedCoordinatorRotation,
    broadcastWrappedRoomKeyToAllPeers
  ]);

  const handlePeerReady = useCallback((rawPeerId?: string) => {
    const selfId = myParticipantIdRef.current;
    const list = participantsRef.current || [];
    const activeRemotes = list.filter((p) => !isSameUser(p.id, selfId) && p.id !== 'usr_me');

    activeRemotes.forEach((peer) => {
      if (rawPeerId && !isSameUser(peer.id, rawPeerId)) return;
      shareE2eeKeyWithPeer(peer.id);
      if (transportModeRef.current === 'sfu') return;

      const isInitiator = selfId.localeCompare(peer.id) > 0;
      if (!isInitiator) return;

      const pc = peersRef.current.get(peer.id);
      if (!pc || pc.connectionState === 'closed' || pc.connectionState === 'failed') {
        initiatePeerConnection(peer.id);
      } else if (pc.connectionState === 'disconnected' && pc.signalingState === 'stable') {
        void sendOffer(peer.id, pc, true);
      } else if (!pc.remoteDescription && pc.localDescription) {
        sendSignalPayload(peer.id, { type: 'offer', sdp: pc.localDescription });
      }
    });
  }, [initiatePeerConnection, sendOffer, sendSignalPayload, shareE2eeKeyWithPeer]);

  // Dynamically switch between P2P Mesh (<= 4) and SFU / Adaptive Multi-Peer (> 4)
  useEffect(() => {
    if (!id || !participants) return;
    const count = participants.length;
    let cancelled = false;

    const evaluateTopology = async () => {
      if (count <= SFU_THRESHOLD) {
        if (transportModeRef.current === 'sfu' || sfuPcRef.current) {
          stopSfuSession();
        }
        if (transportModeRef.current !== 'mesh') {
          transportModeRef.current = 'mesh';
          setTransportMode('mesh');
          applyTierToAllPeers(networkTierRef.current);
        }
        return;
      }

      try {
        const sfuCfg = await api.getSfuConfig(id);
        if (cancelled) return;
        sfuAvailableRef.current = Boolean(sfuCfg.sfuAvailable);

        if (sfuCfg.sfuAvailable) {
          const started = await startSfuSession(sfuCfg.tracks || []);
          if (cancelled) return;
          if (started) {
            transportModeRef.current = 'sfu';
            setTransportMode('sfu');
            peersRef.current.forEach((pc) => {
              try { pc.close(); } catch {}
            });
            peersRef.current.clear();
            pendingCandidatesRef.current.clear();
            pendingRenegotiationRef.current.clear();
            signalQueueRef.current.clear();
            prevStatsRef.current.clear();

            try {
              const latestConfig = await api.getSfuConfig(id);
              await subscribeSfuTracks(latestConfig.tracks || []);
            } catch (err) {
              console.warn('[SFU] Failed to reconcile publications after activation:', err);
            }
          } else {
            transportModeRef.current = 'mesh-adaptive';
            setTransportMode('mesh-adaptive');
            applyTierToAllPeers(networkTierRef.current);
          }
        } else {
          if (transportModeRef.current !== 'mesh-adaptive') {
            transportModeRef.current = 'mesh-adaptive';
            setTransportMode('mesh-adaptive');
          }
          applyTierToAllPeers(networkTierRef.current);
        }
      } catch {
        if (!cancelled && transportModeRef.current !== 'mesh-adaptive') {
          transportModeRef.current = 'mesh-adaptive';
          setTransportMode('mesh-adaptive');
          applyTierToAllPeers(networkTierRef.current);
        }
      }
    };

    void evaluateTopology();
    return () => {
      cancelled = true;
    };
  }, [id, participants?.length, startSfuSession, stopSfuSession, subscribeSfuTracks, applyTierToAllPeers]);

  // Maintain one P2P connection per remote participant when in mesh / adaptive mesh mode
  useEffect(() => {
    if (!myParticipantId || !participants) return;
    if (transportMode === 'sfu') return;

    const activeRemoteParticipants = participants.filter(
      (p) => !isSameUser(p.id, myParticipantId) && p.id !== 'usr_me'
    );

    activeRemoteParticipants.forEach((peer) => {
      if (!peersRef.current.has(peer.id)) {
        const isInitiator = myParticipantId.localeCompare(peer.id) > 0;
        if (isInitiator) {
          initiatePeerConnection(peer.id);
        }
      }
    });

    const activeIds = new Set(activeRemoteParticipants.map((p) => p.id));
    peersRef.current.forEach((pc, peerId) => {
      if (!activeIds.has(peerId)) {
        try { pc.close(); } catch {}
        peersRef.current.delete(peerId);
        pendingCandidatesRef.current.delete(peerId);
        pendingRenegotiationRef.current.delete(peerId);
        iceRestartAttemptedRef.current.delete(peerId);
        signalQueueRef.current.delete(peerId);
        prevStatsRef.current.delete(peerId);
        setRemoteStreams((prev) => {
          const next = { ...prev };
          delete next[peerId];
          return next;
        });
      }
    });
  }, [participants, myParticipantId, transportMode, initiatePeerConnection]);

  const replaceTrackByKind = useCallback(async (kind: 'audio' | 'video', newTrack: MediaStreamTrack | null, fallbackStream?: MediaStream | null) => {
    const targets: Array<[string, RTCPeerConnection]> = Array.from(peersRef.current.entries());
    if (sfuPcRef.current && sfuPcRef.current.connectionState !== 'closed') {
      targets.push(['__sfu__', sfuPcRef.current]);
    }

    for (const [peerId, pc] of targets) {
      if (pc.connectionState === 'closed') continue;
      try {
        const transceiver = findTransceiverByKind(pc, kind);
        if (transceiver) {
          const needsDirectionUpgrade = peerId !== '__sfu__' && newTrack && (transceiver.direction === 'recvonly' || transceiver.direction === 'inactive');
          if (needsDirectionUpgrade) {
            transceiver.direction = 'sendrecv';
          }
          await transceiver.sender.replaceTrack(newTrack);
          await configurePeerSenderParameters(pc);

          if (needsDirectionUpgrade) {
            if (pc.signalingState === 'stable') {
              await sendOffer(peerId, pc);
            } else {
              pendingRenegotiationRef.current.add(peerId);
            }
          }
        } else if (newTrack && peerId !== '__sfu__') {
          const stream = fallbackStream || localStreamRef.current || screenStreamRef.current || new MediaStream();
          const sender = pc.addTrack(newTrack, stream);
          if (e2eeEnabledRef.current) e2eeControllerRef.current?.attachSender(sender);
          await configurePeerSenderParameters(pc);
          if (pc.signalingState === 'stable') {
            await sendOffer(peerId, pc);
          } else {
            pendingRenegotiationRef.current.add(peerId);
          }
        }
      } catch (err) {
        console.warn(`[WebRTC] replaceTrack(${kind}) error:`, err);
      }
    }
  }, [localStreamRef, screenStreamRef, sendOffer, configurePeerSenderParameters]);

  const replaceVideoTrack = useCallback(async (newVideoTrack: MediaStreamTrack | null) => {
    await replaceTrackByKind('video', newVideoTrack, screenStreamRef.current || localStreamRef.current);
  }, [replaceTrackByKind, screenStreamRef, localStreamRef]);

  const replaceAudioTrack = useCallback(async (newAudioTrack: MediaStreamTrack | null) => {
    await replaceTrackByKind('audio', newAudioTrack, localStreamRef.current);
  }, [replaceTrackByKind, localStreamRef]);

  // Sync tracks with peers when local stream changes
  useEffect(() => {
    if (!localStreamState) return;
    const audioTrack = localStreamState.getAudioTracks().find((t) => t.readyState === 'live') || null;
    if (audioTrack) replaceAudioTrack(audioTrack);

    if (isScreenSharing) return;
    const videoTrack = localStreamState.getVideoTracks().find((t) => t.readyState === 'live') || null;
    if (videoTrack) replaceVideoTrack(videoTrack);
  }, [localStreamState, isScreenSharing, replaceVideoTrack, replaceAudioTrack]);

  // Clean up WebRTC on unmount
  useEffect(() => {
    return () => {
      stopSfuSession();
      peersRef.current.forEach((pc) => {
        try { pc.close(); } catch {}
      });
      peersRef.current.clear();
      pendingCandidatesRef.current.clear();
      pendingRenegotiationRef.current.clear();
      iceRestartAttemptedRef.current.clear();
      signalQueueRef.current.clear();
      prevStatsRef.current.clear();
    };
  }, [stopSfuSession]);

  return {
    remoteStreams,
    peersRef,
    networkTier,
    transportMode,
    hasTurn,
    e2eeActive,
    e2eeStatus,
    e2eeError,
    e2eeSupported,
    e2eeFingerprint,
    e2eePeerFingerprints,
    e2eeCoordinatorId,
    isE2eeCoordinator,
    rotateE2eeKey,
    sendSignalPayload,
    handleReceiveSignal,
    handlePeerReady,
    handleSfuTracksUpdated,
    replaceVideoTrack,
    replaceAudioTrack
  };
}
