import { useState, useEffect, useRef, useMemo } from 'react';
import {
  VolumeX,
  Headphones,
  MicOff,
  Hand,
  ChevronLeft,
  ChevronRight,
  MonitorUp,
  Eye,
  EyeOff,
  Pin,
  PinOff
} from 'lucide-react';
import { Avatar } from '../Avatar';
import { getStoredUser } from '../../lib/api';

function isSameParticipantId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

function RemoteAudioPlayer({
  participantId,
  remoteStream,
  muted,
  sinkId,
  onAutoplayFailed,
  onSpeakingChange
}: {
  participantId: string;
  remoteStream: MediaStream;
  muted: boolean;
  sinkId?: string;
  onAutoplayFailed: () => void;
  onSpeakingChange?: (participantId: string, speaking: boolean) => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const onAutoplayFailedRef = useRef(onAutoplayFailed);
  const onSpeakingChangeRef = useRef(onSpeakingChange);
  onAutoplayFailedRef.current = onAutoplayFailed;
  onSpeakingChangeRef.current = onSpeakingChange;

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !remoteStream) return;

    if (sinkId && typeof (el as any).setSinkId === 'function') {
      (el as any).setSinkId(sinkId).catch(() => {});
    }

    if (el.srcObject !== remoteStream) {
      el.srcObject = remoteStream;
    }

    el.muted = muted;
    el.volume = muted ? 0 : 1;

    const attemptPlay = () => {
      if (!audioRef.current) return;
      audioRef.current.play().catch((err: any) => {
        if (err?.name === 'NotAllowedError') {
          onAutoplayFailedRef.current();
        }
      });
    };

    attemptPlay();

    const onTrackChange = () => attemptPlay();
    remoteStream.addEventListener('addtrack', onTrackChange);
    const tracks = remoteStream.getAudioTracks();
    tracks.forEach((t) => t.addEventListener('unmute', onTrackChange));

    return () => {
      remoteStream.removeEventListener('addtrack', onTrackChange);
      tracks.forEach((t) => t.removeEventListener('unmute', onTrackChange));
    };
  }, [remoteStream, muted, sinkId]);

  // Real-time remote Web Audio level analysis for active speaker highlighting
  useEffect(() => {
    if (muted || !remoteStream) {
      onSpeakingChangeRef.current?.(participantId, false);
      return;
    }

    const audioTrack = remoteStream.getAudioTracks().find((t) => t.readyState === 'live');
    if (!audioTrack) {
      onSpeakingChangeRef.current?.(participantId, false);
      return;
    }

    const AudioCtxClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxClass) return;

    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let animId: number | null = null;
    let silenceTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSpeaking = false;

    const emitSpeaking = (next: boolean) => {
      if (lastSpeaking === next) return;
      lastSpeaking = next;
      onSpeakingChangeRef.current?.(participantId, next);
    };

    try {
      audioCtx = new AudioCtxClass();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source = audioCtx.createMediaStreamSource(new MediaStream([audioTrack]));
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      let lastCheck = 0;

      const checkRemoteVolume = (now: number) => {
        if (!analyser) return;
        if (now - lastCheck >= 90) {
          lastCheck = now;
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;

          if (avg > 14 && audioTrack.enabled && !audioTrack.muted) {
            if (silenceTimer) {
              clearTimeout(silenceTimer);
              silenceTimer = null;
            }
            emitSpeaking(true);
          } else if (lastSpeaking && !silenceTimer) {
            silenceTimer = setTimeout(() => {
              silenceTimer = null;
              emitSpeaking(false);
            }, 650);
          }
        }
        animId = requestAnimationFrame(checkRemoteVolume);
      };

      animId = requestAnimationFrame(checkRemoteVolume);
    } catch {
      // Ignore Web Audio failures; server-synced speaking flag still applies
    }

    return () => {
      if (animId !== null) cancelAnimationFrame(animId);
      if (silenceTimer) clearTimeout(silenceTimer);
      try {
        source?.disconnect();
      } catch {}
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
      emitSpeaking(false);
    };
  }, [participantId, remoteStream, muted]);

  return (
    <audio
      ref={audioRef}
      autoPlay
      playsInline
      muted={muted}
    />
  );
}

