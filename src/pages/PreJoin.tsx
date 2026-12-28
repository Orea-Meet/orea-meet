import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import { Mic, MicOff, Video, VideoOff, Settings, ArrowLeft, Volume2, Users, AlertTriangle, AlertCircle, RefreshCw, X, ExternalLink, Copy, Check, Pencil, Sliders, Shield, Lock, ChevronDown } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/theme-toggle';
import { GoogleSignInButton } from '../components/google-button';
import { XaccountSignInButton } from '../components/xaccount-button';
import { api, getStoredUser, getStoredToken, clearStoredAuth } from '../lib/api';
import { Meeting, UserProfile } from '../types';
import { acquireLocalMedia, getMediaUnavailableMessage } from '../media/local-media';
import { getStoredAppSettings, saveAppSettings } from '../utils/settings';
import { copyMeetingInvite } from '../utils/url';
import {
  CallJoinState,
  saveCallSessionState,
  clearCallSessionState,
  getPendingMeetingPassword,
  setPendingMeetingPassword,
  clearPendingMeetingPassword
} from '../utils/session';

function isSameParticipantId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

export function PreJoin() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const pendingPwFromState = (location.state as { pw?: string } | null)?.pw || '';

  // Scrub any legacy ?pw= query parameter immediately out of the URL bar
  useEffect(() => {
    if (!id) return;
    const legacyPw = searchParams.get('pw');
    if (legacyPw) {
      setPendingMeetingPassword(id, legacyPw);
      navigate(`/join/${id}`, {
        replace: true,
        state: { ...((location.state as Record<string, unknown> | null) || {}), pw: legacyPw }
      });
    }
  }, [id, searchParams, location.state, navigate]);

  const [appSettings] = useState(() => getStoredAppSettings());
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUser());
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [userName, setUserName] = useState(() => {
    const u = getStoredUser();
    return u?.name || localStorage.getItem('orea_user_name') || '';
  });
  const [guestError, setGuestError] = useState<string | null>(null);
  const [isMicOn, setIsMicOn] = useState(() => !appSettings.joinWithMicMuted);
  const [isVideoOn, setIsVideoOn] = useState(() => !appSettings.joinWithVideoOff);
  const [isBlurOn, setIsBlurOn] = useState(() => appSettings.backgroundEffect !== 'none');
  const [preJoinBlurEffect, setPreJoinBlurEffect] = useState(() => appSettings.backgroundEffect);
  const preJoinVideoEffect = appSettings.videoEffect || 'none';
  const [audioLevel, setAudioLevel] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'devices' | 'room'>('devices');
  const [copiedLink, setCopiedLink] = useState(false);

  // Title & Passcode Editing State in Lobby
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const [isWaitingRoomEnabled, setIsWaitingRoomEnabled] = useState(false);
  const [isPasscodeEnabled, setIsPasscodeEnabled] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [isSavingPasscode, setIsSavingPasscode] = useState(false);

  const handleSavePasscode = async (newVal?: string) => {
    if (!id) return;
    setIsSavingPasscode(true);
    try {
      const target = newVal !== undefined ? newVal : passcodeInput;
      const updated = await api.updateMeeting(id, { passcode: target });
      setMeeting(prev => prev ? { ...prev, passcode: undefined, hasPasscode: updated.hasPasscode ?? Boolean(target.trim()) } : null);
      if (target) {
        setIsPasscodeEnabled(true);
        setPasscodeInput(target);
      } else {
        setIsPasscodeEnabled(false);
        setPasscodeInput('');
      }
    } catch (err: any) {
      console.error('Failed to update meeting passcode:', err);
      setGuestError(err?.message || 'Failed to update meeting password');
    } finally {
      setIsSavingPasscode(false);
    }
  };

  const copyInviteLink = async () => {
    if (!id) return;
    const ok = await copyMeetingInvite(id);
    if (ok) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  // Real physical media device lists
  const [audioInputDevices, setAudioInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoInputDevices, setVideoInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState<string>(() => appSettings.audioDeviceId || '');
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>(() => appSettings.videoDeviceId || '');
  const [selectedAudioOutputDeviceId, setSelectedAudioOutputDeviceId] = useState<string>(() => appSettings.audioOutputDeviceId || '');
  const [isTestingSpeaker, setIsTestingSpeaker] = useState(false);

  // Physical error states
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [isErrorDismissed, setIsErrorDismissed] = useState(false);
  const [hasVideoTrack, setHasVideoTrack] = useState(false);
  const [hasAudioTrack, setHasAudioTrack] = useState(false);

  // Waiting Room state
  const [isWaiting, setIsWaiting] = useState(false);
  const [waitingRequestId, setWaitingRequestId] = useState<string | null>(null);
  const [isDenied, setIsDenied] = useState(false);
  const [isJoining, setIsJoining] = useState(false);

  // Stable participant ID for this device session
  const [myParticipantId] = useState<string>(() => {
    const storedUser = getStoredUser();
    if (storedUser?.id) return storedUser.id;
    const storedPid = localStorage.getItem('orea_participant_id');
    if (storedPid) return storedPid;
    const newPid = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    localStorage.setItem('orea_participant_id', newPid);
    return newPid;
  });

  const effectiveUserId = currentUser?.id || myParticipantId;
  const isHost = Boolean(
    meeting && (
      isSameParticipantId(meeting.host_user_id, effectiveUserId) ||
      isSameParticipantId(meeting.host_user_id, myParticipantId) ||
      isSameParticipantId(meeting.host_guest_id, effectiveUserId) ||
      isSameParticipantId(meeting.host_guest_id, myParticipantId) ||
      meeting.participants?.some(
        p => (isSameParticipantId(p.id, effectiveUserId) || isSameParticipantId(p.id, myParticipantId)) && p.role === 'host'
      )
    )
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const isAcquiringMediaRef = useRef(false);
  const hasInitializedMediaRef = useRef(false);
  const activeAudioDeviceIdRef = useRef<string>(selectedAudioDeviceId);
  const activeVideoDeviceIdRef = useRef<string>(selectedVideoDeviceId);

  // Fetch meeting & current user
  useEffect(() => {
    let cancelled = false;

    if (id) {
      api.getMeeting(id).then((m) => {
        if (cancelled) return;
        if (!m) {
          navigate(`/join?err=${encodeURIComponent(`The meeting code ${id} does not exist or has expired.`)}&id=${encodeURIComponent(id)}`, { replace: true });
          return;
        }
        if (m.status === 'ended') {
          navigate(`/join?err=${encodeURIComponent('This meeting has ended.')}&id=${encodeURIComponent(id)}`, { replace: true });
          return;
        }
        setMeeting(m);
        if (m.title) setTitleInput(m.title);
        if (m.hasPasscode || m.passcode) {
          setIsPasscodeEnabled(true);
          if (m.passcode) setPasscodeInput(m.passcode);
        }
        setIsWaitingRoomEnabled(m.access === 'approved' || !!m.settings?.access?.waitingRoom);
      }).catch((err) => {
        if (cancelled) return;
        console.error('Failed to get meeting in prejoin:', err);
        const msg = String(err?.message || '');
        if (msg.includes('410') || msg.toLowerCase().includes('ended')) {
          navigate(`/join?err=${encodeURIComponent('This meeting has ended.')}&id=${encodeURIComponent(id)}`, { replace: true });
        } else {
          navigate(`/join?err=${encodeURIComponent(`The meeting code ${id} does not exist or has expired.`)}&id=${encodeURIComponent(id)}`, { replace: true });
        }
      });
    }
    if (!getStoredToken()) {
      clearStoredAuth();
      setCurrentUser(null);
    } else {
      api.getMe().then((u) => {
        if (cancelled) return;
        if (u) {
          setCurrentUser(u);
          if (u.name) setUserName(u.name);
        } else {
          clearStoredAuth();
          setCurrentUser(null);
        }
      }).catch((err: any) => {
        if (cancelled) return;
        if (err?.status === 401 || !getStoredToken()) {
          clearStoredAuth();
          setCurrentUser(null);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [id, navigate]);

  const handleSaveTitle = async (newTitleVal?: string) => {
    if (!id) return;
    const target = (newTitleVal !== undefined ? newTitleVal : titleInput).trim();
    if (!target) return;
    setIsSavingTitle(true);
    try {
      const updated = await api.updateMeeting(id, { title: target });
      setMeeting(prev => prev ? { ...prev, title: updated.title || target } : null);
      setIsEditingTitle(false);
    } catch (err: any) {
      console.error('Failed to update meeting title:', err);
      setGuestError(err?.message || 'Failed to update meeting title');
    } finally {
      setIsSavingTitle(false);
    }
  };

  const handleToggleWaitingRoom = async (enabled: boolean) => {
    if (!id) return;
    const prevEnabled = isWaitingRoomEnabled;
    setIsWaitingRoomEnabled(enabled);
    try {
      const accessMode = enabled ? 'approved' : 'anyone_link';
      const updatedSettings = await api.updateMeetingSettings(id, {
        access: {
          ...(meeting?.settings?.access || {}),
          waitingRoom: enabled,
          requireApproval: enabled
        } as any,
        security: {
          ...(meeting?.settings?.security || {}),
          waitingRoom: enabled
        } as any
      });
      setMeeting(prev => prev ? { ...prev, access: accessMode, settings: updatedSettings } : null);
    } catch (err: any) {
      console.error('Failed to update waiting room:', err);
      setIsWaitingRoomEnabled(prevEnabled);
      setGuestError(err?.message || 'Failed to update waiting room setting');
    }
  };

  // Poll authenticated waiting-room status when waiting for host approval
  useEffect(() => {
    if (!id || !isWaiting) return;
    const reqId = waitingRequestId || currentUser?.id || myParticipantId;
    if (!reqId) return;

    let cancelled = false;
    let isAdmitting = false;

    const completeAdmittedJoin = async () => {
      if (isAdmitting || cancelled) return;
      isAdmitting = true;
      const finalName = userName.trim() || currentUser?.name || 'Guest';
      const meetingPassword = pendingPwFromState || getPendingMeetingPassword(id) || searchParams.get('pw') || '';
      try {
        const res = await api.joinMeeting(id, {
          name: finalName,
          isMicOn,
          isVideoOn,
          password: meetingPassword || undefined
        });
        if (cancelled) return;
        if (res.waiting) {
          isAdmitting = false;
          return;
        }
        clearPendingMeetingPassword(id);
        const assignedPid = res.participantId || reqId;
        localStorage.setItem('orea_participant_id', assignedPid);
        if (streamRef.current) {
          streamRef.current.getTracks().forEach(t => t.stop());
          streamRef.current = null;
        }
        const callState: CallJoinState = {
          joined: true,
          mic: isMicOn,
          video: isVideoOn,
          name: finalName,
          userId: assignedPid,
          audioId: selectedAudioDeviceId || undefined,
          videoId: selectedVideoDeviceId || undefined,
          savedAt: Date.now()
        };
        saveCallSessionState(id, callState);
        navigate(`/meet/${id}`, { state: callState });
      } catch (err: any) {
        isAdmitting = false;
        if (cancelled) return;
        const msg = String(err?.message || '');
        if (msg.toLowerCase().includes('denied')) {
          setIsWaiting(false);
          setIsDenied(true);
        } else if (err?.status === 410 || msg.toLowerCase().includes('ended')) {
          navigate(`/join?err=${encodeURIComponent('This meeting has ended.')}&id=${encodeURIComponent(id)}`, { replace: true });
        } else {
          setGuestError(msg || 'Failed to enter meeting after approval.');
          setIsWaiting(false);
        }
      }
    };

    const pollStatus = async () => {
      if (cancelled || isAdmitting) return;
      try {
        const res = await api.checkWaitingStatus(id, reqId);
        if (cancelled) return;
        if (res.status === 'approved') {
          await completeAdmittedJoin();
        } else if (res.status === 'denied') {
          setIsWaiting(false);
          setIsDenied(true);
        }
      } catch (err: any) {
        if (cancelled) return;
        if (err?.status === 410) {
          navigate(`/join?err=${encodeURIComponent('This meeting has ended.')}&id=${encodeURIComponent(id)}`, { replace: true });
        } else if (err?.status === 404) {
          navigate(`/join?err=${encodeURIComponent(`The meeting code ${id} does not exist or has expired.`)}&id=${encodeURIComponent(id)}`, { replace: true });
        }
      }
    };

    void pollStatus();
    const timer = setInterval(pollStatus, 1500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id, isWaiting, waitingRequestId, myParticipantId, userName, currentUser, isMicOn, isVideoOn, selectedAudioDeviceId, selectedVideoDeviceId, pendingPwFromState, searchParams, navigate]);

  // Enumerate actual connected physical devices
  const enumeratePhysicalDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      const audioOutputs = devices.filter(d => d.kind === 'audiooutput');

      setAudioInputDevices(audioInputs);
      setVideoInputDevices(videoInputs);
      setAudioOutputDevices(audioOutputs);

      // Auto-select first device if not yet selected, syncing active ref if initial stream already opened default device
      if (audioInputs.length > 0 && !selectedAudioDeviceId) {
        const firstAudioId = audioInputs[0].deviceId;
        if (!activeAudioDeviceIdRef.current && streamRef.current && streamRef.current.getAudioTracks().length > 0) {
          activeAudioDeviceIdRef.current = firstAudioId;
        }
        setSelectedAudioDeviceId(firstAudioId);
      }
      if (videoInputs.length > 0 && !selectedVideoDeviceId) {
        const firstVideoId = videoInputs[0].deviceId;
        if (!activeVideoDeviceIdRef.current && streamRef.current && streamRef.current.getVideoTracks().length > 0) {
          activeVideoDeviceIdRef.current = firstVideoId;
        }
        setSelectedVideoDeviceId(firstVideoId);
      }
      if (audioOutputs.length > 0 && !selectedAudioOutputDeviceId) {
        setSelectedAudioOutputDeviceId(audioOutputs[0].deviceId);
      }
    } catch (err) {
      console.warn('Physical device enumeration error:', err);
    }
  }, [selectedAudioDeviceId, selectedVideoDeviceId, selectedAudioOutputDeviceId]);

  const setupAudioAnalyser = useCallback((stream: MediaStream) => {
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (stream.getAudioTracks().length === 0) {
      setAudioLevel(0);
      return;
    }

    try {
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const audioCtx = new AudioContextClass();
        audioContextRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        analyserRef.current = analyser;

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        let lastCheck = 0;
        let lastLevel = 0;

        const checkVolume = (now: number) => {
          if (!streamRef.current || streamRef.current.getAudioTracks().length === 0) {
            setAudioLevel(0);
            return;
          }
          if (now - lastCheck >= 50) {
            lastCheck = now;
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
              sum += dataArray[i];
            }
            const avg = sum / dataArray.length;
            const nextLevel = Math.min(100, Math.round((avg / 128) * 100));
            if (Math.abs(nextLevel - lastLevel) >= 3 || (nextLevel === 0 && lastLevel !== 0)) {
              lastLevel = nextLevel;
              setAudioLevel(nextLevel);
            }
          }
          animFrameRef.current = requestAnimationFrame(checkVolume);
        };
        animFrameRef.current = requestAnimationFrame(checkVolume);
      }
    } catch (audioErr) {
      console.warn('Audio analyser setup note:', audioErr);
    }
  }, []);

  // Real physical media acquisition with independent mic/camera fallback
  const startPhysicalMedia = useCallback(async () => {
    if (isAcquiringMediaRef.current) return;
    isAcquiringMediaRef.current = true;
    setHardwareError(null);

    // Stop existing tracks before requesting new stream
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    const wantAudio = isMicOn;
    const wantVideo = isVideoOn;
    activeAudioDeviceIdRef.current = selectedAudioDeviceId;
    activeVideoDeviceIdRef.current = selectedVideoDeviceId;

    if (!wantAudio && !wantVideo) {
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setHasVideoTrack(false);
      setHasAudioTrack(false);
      setAudioLevel(0);
      await enumeratePhysicalDevices();
      isAcquiringMediaRef.current = false;
      return;
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        streamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setHasVideoTrack(false);
        setHasAudioTrack(false);
        setIsVideoOn(false);
        setIsMicOn(false);
        setHardwareError(getMediaUnavailableMessage());
        return;
      }

      const res = await acquireLocalMedia({
        audioDeviceId: selectedAudioDeviceId,
        videoDeviceId: selectedVideoDeviceId,
        wantAudio,
        wantVideo,
        resolution: '720p'
      });

      if (wantVideo && !res.hasVideo) setIsVideoOn(false);
      if (wantAudio && !res.hasAudio) setIsMicOn(false);
      setHasVideoTrack(res.hasVideo && wantVideo);
      setHasAudioTrack(res.hasAudio && wantAudio);

      if (!res.hasAudio && !res.hasVideo) {
        streamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setAudioLevel(0);
        setHardwareError(res.errorMessage || 'Microphone or camera unavailable');
        return;
      }

      if (res.errorMessage) {
        setHardwareError(res.errorMessage);
      }

      const stream = res.stream;
      streamRef.current = stream;

      if (videoRef.current && wantVideo && stream.getVideoTracks().length > 0) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      } else if (videoRef.current) {
        videoRef.current.srcObject = null;
      }

      stream.getVideoTracks().forEach(t => { t.enabled = wantVideo; });
      stream.getAudioTracks().forEach(t => { t.enabled = wantAudio; });

      if (wantAudio && stream.getAudioTracks().length > 0) {
        setupAudioAnalyser(stream);
      } else {
        setAudioLevel(0);
      }

      await enumeratePhysicalDevices();
    } catch {
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setHasVideoTrack(false);
      setHasAudioTrack(false);
      setAudioLevel(0);
    } finally {
      isAcquiringMediaRef.current = false;
    }
  }, [selectedAudioDeviceId, selectedVideoDeviceId, isVideoOn, isMicOn, enumeratePhysicalDevices, setupAudioAnalyser]);

  // Initial media initialization and device change listener
  useEffect(() => {
    hasInitializedMediaRef.current = true;
    startPhysicalMedia();

    // Listen for physical device connect / disconnect
    const handleDeviceChange = () => {
      enumeratePhysicalDevices();
    };

    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    }

    return () => {
      if (navigator.mediaDevices && navigator.mediaDevices.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
      }
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, []);

  // Manage physical track state, hardware power, and device swaps cleanly
  useEffect(() => {
    if (!hasInitializedMediaRef.current || isAcquiringMediaRef.current) return;

    const syncMediaTracks = async () => {
      if (!streamRef.current && (isVideoOn || isMicOn)) {
        await startPhysicalMedia();
        return;
      }

      if (streamRef.current) {
        // Video Track Management: Stop on off or device swap
        const videoTracks = streamRef.current.getVideoTracks();
        const videoDeviceChanged = selectedVideoDeviceId !== activeVideoDeviceIdRef.current;

        if (!isVideoOn) {
          videoTracks.forEach(t => {
            t.enabled = false;
            try { t.stop(); } catch {}
            try { streamRef.current?.removeTrack(t); } catch {}
          });
          setHasVideoTrack(false);
          if (videoRef.current) videoRef.current.srcObject = null;
        } else if (videoTracks.length === 0 || videoDeviceChanged) {
          if (videoDeviceChanged) {
            videoTracks.forEach(t => {
              t.enabled = false;
              try { t.stop(); } catch {}
              try { streamRef.current?.removeTrack(t); } catch {}
            });
          }
          activeVideoDeviceIdRef.current = selectedVideoDeviceId;
          try {
            const videoConstraints: MediaTrackConstraints = selectedVideoDeviceId
              ? { deviceId: { ideal: selectedVideoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
              : { width: { ideal: 1280 }, height: { ideal: 720 } };
            const vStream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints });
            const newVideoTrack = vStream.getVideoTracks()[0];
            if (newVideoTrack && streamRef.current) {
              newVideoTrack.enabled = true;
              streamRef.current.addTrack(newVideoTrack);
              setHasVideoTrack(true);
              setHardwareError(null);
              if (videoRef.current) {
                videoRef.current.srcObject = streamRef.current;
                videoRef.current.play().catch(() => {});
              }
            }
          } catch (err: any) {
            console.warn('Failed to acquire/switch video track:', err);
            setHasVideoTrack(false);
            setIsVideoOn(false);
            setHardwareError(`Camera: ${err?.name || 'Unavailable'}`);
          }
        }

        // Audio Track Management: Stop on off or device swap
        const audioTracks = streamRef.current.getAudioTracks();
        const audioDeviceChanged = selectedAudioDeviceId !== activeAudioDeviceIdRef.current;

        if (!isMicOn) {
          audioTracks.forEach(t => {
            t.enabled = false;
            try { t.stop(); } catch {}
            try { streamRef.current?.removeTrack(t); } catch {}
          });
          setHasAudioTrack(false);
          if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            audioContextRef.current.close().catch(() => {});
            audioContextRef.current = null;
          }
          if (animFrameRef.current) {
            cancelAnimationFrame(animFrameRef.current);
            animFrameRef.current = null;
          }
          setAudioLevel(0);
        } else if (audioTracks.length === 0 || audioDeviceChanged) {
          if (audioDeviceChanged) {
            audioTracks.forEach(t => {
              t.enabled = false;
              try { t.stop(); } catch {}
              try { streamRef.current?.removeTrack(t); } catch {}
            });
          }
          activeAudioDeviceIdRef.current = selectedAudioDeviceId;
          try {
            const audioConstraints: MediaTrackConstraints = selectedAudioDeviceId
              ? { deviceId: { ideal: selectedAudioDeviceId }, echoCancellation: true, noiseSuppression: true }
              : { echoCancellation: true, noiseSuppression: true };
            const aStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
            const newAudioTrack = aStream.getAudioTracks()[0];
            if (newAudioTrack && streamRef.current) {
              newAudioTrack.enabled = true;
              streamRef.current.addTrack(newAudioTrack);
              setHasAudioTrack(true);
              setHardwareError(null);
              setupAudioAnalyser(streamRef.current);
            }
          } catch (err: any) {
            console.warn('Failed to acquire/switch audio track:', err);
            setHasAudioTrack(false);
            setIsMicOn(false);
            setHardwareError(`Microphone: ${err?.name || 'Unavailable'}`);
          }
        }
      }
    };

    syncMediaTracks();
  }, [isVideoOn, isMicOn, selectedVideoDeviceId, selectedAudioDeviceId, startPhysicalMedia, setupAudioAnalyser]);

  // Handle speaker sink ID change if supported
  const handleSpeakerChange = async (sinkId: string) => {
    setSelectedAudioOutputDeviceId(sinkId);
    saveAppSettings({ audioOutputDeviceId: sinkId });
    if (videoRef.current && typeof (videoRef.current as unknown as { setSinkId: (id: string) => Promise<void> }).setSinkId === 'function') {
      try {
        await (videoRef.current as unknown as { setSinkId: (id: string) => Promise<void> }).setSinkId(sinkId);
      } catch (err) {
        console.warn('Speaker setSinkId error:', err);
      }
    }
  };

  // Play a ~1.8s gentle chime routed to the selected speaker output device
  const playSpeakerTestChime = async () => {
    if (isTestingSpeaker) return;
    setIsTestingSpeaker(true);
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setGuestError('Audio playback test is not supported in this browser.');
        setIsTestingSpeaker(false);
        return;
      }

      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.18, ctx.currentTime);

      const notes = [
        { freq: 523.25, start: 0.0, duration: 0.55 },   // C5
        { freq: 659.25, start: 0.28, duration: 0.6 },   // E5
        { freq: 783.99, start: 0.56, duration: 1.05 },  // G5
      ];

      notes.forEach(({ freq, start, duration }) => {
        const osc = ctx.createOscillator();
        const noteGain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
        noteGain.gain.setValueAtTime(0.001, ctx.currentTime + start);
        noteGain.gain.linearRampToValueAtTime(1, ctx.currentTime + start + 0.04);
        noteGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
        osc.connect(noteGain);
        noteGain.connect(masterGain);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + duration + 0.05);
      });

      let testAudioEl: HTMLAudioElement | null = null;
      if (selectedAudioOutputDeviceId) {
        if (typeof (ctx as any).setSinkId === 'function') {
          try {
            await (ctx as any).setSinkId(selectedAudioOutputDeviceId);
            masterGain.connect(ctx.destination);
          } catch {
            masterGain.connect(ctx.destination);
          }
        } else if (typeof ctx.createMediaStreamDestination === 'function') {
          const dest = ctx.createMediaStreamDestination();
          masterGain.connect(dest);
          testAudioEl = new Audio();
          testAudioEl.srcObject = dest.stream;
          if (typeof (testAudioEl as any).setSinkId === 'function') {
            await (testAudioEl as any).setSinkId(selectedAudioOutputDeviceId).catch(() => {});
          }
          await testAudioEl.play().catch(() => {});
        } else {
          masterGain.connect(ctx.destination);
        }
      } else {
        masterGain.connect(ctx.destination);
      }

      window.setTimeout(() => {
        if (testAudioEl) {
          testAudioEl.pause();
          testAudioEl.srcObject = null;
        }
        if (ctx.state !== 'closed') {
          ctx.close().catch(() => {});
        }
        setIsTestingSpeaker(false);
      }, 1850);
    } catch {
      setIsTestingSpeaker(false);
      setGuestError('Unable to play speaker test chime.');
    }
  };

  const handleGoogleSuccess = (authenticatedUser: UserProfile) => {
    setGuestError(null);
    setCurrentUser(authenticatedUser);
    if (authenticatedUser.name) {
      setUserName(authenticatedUser.name);
      localStorage.setItem('orea_user_name', authenticatedUser.name);
    }
  };

  const executeJoin = async (presentMode = false, nameToUse?: string) => {
    if (!id) return;
    const finalName = (nameToUse || userName).trim() || currentUser?.name || 'Guest';
    localStorage.setItem('orea_user_name', finalName);
    setIsJoining(true);

    const attemptJoin = async () => {
      const meetingPassword = pendingPwFromState || getPendingMeetingPassword(id) || searchParams.get('pw') || '';
      return api.joinMeeting(id, {
        name: finalName,
        isMicOn,
        isVideoOn,
        password: meetingPassword || undefined
      });
    };

    try {
      let res;
      try {
        res = await attemptJoin();
      } catch (firstErr: any) {
        const firstMsg = String(firstErr?.message || '');
        if (firstErr?.status === 401 && !firstMsg.toLowerCase().includes('password')) {
          clearStoredAuth();
          const authRes = await api.guestAuth(finalName);
          setCurrentUser(authRes.user);
          res = await attemptJoin();
        } else {
          throw firstErr;
        }
      }

      const assignedPid = res.participantId || myParticipantId;
      localStorage.setItem('orea_participant_id', assignedPid);

      if (res.waiting) {
        setIsWaiting(true);
        setWaitingRequestId(res.requestId || assignedPid);
        setIsJoining(false);
        return;
      }
    } catch (err: any) {
      setIsJoining(false);
      const msg = err?.message || '';
      if (msg.includes('denied')) {
        clearPendingMeetingPassword(id);
        setIsDenied(true);
        return;
      } else if (msg.includes('ended') || msg.includes('410') || err?.status === 410) {
        clearPendingMeetingPassword(id);
        navigate(`/join?err=${encodeURIComponent('This meeting has ended.')}&id=${encodeURIComponent(id)}`, { replace: true });
        return;
      } else if (msg.includes('not found') || msg.includes('404') || err?.status === 404) {
        clearPendingMeetingPassword(id);
        navigate(`/join?err=${encodeURIComponent(`The meeting code ${id} does not exist or has expired.`)}&id=${encodeURIComponent(id)}`, { replace: true });
        return;
      } else if (msg.toLowerCase().includes('password') || err?.status === 401) {
        clearPendingMeetingPassword(id);
        navigate(`/join?err=${encodeURIComponent('Meeting password required.')}&id=${encodeURIComponent(id)}`, { replace: true });
        return;
      } else {
        setGuestError(msg || 'Failed to join meeting. Please try again.');
        return;
      }
    }
    setIsJoining(false);
    clearPendingMeetingPassword(id);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    const assignedPid = localStorage.getItem('orea_participant_id') || myParticipantId;
    const callState: CallJoinState = {
      joined: true,
      mic: isMicOn,
      video: isVideoOn,
      present: presentMode,
      name: finalName,
      userId: assignedPid,
      audioId: selectedAudioDeviceId || undefined,
      videoId: selectedVideoDeviceId || undefined,
      savedAt: Date.now()
    };
    saveCallSessionState(id, callState);
    navigate(`/meet/${id}`, { state: callState });
  };

  const handleCancelWaiting = async () => {
    if (id) {
      clearPendingMeetingPassword(id);
      clearCallSessionState(id);
      await api.cancelWaitingRequest(id, { requestId: waitingRequestId || myParticipantId }).catch(() => {});
    }
    setIsWaiting(false);
    navigate('/');
  };

  return (
    <div className="liquid-page-bg relative z-10 min-h-screen bg-[#F5F5F7] dark:bg-[#050507] text-black dark:text-white flex flex-col font-sans selection:bg-black/10 dark:selection:bg-white/20 transition-colors duration-200">
      {/* Header */}
      <header className="px-4 pt-4 pb-2 sm:p-6 md:px-10 flex justify-between items-center max-w-5xl mx-auto w-full">
        <div className="flex items-center gap-3">
          <button
            id="btn-back-home"
            type="button"
            onClick={() => navigate('/')}
            className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-[#141418] hover:bg-black/10 dark:hover:bg-[#1e1e24] border border-black/10 dark:border-white/[0.08] flex items-center justify-center transition-colors text-primary cursor-pointer touch-manipulation shrink-0"
            title="Back to Home"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <Logo size="sm" />
        </div>
        <div className="flex items-center gap-2.5">
          <ThemeToggle />
          <Avatar
            name={userName || 'Account'}
            src={currentUser?.avatar || currentUser?.avatar_url}
            size="md"
            className="!w-10 !h-10 !rounded-full bg-black/[0.06] dark:bg-[#141418] border border-black/10 dark:border-white/[0.10]"
          />
        </div>
      </header>

      {/* Main Experience */}
      <main className="flex-1 flex items-center justify-center px-4 pt-2 pb-6 sm:p-6 w-full max-w-5xl mx-auto">
        <div className="w-full grid md:grid-cols-[1.1fr_0.9fr] gap-4 sm:gap-6 lg:gap-8 items-stretch">

          {/* Video Preview Card */}
          <div className="flex flex-col gap-3">
            <div className="rounded-[24px] sm:rounded-[28px] bg-white/95 dark:bg-[#0D0D10] border border-black/10 dark:border-white/[0.08] p-2 sm:p-2.5 shadow-2xl flex-1 flex flex-col">
              <div className="relative flex-1 min-h-[260px] aspect-[4/3.6] sm:aspect-video bg-[#0A0A0C] rounded-[18px] sm:rounded-[22px] overflow-hidden flex items-center justify-center">
                {/* Live Physical Camera Stream */}
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover transition-all duration-500 ${
                    !isVideoOn || !hasVideoTrack ? 'hidden' : ''
                  } ${appSettings.mirrorVideo !== false ? 'scale-x-[-1]' : ''} ${
                    isBlurOn
                      ? preJoinBlurEffect === 'blur-light'
                        ? 'blur-[3px] scale-[1.02]'
                        : 'blur-md scale-105'
                      : ''
                  } ${
                    preJoinVideoEffect === 'mono'
                      ? 'grayscale contrast-110'
                      : preJoinVideoEffect === 'warm'
                      ? 'sepia-[0.22] saturate-115'
                      : preJoinVideoEffect === 'cool'
                      ? 'hue-rotate-12 contrast-105'
                      : preJoinVideoEffect === 'studio'
                      ? 'brightness-105 contrast-105'
                      : ''
                  }`}
                />

                {(!isVideoOn || !hasVideoTrack) && (
                  <div className="flex flex-col items-center gap-3 p-6 text-center">
                    <Avatar name={userName || 'O'} size="xl" />
                    <span className="text-white/35 text-[11px] tracking-wide font-medium">
                      {hardwareError && !hasVideoTrack && !isVideoOn ? 'Media Unavailable' : 'Camera Off'}
                    </span>
                  </div>
                )}

                {/* Top Left Mic Level Meter */}
                {isMicOn && hasAudioTrack && (
                  <div className="absolute top-3.5 left-3.5 bg-black/55 backdrop-blur-md px-3 py-1.5 rounded-full flex items-center gap-2 border border-white/15">
                    <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                    <div className="w-14 h-1.5 bg-white/20 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-75 rounded-full"
                        style={{ width: `${Math.max(10, audioLevel)}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Top Right Subtle Blur & Settings Utilities */}
                <div className="absolute top-3.5 right-3.5 flex items-center gap-1.5">
                  <button
                    id="btn-toggle-blur"
                    type="button"
                    onClick={() => {
                      const next = !isBlurOn;
                      const nextEffect = next ? 'blur-heavy' : 'none';
                      setIsBlurOn(next);
                      setPreJoinBlurEffect(nextEffect);
                      saveAppSettings({ backgroundEffect: nextEffect });
                    }}
                    className={`px-2.5 py-1.5 rounded-full text-[11px] font-medium backdrop-blur-md border transition-all cursor-pointer ${
                      isBlurOn
                        ? 'bg-white text-black border-white shadow-sm'
                        : 'bg-black/45 text-white/80 hover:text-white border-white/15 hover:bg-black/60'
                    }`}
                  >
                    Blur
                  </button>
                  <button
                    id="btn-device-settings"
                    type="button"
                    onClick={() => setShowSettings(!showSettings)}
                    className="w-8 h-8 rounded-full bg-black/45 hover:bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center text-white/80 hover:text-white transition-all cursor-pointer"
                    title="Audio & Video Settings"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Bottom Center Circular Frosted Media Controls */}
                <div className="absolute bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-3">
                  <motion.button
                    id="btn-toggle-mic"
                    type="button"
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.94 }}
                    onClick={() => setIsMicOn(!isMicOn)}
                    className={`w-12 h-12 rounded-full backdrop-blur-xl border flex items-center justify-center transition-colors cursor-pointer shadow-xl touch-manipulation ${
                      !isMicOn
                        ? 'bg-red-500/85 hover:bg-red-500 border-red-400/50 text-white'
                        : 'bg-black/45 hover:bg-black/60 border-white/25 text-white'
                    }`}
                    title={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
                  >
                    {isMicOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
                  </motion.button>

                  <motion.button
                    id="btn-toggle-video"
                    type="button"
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.94 }}
                    onClick={() => setIsVideoOn(!isVideoOn)}
                    className={`w-12 h-12 rounded-full backdrop-blur-xl border flex items-center justify-center transition-colors cursor-pointer shadow-xl touch-manipulation ${
                      !isVideoOn
                        ? 'bg-red-500/85 hover:bg-red-500 border-red-400/50 text-white'
                        : 'bg-black/45 hover:bg-black/60 border-white/25 text-white'
                    }`}
                    title={isVideoOn ? 'Turn off camera' : 'Turn on camera'}
                  >
                    {isVideoOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                  </motion.button>
                </div>
              </div>
            </div>

            {/* Hardware Permission / Error Banner */}
            <AnimatePresence>
              {hardwareError && !isErrorDismissed && (
                <motion.div
                  key="prejoin-hardware-error"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  className="px-3.5 py-2 rounded-xl bg-black/[0.05] dark:bg-white/[0.05] border border-black/10 dark:border-white/10 text-black/80 dark:text-white/80 text-xs flex items-center justify-between gap-3 backdrop-blur-md"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                    <span className="font-medium">{hardwareError}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {window.self !== window.top && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-black/10 dark:bg-white/10 hover:bg-black/15 dark:hover:bg-white/20 text-black dark:text-white text-[11px] font-medium transition-colors cursor-pointer flex items-center gap-1 inline-flex"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>New Tab</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsErrorDismissed(true)}
                      className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                      title="Close"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Meeting Info & Action Card */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-[24px] sm:rounded-[28px] bg-white/95 dark:bg-[#101013] border border-black/10 dark:border-white/[0.08] p-5 sm:p-6 shadow-2xl flex flex-col justify-between gap-4"
          >
            <div>
              {/* Title & Code Header */}
              <div className="mb-4">
                {isEditingTitle ? (
                  <div className="flex items-center gap-2 mb-1.5">
                    <input
                      id="input-edit-lobby-title"
                      type="text"
                      value={titleInput}
                      onChange={(e) => setTitleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveTitle();
                        if (e.key === 'Escape') setIsEditingTitle(false);
                      }}
                      autoFocus
                      placeholder="Meeting title"
                      className="flex-1 bg-black/[0.04] dark:bg-[#16161b] border border-black/20 dark:border-white/20 rounded-xl px-3 py-1.5 text-lg font-semibold text-black dark:text-white focus:outline-none"
                    />
                    <button
                      id="btn-save-lobby-title"
                      type="button"
                      onClick={() => handleSaveTitle()}
                      disabled={isSavingTitle || !titleInput.trim()}
                      className="p-2 rounded-xl bg-black text-white dark:bg-white dark:text-black hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 shrink-0"
                      title="Save Title"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      id="btn-cancel-edit-lobby-title"
                      type="button"
                      onClick={() => {
                        setTitleInput(meeting?.title || 'Live Meeting');
                        setIsEditingTitle(false);
                      }}
                      className="p-2 rounded-xl bg-black/10 dark:bg-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white transition-colors cursor-pointer shrink-0"
                      title="Cancel"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-black dark:text-white truncate">
                      {meeting?.title || 'Live Meeting'}
                    </h1>
                    {isHost && (
                      <button
                        id="btn-edit-lobby-title"
                        type="button"
                        onClick={() => {
                          setTitleInput(meeting?.title || 'Live Meeting');
                          setIsEditingTitle(true);
                        }}
                        className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white transition-all cursor-pointer shrink-0"
                        title="Set/Edit Title"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 mt-1">
                  <div className="flex items-center gap-2 text-xs font-mono text-black/50 dark:text-white/50">
                    <span>{meeting?.formattedCode || meeting?.code || id}</span>
                    {!isWaiting && !isDenied && meeting && meeting.participants && meeting.participants.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans inline-flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          {meeting.participants.length} in room
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    id="btn-copy-prejoin-invite-link"
                    onClick={copyInviteLink}
                    className="flex items-center gap-1 text-xs font-medium text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                    title="Copy meeting link"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {guestError && (
                <div className="mb-3 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-300 text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{guestError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGuestError(null)}
                    className="p-1 rounded hover:bg-red-500/20 text-red-600 dark:text-red-300 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Waiting Room Active State */}
              {isWaiting && (
                <div className="p-4 rounded-2xl bg-black/[0.03] dark:bg-[#16161b] border border-black/10 dark:border-white/10 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center shrink-0">
                      <span className="w-3 h-3 rounded-full bg-amber-500 animate-ping" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-black dark:text-white">Waiting for host</h3>
                      <p className="text-xs text-black/55 dark:text-white/50">Host has been notified to let you in.</p>
                    </div>
                  </div>

                  <button
                    id="btn-cancel-waiting"
                    type="button"
                    onClick={handleCancelWaiting}
                    className="w-full py-2.5 rounded-xl border border-black/15 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white font-medium text-xs transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* Denied State */}
              {isDenied && (
                <div className="p-4 rounded-2xl bg-black/[0.03] dark:bg-[#16161b] border border-black/10 dark:border-white/10 space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 dark:text-red-400 flex items-center justify-center shrink-0">
                      <X className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-black dark:text-white">Unable to Join</h3>
                      <p className="text-xs text-black/55 dark:text-white/50">Host declined entry request.</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className="w-full py-2.5 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Return to Home
                  </button>
                </div>
              )}

              {/* Name & Device Selection Stack */}
              {!isWaiting && !isDenied && (
                <div className="space-y-2.5">
                  <input
                    id="input-prejoin-name"
                    type="text"
                    aria-label="Display Name"
                    value={userName}
                    onChange={(e) => {
                      setUserName(e.target.value);
                      if (guestError) setGuestError(null);
                    }}
                    placeholder="Enter your name"
                    className="w-full h-11 bg-black/[0.04] dark:bg-[#16161b] border border-black/10 dark:border-white/[0.10] rounded-xl px-3.5 text-black dark:text-white text-sm placeholder:text-black/40 dark:placeholder:text-white/40 focus:outline-none focus:border-black/30 dark:focus:border-white/30 transition-colors"
                  />

                  <div className="relative">
                    <select
                      aria-label="Choose audio device"
                      value={selectedAudioDeviceId}
                      onChange={(e) => {
                        setSelectedAudioDeviceId(e.target.value);
                        saveAppSettings({ audioDeviceId: e.target.value });
                      }}
                      className="w-full h-11 appearance-none bg-black/[0.04] dark:bg-[#16161b] border border-black/10 dark:border-white/[0.10] rounded-xl pl-3.5 pr-9 text-black dark:text-white text-sm focus:outline-none focus:border-black/30 dark:focus:border-white/30 transition-colors cursor-pointer truncate"
                    >
                      {audioInputDevices.length > 0 ? (
                        audioInputDevices.map((d, index) => (
                          <option key={`pj_quick_audio_${d.deviceId || 'dev'}_${index}`} value={d.deviceId} className="bg-white dark:bg-[#18181b] text-black dark:text-white">
                            {d.label || `Microphone ${index + 1}`}
                          </option>
                        ))
                      ) : (
                        <option value="" className="bg-white dark:bg-[#18181b] text-black dark:text-white">Choose audio device</option>
                      )}
                    </select>
                    <ChevronDown className="w-4 h-4 text-black/45 dark:text-white/50 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>

                  <div className="relative">
                    <select
                      aria-label="Choose video device"
                      value={selectedVideoDeviceId}
                      onChange={(e) => {
                        setSelectedVideoDeviceId(e.target.value);
                        saveAppSettings({ videoDeviceId: e.target.value });
                      }}
                      className="w-full h-11 appearance-none bg-black/[0.04] dark:bg-[#16161b] border border-black/10 dark:border-white/[0.10] rounded-xl pl-3.5 pr-9 text-black dark:text-white text-sm focus:outline-none focus:border-black/30 dark:focus:border-white/30 transition-colors cursor-pointer truncate"
                    >
                      {videoInputDevices.length > 0 ? (
                        videoInputDevices.map((d, index) => (
                          <option key={`pj_quick_video_${d.deviceId || 'dev'}_${index}`} value={d.deviceId} className="bg-white dark:bg-[#18181b] text-black dark:text-white">
                            {d.label || `Camera ${index + 1}`}
                          </option>
                        ))
                      ) : (
                        <option value="" className="bg-white dark:bg-[#18181b] text-black dark:text-white">Choose video device</option>
                      )}
                    </select>
                    <ChevronDown className="w-4 h-4 text-black/45 dark:text-white/50 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <select
                        aria-label="Choose speaker output"
                        value={selectedAudioOutputDeviceId}
                        onChange={(e) => handleSpeakerChange(e.target.value)}
                        className="w-full h-11 appearance-none bg-black/[0.04] dark:bg-[#16161b] border border-black/10 dark:border-white/[0.10] rounded-xl pl-3.5 pr-9 text-black dark:text-white text-sm focus:outline-none focus:border-black/30 dark:focus:border-white/30 transition-colors cursor-pointer truncate"
                      >
                        {audioOutputDevices.length > 0 ? (
                          audioOutputDevices.map((d, index) => (
                            <option key={`pj_quick_speaker_${d.deviceId || 'dev'}_${index}`} value={d.deviceId} className="bg-white dark:bg-[#18181b] text-black dark:text-white">
                              {d.label || `Speaker ${index + 1}`}
                            </option>
                          ))
                        ) : (
                          <option value="" className="bg-white dark:bg-[#18181b] text-black dark:text-white">Default Speaker</option>
                        )}
                      </select>
                      <ChevronDown className="w-4 h-4 text-black/45 dark:text-white/50 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                    <button
                      type="button"
                      id="btn-prejoin-test-speaker"
                      onClick={playSpeakerTestChime}
                      disabled={isTestingSpeaker}
                      title="Play 2-second speaker test chime"
                      className={`h-11 px-3.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 shrink-0 transition-all cursor-pointer touch-manipulation ${
                        isTestingSpeaker
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                          : 'bg-black/[0.04] dark:bg-[#16161b] hover:bg-black/[0.08] dark:hover:bg-white/[0.08] border-black/10 dark:border-white/[0.10] text-black/80 dark:text-white/80'
                      }`}
                    >
                      <Volume2 className={`w-3.5 h-3.5 ${isTestingSpeaker ? 'animate-pulse text-emerald-500' : ''}`} />
                      <span>{isTestingSpeaker ? 'Playing...' : 'Test'}</span>
                    </button>
                  </div>

                  {/* Inline Waiting Room Row */}
                  <div className="flex items-center justify-between pt-1.5 pb-0.5">
                    <span className="text-sm font-medium text-black dark:text-white">Waiting Room</span>
                    <button
                      type="button"
                      id="toggle-waiting-room-inline"
                      disabled={!isHost}
                      onClick={() => handleToggleWaitingRoom(!isWaitingRoomEnabled)}
                      title={isHost ? 'Require host approval to join' : (isWaitingRoomEnabled ? 'Waiting room enabled by host' : 'Waiting room disabled')}
                      className={`w-11 h-6 rounded-full transition-colors p-1 flex items-center ${isHost ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'} ${
                        isWaitingRoomEnabled
                          ? 'bg-emerald-500 justify-end'
                          : 'bg-black/15 dark:bg-white/20 justify-start'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Primary Join Action */}
            {!isWaiting && !isDenied && (
              <div className="space-y-3 pt-1">
                <motion.button
                  id="btn-join-meeting-call"
                  disabled={isJoining}
                  whileHover={{ scale: 1.015 }}
                  whileTap={{ scale: 0.985 }}
                  onClick={async () => {
                    setGuestError(null);
                    const cleanName = userName.trim() || currentUser?.name || 'Guest';
                    if (!currentUser || !getStoredToken()) {
                      try {
                        const authRes = await api.guestAuth(cleanName);
                        setCurrentUser(authRes.user);
                      } catch (err: any) {
                        setGuestError(err?.message || 'Failed to authenticate guest');
                        return;
                      }
                    }
                    executeJoin(false, cleanName);
                  }}
                  className="w-full h-12 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-sm sm:text-base shadow-sm hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <span>{isJoining ? 'Connecting...' : 'Join Meeting'}</span>
                </motion.button>

                {!currentUser && (
                  <div className="pt-1 space-y-2.5">
                    <GoogleSignInButton onStart={() => setGuestError(null)} onSuccess={handleGoogleSuccess} onError={setGuestError} />
                    <XaccountSignInButton onStart={() => setGuestError(null)} onSuccess={handleGoogleSuccess} onError={setGuestError} />
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>
      </main>

      {/* Lobby Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              onClick={() => setShowSettings(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="relative w-full max-w-md bg-white dark:bg-[#141414] text-black dark:text-white border border-black/10 dark:border-white/10 rounded-[28px] p-6 shadow-2xl z-10 font-sans"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <Sliders className="w-5 h-5 text-black/80 dark:text-white/80" />
                  <span>Lobby & Room Settings</span>
                </h3>
                <button
                  onClick={() => setShowSettings(false)}
                  className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Tabs */}
              <div className="flex bg-black/5 dark:bg-black/40 p-1 rounded-2xl border border-black/10 dark:border-white/10 mb-5">
                <button
                  type="button"
                  id="tab-lobby-devices"
                  onClick={() => setSettingsTab('devices')}
                  className={`flex-1 py-2 text-xs font-semibold rounded-xl transition-all cursor-pointer ${
                    settingsTab === 'devices'
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-md'
                      : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                  }`}
                >
                  Audio & Video
                </button>
                <button
                  type="button"
                  id="tab-lobby-room"
                  onClick={() => setSettingsTab('room')}
                  className={`flex-1 py-2 text-xs font-semibold rounded-xl transition-all cursor-pointer ${
                    settingsTab === 'room'
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-md'
                      : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                  }`}
                >
                  Meeting Title & Access
                </button>
              </div>

              {settingsTab === 'devices' ? (
                <div className="space-y-4 text-sm">
                  <div className="flex items-center justify-between pb-1 border-b border-black/10 dark:border-white/10">
                    <span className="text-xs text-black/60 dark:text-white/60 font-medium uppercase tracking-wider">Hardware Connections</span>
                    <button
                      onClick={() => {
                        enumeratePhysicalDevices();
                        startPhysicalMedia();
                      }}
                      className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white transition-colors text-xs flex items-center gap-1 cursor-pointer"
                      title="Rescan Devices"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Rescan</span>
                    </button>
                  </div>

                  {/* Microphone Selection */}
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-black/55 dark:text-white/50 mb-1">Microphone</label>
                    <select
                      value={selectedAudioDeviceId}
                      onChange={(e) => {
                        setSelectedAudioDeviceId(e.target.value);
                        saveAppSettings({ audioDeviceId: e.target.value });
                      }}
                      className="w-full bg-neutral-100 dark:bg-black/40 border border-black/15 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                    >
                      {audioInputDevices.length > 0 ? (
                        audioInputDevices.map((d, index) => (
                          <option key={`pj_audio_${d.deviceId || 'dev'}_${index}`} value={d.deviceId} className="bg-white dark:bg-[#18181b] text-black dark:text-white">
                            {d.label || `Microphone ${index + 1}`}
                          </option>
                        ))
                      ) : (
                        <option value="" className="bg-white dark:bg-[#18181b] text-black dark:text-white">No microphone detected</option>
                      )}
                    </select>
                  </div>

                  {/* Camera Selection */}
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-black/55 dark:text-white/50 mb-1">Camera</label>
                    <select
                      value={selectedVideoDeviceId}
                      onChange={(e) => {
                        setSelectedVideoDeviceId(e.target.value);
                        saveAppSettings({ videoDeviceId: e.target.value });
                      }}
                      className="w-full bg-neutral-100 dark:bg-black/40 border border-black/15 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                    >
                      {videoInputDevices.length > 0 ? (
                        videoInputDevices.map((d, index) => (
                          <option key={`pj_video_${d.deviceId || 'dev'}_${index}`} value={d.deviceId} className="bg-white dark:bg-[#18181b] text-black dark:text-white">
                            {d.label || `Camera ${index + 1}`}
                          </option>
                        ))
                      ) : (
                        <option value="" className="bg-white dark:bg-[#18181b] text-black dark:text-white">No camera detected</option>
                      )}
                    </select>
                  </div>

                  {/* Audio Output (Speakers / Headphones) */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs uppercase tracking-wider text-black/55 dark:text-white/50">Speaker</label>
                      <button
                        type="button"
                        onClick={playSpeakerTestChime}
                        disabled={isTestingSpeaker}
                        className="text-[11px] font-medium text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <Volume2 className="w-3 h-3" />
                        <span>{isTestingSpeaker ? 'Playing chime...' : 'Test Chime'}</span>
                      </button>
                    </div>
                    <select
                      value={selectedAudioOutputDeviceId}
                      onChange={(e) => handleSpeakerChange(e.target.value)}
                      className="w-full bg-neutral-100 dark:bg-black/40 border border-black/15 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs focus:outline-none focus:border-black/30 dark:focus:border-white/30"
                    >
                      {audioOutputDevices.length > 0 ? (
                        audioOutputDevices.map((d, index) => (
                          <option key={`pj_speaker_${d.deviceId || 'dev'}_${index}`} value={d.deviceId} className="bg-white dark:bg-[#18181b] text-black dark:text-white">
                            {d.label || `Speaker ${index + 1}`}
                          </option>
                        ))
                      ) : (
                        <option value="" className="bg-white dark:bg-[#18181b] text-black dark:text-white">Default Output</option>
                      )}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 text-sm">
                  {/* Meeting Title Input */}
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-black/55 dark:text-white/50 mb-1 font-medium">
                      Meeting Title
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled={!isHost}
                        value={titleInput}
                        onChange={(e) => setTitleInput(e.target.value)}
                        placeholder="e.g. Design Sync, Weekly Standup"
                        className="flex-1 bg-neutral-100 dark:bg-black/40 border border-black/15 dark:border-white/10 rounded-xl px-3 py-2 text-black dark:text-white text-xs focus:outline-none focus:border-black/30 dark:focus:border-white/30 disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveTitle()}
                        disabled={!isHost || isSavingTitle || !titleInput.trim()}
                        className="px-3 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs hover:opacity-90 disabled:opacity-50 transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                      >
                        {isSavingTitle ? 'Saving...' : 'Save'}
                      </button>
                    </div>
                  </div>

                  {/* Waiting Room Toggle */}
                  <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-black/40 border border-black/10 dark:border-white/10 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                        <span>Require Host Approval (Waiting Room)</span>
                      </div>
                      <p className="text-[11px] text-black/55 dark:text-white/50 mt-0.5">Guests must ask to join before entering call</p>
                    </div>
                    <button
                      type="button"
                      id="toggle-waiting-room"
                      disabled={!isHost}
                      onClick={() => handleToggleWaitingRoom(!isWaitingRoomEnabled)}
                      className={`w-11 h-6 rounded-full transition-colors p-1 flex items-center disabled:opacity-50 ${isHost ? 'cursor-pointer' : 'cursor-not-allowed'} ${
                        isWaitingRoomEnabled ? 'bg-green-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                    </button>
                  </div>

                  {/* Room Password Setup */}
                  <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-black/40 border border-black/10 dark:border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                          <span>Room Password</span>
                        </div>
                        <p className="text-[11px] text-black/55 dark:text-white/50 mt-0.5">
                          {isHost
                            ? 'Require password to enter this room'
                            : (isPasscodeEnabled ? 'Password required to join' : 'No password set')}
                        </p>
                      </div>
                      {isHost && (
                        <button
                          type="button"
                          id="toggle-room-password"
                          onClick={() => {
                            if (isPasscodeEnabled) {
                              handleSavePasscode('');
                            } else {
                              setIsPasscodeEnabled(true);
                            }
                          }}
                          className={`w-11 h-6 rounded-full transition-colors p-1 flex items-center cursor-pointer ${
                            isPasscodeEnabled ? 'bg-green-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                          }`}
                        >
                          <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                        </button>
                      )}
                    </div>

                    {isHost && isPasscodeEnabled && (
                      <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2">
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={passcodeInput}
                            onChange={(e) => setPasscodeInput(e.target.value)}
                            placeholder="Set password (e.g. 123456)"
                            className="flex-1 bg-white dark:bg-black/60 border border-black/15 dark:border-white/10 rounded-xl px-3 py-1.5 text-black dark:text-white text-xs focus:outline-none focus:border-black/30 dark:focus:border-white/30 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => handleSavePasscode()}
                            disabled={isSavingPasscode || !passcodeInput.trim()}
                            className="px-3 py-1.5 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs hover:opacity-90 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                          >
                            {isSavingPasscode ? 'Saving...' : 'Save'}
                          </button>
                        </div>
                        {meeting?.hasPasscode && (
                          <div className="text-[10px] text-green-600 dark:text-green-400 flex items-center gap-1 font-mono">
                            <Check className="w-3 h-3" />
                            <span>A meeting password is configured</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {!isHost && (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400/80 italic px-1">
                      * Only the meeting host can modify title, waiting room, or password settings.
                    </div>
                  )}

                  {/* Audio/Video Defaults */}
                  <div className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-black/40 border border-black/10 dark:border-white/10 space-y-3">
                    <div className="text-xs font-semibold text-black dark:text-white">Join Defaults</div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-black/70 dark:text-white/70">Join with Microphone On</span>
                      <button
                        type="button"
                        onClick={() => setIsMicOn(!isMicOn)}
                        className={`w-10 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer ${
                          isMicOn ? 'bg-green-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-black/70 dark:text-white/70">Join with Camera On</span>
                      <button
                        type="button"
                        onClick={() => setIsVideoOn(!isVideoOn)}
                        className={`w-10 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer ${
                          isVideoOn ? 'bg-green-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-6 flex justify-end">
                <button
                  onClick={() => setShowSettings(false)}
                  className="px-5 py-2.5 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs cursor-pointer hover:opacity-90 transition-colors"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
