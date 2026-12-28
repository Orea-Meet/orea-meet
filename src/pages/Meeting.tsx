import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic, MicOff, Video,
  MessageSquare, Users, PhoneMissed,
  Send, X, Check, Settings, Copy, UserPlus,
  AlertTriangle, RefreshCw, Volume2, VolumeX, Headphones,
  Lock, ExternalLink, Search, ShieldAlert, ShieldCheck, KeyRound, Hand, Pin, PinOff
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ActivitiesPanel } from '../components/meeting/activities-panel';
import { api, getStoredToken, getStoredUser } from '../lib/api';
import { Meeting as MeetingData, ChatMessage, MeetingSettings } from '../types';
import { acquireLocalMedia, getMediaUnavailableMessage, stopAllMediaTracks } from '../media/local-media';
import { VideoEffectProcessor, BackgroundBlurEffect, VideoColorEffect } from '../media/video-effects';
import { createNoiseSuppressedAudioPipeline, NoiseSuppressionPipeline } from '../media/noise-suppression';
import { getStoredAppSettings, saveAppSettings } from '../utils/settings';
import { useDeviceCapabilities } from '../hooks/use-devices';
import { useMeetingSocket } from '../hooks/use-socket';
import { useWebRtcMesh, NetworkQualityTier } from '../hooks/use-webrtc';
import { MeetingHeader } from '../components/meeting/header';
import { ParticipantGrid } from '../components/meeting/participant-grid';
import { KeyboardShortcutsModal } from '../components/meeting/shortcuts-modal';

import { MeetingToolbar } from '../components/meeting/toolbar';

import { MeetingWSClient } from '../lib/ws';
import { getJoinUrl, copyMeetingInvite } from '../utils/url';
import {
  CallJoinState,
  getCallSessionState,
  saveCallSessionState,
  clearCallSessionState
} from '../utils/session';

function isSameParticipantId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