function SpeakingWave() {
  return (
    <span className="inline-flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
      <span className="w-[2.5px] h-1.5 rounded-full bg-emerald-400 animate-pulse" />
      <span className="w-[2.5px] h-3 rounded-full bg-emerald-400 animate-pulse [animation-delay:120ms]" />
      <span className="w-[2.5px] h-2 rounded-full bg-emerald-400 animate-pulse [animation-delay:240ms]" />
    </span>
  );
}

interface ParticipantTileProps {
  participant: any;
  isMe: boolean;
  speaking: boolean;
  isPinned: boolean;
  onTogglePin?: (participantId: string, name?: string) => void;
  compact?: boolean;
  spotlight?: boolean;
  remoteStream: MediaStream | null;
  shouldShowVideo: boolean;
  isLocallyMuted: boolean;
  isLocallyDeafened: boolean;
  isMicOn: boolean;
  isHandRaised: boolean;
  handOrder?: number;
  showHandOrder: boolean;
  mirrorVideo: boolean;
  blurClass: string;
  fallbackToneClass: string;
  localVideoRef: any;
  localStreamRef: any;
  isVideoOn: boolean;
}

function ParticipantTile({
  participant: p,
  isMe,
  speaking,
  isPinned,
  onTogglePin,
  compact = false,
  spotlight = false,
  remoteStream,
  shouldShowVideo,
  isLocallyMuted,
  isLocallyDeafened,
  isMicOn,
  isHandRaised,
  handOrder,
  showHandOrder,
  mirrorVideo,
  blurClass,
  fallbackToneClass,
  localVideoRef,
  localStreamRef,
  isVideoOn
}: ParticipantTileProps) {
  const micOff = !p.isMicOn || (isMe && !isMicOn);
  const handUp = Boolean(p.isHandRaised) || (isMe && Boolean(isHandRaised));

  return (
    <div
      data-testid={`participant-tile-${p.id}`}
      data-pinned={isPinned ? 'true' : 'false'}
      data-speaking={speaking ? 'true' : 'false'}
      className={`group relative bg-[#0E0E11] ${
        compact ? 'rounded-[16px] sm:rounded-[20px]' : 'rounded-[20px] sm:rounded-[24px]'
      } overflow-hidden flex flex-col items-center justify-center transition-all duration-200 min-h-0 ${
        speaking
          ? 'border-2 border-emerald-400 ring-2 ring-emerald-400/35 shadow-[0_0_26px_rgba(52,211,153,0.22)]'
          : isPinned
          ? 'border-2 border-white/65 ring-1 ring-white/20 shadow-2xl'
          : 'border border-black/10 dark:border-white/[0.12] shadow-lg'
      }`}
    >
      {/* Media Display: Local video, Remote video, or Avatar */}
      {isMe ? (
        isVideoOn ? (
          <video
            ref={(el) => {
              if (localVideoRef) localVideoRef.current = el;
              if (el && localStreamRef?.current && el.srcObject !== localStreamRef.current) {
                el.srcObject = localStreamRef.current;
                el.play().catch(() => {});
              }
            }}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover transition-all duration-300 ${mirrorVideo ? 'scale-x-[-1]' : ''} ${blurClass} ${fallbackToneClass}`}
          />
        ) : (
          <Avatar name={p.name} size={compact ? 'md' : spotlight ? 'xl' : 'xl'} />
        )
      ) : shouldShowVideo && remoteStream ? (
        <video
          autoPlay
          playsInline
          muted
          ref={(el) => {
            if (el && el.srcObject !== remoteStream) {
              el.srcObject = remoteStream;
              el.play().catch(() => {});
            }
          }}
          className="w-full h-full object-cover"
        />
      ) : (
        <Avatar name={p.name} size={compact ? 'md' : spotlight ? 'xl' : 'xl'} />
      )}

      {/* Top-left badges: Pinned + Hand Raised */}
      {(isPinned || handUp) && (
        <div
          className={`absolute ${
            compact ? 'top-1.5 left-1.5' : 'top-2.5 left-2.5 sm:top-3 sm:left-3'
          } flex items-center gap-1.5 z-10`}
        >
          {isPinned && !compact && (
            <div className="bg-black/65 backdrop-blur-md text-white px-2 py-1 rounded-lg border border-white/20 flex items-center gap-1 text-[11px] font-medium shadow-sm">
              <Pin className="w-3 h-3" />
              <span>Pinned</span>
            </div>
          )}

          {handUp && (
            <div
              className={`bg-black/65 text-amber-300 backdrop-blur-md ${
                compact ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1.5 text-[11px]'
              } rounded-lg border border-amber-500/35 flex items-center gap-1 font-mono font-semibold tabular-nums`}
              title={`Hand raised${handOrder ? ` (#${handOrder} in queue)` : ''}`}
            >
              <Hand className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
              {showHandOrder && handOrder && <span>#{handOrder}</span>}
            </div>
          )}
        </div>
      )}

      {/* Top-right badges & controls: Local Mute / MicOff / Pin Toggle */}
      <div
        className={`absolute ${
          compact ? 'top-1.5 right-1.5' : 'top-2.5 right-2.5 sm:top-3 sm:right-3'
        } flex items-center gap-1.5 z-10`}
      >
        {(isLocallyMuted || isLocallyDeafened) && (
          <div
            className={`bg-black/60 text-amber-300 backdrop-blur-md ${
              compact ? 'p-1' : 'px-2 py-1'
            } rounded-lg border border-amber-500/30 flex items-center gap-1 text-[10px] font-medium`}
            title={isLocallyMuted ? 'Muted for you' : 'Deafened audio'}
          >
            {isLocallyMuted ? <VolumeX className="w-3 h-3" /> : <Headphones className="w-3 h-3" />}
            {!compact && (
              <span className="hidden sm:inline">{isLocallyMuted ? 'Muted' : 'Deafened'}</span>
            )}
          </div>
        )}

        {micOff && (
          <div
            className={`bg-black/60 text-red-400 backdrop-blur-md ${
              compact ? 'p-1' : 'p-1.5'
            } rounded-lg border border-white/10`}
            title="Microphone muted"
          >
            <MicOff className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
          </div>
        )}

        {onTogglePin && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(p.id, p.name);
            }}
            aria-label={isPinned ? `Unpin ${p.name}` : `Pin ${p.name}`}
            aria-pressed={isPinned}
            title={isPinned ? 'Unpin tile' : 'Pin tile to stage'}
            className={`${
              compact ? 'p-1' : 'p-1.5'
            } rounded-lg backdrop-blur-md border transition-all cursor-pointer touch-manipulation ${
              isPinned
                ? 'bg-white text-black border-white shadow-md hover:bg-neutral-200 opacity-100'
                : 'bg-black/60 text-white/85 hover:text-white hover:bg-black/80 border-white/15 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            {isPinned ? (
              <PinOff className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
            ) : (
              <Pin className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
            )}
          </button>
        )}
      </div>

      {/* Bottom-left name & active speaking pill */}
      <div
        className={`absolute ${
          compact ? 'bottom-1.5 left-1.5 px-2 py-0.5 text-[11px]' : 'bottom-2.5 left-2.5 sm:bottom-3 sm:left-3 px-2.5 py-1 text-xs'
        } bg-black/60 backdrop-blur-md border ${
          speaking ? 'border-emerald-400/50' : 'border-white/10'
        } rounded-lg font-medium flex items-center gap-1.5 max-w-[85%] truncate transition-colors`}
      >
        {speaking && <SpeakingWave />}
        <span className="truncate text-white">
          {p.name}
          {isMe ? ' (You)' : ''}
        </span>
      </div>
    </div>
  );
}

export function ParticipantGrid({
  participants,
  myParticipantId,
  remoteStreams,
  isScreenSharing,
  screenStreamRef,
  screenShareVideoRef,
  onStopScreenShare,
  mirrorVideo = true,
  backgroundEffect = 'none',
  videoEffect = 'none',
  isEffectStreamActive = false,
  isSpeakingLocally,
  remoteSpeakingMap = {},
  onRemoteSpeakingChange,
  pinnedParticipantId = null,
  onTogglePin,
  activeSpeakerPriority = true,
  locallyMutedParticipants,
  locallyDeafenedParticipants,
  selectedAudioOutputDeviceId,
  localVideoRef,
  localStreamRef,
  isVideoOn,
  isMicOn,
  isHandRaised,
  audioOnlyMode = false,
  isSelfMirrorRisk = false,
  setAudioAutoplayFailed
}: any) {
  const [forceShowSelfSharePreview, setForceShowSelfSharePreview] = useState(false);
  const lastSpokeAtRef = useRef<Record<string, number>>({});
  const [speakerOrderVersion, setSpeakerOrderVersion] = useState(0);

  useEffect(() => {
    if (!isScreenSharing) {
      setForceShowSelfSharePreview(false);
    }
  }, [isScreenSharing]);

  const storedUserId = getStoredUser()?.id;
  const isLocalParticipant = (p: any) =>
    isSameParticipantId(p.id, myParticipantId) || isSameParticipantId(p.id, storedUserId) || p.id === 'usr_me';

  const isParticipantSpeaking = (p: any) =>
    isLocalParticipant(p) ? Boolean(isSpeakingLocally) : Boolean(p.isSpeaking || remoteSpeakingMap[p.id]);

  // Record speaker onset timestamps so multi-person calls prioritize active/recent speakers without jitter
  useEffect(() => {
    if (!activeSpeakerPriority || participants.length <= 2) return;
    const now = Date.now();
    let changed = false;

    for (const p of participants) {
      const speaking = isLocalParticipant(p)
        ? Boolean(isSpeakingLocally)
        : Boolean(p.isSpeaking || remoteSpeakingMap[p.id]);
      if (speaking) {
        const prevTs = lastSpokeAtRef.current[p.id] || 0;
        if (now - prevTs > 1500) {
          lastSpokeAtRef.current[p.id] = now;
          changed = true;
        }
      }
    }

    if (changed) {
      setSpeakerOrderVersion((v) => v + 1);
    }
  }, [participants, isSpeakingLocally, remoteSpeakingMap, activeSpeakerPriority]);

  const remotePresenter = participants.find(
    (p: any) => !isLocalParticipant(p) && p.isScreenSharing
  );
  const remotePresenterStream = remotePresenter ? remoteStreams[remotePresenter.id] : null;
  const activeScreenStream = isScreenSharing
    ? screenStreamRef?.current
    : remotePresenterStream;
  const isPresenting = Boolean(isScreenSharing || (remotePresenter && remotePresenterStream));

  const pinnedParticipant = useMemo(() => {
    if (!pinnedParticipantId) return null;
    return participants.find((p: any) => isSameParticipantId(p.id, pinnedParticipantId)) || null;
  }, [participants, pinnedParticipantId]);

  const isSpotlightActive = Boolean(pinnedParticipant && !isPresenting);

  // Order participants: pinned first (during screen share), active/recent speakers first when > 2 people
  const orderedParticipants = useMemo(() => {
    if (isSpotlightActive && pinnedParticipant) {
      const others = participants.filter((p: any) => !isSameParticipantId(p.id, pinnedParticipant.id));
      if (!activeSpeakerPriority || others.length <= 1) return others;
      return [...others].sort((a: any, b: any) => {
        const aSpeak = isLocalParticipant(a) ? Boolean(isSpeakingLocally) : Boolean(a.isSpeaking || remoteSpeakingMap[a.id]);
        const bSpeak = isLocalParticipant(b) ? Boolean(isSpeakingLocally) : Boolean(b.isSpeaking || remoteSpeakingMap[b.id]);
        if (aSpeak !== bSpeak) return aSpeak ? -1 : 1;
        return (lastSpokeAtRef.current[b.id] || 0) - (lastSpokeAtRef.current[a.id] || 0);
      });
    }

    if (participants.length <= 2 && !pinnedParticipant) {
      return participants;
    }

    return [...participants].sort((a: any, b: any) => {
      const aPinned = Boolean(pinnedParticipant && isSameParticipantId(a.id, pinnedParticipant.id));
      const bPinned = Boolean(pinnedParticipant && isSameParticipantId(b.id, pinnedParticipant.id));
      if (aPinned !== bPinned) return aPinned ? -1 : 1;

      if (activeSpeakerPriority && participants.length > 2) {
        const aSpeak = isLocalParticipant(a) ? Boolean(isSpeakingLocally) : Boolean(a.isSpeaking || remoteSpeakingMap[a.id]);
        const bSpeak = isLocalParticipant(b) ? Boolean(isSpeakingLocally) : Boolean(b.isSpeaking || remoteSpeakingMap[b.id]);
        if (aSpeak !== bSpeak) return aSpeak ? -1 : 1;
        const diff = (lastSpokeAtRef.current[b.id] || 0) - (lastSpokeAtRef.current[a.id] || 0);
        if (diff !== 0) return diff;
      }
      return 0;
    });
  }, [
    participants,
    pinnedParticipant,
    isSpotlightActive,
    activeSpeakerPriority,
    isSpeakingLocally,
    remoteSpeakingMap,
    speakerOrderVersion
  ]);

  // Pagination for large participant counts
  const [currentPage, setCurrentPage] = useState(0);
  const pageSize = isPresenting || isSpotlightActive ? 4 : 12;
  const totalPages = Math.ceil(orderedParticipants.length / pageSize);

  useEffect(() => {
    if (currentPage >= totalPages && totalPages > 0) {
      setCurrentPage(totalPages - 1);
    } else if (totalPages === 0 && currentPage !== 0) {
      setCurrentPage(0);
    }
  }, [orderedParticipants.length, totalPages, currentPage]);

  const visibleParticipants = orderedParticipants.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize
  );

  const raisedHandOrder = new Map<string, number>();
  participants
    .filter((p: any) => Boolean(p.isHandRaised) || (isLocalParticipant(p) && Boolean(isHandRaised)))
    .sort((a: any, b: any) => (a.handRaisedAt ?? Number.MAX_SAFE_INTEGER) - (b.handRaisedAt ?? Number.MAX_SAFE_INTEGER))
    .forEach((p: any, i: number) => {
      raisedHandOrder.set(p.id, i + 1);
    });

  const isCompactStrip = isPresenting || isSpotlightActive;
  const gridColsClass = isCompactStrip
    ? (visibleParticipants.length === 1
        ? 'grid-cols-1 max-w-xs'
        : visibleParticipants.length === 2
        ? 'grid-cols-2 max-w-lg'
        : 'grid-cols-2 sm:grid-cols-4 max-w-4xl')
    : (visibleParticipants.length === 1
        ? 'grid-cols-1 max-w-md sm:max-w-3xl'
        : visibleParticipants.length === 2
        ? 'grid-cols-1 sm:grid-cols-2 max-w-md sm:max-w-5xl'
        : visibleParticipants.length <= 4
        ? 'grid-cols-2 max-w-5xl'
        : visibleParticipants.length <= 6
        ? 'grid-cols-2 sm:grid-cols-3 max-w-6xl'
        : visibleParticipants.length <= 9
        ? 'grid-cols-3 max-w-6xl'
        : 'grid-cols-3 sm:grid-cols-4 max-w-7xl');

  // Only apply CSS fallback blur/filter on local preview if canvas pipeline isn't already baking effects into the stream
  const blurClass = isEffectStreamActive
    ? ''
    : backgroundEffect === 'blur-light'
    ? 'blur-[3px] scale-[1.02]'
    : backgroundEffect === 'blur-heavy' || backgroundEffect === 'blur-focus'
    ? 'blur-md scale-105'
    : '';
  const fallbackToneClass = isEffectStreamActive
    ? ''
    : videoEffect === 'mono'
    ? 'grayscale contrast-110'
    : videoEffect === 'warm'
    ? 'sepia-[0.22] saturate-115'
    : videoEffect === 'cool'
    ? 'hue-rotate-12 contrast-105'
    : videoEffect === 'studio'
    ? 'brightness-105 contrast-105'
    : '';

  const buildTileProps = (p: any, compact: boolean, spotlight: boolean): ParticipantTileProps => {
    const isMe = isLocalParticipant(p);
    const speaking = isParticipantSpeaking(p);
    const remoteStream = !isMe ? remoteStreams[p.id] : null;
    const isLocallyMuted = !isMe && (!!locallyMutedParticipants[p.id] || !!locallyMutedParticipants[p.name]);
    const isLocallyDeafened = !isMe && (!!locallyDeafenedParticipants[p.id] || !!locallyDeafenedParticipants[p.name]);
    const hasRemoteVideoTrack = !isMe && Boolean(
      remoteStream && remoteStream.getVideoTracks().some((t: any) => t.readyState === 'live')
    );
    const shouldShowVideo = isMe
      ? isVideoOn
      : Boolean(!audioOnlyMode && p.isVideoOn !== false && !p.isScreenSharing && hasRemoteVideoTrack);
    const isPinned = Boolean(pinnedParticipant && isSameParticipantId(p.id, pinnedParticipant.id));

    return {
      participant: p,
      isMe,
      speaking,
      isPinned,
      onTogglePin,
      compact,
      spotlight,
      remoteStream,
      shouldShowVideo,
      isLocallyMuted,
      isLocallyDeafened,
      isMicOn,
      isHandRaised,
      handOrder: raisedHandOrder.get(p.id),
      showHandOrder: raisedHandOrder.size > 1,
      mirrorVideo,
      blurClass,
      fallbackToneClass,
      localVideoRef,
      localStreamRef,
      isVideoOn
    };
  };

  return (
    <div className="w-full h-full max-w-5xl flex flex-col items-center justify-center relative">
      {/* Accessible sr-only audio elements for ALL remote participants (avoids display:none suspension) */}
      <div className="sr-only pointer-events-none" aria-hidden="true">
        {participants.filter((p: any) => !isLocalParticipant(p)).map((p: any) => {
          const remoteStream = remoteStreams[p.id];
          if (!remoteStream) return null;
          const isLocallyMuted = !!locallyMutedParticipants[p.id] || !!locallyMutedParticipants[p.name];
          const isLocallyDeafened = !!locallyDeafenedParticipants[p.id] || !!locallyDeafenedParticipants[p.name];

          return (
            <RemoteAudioPlayer
              key={`bg_audio_${p.id}`}
              participantId={p.id}
              remoteStream={remoteStream}
              muted={isLocallyMuted || isLocallyDeafened}
              sinkId={selectedAudioOutputDeviceId}
              onAutoplayFailed={() => setAudioAutoplayFailed(true)}
              onSpeakingChange={onRemoteSpeakingChange}
            />
          );
        })}
      </div>

      {/* Active Presentation Stage (Local or Remote Screen Share) */}
      {isPresenting && (
        <div className="w-full flex-1 min-h-0 mb-3 relative bg-[#0E0E11] rounded-[20px] sm:rounded-[24px] overflow-hidden border border-black/10 dark:border-white/10 shadow-2xl flex items-center justify-center">
          {isScreenSharing && isSelfMirrorRisk && !forceShowSelfSharePreview ? (
            <div className="flex flex-col items-center justify-center text-center px-6 py-8 max-w-md gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <MonitorUp className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-semibold text-white">
                  Sharing your screen
                </h3>
                <p className="text-xs text-white/60">
                  Preview hidden to avoid mirror loop.
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setForceShowSelfSharePreview(true)}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white/85 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Show Preview</span>
                </button>
                {onStopScreenShare && (
                  <button
                    type="button"
                    onClick={onStopScreenShare}
                    className="px-3 py-1.5 rounded-xl bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Stop Presenting
                  </button>
                )}
              </div>
            </div>
          ) : activeScreenStream ? (
            <video
              autoPlay
              playsInline
              muted
              ref={(el) => {
                if (isScreenSharing && screenShareVideoRef) {
                  screenShareVideoRef.current = el;
                }
                if (el && el.srcObject !== activeScreenStream) {
                  el.srcObject = activeScreenStream;
                  el.play().catch(() => {});
                }
              }}
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-white/60 text-xs">
              <span>Connecting presentation feed...</span>
            </div>
          )}

          <div className="absolute top-3 left-3 bg-black/65 backdrop-blur-md border border-white/10 px-3 py-1.5 rounded-xl text-xs font-medium text-white flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>{isScreenSharing ? "You're presenting" : `${remotePresenter?.name || 'Participant'} is presenting`}</span>
          </div>

          {isScreenSharing && (
            <div className="absolute top-3 right-3 flex items-center gap-2">
              {isSelfMirrorRisk && forceShowSelfSharePreview && (
                <button
                  type="button"
                  onClick={() => setForceShowSelfSharePreview(false)}
                  className="px-2.5 py-1.5 rounded-xl bg-black/65 hover:bg-black/80 border border-white/15 text-white/85 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Hide Preview</span>
                </button>
              )}
              {onStopScreenShare && (
                <button
                  type="button"
                  onClick={onStopScreenShare}
                  className="px-3 py-1.5 rounded-xl bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold transition-colors shadow-md cursor-pointer"
                >
                  Stop Presenting
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pinned Spotlight Stage (when a participant is pinned and no screen share is active) */}
      {isSpotlightActive && pinnedParticipant && (
        <div
          className={`w-full flex-1 min-h-0 ${
            visibleParticipants.length > 0 ? 'mb-3' : ''
          } grid grid-cols-1`}
        >
          <ParticipantTile
            key={`spotlight_${pinnedParticipant.id}`}
            {...buildTileProps(pinnedParticipant, false, true)}
          />
        </div>
      )}

      {/* Participant Grid or Filmstrip */}
      {(!isSpotlightActive || visibleParticipants.length > 0) && (
        <div
          className={`w-full ${
            isCompactStrip ? 'h-24 sm:h-28 shrink-0' : 'h-full auto-rows-fr'
          } grid gap-2.5 sm:gap-3.5 transition-all duration-300 ${gridColsClass}`}
        >
          {visibleParticipants.map((p: any, idx: number) => (
            <ParticipantTile
              key={p.id || `grid_p_${idx}`}
              {...buildTileProps(p, isCompactStrip, false)}
            />
          ))}
        </div>
      )}

      {/* Pagination Controls for Large Meetings */}
      {totalPages > 1 && (
        <div className="mt-3 flex items-center gap-3 apple-glass px-3.5 py-1.5 rounded-2xl z-30 text-xs font-medium text-primary shadow-xl">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
            disabled={currentPage === 0}
            className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer touch-manipulation"
            title="Previous Page"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span>
            Page {currentPage + 1} of {totalPages}{' '}
            <span className="text-secondary">({orderedParticipants.length} {isSpotlightActive ? 'others' : 'attendees'})</span>
          </span>
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={currentPage === totalPages - 1}
            className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer touch-manipulation"
            title="Next Page"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