function deduplicateMessages(messages: ChatMessage[] = []): ChatMessage[] {
  if (!Array.isArray(messages)) return [];
  const seen = new Set<string>();
  const result: ChatMessage[] = [];
  for (const m of messages) {
    if (!m) continue;
    const key = m.id || `${m.senderName}_${m.timestamp}_${m.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(m);
  }
  return result;
}

export function Meeting() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [appSettings] = useState(() => getStoredAppSettings());
  const deviceCapabilities = useDeviceCapabilities();

  const [initialCallState] = useState<CallJoinState | null>(() => {
    const navState = location.state as CallJoinState | null;
    if (navState?.joined) return navState;
    const storedState = getCallSessionState(id);
    if (storedState?.joined) return storedState;
    if (searchParams.get('joined') === '1') {
      return {
        joined: true,
        name: searchParams.get('name') ? decodeURIComponent(searchParams.get('name')!.trim()) : undefined,
        userId: searchParams.get('userId') ? decodeURIComponent(searchParams.get('userId')!.trim()) : undefined,
        mic: searchParams.get('mic') !== '0',
        video: searchParams.get('video') !== '0',
        present: searchParams.get('present') === '1',
        audioId: searchParams.get('audioId') || undefined,
        videoId: searchParams.get('videoId') || undefined,
        savedAt: Date.now()
      };
    }
    return null;
  });
  const isJoinedSession = Boolean(initialCallState?.joined);

  // Meeting State from Backend
  const [meeting, setMeeting] = useState<MeetingData | null>(null);
  const [currentUserName, setCurrentUserName] = useState<string>(() => {
    if (initialCallState?.name && initialCallState.name.trim()) return initialCallState.name.trim();
    const stored = localStorage.getItem('orea_user_name');
    if (stored && stored.trim()) return stored.trim();
    const storedUser = getStoredUser();
    if (storedUser?.name) return storedUser.name;
    return 'Guest';
  });

  const [myParticipantId, setMyParticipantId] = useState<string>(() => {
    if (initialCallState?.userId && initialCallState.userId.trim()) return initialCallState.userId.trim();
    const storedUser = getStoredUser();
    if (storedUser?.id) return storedUser.id;
    const storedPid = localStorage.getItem('orea_participant_id');
    if (storedPid && storedPid.trim()) return storedPid.trim();
    const newPid = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    localStorage.setItem('orea_participant_id', newPid);
    return newPid;
  });
  const [localStreamState, setLocalStreamState] = useState<MediaStream | null>(null);

  // Hardware controls initialized from prejoin state if present
  const [isMicOn, setIsMicOn] = useState(() => initialCallState?.mic !== false);
  const [isVideoOn, setIsVideoOn] = useState(() => initialCallState?.video !== false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isSelfMirrorRisk, setIsSelfMirrorRisk] = useState(false);
  const shareSurfaceRef = useRef<'browser' | 'window' | 'monitor' | 'camera' | null>(null);
  const [isHandRaised, setIsHandRaised] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [isSpeakingLocally, setIsSpeakingLocally] = useState(false);
  const [isPushToTalkActive, setIsPushToTalkActive] = useState(false);
  const isPttActiveRef = useRef(false);
  const pttAcquiringRef = useRef(false);
  const [mutedSpeakingAlert, setMutedSpeakingAlert] = useState(false);
  const mutedAlertDismissedUntilRef = useRef(0);
  const [audioAutoplayFailed, setAudioAutoplayFailed] = useState(false);
  const [locallyMutedParticipants, setLocallyMutedParticipants] = useState<Record<string, boolean>>({});
  const [locallyDeafenedParticipants, setLocallyDeafenedParticipants] = useState<Record<string, boolean>>({});
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [remoteSpeakingMap, setRemoteSpeakingMap] = useState<Record<string, boolean>>({});
  const [verifiedPeerCodes, setVerifiedPeerCodes] = useState<Record<string, string>>({});
  const [e2eeBannerDismissedKey, setE2eeBannerDismissedKey] = useState<string | null>(null);

  // Physical media devices
  const [audioInputDevices, setAudioInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoInputDevices, setVideoInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState<string>(() => initialCallState?.audioId || appSettings.audioDeviceId || '');
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>(() => initialCallState?.videoId || appSettings.videoDeviceId || '');
  const [selectedAudioOutputDeviceId, setSelectedAudioOutputDeviceId] = useState<string>(() => appSettings.audioOutputDeviceId || '');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reactionTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = setTimeout(() => {
      toastTimeoutRef.current = null;
      setToastMessage(null);
    }, 4000);
  }, []);

  const toggleLocalMute = useCallback((participantId: string, participantName?: string) => {
    setLocallyMutedParticipants(prev => {
      const isMuted = !prev[participantId];
      const next = { ...prev, [participantId]: isMuted };
      showToast(isMuted ? `Muted ${participantName || 'participant'} for you` : `Unmuted ${participantName || 'participant'} for you`);
      return next;
    });
  }, [showToast]);

  const toggleLocalDeafen = useCallback((participantId: string, participantName?: string) => {
    setLocallyDeafenedParticipants(prev => {
      const isDeafened = !prev[participantId];
      const next = { ...prev, [participantId]: isDeafened };
      showToast(isDeafened ? `Deafened audio from ${participantName || 'participant'}` : `Undeafened audio from ${participantName || 'participant'}`);
      return next;
    });
  }, [showToast]);

  const handleTogglePinParticipant = useCallback((participantId: string, participantName?: string) => {
    setPinnedParticipantId(prev => {
      const isCurrentlyPinned = prev && isSameParticipantId(prev, participantId);
      const next = isCurrentlyPinned ? null : participantId;
      showToast(isCurrentlyPinned ? `Unpinned ${participantName || 'tile'}` : `Pinned ${participantName || 'tile'} to stage`);
      return next;
    });
  }, [showToast]);

  const handleRemoteSpeakingChange = useCallback((participantId: string, speaking: boolean) => {
    setRemoteSpeakingMap(prev => {
      if (Boolean(prev[participantId]) === speaking) return prev;
      return { ...prev, [participantId]: speaking };
    });
  }, []);

  const storedUserId = getStoredUser()?.id;
  const myParticipant = meeting?.participants?.find(
    p => isSameParticipantId(p.id, myParticipantId) || isSameParticipantId(p.id, storedUserId)
  );
  const isHost = Boolean(
    myParticipant?.role === 'host' ||
    isSameParticipantId(meeting?.host_user_id, myParticipantId) ||
    isSameParticipantId(meeting?.host_user_id, storedUserId) ||
    isSameParticipantId(meeting?.host_guest_id, myParticipantId) ||
    isSameParticipantId(meeting?.host_guest_id, storedUserId)
  );

  const handleAdmitWaiting = useCallback(async (requestId?: string, name?: string) => {
    if (!id) return;
    try {
      await api.admitWaitingParticipant(id, { requestId, name });
      showToast(`Admitted ${name || 'participant'}`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to admit participant');
    }
  }, [id, showToast]);

  const handleDenyWaiting = useCallback(async (requestId?: string, name?: string) => {
    if (!id) return;
    try {
      await api.denyWaitingParticipant(id, { requestId, name });
      showToast(`Declined ${name || 'participant'}`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to decline participant');
    }
  }, [id, showToast]);

  const handleAdmitAllWaiting = useCallback(async () => {
    if (!id) return;
    try {
      await api.admitAllWaitingParticipants(id);
      showToast('Admitted all waiting participants');
    } catch (err: any) {
      showToast(err?.message || 'Failed to admit waiting participants');
    }
  }, [id, showToast]);
  const [audioLevel, setAudioLevel] = useState(0);

  // Active side panel: null | 'chat' | 'participants' | 'activities' | 'settings'
  const [activePanel, setActivePanel] = useState<'chat' | 'participants' | 'activities' | 'settings' | null>(null);
  const activePanelRef = useRef(activePanel);
  activePanelRef.current = activePanel;
  const [settingsSubTab, setSettingsSubTab] = useState<'devices' | 'room' | 'privacy'>('devices');
  const [liveTitleInput, setLiveTitleInput] = useState('');
  const lastSyncedTitleRef = useRef('');
  const [isSavingLiveTitle, setIsSavingLiveTitle] = useState(false);
  const [livePasscodeInput, setLivePasscodeInput] = useState('');
  const [showPasscodeEdit, setShowPasscodeEdit] = useState(false);
  const [isSavingLivePasscode, setIsSavingLivePasscode] = useState(false);

  useEffect(() => {
    if (!meeting?.title) return;
    setLiveTitleInput(prev => {
      if (prev === '' && lastSyncedTitleRef.current === '') {
        lastSyncedTitleRef.current = meeting.title;
        return meeting.title;
      }
      if (prev === lastSyncedTitleRef.current) {
        lastSyncedTitleRef.current = meeting.title;
        return meeting.title;
      }
      lastSyncedTitleRef.current = meeting.title;
      return prev;
    });
  }, [meeting?.id, meeting?.title]);

  useEffect(() => {
    if (meeting?.passcode !== undefined) {
      setLivePasscodeInput(meeting.passcode || '');
    }
  }, [meeting?.passcode]);

  const handleSaveLiveMeetingTitle = async () => {
    if (!id || !liveTitleInput.trim()) return;
    setIsSavingLiveTitle(true);
    try {
      const updated = await api.updateMeeting(id, { title: liveTitleInput.trim() });
      const nextTitle = updated.title || liveTitleInput.trim();
      lastSyncedTitleRef.current = nextTitle;
      setMeeting(prev => prev ? { ...prev, title: nextTitle } : prev);
      showToast('Meeting title updated');
    } catch (err: any) {
      console.error('Failed to update title:', err);
      showToast(err?.message || 'Failed to update meeting title');
    } finally {
      setIsSavingLiveTitle(false);
    }
  };

  const handleSpeakerChange = (deviceId: string) => {
    setSelectedAudioOutputDeviceId(deviceId);
    saveAppSettings({ audioOutputDeviceId: deviceId });
    showToast('Speaker output changed');
  };

  const playSpeakerTestTone = async () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) {
        showToast('Audio test not supported on this browser');
        return;
      }
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);

      let testAudioEl: HTMLAudioElement | null = null;
      if (selectedAudioOutputDeviceId) {
        if (typeof (ctx as any).setSinkId === 'function') {
          try {
            await (ctx as any).setSinkId(selectedAudioOutputDeviceId);
            gain.connect(ctx.destination);
          } catch {
            gain.connect(ctx.destination);
          }
        } else if (typeof ctx.createMediaStreamDestination === 'function') {
          const dest = ctx.createMediaStreamDestination();
          gain.connect(dest);
          testAudioEl = new Audio();
          testAudioEl.srcObject = dest.stream;
          if (typeof (testAudioEl as any).setSinkId === 'function') {
            await (testAudioEl as any).setSinkId(selectedAudioOutputDeviceId).catch(() => {});
          }
          await testAudioEl.play().catch(() => {});
        } else {
          gain.connect(ctx.destination);
        }
      } else {
        gain.connect(ctx.destination);
      }

      osc.start();
      osc.stop(ctx.currentTime + 0.5);
      setTimeout(() => {
        if (testAudioEl) {
          testAudioEl.pause();
          testAudioEl.srcObject = null;
        }
        if (ctx.state !== 'closed') {
          ctx.close().catch(() => {});
        }
      }, 650);
      showToast('Playing speaker chime test...');
    } catch {
      showToast('Speaker test failed');
    }
  };

  const handleToggleLockMeeting = async () => {
    if (!id) return;
    const currentLocked = meeting?.settings?.access?.locked || false;
    try {
      const res = await api.executeHostAction(id, { action: currentLocked ? 'unlock_meeting' : 'lock_meeting' });
      const nextSettings = res?.meeting?.settings;
      if (nextSettings) {
        setMeeting(prev => prev ? { ...prev, settings: nextSettings } : prev);
      }
      showToast(!currentLocked ? 'Meeting locked to new joiners' : 'Meeting unlocked');
    } catch (err: any) {
      showToast(err?.message || 'Failed to change lock state');
    }
  };

  const handleToggleWaitingRoomSetting = async (enabled: boolean) => {
    if (!id) return;
    try {
      const accessMode = enabled ? 'approved' : 'anyone_link';
      const updatedSettings = await api.updateMeetingSettings(id, {
        access: {
          ...meeting?.settings?.access,
          waitingRoom: enabled,
          requireApproval: enabled
        } as any
      });
      setMeeting(prev => prev ? { ...prev, access: accessMode, settings: updatedSettings } : prev);
      showToast(enabled ? 'Waiting room enabled' : 'Waiting room disabled');
    } catch (err: any) {
      showToast(err?.message || 'Failed to update waiting room');
    }
  };

  const handleSaveLivePasscode = async (newVal?: string) => {
    if (!id) return;
    setIsSavingLivePasscode(true);
    try {
      const target = newVal !== undefined ? newVal : livePasscodeInput;
      const updated = await api.updateMeeting(id, { passcode: target });
      setMeeting(prev => prev ? { ...prev, passcode: undefined, hasPasscode: updated.hasPasscode ?? Boolean(target.trim()) } : prev);
      showToast(target ? 'Room password updated' : 'Room password removed');
      if (target) {
        setLivePasscodeInput(target);
        setShowPasscodeEdit(false);
      } else {
        setLivePasscodeInput('');
        setShowPasscodeEdit(false);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to update room password');
    } finally {
      setIsSavingLivePasscode(false);
    }
  };

  // Contextual Menus State (Orea UI Architecture)
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showVideoMenu, setShowVideoMenu] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  // Audio Contextual Settings
  const [voiceIsolation, setVoiceIsolation] = useState<boolean>(() => appSettings.voiceIsolation ?? true);
  const [echoCancellation, setEchoCancellation] = useState<boolean>(() => appSettings.echoCancellation ?? true);
  const [noiseSuppression, setNoiseSuppression] = useState<'high' | 'medium' | 'low' | 'off'>(() => appSettings.noiseSuppression || 'high');

  // Video Contextual Settings
  const [backgroundEffect, setBackgroundEffect] = useState<BackgroundBlurEffect>(() =>
    appSettings.backgroundEffect || 'none'
  );
  const [videoEffect, setVideoEffect] = useState<VideoColorEffect>(() =>
    appSettings.videoEffect || 'none'
  );
  const [mirrorVideo, setMirrorVideo] = useState<boolean>(() => appSettings.mirrorVideo ?? true);
  const [hdQuality, setHdQuality] = useState<boolean>(() => appSettings.hdQuality ?? true);
  const [lowBandwidth, setLowBandwidth] = useState<boolean>(() => appSettings.lowBandwidth ?? false);
  const [audioOnlyMode, setAudioOnlyMode] = useState<boolean>(() => appSettings.audioOnlyMode ?? false);

  // Share Contextual Settings
  const [shareSystemAudio, setShareSystemAudio] = useState<boolean>(() => appSettings.shareSystemAudio ?? true);

  useEffect(() => {
    saveAppSettings({
      voiceIsolation,
      echoCancellation,
      noiseSuppression,
      backgroundEffect,
      videoEffect,
      mirrorVideo,
      hdQuality,
      lowBandwidth,
      audioOnlyMode,
      shareSystemAudio
    });
  }, [voiceIsolation, echoCancellation, noiseSuppression, backgroundEffect, videoEffect, mirrorVideo, hdQuality, lowBandwidth, audioOnlyMode, shareSystemAudio]);

  // Chat Contextual Sub-tabs
  const [chatSubTab, setChatSubTab] = useState<'messages' | 'permissions'>('messages');

  // People Contextual Controls
  const [peopleSearch, setPeopleSearch] = useState('');

  // Interactive drawer states
  const [chatInput, setChatInput] = useState('');
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  useEffect(() => {
    if (activePanel === 'chat' && unreadChatCount > 0) {
      setUnreadChatCount(0);
    }
  }, [activePanel, unreadChatCount]);

  // Reactions
  const [reactions, setReactions] = useState<{ id: number; emoji: string; x: number }[]>([]);
  const spawnReaction = useCallback((emoji: string) => {
    const rId = Date.now() + Math.random();
    const x = 25 + Math.random() * 50;
    setReactions(prev => [...prev.slice(-7), { id: rId, emoji, x }]);
    const timer = setTimeout(() => {
      reactionTimersRef.current.delete(timer);
      setReactions(prev => prev.filter(r => r.id !== rId));
    }, 2200);
    reactionTimersRef.current.add(timer);
  }, []);

  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Media references
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenShareVideoRef = useRef<HTMLVideoElement | null>(null);
  const rawCameraStreamRef = useRef<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const videoEffectProcessorRef = useRef<VideoEffectProcessor | null>(null);
  const noisePipelineRef = useRef<NoiseSuppressionPipeline | null>(null);
  const noisePipelineRawTrackIdRef = useRef<string | null>(null);
  const [isEffectStreamActive, setIsEffectStreamActive] = useState(false);

  const voiceIsolationRef = useRef(voiceIsolation);
  voiceIsolationRef.current = voiceIsolation;
  const noiseSuppressionRef = useRef(noiseSuppression);
  noiseSuppressionRef.current = noiseSuppression;
  const isMicOnRef = useRef(isMicOn);
  isMicOnRef.current = isMicOn;
  const backgroundEffectRef = useRef(backgroundEffect);
  backgroundEffectRef.current = backgroundEffect;
  const videoEffectRef = useRef(videoEffect);
  videoEffectRef.current = videoEffect;
  const lowBandwidthRef = useRef(lowBandwidth);
  lowBandwidthRef.current = lowBandwidth;
  const isVideoOnRef = useRef(isVideoOn);
  isVideoOnRef.current = isVideoOn;
  const isScreenSharingRef = useRef(isScreenSharing);
  isScreenSharingRef.current = isScreenSharing;

  // Idle controls timer
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [duration, setDuration] = useState('00:00');

  // WebSocket real-time connection reference
  const wsClientRef = useRef<MeetingWSClient | null>(null);

  const prevNetworkTierRef = useRef<NetworkQualityTier>('normal');
  const handleNetworkTierChange = useCallback((tier: NetworkQualityTier) => {
    if (tier === prevNetworkTierRef.current) return;
    const prev = prevNetworkTierRef.current;
    prevNetworkTierRef.current = tier;
    if (tier === 'reduced' || tier === 'low') {
      showToast('Weak connection — adjusting video');
    } else if (tier === 'normal' && prev !== 'normal') {
      showToast('Connection restored');
    }
  }, [showToast]);

  // WebRTC real-time voice and video peer mesh
  const {
    remoteStreams,
    peersRef,
    networkTier,
    e2eeStatus,
    e2eeError,
    e2eeFingerprint,
    e2eePeerFingerprints,
    e2eeCoordinatorId,
    isE2eeCoordinator,
    rotateE2eeKey,
    handleReceiveSignal,
    handlePeerReady,
    handleSfuTracksUpdated,
    replaceVideoTrack,
    replaceAudioTrack
  } = useWebRtcMesh({
    id: meeting?.id || id,
    myParticipantId,
    participants: meeting?.participants,
    localStreamRef,
    screenStreamRef,
    localStreamState,
    isScreenSharing,
    lowBandwidth,
    wsClientRef,
    onNetworkTierChange: handleNetworkTierChange
  });

  useMeetingSocket({
    id,
    myParticipantId,
    isJoined: isJoinedSession,
    isMembershipConfirmed: Boolean(myParticipant),
    currentUserName,
    setMeeting,
    setIsMicOn,
    setIsVideoOn,
    setIsHandRaised,
    showToast,
    localStreamRef,
    setIsSpeakingLocally,
    setAudioLevel,
    replaceAudioTrack,
    replaceVideoTrack,
    isScreenSharing,
    onSignalReceived: handleReceiveSignal,
    onPeerReady: handlePeerReady,
    onSfuTracksUpdated: handleSfuTracksUpdated,
    setCurrentUserName,
    spawnReaction,
    onUnreadChatMessage: () => {
      if (activePanelRef.current !== 'chat') {
        setUnreadChatCount(c => c + 1);
      }
    },
    wsClientRef
  });

  // If someone directly opens or pastes an invite link to /meet/:id without pre-join, route to pre-join
  useEffect(() => {
    if (!id) return;
    if (!isJoinedSession) {
      navigate(`/join/${id}`, { replace: true });
      return;
    }
    // Persist call join metadata in sessionStorage and scrub any sensitive URL query params
    if (initialCallState) {
      saveCallSessionState(id, initialCallState);
    }
    if (location.search) {
      navigate(`/meet/${id}`, { replace: true, state: initialCallState || location.state });
    }
  }, [id, isJoinedSession, initialCallState, location.search, location.state, navigate]);

  // Load meeting & user from backend
  useEffect(() => {
    if (!id || !isJoinedSession) return;
    let cancelled = false;

    api.getMe().then((u) => {
      if (cancelled || !u) return;
      if (u.name) setCurrentUserName(u.name);
      if (u.id) {
        setMyParticipantId((prev) => (prev === u.id ? prev : u.id));
        localStorage.setItem('orea_participant_id', u.id);
      }
    }).catch(() => {
      // Guest mode: keep user name from URL or local storage
    });

    api.getMeeting(id).then((m) => {
      if (cancelled) return;
      if (!m || m.status === 'ended') {
        navigate(`/join/${id}`, { replace: true });
        return;
      }
      if (m && m.messages) {
        m.messages = deduplicateMessages(m.messages);
      }
      const currentStoredUid = getStoredUser()?.id;
      const meInRoom = (m.participants || []).find(
        p => isSameParticipantId(p.id, myParticipantId) || isSameParticipantId(p.id, currentStoredUid)
      );
      if (meInRoom) {
        setMeeting(m);
        if (meInRoom.name && meInRoom.name !== currentUserName) setCurrentUserName(meInRoom.name);
      } else {
        // Register in meeting before rendering full meeting state
        api.joinMeeting(id, { name: currentUserName, isMicOn, isVideoOn }).then(res => {
          if (cancelled) return;
          if (res.waiting) {
            navigate(`/join/${id}`, { replace: true });
            return;
          }
          if (res.participantId) {
            setMyParticipantId(res.participantId);
            localStorage.setItem('orea_participant_id', res.participantId);
          }
          if (res.meeting) {
            if (res.meeting.messages) {
              res.meeting.messages = deduplicateMessages(res.meeting.messages);
            }
            setMeeting(res.meeting);
          }
        }).catch(() => {
          if (!cancelled) navigate(`/join/${id}`, { replace: true });
        });
      }
    }).catch((err) => {
      if (cancelled) return;
      console.warn('Failed to load meeting:', err);
      navigate(`/join/${id}`, { replace: true });
    });

    return () => {
      cancelled = true;
    };
  }, [id]);

  // Live audio analysis for speaking detection & "muted — speaking detected" banner
  useEffect(() => {
    const audioTrack = (rawCameraStreamRef.current || localStreamRef.current)
      ?.getAudioTracks()
      .find(t => t.readyState === 'live');

    if (!audioTrack) {
      if (isSpeakingLocally) setIsSpeakingLocally(false);
      setAudioLevel(0);
      setMutedSpeakingAlert(false);
      return;
    }

    if (isMicOn) {
      setMutedSpeakingAlert(false);
    } else {
      if (isSpeakingLocally) setIsSpeakingLocally(false);
      setAudioLevel(0);
    }

    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let monitorTrack: MediaStreamTrack | null = null;
    let animId: number | null = null;
    let silenceTimer: NodeJS.Timeout | null = null;
    let mutedSilenceTimer: NodeJS.Timeout | null = null;
    let consecutiveSpeechSamples = 0;

    try {
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxClass) {
        // When muted, clone the track for local Web Audio monitoring only so remote peers stay muted
        const trackForAnalyser = isMicOn ? audioTrack : audioTrack.clone();
        if (!isMicOn) {
          monitorTrack = trackForAnalyser;
          monitorTrack.enabled = true;
        }

        audioCtx = new AudioCtxClass();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source = audioCtx.createMediaStreamSource(new MediaStream([trackForAnalyser]));
        source.connect(analyser);

        const bufferLength = analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        let lastCheck = 0;

        const checkVolume = (now: number) => {
          if (!analyser) return;
          if (now - lastCheck >= 75) {
            lastCheck = now;
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < bufferLength; i++) {
              sum += dataArray[i];
            }
            const avg = sum / bufferLength;

            if (isMicOn) {
              setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
              if (avg > 16) {
                if (silenceTimer) {
                  clearTimeout(silenceTimer);
                  silenceTimer = null;
                }
                setIsSpeakingLocally(true);
              } else if (!silenceTimer) {
                silenceTimer = setTimeout(() => {
                  setIsSpeakingLocally(false);
                }, 700);
              }
            } else {
              if (avg > 22) {
                consecutiveSpeechSamples += 1;
                if (mutedSilenceTimer) {
                  clearTimeout(mutedSilenceTimer);
                  mutedSilenceTimer = null;
                }
                if (consecutiveSpeechSamples >= 2 && Date.now() > mutedAlertDismissedUntilRef.current) {
                  setMutedSpeakingAlert(true);
                }
              } else {
                consecutiveSpeechSamples = 0;
                if (!mutedSilenceTimer) {
                  mutedSilenceTimer = setTimeout(() => {
                    setMutedSpeakingAlert(false);
                  }, 3500);
                }
              }
            }
          }
          animId = requestAnimationFrame(checkVolume);
        };

        animId = requestAnimationFrame(checkVolume);
      }
    } catch (err) {
      console.warn('Audio analyser unavailable:', err);
    }

    return () => {
      if (animId) cancelAnimationFrame(animId);
      if (silenceTimer) clearTimeout(silenceTimer);
      if (mutedSilenceTimer) clearTimeout(mutedSilenceTimer);
      if (source) source.disconnect();
      if (monitorTrack) {
        try { monitorTrack.stop(); } catch {}
      }
      if (audioCtx && audioCtx.state !== 'closed') audioCtx.close().catch(() => {});
    };
  }, [isMicOn, localStreamState]);

  // Audio-Only / Data Saver mode: pause incoming participant video feeds while keeping voice & screen shares active
  useEffect(() => {
    const entries = Object.entries(remoteStreams);
    if (entries.length === 0) return;

    entries.forEach(([peerId, stream]) => {
      const participant = meeting?.participants?.find(p => isSameParticipantId(p.id, peerId));
      const isRemotePresenter = Boolean(participant?.isScreenSharing);

      stream.getVideoTracks().forEach(track => {
        const shouldEnable = audioOnlyMode ? isRemotePresenter : true;
        if (track.enabled !== shouldEnable) {
          track.enabled = shouldEnable;
        }
      });

      stream.getAudioTracks().forEach(track => {
        if (!track.enabled) {
          track.enabled = true;
        }
      });
    });
  }, [audioOnlyMode, remoteStreams, meeting?.participants]);

  // Sync participant live state with backend once membership is active
  // (debounce speaking-only toggles so active speech does not flood DB/WS)
  const hasJoinedRoom = Boolean(myParticipant);
  const lastStatePushRef = useRef<{
    isMicOn: boolean;
    isVideoOn: boolean;
    isHandRaised: boolean;
    isScreenSharing: boolean;
    name: string;
  } | null>(null);
  useEffect(() => {
    if (!id || !myParticipantId || !hasJoinedRoom) return;
    const prev = lastStatePushRef.current;
    const speakingOnly = Boolean(
      prev &&
      prev.isMicOn === isMicOn &&
      prev.isVideoOn === isVideoOn &&
      prev.isHandRaised === isHandRaised &&
      prev.isScreenSharing === isScreenSharing &&
      prev.name === currentUserName
    );
    lastStatePushRef.current = {
      isMicOn,
      isVideoOn,
      isHandRaised,
      isScreenSharing,
      name: currentUserName
    };
    const sendState = () => {
      api.updateParticipantState(id, {
        name: currentUserName,
        participantId: myParticipantId,
        isMicOn,
        isVideoOn,
        isSpeaking: isSpeakingLocally,
        isHandRaised,
        isScreenSharing
      }).catch(() => {});
    };
    if (!speakingOnly) {
      sendState();
      return;
    }
    const timer = window.setTimeout(sendState, 250);
    return () => window.clearTimeout(timer);
  }, [id, myParticipantId, hasJoinedRoom, currentUserName, isMicOn, isVideoOn, isSpeakingLocally, isHandRaised, isScreenSharing]);

  // Meeting duration ticker
  useEffect(() => {
    let seconds = meeting?.durationSeconds || 0;
    const interval = setInterval(() => {
      seconds++;
      const m = Math.floor(seconds / 60).toString().padStart(2, '0');
      const s = (seconds % 60).toString().padStart(2, '0');
      setDuration(`${m}:${s}`);
    }, 1000);
    return () => clearInterval(interval);
  }, [meeting?.id]);

  // Enumerate actual physical audio & video hardware devices
  const enumerateDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioIns = devices.filter(d => d.kind === 'audioinput');
      const videoIns = devices.filter(d => d.kind === 'videoinput');
      const audioOuts = devices.filter(d => d.kind === 'audiooutput');

      setAudioInputDevices(audioIns);
      setVideoInputDevices(videoIns);
      setAudioOutputDevices(audioOuts);

      setSelectedAudioDeviceId(prev => prev || audioIns[0]?.deviceId || '');
      setSelectedVideoDeviceId(prev => prev || videoIns[0]?.deviceId || '');
      setSelectedAudioOutputDeviceId(prev => prev || audioOuts[0]?.deviceId || '');
    } catch (err) {
      console.warn('Could not enumerate physical devices:', err);
    }
  }, []);

  // Route raw microphone audio through the AudioWorklet voice-isolation & noise-gate pipeline
  const ensureProcessedAudioTrack = useCallback(async (rawTrack: MediaStreamTrack | null, enabled: boolean): Promise<MediaStreamTrack | null> => {
    if (!rawTrack || rawTrack.readyState !== 'live') {
      if (noisePipelineRef.current) {
        noisePipelineRef.current.destroy();
        noisePipelineRef.current = null;
        noisePipelineRawTrackIdRef.current = null;
      }
      return null;
    }

    if (
      noisePipelineRef.current &&
      noisePipelineRawTrackIdRef.current === rawTrack.id &&
      noisePipelineRef.current.track.readyState === 'live'
    ) {
      noisePipelineRef.current.track.enabled = enabled;
      noisePipelineRef.current.updateSettings(voiceIsolationRef.current, noiseSuppressionRef.current);
      return noisePipelineRef.current.track;
    }

    if (noisePipelineRef.current) {
      noisePipelineRef.current.destroy();
      noisePipelineRef.current = null;
      noisePipelineRawTrackIdRef.current = null;
    }

    const pipeline = await createNoiseSuppressedAudioPipeline(rawTrack, {
      voiceIsolation: voiceIsolationRef.current,
      level: noiseSuppressionRef.current
    });

    if (rawTrack.readyState !== 'live') {
      pipeline.destroy();
      return null;
    }

    noisePipelineRef.current = pipeline;
    noisePipelineRawTrackIdRef.current = rawTrack.id;
    pipeline.track.enabled = enabled;
    return pipeline.track;
  }, []);

  const syncPipelineQueueRef = useRef<Promise<void>>(Promise.resolve());

  // Build/refresh the outgoing MediaStream so active audio noise suppression and video effects are baked into WebRTC tracks
  const syncOutgoingVideoPipeline = useCallback((videoOnOverride?: boolean): Promise<void> => {
    const run = async () => {
      const rawStream = rawCameraStreamRef.current;
      const effectiveVideoOn = videoOnOverride !== undefined ? videoOnOverride : isVideoOnRef.current;
      const rawAudioTrack = rawStream?.getAudioTracks().find(t => t.readyState === 'live') || null;
      const targetAudioTrack = await ensureProcessedAudioTrack(rawAudioTrack, isMicOnRef.current);
      const rawVideoTrack = effectiveVideoOn
        ? (rawStream?.getVideoTracks().find(t => t.readyState === 'live') || null)
        : null;

      const activeBlur = backgroundEffectRef.current;
      const activeTone = videoEffectRef.current;
      const hasActiveEffect = Boolean(rawVideoTrack && (activeBlur !== 'none' || activeTone !== 'none'));
      const canProcess = hasActiveEffect && VideoEffectProcessor.isSupported();

      let targetVideoTrack: MediaStreamTrack | null = rawVideoTrack;

      if (canProcess && rawVideoTrack) {
        try {
          if (!videoEffectProcessorRef.current) {
            videoEffectProcessorRef.current = new VideoEffectProcessor();
          }
          targetVideoTrack = await videoEffectProcessorRef.current.start(rawVideoTrack, {
            backgroundEffect: activeBlur,
            videoEffect: activeTone,
            maxWidth: lowBandwidthRef.current ? 640 : 1280,
            maxHeight: lowBandwidthRef.current ? 360 : 720,
            fps: lowBandwidthRef.current ? 15 : 30
          });
          setIsEffectStreamActive(true);
        } catch (err) {
          console.warn('Video effect processor fallback to raw track:', err);
          if (videoEffectProcessorRef.current) {
            videoEffectProcessorRef.current.stop();
          }
          setIsEffectStreamActive(false);
          targetVideoTrack = rawVideoTrack;
        }
      } else {
        if (videoEffectProcessorRef.current?.isActive()) {
          videoEffectProcessorRef.current.stop();
        }
        setIsEffectStreamActive(false);
      }

      const currentOut = localStreamRef.current;
      const currentOutAudio = currentOut?.getAudioTracks().find(t => t.readyState === 'live') || null;
      const currentOutVideo = currentOut?.getVideoTracks().find(t => t.readyState === 'live') || null;

      const audioChanged = currentOutAudio !== targetAudioTrack;
      const videoChanged = currentOutVideo !== targetVideoTrack;

      if (!currentOut || audioChanged || videoChanged) {
        const nextTracks: MediaStreamTrack[] = [];
        if (targetAudioTrack) nextTracks.push(targetAudioTrack);
        if (targetVideoTrack) nextTracks.push(targetVideoTrack);
        const nextOutStream = new MediaStream(nextTracks);

        localStreamRef.current = nextOutStream;
        setLocalStreamState(nextOutStream);

        if (localVideoRef.current) {
          if (effectiveVideoOn && targetVideoTrack) {
            localVideoRef.current.srcObject = nextOutStream;
            localVideoRef.current.play().catch(() => {});
          } else {
            localVideoRef.current.srcObject = null;
          }
        }

        if (audioChanged) {
          replaceAudioTrack(targetAudioTrack);
        }
        if (videoChanged && !isScreenSharingRef.current) {
          replaceVideoTrack(targetVideoTrack);
        }
      }
    };

    const next = syncPipelineQueueRef.current.catch(() => {}).then(run);
    syncPipelineQueueRef.current = next;
    return next;
  }, [ensureProcessedAudioTrack, replaceAudioTrack, replaceVideoTrack]);

  // Request and bind physical camera & microphone stream with graceful MediaDeviceDisabled handling
  const initPhysicalMedia = useCallback(async (audioDevId?: string, videoDevId?: string) => {
    setHardwareError(null);

    const aId = audioDevId !== undefined ? audioDevId : selectedAudioDeviceId;
    const vId = videoDevId !== undefined ? videoDevId : selectedVideoDeviceId;
    const wantAudio = isMicOn;
    const wantVideo = isVideoOn;

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const emptyStream = new MediaStream();
        rawCameraStreamRef.current = emptyStream;
        localStreamRef.current = emptyStream;
        setLocalStreamState(emptyStream);
        setHardwareError(getMediaUnavailableMessage());
        setIsVideoOn(false);
        setIsMicOn(false);
        return;
      }

      // Stop existing tracks & processors first
      if (noisePipelineRef.current) {
        noisePipelineRef.current.destroy();
        noisePipelineRef.current = null;
        noisePipelineRawTrackIdRef.current = null;
      }
      if (videoEffectProcessorRef.current) {
        videoEffectProcessorRef.current.stop();
        setIsEffectStreamActive(false);
      }
      if (rawCameraStreamRef.current) {
        rawCameraStreamRef.current.getTracks().forEach(t => t.stop());
        rawCameraStreamRef.current = null;
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(t => t.stop());
        localStreamRef.current = null;
      }

      const res = await acquireLocalMedia({
        audioDeviceId: aId,
        videoDeviceId: vId,
        wantAudio,
        wantVideo,
        resolution: lowBandwidth ? '360p' : (hdQuality ? '1080p' : '720p'),
      });

      if (res.stream) {
        res.stream.getAudioTracks().forEach(t => {
          t.enabled = wantAudio;
        });
        res.stream.getVideoTracks().forEach(t => {
          t.enabled = wantVideo;
        });

        rawCameraStreamRef.current = res.stream;

        if (!res.hasAudio && wantAudio) {
          setIsMicOn(false);
        }

        if (!res.hasVideo && wantVideo) {
          setIsVideoOn(false);
        }

        const failedWanted = (wantAudio && !res.hasAudio) || (wantVideo && !res.hasVideo);
        if (!res.hasAudio && !res.hasVideo && (wantAudio || wantVideo)) {
          setHardwareError(res.errorMessage || 'Camera and microphone access denied or unavailable');
        } else if (failedWanted && res.errorMessage) {
          setHardwareError(res.errorMessage);
        }

        await syncOutgoingVideoPipeline(wantVideo && res.hasVideo);

        try {
          await enumerateDevices();
        } catch {}
      }
    } catch (err) {
      console.warn('initPhysicalMedia failed:', err);
      const emptyStream = new MediaStream();
      rawCameraStreamRef.current = emptyStream;
      localStreamRef.current = emptyStream;
      setLocalStreamState(emptyStream);
      setHardwareError('Unable to access camera or microphone');
      setIsVideoOn(false);
      setIsMicOn(false);
    }
  }, [selectedAudioDeviceId, selectedVideoDeviceId, isVideoOn, isMicOn, hdQuality, lowBandwidth, enumerateDevices, syncOutgoingVideoPipeline]);

  // Initial mount setup
  useEffect(() => {
    initPhysicalMedia();

    if (navigator.mediaDevices) {
      navigator.mediaDevices.addEventListener('devicechange', enumerateDevices);
    }

    // Global audio autoplay unlock on first user click or keypress
    const unlockAudio = () => {
      document.querySelectorAll('audio, video').forEach((el: any) => {
        if (el.paused && el.srcObject) {
          el.play().catch(() => {});
        }
      });
      setAudioAutoplayFailed(false);
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      if (noisePipelineRef.current) {
        noisePipelineRef.current.destroy();
        noisePipelineRef.current = null;
        noisePipelineRawTrackIdRef.current = null;
      }
      if (videoEffectProcessorRef.current) {
        videoEffectProcessorRef.current.stop();
        videoEffectProcessorRef.current = null;
      }
      if (rawCameraStreamRef.current) {
        rawCameraStreamRef.current.getTracks().forEach(t => t.stop());
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(t => t.stop());
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach(t => t.stop());
      }
      if (navigator.mediaDevices) {
        navigator.mediaDevices.removeEventListener('devicechange', enumerateDevices);
      }
    };
  }, []);

  // Sync local video DOM element with stream state
  useEffect(() => {
    if (localVideoRef.current) {
      if (isVideoOn && localStreamState && localStreamState.getVideoTracks().some(t => t.readyState === 'live' && t.enabled)) {
        if (localVideoRef.current.srcObject !== localStreamState) {
          localVideoRef.current.srcObject = localStreamState;
        }
        localVideoRef.current.play().catch(() => {});
      } else {
        localVideoRef.current.srcObject = null;
      }
    }
  }, [localStreamState, isVideoOn]);

  // Ensure processor and physical camera track stop cleanly if video turns off remotely (e.g. host moderation)
  useEffect(() => {
    if (!isVideoOn) {
      if (videoEffectProcessorRef.current?.isActive()) {
        videoEffectProcessorRef.current.stop();
      }
      setIsEffectStreamActive(false);
      if (rawCameraStreamRef.current) {
        rawCameraStreamRef.current.getVideoTracks().forEach(t => {
          t.enabled = false;
          try { t.stop(); } catch {}
          try { rawCameraStreamRef.current?.removeTrack(t); } catch {}
        });
      }
    }
  }, [isVideoOn]);

  // Update active video effects seamlessly in real time without dropping WebRTC connections
  useEffect(() => {
    if (!rawCameraStreamRef.current || !isVideoOn) return;
    void syncOutgoingVideoPipeline();
  }, [backgroundEffect, videoEffect, lowBandwidth, isVideoOn, syncOutgoingVideoPipeline]);

  // Switch audio input device seamlessly through AudioWorklet noise-suppression pipeline
  const switchAudioDevice = useCallback(async (deviceId: string) => {
    setSelectedAudioDeviceId(deviceId);
    saveAppSettings({ audioDeviceId: deviceId });
    showToast('Microphone updated');

    if (isMicOn) {
      try {
        const res = await acquireLocalMedia({
          audioDeviceId: deviceId,
          wantAudio: true,
          wantVideo: false,
        });
        if (res.hasAudio) {
          const oldRawTrack = rawCameraStreamRef.current?.getAudioTracks()[0];
          if (oldRawTrack) {
            oldRawTrack.stop();
            rawCameraStreamRef.current?.removeTrack(oldRawTrack);
          }
          const oldOutTrack = localStreamRef.current?.getAudioTracks()[0];
          if (oldOutTrack) {
            localStreamRef.current?.removeTrack(oldOutTrack);
          }

          const newTrack = res.stream.getAudioTracks()[0];
          if (newTrack) {
            newTrack.enabled = isMicOn;
            if (!rawCameraStreamRef.current) {
              rawCameraStreamRef.current = new MediaStream();
            }
            rawCameraStreamRef.current.addTrack(newTrack);

            const processedTrack = (await ensureProcessedAudioTrack(newTrack, isMicOn)) || newTrack;
            if (localStreamRef.current) {
              localStreamRef.current.addTrack(processedTrack);
              setLocalStreamState(new MediaStream(localStreamRef.current.getTracks()));
            } else {
              localStreamRef.current = new MediaStream([processedTrack]);
              setLocalStreamState(localStreamRef.current);
            }
            replaceAudioTrack(processedTrack);
          }
        }
      } catch (err) {
        console.warn('Switch audio device failed:', err);
      }
    }
  }, [isMicOn, ensureProcessedAudioTrack, replaceAudioTrack, showToast]);

  // Switch video input device seamlessly while keeping active video effects running
  const switchVideoDevice = useCallback(async (deviceId: string) => {
    setSelectedVideoDeviceId(deviceId);
    saveAppSettings({ videoDeviceId: deviceId });
    showToast('Camera updated');

    if (isVideoOn) {
      try {
        const res = await acquireLocalMedia({
          videoDeviceId: deviceId,
          wantAudio: false,
          wantVideo: true,
          resolution: lowBandwidth ? '360p' : (hdQuality ? '1080p' : '720p'),
        });
        if (res.hasVideo) {
          const oldRawTrack = rawCameraStreamRef.current?.getVideoTracks()[0];
          if (oldRawTrack) {
            oldRawTrack.stop();
            rawCameraStreamRef.current?.removeTrack(oldRawTrack);
          }
          const newTrack = res.stream.getVideoTracks()[0];
          if (newTrack) {
            newTrack.enabled = isVideoOn;
            if (!rawCameraStreamRef.current) {
              rawCameraStreamRef.current = new MediaStream();
            }
            rawCameraStreamRef.current.addTrack(newTrack);
            await syncOutgoingVideoPipeline(true);
          }
        }
      } catch (err) {
        console.warn('Switch video device failed:', err);
      }
    }
  }, [isVideoOn, hdQuality, lowBandwidth, syncOutgoingVideoPipeline, showToast]);

  // Live-update AudioWorklet noise suppression & keep raw/processed mute state synchronized
  useEffect(() => {
    noisePipelineRef.current?.updateSettings(voiceIsolation, noiseSuppression);
  }, [voiceIsolation, noiseSuppression]);

  useEffect(() => {
    rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
      if (t.readyState === 'live') t.enabled = isMicOn;
    });
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      if (t.readyState === 'live') t.enabled = isMicOn;
    });
    if (noisePipelineRef.current?.track && noisePipelineRef.current.track.readyState === 'live') {
      noisePipelineRef.current.track.enabled = isMicOn;
    }
  }, [isMicOn, localStreamState]);

  // Apply audio processing & video quality constraints dynamically to physical tracks
  useEffect(() => {
    const audioTrack = (rawCameraStreamRef.current || localStreamRef.current)?.getAudioTracks().find(t => t.readyState === 'live');
    if (audioTrack && typeof audioTrack.applyConstraints === 'function') {
      audioTrack.applyConstraints({
        echoCancellation,
        noiseSuppression: noiseSuppression !== 'off',
        autoGainControl: voiceIsolation,
      }).catch(() => {});
    }
  }, [voiceIsolation, echoCancellation, noiseSuppression, localStreamState]);

  useEffect(() => {
    const videoTrack = (rawCameraStreamRef.current || localStreamRef.current)?.getVideoTracks().find(t => t.readyState === 'live');
    if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
      const effectiveLow = lowBandwidth || networkTier === 'low';
      const effectiveReduced = networkTier === 'reduced';
      const targetWidth = effectiveLow ? 640 : effectiveReduced ? 854 : (hdQuality ? 1920 : 1280);
      const targetHeight = effectiveLow ? 360 : effectiveReduced ? 480 : (hdQuality ? 1080 : 720);
      const targetFps = effectiveLow ? 15 : effectiveReduced ? 20 : 30;
      videoTrack.applyConstraints({
        width: { ideal: targetWidth },
        height: { ideal: targetHeight },
        frameRate: { ideal: targetFps },
      }).catch(() => {});
    }
  }, [hdQuality, lowBandwidth, networkTier, localStreamState]);

  // Auto-hide controls when idle (supporting Touch, Click, Keyboard, and Mouse)
  useEffect(() => {
    const isAnyMenuOpen = Boolean(
      activePanel ||
      showReactionPicker ||
      showAudioMenu ||
      showVideoMenu ||
      showShareMenu ||
      showMoreMenu ||
      showLeaveModal ||
      showShortcutsModal
    );

    const resetControlsTimer = () => {
      setShowControls(true);
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
      if (!isAnyMenuOpen) {
        controlsTimeoutRef.current = setTimeout(() => {
          setShowControls(false);
        }, 5000);
      }
    };

    if (isAnyMenuOpen) {
      setShowControls(true);
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    } else {
      resetControlsTimer();
    }

    const events = ['mousemove', 'touchstart', 'pointerdown', 'click', 'keydown'];
    events.forEach(evt => window.addEventListener(evt, resetControlsTimer, { passive: true }));

    return () => {
      events.forEach(evt => window.removeEventListener(evt, resetControlsTimer));
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    };
  }, [activePanel, showReactionPicker, showAudioMenu, showVideoMenu, showShareMenu, showMoreMenu, showLeaveModal, showShortcutsModal]);

  // Dynamic infinity-mirror risk check when user switches browser tabs while presenting
  useEffect(() => {
    if (!isScreenSharing) {
      setIsSelfMirrorRisk(false);
      shareSurfaceRef.current = null;
      return;
    }

    const updateMirrorRisk = () => {
      const s = shareSurfaceRef.current;
      setIsSelfMirrorRisk((s === 'browser' || s === 'monitor') && !document.hidden);
    };

    updateMirrorRisk();
    document.addEventListener('visibilitychange', updateMirrorRisk);
    return () => {
      document.removeEventListener('visibilitychange', updateMirrorRisk);
    };
  }, [isScreenSharing]);

  // Screen share handler with real WebRTC track swapping
  const toggleScreenShare = async (mode: 'screen' | 'window' | 'tab' | 'camera' = 'screen') => {
    if (isScreenSharing) {
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach(t => t.stop());
        screenStreamRef.current = null;
      }
      shareSurfaceRef.current = null;
      setIsSelfMirrorRisk(false);
      setIsScreenSharing(false);

      // Restore camera video track on WebRTC peer connections
      const cameraTrack = (isVideoOn && localStreamRef.current?.getVideoTracks().find(t => t.readyState === 'live')) || null;
      replaceVideoTrack(cameraTrack);

      if (id) {
        api.updateParticipantState(id, {
          name: currentUserName,
          participantId: myParticipantId,
          isMicOn,
          isVideoOn,
          isSpeaking: isSpeakingLocally,
          isHandRaised,
          isScreenSharing: false
        }).catch(() => {});
      }
    } else if (mode === 'camera') {
      const altCamera = videoInputDevices.find(d => d.deviceId && d.deviceId !== selectedVideoDeviceId);
      if (!altCamera) {
        showToast('Connect a second camera to share an alternate camera feed');
        return;
      }
      try {
        const res = await acquireLocalMedia({
          videoDeviceId: altCamera.deviceId,
          wantAudio: false,
          wantVideo: true,
          resolution: hdQuality ? '1080p' : '720p',
        });
        if (!res.hasVideo || res.stream.getVideoTracks().length === 0) {
          showToast('Unable to access secondary camera');
          return;
        }
        const stream = res.stream;
        screenStreamRef.current = stream;
        shareSurfaceRef.current = 'camera';
        setIsSelfMirrorRisk(false);
        const camShareTrack = stream.getVideoTracks()[0];
        replaceVideoTrack(camShareTrack);
        camShareTrack.onended = () => {
          shareSurfaceRef.current = null;
          setIsSelfMirrorRisk(false);
          setIsScreenSharing(false);
          if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach(t => t.stop());
            screenStreamRef.current = null;
          }
          const camTrack = (isVideoOn && localStreamRef.current?.getVideoTracks().find(t => t.readyState === 'live')) || null;
          replaceVideoTrack(camTrack);
          if (id) {
            api.updateParticipantState(id, {
              name: currentUserName,
              participantId: myParticipantId,
              isMicOn,
              isVideoOn,
              isSpeaking: isSpeakingLocally,
              isHandRaised,
              isScreenSharing: false
            }).catch(() => {});
          }
        };
        if (screenShareVideoRef.current) {
          screenShareVideoRef.current.srcObject = stream;
          screenShareVideoRef.current.play().catch(() => {});
        }
        setIsScreenSharing(true);
        setHardwareError(null);
        if (id) {
          api.updateParticipantState(id, {
            name: currentUserName,
            participantId: myParticipantId,
            isMicOn,
            isVideoOn,
            isSpeaking: isSpeakingLocally,
            isHandRaised,
            isScreenSharing: true
          }).catch(() => {});
        }
      } catch {
        showToast('Unable to access secondary camera');
      }
    } else {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        const inFrame = typeof window !== 'undefined' && window.self !== window.top;
        const msg = inFrame
          ? 'Screen sharing is blocked inside this embedded frame. Open in a new tab to share your screen.'
          : 'Screen sharing is not supported in this browser.';
        setHardwareError(msg);
        showToast(msg);
        return;
      }

      try {
        let stream: MediaStream;
        const videoConstraint: MediaTrackConstraints | boolean =
          mode === 'window'
            ? ({ displaySurface: 'window' } as MediaTrackConstraints)
            : mode === 'tab'
            ? ({ displaySurface: 'browser' } as MediaTrackConstraints)
            : ({ displaySurface: 'monitor' } as MediaTrackConstraints);
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: videoConstraint,
            audio: shareSystemAudio
          });
        } catch (constraintErr: any) {
          if (constraintErr?.name === 'TypeError' || constraintErr?.name === 'OverconstrainedError' || constraintErr?.name === 'NotSupportedError') {
            stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
          } else {
            throw constraintErr;
          }
        }

        screenStreamRef.current = stream;

        const screenVideoTrack = stream.getVideoTracks()[0];
        if (screenVideoTrack) {
          const settings = typeof screenVideoTrack.getSettings === 'function' ? (screenVideoTrack.getSettings() as any) : {};
          const detectedSurface: 'browser' | 'window' | 'monitor' =
            settings.displaySurface === 'browser' || settings.displaySurface === 'window' || settings.displaySurface === 'monitor'
              ? settings.displaySurface
              : (mode === 'tab' ? 'browser' : mode === 'window' ? 'window' : 'monitor');
          shareSurfaceRef.current = detectedSurface;
          const mirrorRisk = (detectedSurface === 'browser' || detectedSurface === 'monitor') && !document.hidden;
          setIsSelfMirrorRisk(mirrorRisk);
          if (mirrorRisk) {
            showToast('Screen share preview minimized to avoid infinity mirror');
          }

          // Replace WebRTC peer video track with screen share track
          replaceVideoTrack(screenVideoTrack);

          screenVideoTrack.onended = () => {
            shareSurfaceRef.current = null;
            setIsSelfMirrorRisk(false);
            setIsScreenSharing(false);
            if (screenStreamRef.current) {
              screenStreamRef.current.getTracks().forEach(t => t.stop());
              screenStreamRef.current = null;
            }
            const camTrack = (isVideoOn && localStreamRef.current?.getVideoTracks().find(t => t.readyState === 'live')) || null;
            replaceVideoTrack(camTrack);
            if (id) {
              api.updateParticipantState(id, {
                name: currentUserName,
                participantId: myParticipantId,
                isMicOn,
                isVideoOn,
                isSpeaking: isSpeakingLocally,
                isHandRaised,
                isScreenSharing: false
              }).catch(() => {});
            }
          };
        }

        if (screenShareVideoRef.current) {
          screenShareVideoRef.current.srcObject = stream;
          screenShareVideoRef.current.play().catch(() => {});
        }
        setIsScreenSharing(true);

        if (id) {
          api.updateParticipantState(id, {
            name: currentUserName,
            participantId: myParticipantId,
            isMicOn,
            isVideoOn,
            isSpeaking: isSpeakingLocally,
            isHandRaised,
            isScreenSharing: true
          }).catch(() => {});
        }
      } catch (err: any) {
        const msgText = String(err?.message || '').toLowerCase();
        const inFrame = typeof window !== 'undefined' && window.self !== window.top;
        if (msgText.includes('permissions policy') || msgText.includes('disallowed') || (err?.name === 'NotAllowedError' && inFrame)) {
          const msg = 'Screen share is blocked inside this embedded frame. Click "New Tab" above to share.';
          setHardwareError(msg);
          showToast(msg);
        } else if (err?.name === 'NotAllowedError') {
          showToast('Screen share cancelled or permission denied');
        } else {
          console.warn('Screen share error:', err);
          showToast('Unable to start screen share on this device');
        }
      }
    }
  };

  const handleSendReaction = (emoji: string) => {
    spawnReaction(emoji);
    if (id) api.sendReaction(id, emoji).catch(() => {});
    setShowReactionPicker(false);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || !id) return;
    const text = chatInput.trim();
    setChatInput('');
    try {
      await api.sendMessage(id, text, currentUserName, myParticipantId);
    } catch (err: any) {
      console.error(err);
      setChatInput(prev => prev || text);
      showToast(err?.message || 'Failed to send message');
    }
  };

  const copyInviteLink = async () => {
    if (!id) return;
    const ok = await copyMeetingInvite(id);
    if (ok) {
      setCopiedLink(true);
      if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current);
      copyLinkTimerRef.current = setTimeout(() => {
        copyLinkTimerRef.current = null;
        setCopiedLink(false);
      }, 2000);
    }
  };

  // Current participant & permissions
  const currentParticipant = myParticipant || {
    id: myParticipantId,
    name: currentUserName,
    role: 'participant',
    avatar: ''
  };

  const idRef = useRef(id);
  const currentUserNameRef = useRef(currentUserName);
  const myParticipantIdRef = useRef(myParticipantId);
  const localStreamStateRef = useRef(localStreamState);
  idRef.current = id;
  currentUserNameRef.current = currentUserName;
  myParticipantIdRef.current = myParticipantId;
  localStreamStateRef.current = localStreamState;

  const cleanupMediaAndConnections = useCallback(() => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
      toastTimeoutRef.current = null;
    }
    if (copyLinkTimerRef.current) {
      clearTimeout(copyLinkTimerRef.current);
      copyLinkTimerRef.current = null;
    }
    reactionTimersRef.current.forEach((t) => clearTimeout(t));
    reactionTimersRef.current.clear();

    // 1. Stop audio/video processors and all tracks from mediaManager
    if (noisePipelineRef.current) {
      noisePipelineRef.current.destroy();
      noisePipelineRef.current = null;
      noisePipelineRawTrackIdRef.current = null;
    }
    if (videoEffectProcessorRef.current) {
      videoEffectProcessorRef.current.stop();
      videoEffectProcessorRef.current = null;
      setIsEffectStreamActive(false);
    }
    if (rawCameraStreamRef.current) {
      stopAllMediaTracks(rawCameraStreamRef.current);
      rawCameraStreamRef.current = null;
    }
    if (localStreamRef.current) {
      stopAllMediaTracks(localStreamRef.current);
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      stopAllMediaTracks(screenStreamRef.current);
      screenStreamRef.current = null;
    }
    if (localStreamStateRef.current) {
      stopAllMediaTracks(localStreamStateRef.current);
    }

    // 2. Close and clean up all WebRTC peer connections
    try {
      peersRef.current.forEach(pc => {
        try { pc.close(); } catch {}
      });
      peersRef.current.clear();
    } catch {}

    // 3. Clean up WebSockets
    try {
      if (wsClientRef.current) {
        wsClientRef.current.destroy();
        wsClientRef.current = null;
      }
    } catch {}
  }, [peersRef]);

  const handleLeaveCall = useCallback(() => {
    cleanupMediaAndConnections();

    if (id) {
      clearCallSessionState(id);
      api.leaveMeeting(id, currentUserName, myParticipantId).catch(() => {});
    }

    // Immediate navigation to Home
    navigate('/', { replace: true });
  }, [id, currentUserName, myParticipantId, cleanupMediaAndConnections, navigate]);

  const handleEndMeetingForAll = useCallback(async () => {
    cleanupMediaAndConnections();

    // End meeting on server then open post-meeting recap
    if (id) {
      clearCallSessionState(id);
      try {
        await api.endMeeting(id);
      } catch {}
      navigate(`/meet/${id}/recap`, { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  }, [id, cleanupMediaAndConnections, navigate]);

  // Window/tab unload & unmount-only cleanup hook (never tears down mid-call on state changes)
  useEffect(() => {
    const handleBeforeUnload = () => {
      const currentId = idRef.current;
      if (currentId) {
        const token = getStoredToken();
        const payload = JSON.stringify({
          name: currentUserNameRef.current,
          participantId: myParticipantIdRef.current,
          reason: 'unload'
        });
        try {
          fetch(`/api/meetings/${encodeURIComponent(currentId)}/leave`, {
            method: 'POST',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: payload
          }).catch(() => {});
        } catch {}
      }
      cleanupMediaAndConnections();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      cleanupMediaAndConnections();
    };
  }, [cleanupMediaAndConnections]);
  const isHostOrCoHost = currentParticipant.role === 'host' || currentParticipant.role === 'co-host';

  const canUseMic = useCallback(() => {
    if (isHostOrCoHost || currentParticipant.role === 'moderator') return true;
    const perm = meeting?.settings?.participants?.useMicrophone as string | undefined;
    if (perm === 'disabled' || perm === 'host_only' || perm === 'hosts_only') return false;
    return true;
  }, [isHostOrCoHost, currentParticipant.role, meeting?.settings?.participants?.useMicrophone]);

  const canUseCamera = useCallback(() => {
    if (isHostOrCoHost || currentParticipant.role === 'moderator') return true;
    const perm = meeting?.settings?.participants?.useCamera as string | undefined;
    if (perm === 'disabled' || perm === 'host_only' || perm === 'hosts_only') return false;
    return true;
  }, [isHostOrCoHost, currentParticipant.role, meeting?.settings?.participants?.useCamera]);

  const canShareScreen = useCallback(() => {
    if (isHostOrCoHost) return true;
    const perm = meeting?.settings?.participants?.shareScreen as string | undefined;
    const presentPerm = meeting?.settings?.presentation?.whoCanPresent;
    if (perm === 'disabled' || perm === 'host_only' || perm === 'hosts_only') return false;
    if (presentPerm === 'host_cohost') return false;
    return true;
  }, [isHostOrCoHost, meeting?.settings?.participants?.shareScreen, meeting?.settings?.presentation?.whoCanPresent]);

  const canSendChat = useCallback(() => {
    if (isHostOrCoHost || currentParticipant.role === 'moderator') return true;
    if (meeting?.settings?.chat?.chatEnabled === false) return false;
    if (meeting?.settings?.chat?.whoCanSend === 'host_moderator') return false;
    const perm = meeting?.settings?.participants?.sendChat as string | undefined;
    if (perm === 'disabled' || perm === 'host_only' || perm === 'hosts_only') return false;
    return true;
  }, [isHostOrCoHost, currentParticipant.role, meeting?.settings?.chat?.chatEnabled, meeting?.settings?.chat?.whoCanSend, meeting?.settings?.participants?.sendChat]);

  const handleUpdateMeetingSettings = async (newSettings: Partial<MeetingSettings>) => {
    if (!id) return;
    try {
      const updated = await api.updateMeetingSettings(id, newSettings);
      setMeeting(prev => prev ? { ...prev, settings: updated } : prev);
      showToast('Settings saved');
    } catch (err: any) {
      console.error('Failed to update meeting settings:', err);
      showToast(err?.message || 'Failed to save meeting settings');
    }
  };

  const handleToggleMic = async () => {
    isPttActiveRef.current = false;
    setIsPushToTalkActive(false);

    if (!isMicOn) {
      if (!canUseMic()) {
        showToast('Microphone access is restricted by the meeting host');
        return;
      }
    }

    const nextMic = !isMicOn;
    const currentStream = localStreamRef.current;
    const existingRawTrack = rawCameraStreamRef.current?.getAudioTracks().find(t => t.readyState === 'live');
    const existingOutTrack = currentStream?.getAudioTracks().find(t => t.readyState === 'live');

    if (existingRawTrack || existingOutTrack) {
      if (existingRawTrack) existingRawTrack.enabled = nextMic;
      if (existingOutTrack) existingOutTrack.enabled = nextMic;
      const targetTrack = existingRawTrack
        ? (await ensureProcessedAudioTrack(existingRawTrack, nextMic)) || existingRawTrack
        : existingOutTrack!;
      if (currentStream && targetTrack && !currentStream.getAudioTracks().some(t => t.id === targetTrack.id)) {
        currentStream.getAudioTracks().forEach(t => currentStream.removeTrack(t));
        currentStream.addTrack(targetTrack);
        setLocalStreamState(new MediaStream(currentStream.getTracks()));
      }
      if (nextMic && targetTrack) {
        replaceAudioTrack(targetTrack);
      }
      setIsMicOn(nextMic);
      if (nextMic) {
        setMutedSpeakingAlert(false);
      } else {
        setIsSpeakingLocally(false);
        setAudioLevel(0);
      }
      showToast(nextMic ? 'Microphone on' : 'Microphone muted');
    } else if (nextMic) {
      try {
        const res = await acquireLocalMedia({
          audioDeviceId: selectedAudioDeviceId,
          wantAudio: true,
          wantVideo: false,
        });
        if (res.hasAudio) {
          const newTrack = res.stream.getAudioTracks()[0];
          if (newTrack) {
            newTrack.enabled = true;
            if (!rawCameraStreamRef.current) {
              rawCameraStreamRef.current = new MediaStream();
            }
            rawCameraStreamRef.current.addTrack(newTrack);
            const processedTrack = (await ensureProcessedAudioTrack(newTrack, true)) || newTrack;
            if (currentStream) {
              currentStream.getAudioTracks().forEach(t => currentStream.removeTrack(t));
              currentStream.addTrack(processedTrack);
              setLocalStreamState(new MediaStream(currentStream.getTracks()));
            } else {
              const outStream = new MediaStream([processedTrack]);
              localStreamRef.current = outStream;
              setLocalStreamState(outStream);
            }
            replaceAudioTrack(processedTrack);
            setIsMicOn(true);
            setMutedSpeakingAlert(false);
            setHardwareError(null);
            enumerateDevices().catch(() => {});
            showToast('Microphone on');
          }
        } else {
          const msg = res.micStatus === 'not-found'
            ? 'No microphone detected on this device'
            : 'Microphone permission denied or blocked by browser';
          setHardwareError(msg);
          showToast(msg);
        }
      } catch (err) {
        console.warn('Mic acquire error:', err);
        showToast('Microphone unavailable');
      }
    } else {
      setIsMicOn(false);
      setIsSpeakingLocally(false);
      setAudioLevel(0);
    }
  };

  // Push-to-Talk (hold Spacebar to temporarily unmute while muted)
  useEffect(() => {
    const isInteractiveTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A') {
        return true;
      }
      if (target.isContentEditable) return true;
      return Boolean(target.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="dialog"]'));
    };

    const releasePushToTalk = () => {
      if (!isPttActiveRef.current) return;
      isPttActiveRef.current = false;
      setIsPushToTalkActive(false);

      rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
        if (t.readyState === 'live') t.enabled = false;
      });
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        if (t.readyState === 'live') t.enabled = false;
      });
      if (noisePipelineRef.current?.track && noisePipelineRef.current.track.readyState === 'live') {
        noisePipelineRef.current.track.enabled = false;
      }
      setIsMicOn(false);
      setIsSpeakingLocally(false);
      setAudioLevel(0);
    };

    const handleKeyDown = async (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || showLeaveModal || showShortcutsModal) return;
      if (isInteractiveTarget(e.target)) return;
      if (isMicOn || isPttActiveRef.current) return;
      if (!canUseMic()) {
        showToast('Microphone access is restricted by the meeting host');
        return;
      }

      e.preventDefault();
      isPttActiveRef.current = true;
      setIsPushToTalkActive(true);
      setMutedSpeakingAlert(false);

      const currentStream = localStreamRef.current;
      const existingRawTrack = rawCameraStreamRef.current?.getAudioTracks().find(t => t.readyState === 'live');
      const existingOutTrack = currentStream?.getAudioTracks().find(t => t.readyState === 'live');

      if (existingRawTrack || existingOutTrack) {
        if (existingRawTrack) existingRawTrack.enabled = true;
        if (existingOutTrack) existingOutTrack.enabled = true;
        const targetTrack = existingRawTrack
          ? (await ensureProcessedAudioTrack(existingRawTrack, true)) || existingRawTrack
          : existingOutTrack!;
        if (targetTrack) {
          replaceAudioTrack(targetTrack);
        }
        setIsMicOn(true);
        return;
      }

      if (pttAcquiringRef.current) return;
      pttAcquiringRef.current = true;
      try {
        const res = await acquireLocalMedia({
          audioDeviceId: selectedAudioDeviceId,
          wantAudio: true,
          wantVideo: false,
        });
        if (res.hasAudio) {
          const newTrack = res.stream.getAudioTracks()[0];
          if (newTrack) {
            const stillHeld = isPttActiveRef.current;
            newTrack.enabled = stillHeld;
            if (!rawCameraStreamRef.current) {
              rawCameraStreamRef.current = new MediaStream();
            }
            rawCameraStreamRef.current.addTrack(newTrack);
            const processedTrack = (await ensureProcessedAudioTrack(newTrack, stillHeld)) || newTrack;
            if (localStreamRef.current) {
              localStreamRef.current.getAudioTracks().forEach(t => localStreamRef.current?.removeTrack(t));
              localStreamRef.current.addTrack(processedTrack);
              setLocalStreamState(new MediaStream(localStreamRef.current.getTracks()));
            } else {
              const outStream = new MediaStream([processedTrack]);
              localStreamRef.current = outStream;
              setLocalStreamState(outStream);
            }
            replaceAudioTrack(processedTrack);
            setIsMicOn(stillHeld);
          }
        } else {
          isPttActiveRef.current = false;
          setIsPushToTalkActive(false);
          showToast('Microphone unavailable for Push-to-Talk');
        }
      } catch {
        isPttActiveRef.current = false;
        setIsPushToTalkActive(false);
      } finally {
        pttAcquiringRef.current = false;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        releasePushToTalk();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releasePushToTalk);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releasePushToTalk);
    };
  }, [isMicOn, showLeaveModal, showShortcutsModal, selectedAudioDeviceId, canUseMic, ensureProcessedAudioTrack, replaceAudioTrack, showToast]);

  const handleToggleAudioOnly = useCallback(() => {
    setAudioOnlyMode(prev => {
      const next = !prev;
      if (next && isVideoOnRef.current) {
        if (videoEffectProcessorRef.current) {
          videoEffectProcessorRef.current.stop();
          setIsEffectStreamActive(false);
        }
        rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
          t.enabled = false;
          try { t.stop(); } catch {}
          try { rawCameraStreamRef.current?.removeTrack(t); } catch {}
        });
        localStreamRef.current?.getVideoTracks().forEach((t) => {
          t.enabled = false;
          try { t.stop(); } catch {}
          try { localStreamRef.current?.removeTrack(t); } catch {}
        });
        setLocalStreamState(localStreamRef.current ? new MediaStream(localStreamRef.current.getTracks()) : null);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = null;
        }
        if (!isScreenSharingRef.current) {
          replaceVideoTrack(null);
        }
        setIsVideoOn(false);
      }
      showToast(next ? 'Audio only on' : 'Video resumed');
      return next;
    });
  }, [replaceVideoTrack, showToast]);

  const handleToggleVideo = async () => {
    if (!isVideoOn) {
      if (!canUseCamera()) {
        showToast('Camera access is restricted by the meeting host');
        return;
      }
    }

    const nextVideo = !isVideoOn;
    const rawStream = rawCameraStreamRef.current;
    const currentStream = localStreamRef.current;
    const existingRawTrack = rawStream?.getVideoTracks().find(t => t.readyState === 'live');

    if (!nextVideo) {
      if (videoEffectProcessorRef.current) {
        videoEffectProcessorRef.current.stop();
        setIsEffectStreamActive(false);
      }
      rawStream?.getVideoTracks().forEach((t) => {
        t.enabled = false;
        try { t.stop(); } catch {}
        try { rawStream.removeTrack(t); } catch {}
      });
      currentStream?.getVideoTracks().forEach((t) => {
        t.enabled = false;
        try { t.stop(); } catch {}
        try { currentStream.removeTrack(t); } catch {}
      });
      setLocalStreamState(currentStream ? new MediaStream(currentStream.getTracks()) : null);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      if (!isScreenSharing) {
        replaceVideoTrack(null);
      }
      setIsVideoOn(false);
      showToast('Camera stopped');
    } else if (existingRawTrack) {
      existingRawTrack.enabled = true;
      setIsVideoOn(true);
      await syncOutgoingVideoPipeline(true);
      showToast('Camera started');
    } else {
      try {
        const res = await acquireLocalMedia({
          videoDeviceId: selectedVideoDeviceId,
          wantAudio: false,
          wantVideo: true,
          resolution: lowBandwidth ? '360p' : (hdQuality ? '1080p' : '720p'),
        });
        if (res.hasVideo) {
          const newTrack = res.stream.getVideoTracks()[0];
          if (newTrack) {
            newTrack.enabled = true;
            if (!rawCameraStreamRef.current) {
              rawCameraStreamRef.current = new MediaStream();
            }
            rawCameraStreamRef.current.addTrack(newTrack);
            setIsVideoOn(true);
            setHardwareError(null);
            await syncOutgoingVideoPipeline(true);
            enumerateDevices().catch(() => {});
            showToast('Camera started');
          }
        } else {
          const msg = res.cameraStatus === 'not-found'
            ? 'No camera detected on this device'
            : 'Camera permission denied or blocked by browser';
          setHardwareError(msg);
          showToast(msg);
        }
      } catch (err) {
        console.warn('Camera acquire error:', err);
        showToast('Camera unavailable');
      }
    }
  };

  const handleToggleScreenShare = async (mode?: 'screen' | 'window' | 'tab' | 'camera') => {
    if (!isScreenSharing) {
      if (!canShareScreen()) {
        showToast('Screen sharing is restricted by the meeting host');
        return;
      }
    }
    await toggleScreenShare(mode);
  };

  // Host Mute All
  const handleMuteAll = async () => {
    if (!id) return;
    try {
      await api.executeHostAction(id, { action: 'mute_all' });
      showToast('All participants have been muted');
    } catch (err: any) {
      showToast(err?.message || 'Failed to mute all participants');
    }
  };

  // Participant Role Change
  const handleUpdateParticipantRole = async (participantId: string, newRole: string) => {
    if (!id) return;
    try {
      await api.executeHostAction(id, { action: 'assign_role', targetId: participantId, role: newRole });
      showToast(`Updated role to ${newRole}`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to update participant role');
    }
  };

  // Participant Moderation
  const handleModerateParticipant = async (participantId: string, action: 'mute' | 'stop_video' | 'remove') => {
    if (!id) return;
    try {
      if (action === 'mute') {
        await api.executeHostAction(id, { action: 'mute_participant', targetId: participantId });
        showToast('Muted participant');
      } else if (action === 'stop_video') {
        await api.executeHostAction(id, { action: 'stop_video_participant', targetId: participantId });
        showToast('Turned off participant camera');
      } else if (action === 'remove') {
        await api.executeHostAction(id, { action: 'kick_participant', targetId: participantId });
        showToast('Removed participant from meeting');
      }
    } catch (err: any) {
      showToast(err?.message || 'Moderation action failed');
    }
  };

  // Raise / Lower Hand (participant & host queue actions)
  const handleToggleRaiseHand = useCallback(async () => {
    const next = !isHandRaised;
    setIsHandRaised(next);
    showToast(next ? 'Hand raised' : 'Hand lowered');
    if (id && myParticipantId) {
      try {
        await api.updateParticipantState(id, {
          name: currentUserName,
          participantId: myParticipantId,
          isMicOn,
          isVideoOn,
          isSpeaking: isSpeakingLocally,
          isHandRaised: next,
          isScreenSharing
        });
      } catch {}
    }
  }, [isHandRaised, id, myParticipantId, currentUserName, isMicOn, isVideoOn, isSpeakingLocally, isScreenSharing, showToast]);

  const handleLowerParticipantHand = useCallback(async (participantId: string) => {
    if (!id) return;
    if (isSameParticipantId(participantId, myParticipantId) || isSameParticipantId(participantId, storedUserId)) {
      await handleToggleRaiseHand();
      return;
    }
    try {
      await api.executeHostAction(id, { action: 'lower_hand', targetId: participantId });
      showToast('Lowered participant hand');
    } catch (err: any) {
      showToast(err?.message || 'Failed to lower hand');
    }
  }, [id, myParticipantId, storedUserId, handleToggleRaiseHand, showToast]);

  const handleLowerAllHands = useCallback(async () => {
    if (!id) return;
    try {
      await api.executeHostAction(id, { action: 'lower_all_hands' });
      setMeeting((prev) => prev
        ? {
            ...prev,
            participants: prev.participants.map((participant) => ({
              ...participant,
              isHandRaised: false,
              handRaisedAt: undefined
            }))
          }
        : prev);
      setIsHandRaised(false);
      showToast('Lowered all raised hands');
    } catch (err: any) {
      showToast(err?.message || 'Failed to lower all hands');
    }
  }, [id, showToast]);

  // Global Keyboard Shortcuts (? shortcuts sheet, M mute, V camera, H raise hand, C chat, P people, S screen share, Esc close)
  const shortcutHandlersRef = useRef({
    toggleMic: () => {},
    toggleVideo: () => {},
    toggleRaiseHand: () => {},
    toggleScreenShare: () => {},
    toggleChat: () => {},
    toggleParticipants: () => {},
    toggleShortcuts: () => {},
    closeOverlay: () => {}
  });
  shortcutHandlersRef.current = {
    toggleMic: () => { void handleToggleMic(); },
    toggleVideo: () => { void handleToggleVideo(); },
    toggleRaiseHand: () => { void handleToggleRaiseHand(); },
    toggleScreenShare: () => { void handleToggleScreenShare(); },
    toggleChat: () => setActivePanel(prev => (prev === 'chat' ? null : 'chat')),
    toggleParticipants: () => setActivePanel(prev => (prev === 'participants' ? null : 'participants')),
    toggleShortcuts: () => setShowShortcutsModal(prev => !prev),
    closeOverlay: () => {
      if (showShortcutsModal) {
        setShowShortcutsModal(false);
      } else if (showLeaveModal) {
        setShowLeaveModal(false);
      } else if (showReactionPicker || showAudioMenu || showVideoMenu || showShareMenu || showMoreMenu) {
        setShowReactionPicker(false);
        setShowAudioMenu(false);
        setShowVideoMenu(false);
        setShowShareMenu(false);
        setShowMoreMenu(false);
      } else if (activePanel) {
        setActivePanel(null);
      }
    }
  };

  useEffect(() => {
    const isTextInputTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
      return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
    };

    const handleGlobalShortcut = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        shortcutHandlersRef.current.closeOverlay();
        return;
      }
      if (isTextInputTarget(e.target) || e.repeat) return;

      if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
        e.preventDefault();
        shortcutHandlersRef.current.toggleShortcuts();
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'm') {
        e.preventDefault();
        shortcutHandlersRef.current.toggleMic();
      } else if (lower === 'v') {
        e.preventDefault();
        shortcutHandlersRef.current.toggleVideo();
      } else if (lower === 'h') {
        e.preventDefault();
        shortcutHandlersRef.current.toggleRaiseHand();
      } else if (lower === 'c') {
        e.preventDefault();
        shortcutHandlersRef.current.toggleChat();
      } else if (lower === 'p') {
        e.preventDefault();
        shortcutHandlersRef.current.toggleParticipants();
      } else if (lower === 's') {
        e.preventDefault();
        shortcutHandlersRef.current.toggleScreenShare();
      }
    };

    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, []);

  // Participants, Raised Hands Queue & Waiting Room
  const participants = meeting?.participants || [
    { id: myParticipantId, name: currentUserName, role: 'host', isSpeaking: false, isMicOn, isVideoOn, isHandRaised, joinedAt: 'Now' }
  ];
  const waitingParticipants = (meeting?.waitingParticipants || []).filter(w => w.status === 'waiting');
  const raisedHandQueue = participants
    .filter(p => Boolean(p.isHandRaised) || (isSameParticipantId(p.id, myParticipantId) && isHandRaised))
    .slice()
    .sort((a, b) => (a.handRaisedAt ?? Number.MAX_SAFE_INTEGER) - (b.handRaisedAt ?? Number.MAX_SAFE_INTEGER));

  useEffect(() => {
    if (!pinnedParticipantId) return;
    if (!participants.some(p => isSameParticipantId(p.id, pinnedParticipantId))) {
      setPinnedParticipantId(null);
    }
  }, [participants, pinnedParticipantId]);

  const e2eePeerEntries = Object.entries(e2eePeerFingerprints);
  const e2eeVerifiedPeerCount = e2eePeerEntries.filter(([peerId, code]) => verifiedPeerCodes[peerId] === code).length;
  const e2eeUnverifiedPeerCount = e2eePeerEntries.length - e2eeVerifiedPeerCount;
  const e2eeUnverifiedSignature = e2eePeerEntries
    .filter(([peerId, code]) => verifiedPeerCodes[peerId] !== code)
    .map(([peerId, code]) => `${peerId}:${code}`)
    .sort()
    .join('|');
  const showE2eeVerifyBanner =
    e2eeStatus === 'active' &&
    e2eeUnverifiedPeerCount > 0 &&
    activePanel !== 'settings' &&
    e2eeBannerDismissedKey !== e2eeUnverifiedSignature;

  return (
    <div className="h-screen w-screen bg-[#F5F5F7] dark:bg-[#050507] text-black dark:text-white overflow-hidden flex flex-col relative font-sans select-none transition-colors duration-200">
      <MeetingHeader
        showControls={showControls}
        activePanel={activePanel}
        setActivePanel={setActivePanel}
        meeting={meeting}
        duration={duration}
        participantsCount={participants.length}
        raisedHandsCount={raisedHandQueue.length}
        showShortcutsModal={showShortcutsModal}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        e2eeStatus={e2eeStatus}
        e2eeError={e2eeError}
        e2eePeerCount={e2eePeerEntries.length}
        e2eeVerifiedPeerCount={e2eeVerifiedPeerCount}
        onOpenEncryptionSettings={() => {
          setSettingsSubTab('privacy');
          setActivePanel('settings');
          setShowControls(true);
        }}
      />

      {/* Quiet Safety-Code Reminder */}
      <AnimatePresence>
        {showE2eeVerifyBanner && (
          <motion.div
            key="e2ee-compare-banner"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            role="status"
            className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-40"
          >
            <div className="apple-glass px-3 py-1.5 rounded-full border border-amber-500/35 bg-amber-50/95 dark:bg-amber-950/90 shadow-lg flex items-center gap-2 text-xs whitespace-nowrap">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="text-amber-950 dark:text-amber-100 font-medium">
                Verify safety codes
              </span>
              <button
                id="btn-banner-compare-codes"
                type="button"
                onClick={() => {
                  setSettingsSubTab('privacy');
                  setActivePanel('settings');
                  setShowControls(true);
                }}
                className="px-2 py-0.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium cursor-pointer transition-colors"
              >
                Open
              </button>
              <button
                type="button"
                onClick={() => setE2eeBannerDismissedKey(e2eeUnverifiedSignature)}
                className="p-0.5 rounded-full text-amber-900/70 dark:text-amber-200/70 hover:bg-amber-500/15 cursor-pointer transition-colors"
                aria-label="Dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating System Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            key="meeting-toast"
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none"
          >
            <div className="apple-glass px-4 py-2 rounded-full border border-black/10 dark:border-white/15 shadow-2xl flex items-center gap-2 text-xs font-medium text-black dark:text-white">
              <span className="w-2 h-2 rounded-full bg-black/60 dark:bg-white/70" />
              <span>{toastMessage}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Host Waiting Room Admission Prompt */}
      <AnimatePresence>
        {isHost && waitingParticipants.length > 0 && (
          <motion.div
            key="meeting-waiting-prompt"
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-auto"
          >
            <div className="apple-glass px-4 py-2.5 rounded-2xl border border-amber-500/30 shadow-2xl flex items-center gap-3 text-xs text-black dark:text-white">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
              <span>
                <strong className="font-semibold text-black dark:text-white">
                  {waitingParticipants[0].name}
                </strong>
                {waitingParticipants.length > 1
                  ? ` and ${waitingParticipants.length - 1} others waiting`
                  : ' is waiting to join'}
              </span>
              <div className="flex items-center gap-1.5 ml-2">
                <button
                  onClick={() => handleAdmitWaiting(waitingParticipants[0].id, waitingParticipants[0].name)}
                  className="px-2.5 py-1 rounded-lg bg-green-500 text-black font-semibold text-[11px] hover:bg-green-400 transition-colors cursor-pointer"
                >
                  Admit
                </button>
                <button
                  onClick={() => handleDenyWaiting(waitingParticipants[0].id, waitingParticipants[0].name)}
                  className="px-2.5 py-1 rounded-lg bg-black/10 dark:bg-white/10 hover:bg-black/20 dark:hover:bg-white/20 text-black dark:text-white font-semibold text-[11px] transition-colors cursor-pointer"
                >
                  Deny
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Video & Stage Area */}
      <div className="flex-1 flex overflow-hidden px-3 sm:px-5 pt-[74px] sm:pt-20 pb-[82px] sm:pb-24">
        <div className="flex-1 h-full flex flex-col items-center justify-center relative w-full">

          {/* Hardware Access Alert Banner */}
          <AnimatePresence>
            {hardwareError && (
              <motion.div
                key="meeting-hardware-error"
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="w-full max-w-xl mb-3 px-3.5 py-2 rounded-xl bg-black/[0.05] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-black/80 dark:text-white/80 text-xs flex items-center justify-between gap-3 backdrop-blur-md"
              >
                <div className="flex items-center gap-2 truncate">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                  <span className="font-medium text-[12px] truncate">{hardwareError}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {window.self !== window.top && (
                    <a
                      href={getJoinUrl(id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/10 dark:bg-white/10 hover:bg-black/15 dark:hover:bg-white/20 text-black dark:text-white text-[11px] font-medium transition-colors cursor-pointer inline-flex"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>New Tab</span>
                    </a>
                  )}
                  <button
                    onClick={() => setHardwareError(null)}
                    className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                    title="Close"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Muted Speaking Alert, Push-to-Talk & Audio-Only Banners */}
          <AnimatePresence>
            {mutedSpeakingAlert && !isMicOn && (
              <motion.div
                key="muted-speaking-banner"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="w-full max-w-lg mb-2.5 px-3.5 py-2 rounded-xl bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/30 text-black dark:text-white text-xs flex items-center justify-between gap-3 backdrop-blur-md shadow-lg"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MicOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="font-medium text-[12px] truncate">
                    Muted — hold Space to talk
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => {
                      setMutedSpeakingAlert(false);
                      void handleToggleMic();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-black dark:bg-white text-white dark:text-black text-[11px] font-semibold hover:opacity-85 transition-opacity cursor-pointer"
                  >
                    Unmute
                  </button>
                  <button
                    onClick={() => {
                      mutedAlertDismissedUntilRef.current = Date.now() + 8000;
                      setMutedSpeakingAlert(false);
                    }}
                    className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                    title="Dismiss"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            )}

            {isPushToTalkActive && (
              <motion.div
                key="ptt-active-banner"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="mb-2.5 px-3.5 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium flex items-center gap-2 backdrop-blur-md shadow-md"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>Talking · Release Space</span>
              </motion.div>
            )}

            {audioOnlyMode && (
              <motion.div
                key="audio-only-banner"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="mb-2.5 px-3.5 py-1.5 rounded-full bg-black/[0.05] dark:bg-white/[0.07] border border-black/10 dark:border-white/15 text-black/85 dark:text-white/85 text-xs flex items-center gap-2.5 backdrop-blur-md"
              >
                <Headphones className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="font-medium text-[12px] whitespace-nowrap">Audio only</span>
                <button
                  onClick={handleToggleAudioOnly}
                  className="px-2 py-0.5 rounded-full bg-black/10 dark:bg-white/10 hover:bg-black/15 dark:hover:bg-white/20 text-black dark:text-white text-[11px] font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Show video
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Active Screen Share View (Local or Remote Presenter) */}
          <ParticipantGrid
            participants={participants}
            myParticipantId={myParticipantId}
            remoteStreams={remoteStreams}
            isScreenSharing={isScreenSharing}
            screenStreamRef={screenStreamRef}
            screenShareVideoRef={screenShareVideoRef}
            onStopScreenShare={() => handleToggleScreenShare()}
            mirrorVideo={mirrorVideo}
            backgroundEffect={backgroundEffect}
            videoEffect={videoEffect}
            isEffectStreamActive={isEffectStreamActive}
            audioOnlyMode={audioOnlyMode}
            isSelfMirrorRisk={isSelfMirrorRisk}
            isSpeakingLocally={isSpeakingLocally}
            remoteSpeakingMap={remoteSpeakingMap}
            onRemoteSpeakingChange={handleRemoteSpeakingChange}
            pinnedParticipantId={pinnedParticipantId}
            onTogglePin={handleTogglePinParticipant}
            activeSpeakerPriority={meeting?.settings?.layout?.activeSpeakerPriority ?? true}
            locallyMutedParticipants={locallyMutedParticipants}
            locallyDeafenedParticipants={locallyDeafenedParticipants}
            selectedAudioOutputDeviceId={selectedAudioOutputDeviceId}
            localVideoRef={localVideoRef}
            localStreamRef={localStreamRef}
            isVideoOn={isVideoOn}
            isMicOn={isMicOn}
            isHandRaised={isHandRaised}
            setAudioAutoplayFailed={setAudioAutoplayFailed}
          />

          {/* Speakers Grid */}
          {audioAutoplayFailed && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
              <div className="bg-white dark:bg-[#111114] border border-black/10 dark:border-white/10 p-6 rounded-3xl flex flex-col items-center text-center max-w-sm shadow-2xl">
                <VolumeX className="w-10 h-10 text-amber-500 dark:text-amber-400 mb-4" />
                <h3 className="text-lg font-semibold text-black dark:text-white mb-2">Browser blocked audio</h3>
                <p className="text-sm text-black/60 dark:text-white/60 mb-6">Click below to enable audio for this meeting.</p>
                <button
                  onClick={() => {
                    setAudioAutoplayFailed(false);
                    document.querySelectorAll('audio, video').forEach((el: any) => el.play().catch(() => {}));
                  }}
                  className="px-6 py-2.5 bg-black text-white dark:bg-white dark:text-black font-semibold text-sm rounded-xl hover:opacity-90 transition-all shadow-sm cursor-pointer"
                >
                  Enable Audio
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Responsive Side Drawers (Chat, Participants, Activities) */}
        <AnimatePresence>
          {activePanel === 'activities' ? (
            <ActivitiesPanel
              isOpen={true}
              onClose={() => setActivePanel(null)}
              isHost={isHost}
              isHostOrModerator={isHost || currentParticipant.role === 'co-host' || currentParticipant.role === 'moderator'}
              meetingId={id || ''}
              userName={currentUserName}
              userId={myParticipantId || currentUserName}
              meeting={meeting}
              onShowToast={showToast}
            />
          ) : activePanel ? (
            <motion.aside
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 30 }}
              transition={{ type: 'spring', stiffness: 350, damping: 30 }}
              className="fixed inset-x-0 bottom-0 top-12 sm:top-16 z-50 rounded-t-[28px] bg-white/98 dark:bg-[#121215]/98 text-black dark:text-white backdrop-blur-2xl border-t border-black/10 dark:border-white/15 shadow-2xl p-4 sm:p-5 flex flex-col md:relative md:inset-auto md:top-0 md:w-[420px] md:h-full md:rounded-3xl md:ml-4 md:border md:border-black/10 md:dark:border-white/10 overflow-hidden"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between pb-3 border-b border-black/10 dark:border-white/10">
                <h3 className="font-semibold text-base text-black dark:text-white capitalize flex items-center gap-2">
                  {activePanel === 'chat' ? (
                    <>
                      <MessageSquare className="w-4 h-4 text-black dark:text-white" />
                      <span>Chat</span>
                    </>
                  ) : activePanel === 'participants' ? (
                    <>
                      <Users className="w-4 h-4 text-black dark:text-white" />
                      <span>People · {participants.length}</span>
                    </>
                  ) : activePanel === 'settings' ? (
                    <>
                      <Settings className="w-4 h-4 text-black dark:text-white" />
                      <span>Settings</span>
                    </>
                  ) : null}
                </h3>
                <button
                  onClick={() => setActivePanel(null)}
                  className="w-8 h-8 rounded-full bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Panel 1: Chat (Messages & Permissions) */}
              {activePanel === 'chat' && (
                <div className="flex-1 flex flex-col min-h-0 pt-3">
                  {/* Chat Subtabs */}
                  <div className="grid grid-cols-2 border-b border-black/10 dark:border-white/10 text-xs mb-3">
                    {[
                      { id: 'messages', label: 'Messages' },
                      { id: 'permissions', label: 'Permissions' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        onClick={() => setChatSubTab(tab.id as any)}
                        className={`py-2 text-center border-b-2 transition-colors cursor-pointer text-[11px] font-medium ${
                          chatSubTab === tab.id
                            ? 'border-black dark:border-white text-black dark:text-white font-semibold'
                            : 'border-transparent text-black/50 dark:text-white/50 hover:text-black/80 dark:hover:text-white/80'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {/* Subtab: Messages (Main Channel) */}
                  {chatSubTab === 'messages' && (
                    <>
                      <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-sm apple-scroll">
                        {deduplicateMessages(meeting?.messages || []).map((msg, idx) => {
                          const isMsgMine =
                            isSameParticipantId(msg.senderId, myParticipantId) ||
                            isSameParticipantId(msg.senderId, storedUserId) ||
                            msg.senderName === currentUserName;
                          return (
                            <div
                              key={`chat_msg_${msg.id || idx}_${idx}`}
                              className={`p-3 rounded-2xl ${
                                msg.isAnnouncement
                                  ? 'bg-black/[0.04] dark:bg-white/5 text-center text-xs text-black/60 dark:text-white/60 italic'
                                  : isMsgMine
                                  ? 'bg-black text-white dark:bg-white dark:text-black ml-4 rounded-br-sm'
                                  : 'bg-black/[0.06] dark:bg-white/10 text-black dark:text-white mr-4 rounded-bl-sm'
                              }`}
                            >
                              {!msg.isAnnouncement && (
                                <div className={`text-[11px] font-semibold mb-1 ${
                                  isMsgMine ? 'text-white/65 dark:text-black/60' : 'text-black/55 dark:text-white/60'
                                }`}>
                                  {msg.senderName} · {msg.timestamp}
                                </div>
                              )}
                              <p className="break-words text-sm leading-snug">{msg.text}</p>
                            </div>
                          );
                        })}
                      </div>

                      <form onSubmit={handleSendMessage} className="pt-3 flex gap-2">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder={canSendChat() ? "Message..." : "Chat is off"}
                          disabled={!canSendChat()}
                          className="flex-1 bg-black/[0.04] dark:bg-black/40 border border-black/10 dark:border-white/10 rounded-2xl px-4 py-2.5 text-black dark:text-white placeholder:text-black/40 dark:placeholder:text-white/40 text-sm focus:outline-none focus:border-black/30 dark:focus:border-white/30 disabled:opacity-40 disabled:cursor-not-allowed"
                        />
                        <button
                          type="submit"
                          disabled={!chatInput.trim() || !canSendChat()}
                          className="w-10 h-10 rounded-2xl bg-black text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-40 hover:opacity-90 transition-all shadow-sm cursor-pointer"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      </form>
                    </>
                  )}

                  {/* Subtab: Chat Permissions */}
                  {chatSubTab === 'permissions' && (() => {
                    const currentChatMode =
                      meeting?.settings?.chat?.chatEnabled === false || meeting?.settings?.participants?.sendChat === 'disabled'
                        ? 'disabled'
                        : meeting?.settings?.chat?.whoCanSend === 'host_moderator' || meeting?.settings?.participants?.sendChat === 'host_only'
                        ? 'hosts_only'
                        : 'everyone';

                    return (
                      <div className="flex-1 overflow-y-auto space-y-2 pr-1 text-sm apple-scroll">
                        {[
                          { id: 'everyone', title: 'Everyone' },
                          { id: 'hosts_only', title: 'Hosts only' },
                          { id: 'disabled', title: 'Off' }
                        ].map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            disabled={!isHost}
                            onClick={() => {
                              if (!isHost) return;
                              handleUpdateMeetingSettings({
                                chat: {
                                  ...(meeting?.settings?.chat || {}),
                                  chatEnabled: item.id !== 'disabled',
                                  whoCanSend: item.id === 'hosts_only' ? 'host_moderator' : 'everyone'
                                } as any,
                                participants: {
                                  ...(meeting?.settings?.participants || {}),
                                  sendChat: item.id === 'disabled' ? 'disabled' : item.id === 'hosts_only' ? 'host_only' : 'allowed'
                                } as any
                              });
                            }}
                            className={`w-full text-left px-3.5 py-3 rounded-2xl flex items-center justify-between transition-all ${
                              isHost ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'
                            } ${
                              currentChatMode === item.id
                                ? 'bg-black/[0.08] dark:bg-white/15 text-black dark:text-white font-semibold'
                                : 'bg-black/[0.03] dark:bg-white/[0.04] text-black/70 dark:text-white/70 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                            }`}
                          >
                            <span className="text-xs">{item.title}</span>
                            {currentChatMode === item.id && <Check className="w-3.5 h-3.5 text-black dark:text-white" />}
                          </button>
                        ))}
                        {!isHost && (
                          <p className="text-[11px] text-black/45 dark:text-white/45 px-1 pt-1">
                            Host only
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Panel 2: People (Participant list, Mute all, Admit, Roles, Moderation) */}
              {activePanel === 'participants' && (
                <div className="flex-1 overflow-y-auto pt-3 space-y-3 text-sm apple-scroll">
                  {/* Search Bar */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-black/40 dark:text-white/40" />
                    <input
                      type="text"
                      value={peopleSearch}
                      onChange={(e) => setPeopleSearch(e.target.value)}
                      placeholder="Search participants..."
                      className="w-full bg-black/[0.04] dark:bg-black/40 border border-black/10 dark:border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-black dark:text-white placeholder:text-black/40 dark:placeholder:text-white/30 focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                    />
                  </div>

                  {/* Host Quick Actions Bar */}
                  {isHost && (
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs text-black/50 dark:text-white/45 font-medium">
                        Host controls
                      </span>
                      <button
                        onClick={handleMuteAll}
                        className="text-[11px] font-semibold text-red-600 dark:text-red-300 hover:text-red-700 dark:hover:text-white px-2.5 py-1 rounded-xl bg-red-500/15 dark:bg-red-500/20 hover:bg-red-500/25 dark:hover:bg-red-500/30 transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <MicOff className="w-3 h-3" />
                        <span>Mute all</span>
                      </button>
                    </div>
                  )}

                  {/* Host Waiting Room Section */}
                  {isHost && waitingParticipants.length > 0 && (
                    <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                          <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                            Waiting Room ({waitingParticipants.length})
                          </span>
                        </div>
                        <button
                          onClick={handleAdmitAllWaiting}
                          className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:opacity-80 px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 transition-colors cursor-pointer"
                        >
                          Admit All
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {waitingParticipants.map((wp) => (
                          <div key={`wait_side_${wp.id}`} className="flex items-center justify-between p-2 rounded-xl bg-black/[0.04] dark:bg-black/40 border border-black/5 dark:border-white/5">
                            <div className="flex items-center gap-2 truncate">
                              <Avatar name={wp.name} size="sm" />
                              <div className="truncate">
                                <div className="text-xs font-medium text-black dark:text-white truncate">{wp.name}</div>
                                <div className="text-[10px] text-black/45 dark:text-white/40">{wp.requestedAt}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => handleAdmitWaiting(wp.id, wp.name)}
                                className="p-1 rounded-lg bg-green-500/20 hover:bg-green-500/30 text-green-600 dark:text-green-400 transition-colors cursor-pointer"
                                title="Admit"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleDenyWaiting(wp.id, wp.name)}
                                className="p-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-600 dark:text-red-400 transition-colors cursor-pointer"
                                title="Deny"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Chronological Hand-Raise Queue */}
                  {raisedHandQueue.length > 0 && (
                    <div
                      id="raised-hands-queue"
                      className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Hand className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 truncate">
                            Raised Hands Queue ({raisedHandQueue.length})
                          </span>
                        </div>
                        {isHost && (
                          <button
                            id="btn-host-lower-all-hands"
                            type="button"
                            onClick={handleLowerAllHands}
                            className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:opacity-80 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            Lower All
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        {raisedHandQueue.map((hp, qIdx) => {
                          const isSelfHand = isSameParticipantId(hp.id, myParticipantId) || isSameParticipantId(hp.id, storedUserId);
                          return (
                            <div
                              key={`hand_queue_${hp.id}`}
                              data-testid="raised-hand-queue-item"
                              className="flex items-center justify-between gap-2 p-2 rounded-xl bg-black/[0.04] dark:bg-black/40 border border-black/5 dark:border-white/5"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-5 h-5 rounded-md bg-amber-500/20 text-amber-800 dark:text-amber-300 font-mono text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0">
                                  #{qIdx + 1}
                                </span>
                                <Avatar name={hp.name} size="sm" />
                                <div className="min-w-0">
                                  <div className="text-xs font-medium text-black dark:text-white truncate">
                                    {hp.name}{isSelfHand ? ' (You)' : ''}
                                  </div>
                                  {hp.handRaisedAt && (
                                    <div className="text-[10px] font-mono tabular-nums text-black/50 dark:text-white/45">
                                      {new Date(hp.handRaisedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                    </div>
                                  )}
                                </div>
                              </div>
                              {(isHost || isSelfHand) && (
                                <button
                                  type="button"
                                  onClick={() => handleLowerParticipantHand(hp.id)}
                                  className="px-2 py-1 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[11px] font-medium text-black dark:text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  Lower
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="text-xs text-black/50 dark:text-white/45 font-medium mb-1">
                    In call · {participants.length}
                  </div>
                  {participants
                    .filter(p => !peopleSearch || p.name.toLowerCase().includes(peopleSearch.toLowerCase()))
                    .map((p, idx) => {
                    const isMe = isSameParticipantId(p.id, myParticipantId) || isSameParticipantId(p.id, storedUserId) || p.id === 'usr_me';
                    const isLocallyMuted = !isMe && (!!locallyMutedParticipants[p.id] || !!locallyMutedParticipants[p.name]);
                    const isLocallyDeafened = !isMe && (!!locallyDeafenedParticipants[p.id] || !!locallyDeafenedParticipants[p.name]);
                    const isSpeaking = isMe ? isSpeakingLocally : Boolean(p.isSpeaking || remoteSpeakingMap[p.id]);
                    const isPinned = Boolean(pinnedParticipantId && isSameParticipantId(p.id, pinnedParticipantId));

                    return (
                      <div
                        key={`side_p_${p.id}_${p.name}_${idx}`}
                        className={`p-3 rounded-2xl border transition-colors flex flex-col gap-2 ${
                          isSpeaking
                            ? 'bg-emerald-500/[0.08] border-emerald-500/40'
                            : isPinned
                            ? 'bg-black/[0.05] dark:bg-white/[0.06] border-black/20 dark:border-white/25'
                            : 'bg-black/[0.03] dark:bg-white/[0.03] border-black/[0.08] dark:border-white/[0.08] hover:bg-black/[0.05] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3 min-w-0 pr-2">
                            <div className={`rounded-full transition-all ${isSpeaking ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111114]' : ''}`}>
                              <Avatar name={p.name} size="sm" />
                            </div>
                            <div className="truncate">
                              <div className="font-medium text-black dark:text-white text-sm truncate flex items-center gap-1.5">
                                <span>{p.name}</span>
                                {isMe && <span className="text-[11px] text-black/50 dark:text-white/50">(You)</span>}
                                {p.isHandRaised && <span title="Hand Raised">✋</span>}
                              </div>
                              <div className="text-[11px] text-black/45 dark:text-white/40 capitalize flex items-center gap-1.5">
                                <span className="font-medium text-black/65 dark:text-white/60">{p.role}</span>
                                {isSpeaking && <span className="text-emerald-600 dark:text-emerald-400 font-medium normal-case">· Speaking</span>}
                                {isPinned && <span className="text-black/70 dark:text-white/75 font-medium normal-case">· Pinned</span>}
                                {isLocallyMuted && <span className="text-amber-600 dark:text-amber-400 font-medium normal-case">· Muted for you</span>}
                                {isLocallyDeafened && <span className="text-amber-600 dark:text-amber-400 font-medium normal-case">· Deafened</span>}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTogglePinParticipant(p.id, p.name)}
                              className={`p-1.5 rounded-xl border transition-all cursor-pointer ${
                                isPinned
                                  ? 'bg-black text-white dark:bg-white dark:text-black border-black dark:border-white'
                                  : 'bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10'
                              }`}
                              title={isPinned ? `Unpin ${p.name}` : `Pin ${p.name} to stage`}
                              aria-label={isPinned ? `Unpin ${p.name}` : `Pin ${p.name}`}
                              aria-pressed={isPinned}
                            >
                              {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                            </button>

                            {/* Remote participant local audio controls */}
                            {!isMe ? (
                              <>
                                {/* Local Mute Toggle */}
                                <button
                                  id={`btn-mute-local-${p.id}`}
                                  onClick={() => toggleLocalMute(p.id, p.name)}
                                  className={`p-1.5 rounded-xl border transition-all cursor-pointer ${
                                    isLocallyMuted
                                      ? 'bg-amber-500/20 border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/30'
                                      : 'bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10'
                                  }`}
                                  title={isLocallyMuted ? `Unmute ${p.name} for you` : `Mute ${p.name} for you`}
                                >
                                  {isLocallyMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                                </button>

                                {/* Local Deafen Toggle */}
                                <button
                                  id={`btn-deafen-local-${p.id}`}
                                  onClick={() => toggleLocalDeafen(p.id, p.name)}
                                  className={`p-1.5 rounded-xl border transition-all cursor-pointer ${
                                    isLocallyDeafened
                                      ? 'bg-amber-500/20 border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/30'
                                      : 'bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10'
                                  }`}
                                  title={isLocallyDeafened ? `Undeafen ${p.name}` : `Deafen ${p.name}`}
                                >
                                  <Headphones className="w-3.5 h-3.5" />
                                </button>

                                {/* Physical Mic Status */}
                                <div
                                  className={`p-1.5 rounded-xl ${
                                    p.isMicOn ? 'bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-black/5 dark:bg-white/5 text-black/35 dark:text-white/30'
                                  }`}
                                  title={p.isMicOn ? 'Microphone active' : 'Microphone muted'}
                                >
                                  {p.isMicOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                                </div>
                              </>
                            ) : (
                              <>
                                <button
                                  id="btn-self-quick-mic-toggle"
                                  onClick={handleToggleMic}
                                  className={`p-1.5 rounded-xl border transition-all cursor-pointer ${
                                    isMicOn
                                      ? 'bg-green-500/20 border-green-500/40 text-green-700 dark:text-green-300 hover:bg-green-500/30'
                                      : 'bg-red-500/20 border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-500/30'
                                  }`}
                                  title={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
                                >
                                  {isMicOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Host Moderation & Role Assignment */}
                        {isHost && !isMe && (
                          <div className="pt-2 border-t border-black/10 dark:border-white/5 flex items-center justify-between text-[11px]">
                            {/* Role selector */}
                            <select
                              aria-label="Role"
                              value={p.role}
                              onChange={(e) => handleUpdateParticipantRole(p.id, e.target.value)}
                              className="bg-neutral-100 dark:bg-black/60 border border-black/15 dark:border-white/10 rounded-lg px-2 py-0.5 text-[11px] text-black dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                            >
                              <option value="host">Host</option>
                              <option value="co-host">Co-host</option>
                              <option value="moderator">Moderator</option>
                              <option value="speaker">Speaker</option>
                              <option value="participant">Participant</option>
                              <option value="audience">Audience</option>
                            </select>

                            {/* Moderation quick actions */}
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => handleModerateParticipant(p.id, 'mute')}
                                className="px-2 py-0.5 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-black/75 dark:text-white/70 hover:text-black dark:hover:text-white cursor-pointer"
                                title="Mute participant"
                              >
                                Mute
                              </button>
                              <button
                                onClick={() => handleModerateParticipant(p.id, 'stop_video')}
                                className="px-2 py-0.5 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-black/75 dark:text-white/70 hover:text-black dark:hover:text-white cursor-pointer"
                                title="Turn off camera"
                              >
                                Video
                              </button>
                              <button
                                onClick={() => handleModerateParticipant(p.id, 'remove')}
                                className="px-2 py-0.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-600 dark:text-red-300 cursor-pointer"
                                title="Remove from meeting"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="pt-3">
                    <button
                      onClick={copyInviteLink}
                      className="w-full py-2.5 rounded-2xl border border-black/15 dark:border-white/15 text-black dark:text-white text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{copiedLink ? 'Copied' : 'Invite'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Panel 3: Settings (Minimal & User-Friendly) */}
              {activePanel === 'settings' && (
                <div className="flex-1 flex flex-col min-h-0 pt-3">
                  {/* Tabs */}
                  <div className="grid grid-cols-3 border-b border-black/10 dark:border-white/10 text-xs mb-4">
                    {[
                      { id: 'devices', label: 'Devices' },
                      { id: 'room', label: 'Room' },
                      { id: 'privacy', label: 'Privacy' },
                    ].map(tab => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSettingsSubTab(tab.id as 'devices' | 'room' | 'privacy')}
                        className={`py-2 text-center font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                          settingsSubTab === tab.id
                            ? 'border-black dark:border-white text-black dark:text-white font-semibold'
                            : 'border-transparent text-black/50 dark:text-white/50 hover:text-black/80 dark:hover:text-white/80'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex-1 overflow-y-auto pr-1 text-xs text-black/85 dark:text-white/85 custom-scrollbar space-y-5">
                    {/* Tab 1: Devices, Audio & Video */}
                    {settingsSubTab === 'devices' && (
                      <>
                        {/* Hardware */}
                        <section className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-black/50 dark:text-white/45">Devices</span>
                            <button
                              type="button"
                              onClick={enumerateDevices}
                              className="flex items-center gap-1 text-[11px] text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Refresh</span>
                            </button>
                          </div>

                          <div className="space-y-3">
                            <label className="block space-y-1">
                              <span className="flex items-center gap-1.5 text-black/80 dark:text-white/80 font-medium">
                                <Mic className="w-3.5 h-3.5 text-black/55 dark:text-white/55" />
                                Microphone
                              </span>
                              <select
                                value={selectedAudioDeviceId}
                                onChange={(e) => switchAudioDevice(e.target.value)}
                                className="w-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs outline-none focus:border-black/35 dark:focus:border-white/35 cursor-pointer"
                              >
                                {audioInputDevices.length > 0 ? (
                                  audioInputDevices.map((d, idx) => (
                                    <option key={d.deviceId || idx} value={d.deviceId} className="bg-white dark:bg-[#1c1c20] text-black dark:text-white">
                                      {d.label || `Microphone ${idx + 1}`}
                                    </option>
                                  ))
                                ) : (
                                  <option value="" className="bg-white dark:bg-[#1c1c20] text-black dark:text-white">Default microphone</option>
                                )}
                              </select>
                            </label>

                            <label className="block space-y-1">
                              <span className="flex items-center gap-1.5 text-black/80 dark:text-white/80 font-medium">
                                <Video className="w-3.5 h-3.5 text-black/55 dark:text-white/55" />
                                Camera
                              </span>
                              <select
                                value={selectedVideoDeviceId}
                                onChange={(e) => switchVideoDevice(e.target.value)}
                                className="w-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs outline-none focus:border-black/35 dark:focus:border-white/35 cursor-pointer"
                              >
                                {videoInputDevices.length > 0 ? (
                                  videoInputDevices.map((d, idx) => (
                                    <option key={d.deviceId || idx} value={d.deviceId} className="bg-white dark:bg-[#1c1c20] text-black dark:text-white">
                                      {d.label || `Camera ${idx + 1}`}
                                    </option>
                                  ))
                                ) : (
                                  <option value="" className="bg-white dark:bg-[#1c1c20] text-black dark:text-white">Default camera</option>
                                )}
                              </select>
                            </label>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between">
                                <label className="flex items-center gap-1.5 text-black/80 dark:text-white/80 font-medium">
                                  <Headphones className="w-3.5 h-3.5 text-black/55 dark:text-white/55" />
                                  Speakers
                                </label>
                                <button
                                  type="button"
                                  onClick={playSpeakerTestTone}
                                  className="text-[11px] font-medium text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white transition-colors cursor-pointer flex items-center gap-1"
                                >
                                  <Volume2 className="w-3 h-3" />
                                  <span>Test</span>
                                </button>
                              </div>
                              <select
                                value={selectedAudioOutputDeviceId}
                                onChange={(e) => handleSpeakerChange(e.target.value)}
                                className="w-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs outline-none focus:border-black/35 dark:focus:border-white/35 cursor-pointer"
                              >
                                {audioOutputDevices.length > 0 ? (
                                  audioOutputDevices.map((d, idx) => (
                                    <option key={d.deviceId || idx} value={d.deviceId} className="bg-white dark:bg-[#1c1c20] text-black dark:text-white">
                                      {d.label || `Speaker ${idx + 1}`}
                                    </option>
                                  ))
                                ) : (
                                  <option value="" className="bg-white dark:bg-[#1c1c20] text-black dark:text-white">Default output</option>
                                )}
                              </select>
                            </div>
                          </div>
                        </section>

                        {/* Audio */}
                        <section className="pt-4 border-t border-black/10 dark:border-white/10 space-y-2">
                          <div className="text-xs font-medium text-black/50 dark:text-white/45">Audio</div>
                          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white">Voice isolation</span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={voiceIsolation}
                                onClick={() => setVoiceIsolation(!voiceIsolation)}
                                className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                                  voiceIsolation ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-black transition-transform ${
                                  voiceIsolation ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white">Echo cancellation</span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={echoCancellation}
                                onClick={() => setEchoCancellation(!echoCancellation)}
                                className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                                  echoCancellation ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-black transition-transform ${
                                  echoCancellation ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="flex items-center justify-between py-2.5 gap-3">
                              <span className="font-medium text-black dark:text-white">Noise reduction</span>
                              <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-black/[0.05] dark:bg-white/[0.08] rounded-lg">
                                {(['high', 'medium', 'low', 'off'] as const).map(level => (
                                  <button
                                    key={level}
                                    type="button"
                                    onClick={() => setNoiseSuppression(level)}
                                    className={`px-2 py-1 rounded-md text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                                      noiseSuppression === level
                                        ? 'bg-white dark:bg-black text-black dark:text-white shadow-xs'
                                        : 'text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white'
                                    }`}
                                  >
                                    {level === 'medium' ? 'Med' : level}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </section>

                        {/* Video */}
                        <section className="pt-4 border-t border-black/10 dark:border-white/10 space-y-2 pb-2">
                          <div className="text-xs font-medium text-black/50 dark:text-white/45">Video</div>
                          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white">Mirror video</span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={mirrorVideo}
                                onClick={() => setMirrorVideo(!mirrorVideo)}
                                className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                                  mirrorVideo ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-black transition-transform ${
                                  mirrorVideo ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white">HD (1080p)</span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={hdQuality}
                                onClick={() => setHdQuality(!hdQuality)}
                                className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                                  hdQuality ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-black transition-transform ${
                                  hdQuality ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white">Low bandwidth</span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={lowBandwidth}
                                onClick={() => setLowBandwidth(!lowBandwidth)}
                                className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                                  lowBandwidth ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-black transition-transform ${
                                  lowBandwidth ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white">Audio only</span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={audioOnlyMode}
                                onClick={handleToggleAudioOnly}
                                className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                                  audioOnlyMode ? 'bg-emerald-500' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                                  audioOnlyMode ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="py-2.5 space-y-2">
                              <div className="font-medium text-black dark:text-white">Background blur</div>
                              <div className="grid grid-cols-4 gap-1 p-1 bg-black/[0.05] dark:bg-white/[0.08] rounded-xl">
                                {[
                                  { id: 'none', label: 'Off' },
                                  { id: 'blur-focus', label: 'Focus' },
                                  { id: 'blur-light', label: 'Soft' },
                                  { id: 'blur-heavy', label: 'Deep' },
                                ].map(eff => (
                                  <button
                                    key={eff.id}
                                    type="button"
                                    onClick={() => setBackgroundEffect(eff.id as BackgroundBlurEffect)}
                                    className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                                      backgroundEffect === eff.id
                                        ? 'bg-black text-white dark:bg-white dark:text-black font-semibold shadow-xs'
                                        : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                                    }`}
                                  >
                                    {eff.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="py-2.5 space-y-2">
                              <div className="font-medium text-black dark:text-white">Color tone</div>
                              <div className="grid grid-cols-5 gap-1 p-1 bg-black/[0.05] dark:bg-white/[0.08] rounded-xl">
                                {[
                                  { id: 'none', label: 'Normal' },
                                  { id: 'studio', label: 'Studio' },
                                  { id: 'mono', label: 'Mono' },
                                  { id: 'warm', label: 'Warm' },
                                  { id: 'cool', label: 'Cool' },
                                ].map(eff => (
                                  <button
                                    key={eff.id}
                                    type="button"
                                    onClick={() => setVideoEffect(eff.id as VideoColorEffect)}
                                    className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                                      videoEffect === eff.id
                                        ? 'bg-black text-white dark:bg-white dark:text-black font-semibold shadow-xs'
                                        : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                                    }`}
                                  >
                                    {eff.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </section>
                      </>
                    )}

                    {/* Tab 2: Room & Host Controls */}
                    {settingsSubTab === 'room' && (
                      <div className="space-y-5 pb-2">
                        {/* Meeting Title & Invite */}
                        <section className="space-y-3">
                          <div className="space-y-1.5">
                            <div className="text-xs font-medium text-black/50 dark:text-white/45">Title</div>
                            {isHost ? (
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={liveTitleInput}
                                  onChange={(e) => setLiveTitleInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSaveLiveMeetingTitle();
                                  }}
                                  placeholder="Meeting title"
                                  className="flex-1 bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs outline-none focus:border-black/35 dark:focus:border-white/35"
                                />
                                <button
                                  type="button"
                                  onClick={handleSaveLiveMeetingTitle}
                                  disabled={isSavingLiveTitle || !liveTitleInput.trim()}
                                  className="px-3.5 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
                                >
                                  {isSavingLiveTitle ? '…' : 'Save'}
                                </button>
                              </div>
                            ) : (
                              <div className="text-sm font-medium text-black dark:text-white">
                                {meeting?.title || 'Live Meeting'}
                              </div>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-xs font-medium text-black/50 dark:text-white/45">Room code</div>
                            <div className="flex items-center justify-between bg-black/[0.04] dark:bg-white/[0.06] px-3 py-2 rounded-xl font-mono text-xs tabular-nums">
                              <span className="text-black/80 dark:text-white/80 truncate mr-2">{id}</span>
                              <button
                                type="button"
                                onClick={copyInviteLink}
                                className="text-black dark:text-white hover:opacity-75 shrink-0 flex items-center gap-1.5 font-sans text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <Copy className="w-3.5 h-3.5" />
                                <span>{copiedLink ? 'Copied' : 'Copy link'}</span>
                              </button>
                            </div>
                          </div>
                        </section>

                        {/* Access Controls */}
                        <section className="pt-4 border-t border-black/10 dark:border-white/10 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-black/50 dark:text-white/45">Access</span>
                            {!isHost && <span className="text-[11px] text-black/45 dark:text-white/40">Host only</span>}
                          </div>

                          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white flex items-center gap-2">
                                <Lock className="w-3.5 h-3.5 text-black/55 dark:text-white/55" />
                                Lock meeting
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={Boolean(meeting?.settings?.access?.locked)}
                                disabled={!isHost}
                                onClick={handleToggleLockMeeting}
                                className={`w-9 h-5 rounded-full transition-colors relative disabled:opacity-45 ${isHost ? 'cursor-pointer' : 'cursor-not-allowed'} ${
                                  meeting?.settings?.access?.locked ? 'bg-amber-400' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full transition-transform ${
                                  meeting?.settings?.access?.locked ? 'translate-x-4 bg-black' : 'translate-x-0 bg-white'
                                }`} />
                              </button>
                            </div>

                            <div className="flex items-center justify-between py-2.5">
                              <span className="font-medium text-black dark:text-white flex items-center gap-2">
                                <ShieldCheck className="w-3.5 h-3.5 text-black/55 dark:text-white/55" />
                                Waiting room
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={Boolean(meeting?.settings?.access?.waitingRoom)}
                                disabled={!isHost}
                                onClick={() => handleToggleWaitingRoomSetting(!(meeting?.settings?.access?.waitingRoom || false))}
                                className={`w-9 h-5 rounded-full transition-colors relative disabled:opacity-45 ${isHost ? 'cursor-pointer' : 'cursor-not-allowed'} ${
                                  meeting?.settings?.access?.waitingRoom ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'
                                }`}
                              >
                                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white dark:bg-black transition-transform ${
                                  meeting?.settings?.access?.waitingRoom ? 'translate-x-4' : 'translate-x-0'
                                }`} />
                              </button>
                            </div>

                            <div className="py-2.5 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-black dark:text-white flex items-center gap-2">
                                  <KeyRound className="w-3.5 h-3.5 text-black/55 dark:text-white/55" />
                                  Password
                                </span>
                                {isHost ? (
                                  meeting?.hasPasscode ? (
                                    <button
                                      type="button"
                                      onClick={() => handleSaveLivePasscode('')}
                                      disabled={isSavingLivePasscode}
                                      className="text-[11px] text-red-600 dark:text-red-400 hover:opacity-80 font-medium cursor-pointer"
                                    >
                                      Remove
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setShowPasscodeEdit(!showPasscodeEdit)}
                                      className="text-[11px] text-black/65 dark:text-white/65 hover:text-black dark:hover:text-white font-medium cursor-pointer"
                                    >
                                      {showPasscodeEdit ? 'Cancel' : 'Set'}
                                    </button>
                                  )
                                ) : (
                                  <span className="text-[11px] text-black/45 dark:text-white/45">
                                    {meeting?.hasPasscode ? 'On' : 'Off'}
                                  </span>
                                )}
                              </div>

                              {isHost && (meeting?.hasPasscode || showPasscodeEdit) && (
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={livePasscodeInput}
                                    onChange={(e) => setLivePasscodeInput(e.target.value)}
                                    placeholder="Room password"
                                    className="flex-1 bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 rounded-xl px-3 py-1.5 text-black dark:text-white text-xs outline-none focus:border-black/35 dark:focus:border-white/35 font-mono"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSaveLivePasscode(livePasscodeInput)}
                                    disabled={isSavingLivePasscode || !livePasscodeInput.trim()}
                                    className="px-3 py-1.5 rounded-xl bg-black text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer shrink-0"
                                  >
                                    Save
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </section>

                        {/* Permissions */}
                        <section className="pt-4 border-t border-black/10 dark:border-white/10 space-y-2">
                          <div className="text-xs font-medium text-black/50 dark:text-white/45">Permissions</div>
                          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                            <div className="flex items-center justify-between py-2.5 gap-3">
                              <span className="font-medium text-black dark:text-white">Share screen</span>
                              <select
                                disabled={!isHost}
                                value={meeting?.settings?.participants?.shareScreen === 'disabled' ? 'disabled' : meeting?.settings?.participants?.shareScreen === 'host_only' ? 'host_only' : 'allowed'}
                                onChange={(e) => handleUpdateMeetingSettings({
                                  participants: {
                                    ...(meeting?.settings?.participants || {}),
                                    shareScreen: e.target.value as any
                                  } as any,
                                  presentation: {
                                    ...(meeting?.settings?.presentation || {}),
                                    whoCanPresent: e.target.value === 'host_only' ? 'host_cohost' : 'anyone'
                                  } as any
                                })}
                                className="bg-black/[0.04] dark:bg-[#1c1c20] border border-black/10 dark:border-white/10 rounded-lg px-2.5 py-1 text-black dark:text-white text-xs outline-none cursor-pointer disabled:opacity-50"
                              >
                                <option value="allowed">Everyone</option>
                                <option value="host_only">Hosts</option>
                                <option value="disabled">Off</option>
                              </select>
                            </div>

                            <div className="flex items-center justify-between py-2.5 gap-3">
                              <span className="font-medium text-black dark:text-white">Chat</span>
                              <select
                                disabled={!isHost}
                                value={meeting?.settings?.participants?.sendChat === 'disabled' ? 'disabled' : meeting?.settings?.participants?.sendChat === 'host_only' ? 'host_only' : 'allowed'}
                                onChange={(e) => handleUpdateMeetingSettings({
                                  participants: {
                                    ...(meeting?.settings?.participants || {}),
                                    sendChat: e.target.value as any
                                  } as any,
                                  chat: {
                                    ...(meeting?.settings?.chat || {}),
                                    chatEnabled: e.target.value !== 'disabled',
                                    whoCanSend: e.target.value === 'host_only' ? 'host_moderator' : 'everyone'
                                  } as any
                                })}
                                className="bg-black/[0.04] dark:bg-[#1c1c20] border border-black/10 dark:border-white/10 rounded-lg px-2.5 py-1 text-black dark:text-white text-xs outline-none cursor-pointer disabled:opacity-50"
                              >
                                <option value="allowed">Everyone</option>
                                <option value="host_only">Hosts</option>
                                <option value="disabled">Off</option>
                              </select>
                            </div>

                            <div className="flex items-center justify-between py-2.5 gap-3">
                              <span className="font-medium text-black dark:text-white">Microphone</span>
                              <select
                                disabled={!isHost}
                                value={meeting?.settings?.participants?.useMicrophone === 'host_only' ? 'host_only' : 'allowed'}
                                onChange={(e) => handleUpdateMeetingSettings({
                                  participants: {
                                    ...(meeting?.settings?.participants || {}),
                                    useMicrophone: e.target.value as any
                                  } as any
                                })}
                                className="bg-black/[0.04] dark:bg-[#1c1c20] border border-black/10 dark:border-white/10 rounded-lg px-2.5 py-1 text-black dark:text-white text-xs outline-none cursor-pointer disabled:opacity-50"
                              >
                                <option value="allowed">Everyone</option>
                                <option value="host_only">Hosts</option>
                              </select>
                            </div>

                            <div className="flex items-center justify-between py-2.5 gap-3">
                              <span className="font-medium text-black dark:text-white">Camera</span>
                              <select
                                disabled={!isHost}
                                value={meeting?.settings?.participants?.useCamera === 'host_only' ? 'host_only' : 'allowed'}
                                onChange={(e) => handleUpdateMeetingSettings({
                                  participants: {
                                    ...(meeting?.settings?.participants || {}),
                                    useCamera: e.target.value as any
                                  } as any
                                })}
                                className="bg-black/[0.04] dark:bg-[#1c1c20] border border-black/10 dark:border-white/10 rounded-lg px-2.5 py-1 text-black dark:text-white text-xs outline-none cursor-pointer disabled:opacity-50"
                              >
                                <option value="allowed">Everyone</option>
                                <option value="host_only">Hosts</option>
                              </select>
                            </div>

                            <div className="flex items-center justify-between py-2.5 gap-3">
                              <span className="font-medium text-black dark:text-white">Shared notes</span>
                              <select
                                disabled={!isHost}
                                value={meeting?.settings?.notes?.whoCanEdit || 'everyone'}
                                onChange={(e) => handleUpdateMeetingSettings({
                                  notes: {
                                    notesEnabled: true,
                                    whoCanEdit: e.target.value as 'everyone' | 'host_moderator' | 'host_only'
                                  }
                                })}
                                className="bg-black/[0.04] dark:bg-[#1c1c20] border border-black/10 dark:border-white/10 rounded-lg px-2.5 py-1 text-black dark:text-white text-xs outline-none cursor-pointer disabled:opacity-50"
                              >
                                <option value="everyone">Everyone</option>
                                <option value="host_moderator">Hosts & Mods</option>
                                <option value="host_only">Host</option>
                              </select>
                            </div>
                          </div>
                        </section>
                      </div>
                    )}

                    {/* Tab 3: Privacy & Encryption */}
                    {settingsSubTab === 'privacy' && (
                      <div className="space-y-4 pb-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {e2eeStatus === 'error' ? (
                              <ShieldAlert className="w-4 h-4 text-red-500 shrink-0" />
                            ) : (
                              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            )}
                            <div>
                              <div className="font-semibold text-black dark:text-white text-sm">
                                End-to-end encryption
                              </div>
                              <div className="text-[11px] text-black/55 dark:text-white/50">
                                {e2eeStatus === 'error'
                                  ? 'Paused — try reconnecting'
                                  : e2eeStatus === 'active'
                                  ? 'Active'
                                  : 'Starting…'}
                              </div>
                            </div>
                          </div>

                          <button
                            id="btn-rotate-e2ee-key"
                            type="button"
                            onClick={() => {
                              void rotateE2eeKey().then((fp) => {
                                if (fp) {
                                  showToast('Key rotated');
                                } else if (!isE2eeCoordinator) {
                                  showToast('Rotation requested');
                                }
                              });
                            }}
                            className="px-3 py-1.5 rounded-xl bg-black/[0.06] dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[11px] font-medium text-black dark:text-white cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            Rotate key
                          </button>
                        </div>

                        {e2eeFingerprint && (
                          <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-1.5">
                            <div className="text-[11px] font-medium text-black/50 dark:text-white/45">
                              Room safety code
                            </div>
                            <div
                              id="e2ee-room-fingerprint"
                              className="font-mono text-xs tabular-nums text-black dark:text-white bg-black/[0.04] dark:bg-white/[0.06] px-3 py-2.5 rounded-xl break-all"
                            >
                              {e2eeFingerprint}
                            </div>
                          </div>
                        )}

                        <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-black/50 dark:text-white/45">
                              Participants
                            </span>
                            {e2eePeerEntries.length > 0 && (
                              <span className="text-[11px] text-black/50 dark:text-white/45 tabular-nums">
                                {e2eeVerifiedPeerCount}/{e2eePeerEntries.length} verified
                              </span>
                            )}
                          </div>

                          {e2eePeerEntries.length === 0 ? (
                            <p className="text-xs text-black/50 dark:text-white/45">
                              Codes appear here when others join.
                            </p>
                          ) : (
                            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                              {e2eePeerEntries.map(([peerId, code]) => {
                                const peerName = participants.find(p => isSameParticipantId(p.id, peerId))?.name || 'Participant';
                                const isCompared = verifiedPeerCodes[peerId] === code;
                                return (
                                  <div key={peerId} className="py-2.5 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-medium text-black dark:text-white truncate">
                                        {peerName}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setVerifiedPeerCodes(prev => {
                                            const next = { ...prev };
                                            if (next[peerId] === code) {
                                              delete next[peerId];
                                            } else {
                                              next[peerId] = code;
                                            }
                                            return next;
                                          });
                                        }}
                                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer shrink-0 transition-colors whitespace-nowrap ${
                                          isCompared
                                            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                            : 'bg-black/[0.06] dark:bg-white/10 text-black dark:text-white hover:bg-black/12 dark:hover:bg-white/20'
                                        }`}
                                      >
                                        {isCompared ? 'Verified' : 'Mark verified'}
                                      </button>
                                    </div>
                                    <div className="font-mono text-[11px] tabular-nums text-black/65 dark:text-white/65 break-all">
                                      {code}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <p className="text-[11px] text-black/45 dark:text-white/45 pt-1 leading-relaxed">
                            Compare codes with others to confirm your call is private.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </motion.aside>
          ) : null}
        </AnimatePresence>
      </div>

      <MeetingToolbar
        showControls={showControls}
        activePanel={activePanel}
        setActivePanel={setActivePanel}
        participants={participants}
        isHost={isHost}
        deviceCapabilities={deviceCapabilities}
        isMicOn={isMicOn} isPushToTalkActive={isPushToTalkActive} handleToggleMic={handleToggleMic}
        showAudioMenu={showAudioMenu} setShowAudioMenu={setShowAudioMenu}
        audioInputDevices={audioInputDevices} selectedAudioDeviceId={selectedAudioDeviceId}
        switchAudioDevice={switchAudioDevice}
        voiceIsolation={voiceIsolation} setVoiceIsolation={setVoiceIsolation}
        echoCancellation={echoCancellation} setEchoCancellation={setEchoCancellation}
        noiseSuppression={noiseSuppression} setNoiseSuppression={setNoiseSuppression}
        audioLevel={audioLevel}
        isVideoOn={isVideoOn} handleToggleVideo={handleToggleVideo}
        showVideoMenu={showVideoMenu} setShowVideoMenu={setShowVideoMenu}
        videoInputDevices={videoInputDevices} selectedVideoDeviceId={selectedVideoDeviceId}
        switchVideoDevice={switchVideoDevice}
        backgroundEffect={backgroundEffect} setBackgroundEffect={setBackgroundEffect}
        videoEffect={videoEffect} setVideoEffect={setVideoEffect}
        mirrorVideo={mirrorVideo} setMirrorVideo={setMirrorVideo}
        hdQuality={hdQuality} setHdQuality={setHdQuality}
        lowBandwidth={lowBandwidth} setLowBandwidth={setLowBandwidth}
        audioOnlyMode={audioOnlyMode} onToggleAudioOnly={handleToggleAudioOnly}
        isScreenSharing={isScreenSharing} handleToggleShare={handleToggleScreenShare}
        showShareMenu={showShareMenu} setShowShareMenu={setShowShareMenu}
        shareSystemAudio={shareSystemAudio} setShareSystemAudio={setShareSystemAudio}
        showReactionPicker={showReactionPicker} setShowReactionPicker={setShowReactionPicker}
        handleSendReaction={handleSendReaction}
        isHandRaised={isHandRaised}
        handleToggleRaiseHand={handleToggleRaiseHand}
        showMoreMenu={showMoreMenu} setShowMoreMenu={setShowMoreMenu}
        copyInviteLink={copyInviteLink}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        meeting={meeting} setShowLeaveModal={setShowLeaveModal}
        handleLeaveCall={handleLeaveCall} unreadChatCount={unreadChatCount}
        showToast={showToast}
      />

      <KeyboardShortcutsModal
        isOpen={showShortcutsModal}
        onClose={() => setShowShortcutsModal(false)}
      />

      {/* Host Leave / End Meeting Modal */}
      <AnimatePresence>
        {showLeaveModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md">
            <div
              className="absolute inset-0"
              onClick={() => setShowLeaveModal(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="relative w-full max-w-sm apple-glass bg-white/95 dark:bg-[#141418]/95 border border-black/10 dark:border-white/10 rounded-3xl p-5 shadow-2xl flex flex-col gap-3.5 font-sans z-10 text-black dark:text-white"
            >
              <div className="flex items-center justify-between pb-2 border-b border-black/10 dark:border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-red-500/15 dark:bg-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                    <PhoneMissed className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-semibold text-black dark:text-white">Leave call?</h3>
                </div>
                <button
                  id="btn-close-leave-modal"
                  onClick={() => setShowLeaveModal(false)}
                  className="w-7 h-7 rounded-full bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  id="btn-confirm-leave-call"
                  onClick={() => {
                    setShowLeaveModal(false);
                    handleLeaveCall();
                  }}
                  className="w-full p-3.5 rounded-2xl bg-black/[0.04] dark:bg-white/5 hover:bg-black/[0.08] dark:hover:bg-white/10 text-left transition-all flex items-center justify-between group cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-semibold text-black dark:text-white">Leave meeting</div>
                    <div className="text-[11px] text-black/50 dark:text-white/45">Others stay in the call</div>
                  </div>
                  <span className="text-xs text-black/40 dark:text-white/40 group-hover:text-black/80 dark:group-hover:text-white/80">→</span>
                </button>

                <button
                  id="btn-confirm-end-for-all"
                  onClick={() => {
                    setShowLeaveModal(false);
                    handleEndMeetingForAll();
                  }}
                  className="w-full p-3.5 rounded-2xl bg-red-500/10 dark:bg-red-500/15 hover:bg-red-500/20 dark:hover:bg-red-500/25 text-left transition-all flex items-center justify-between group cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-semibold text-red-600 dark:text-red-400">End for everyone</div>
                    <div className="text-[11px] text-red-600/70 dark:text-red-300/60">Closes the room</div>
                  </div>
                  <PhoneMissed className="w-4 h-4 text-red-600 dark:text-red-400" />
                </button>
              </div>

              <button
                id="btn-cancel-leave-call"
                onClick={() => setShowLeaveModal(false)}
                className="w-full py-2 rounded-xl text-xs font-medium text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer text-center"
              >
                Cancel
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Floating Animated Reactions Overlay */}
      <div className="fixed inset-0 pointer-events-none z-40 overflow-hidden">
        <AnimatePresence>
          {reactions.map((r) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 0, scale: 0.5, x: `${r.x}vw` }}
              animate={{ opacity: [0, 1, 1, 0], y: -280, scale: [0.5, 1.5, 1.3, 0.8] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 2.2, ease: [0.16, 1, 0.3, 1] }}
              className="absolute bottom-20 text-4xl sm:text-5xl select-none filter drop-shadow-xl"
            >
              {r.emoji}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

    </div>
  );
}
