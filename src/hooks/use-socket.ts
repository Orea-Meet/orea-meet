import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { MeetingWSClient } from '../lib/ws';
import { getStoredUser } from '../lib/api';
import { clearCallSessionState } from '../utils/session';
import { MeetingSettings, ChatMessage, AgendaItem, DecisionItem, ActionItem, PollItem, QAItem, Participant } from '../types';

function isSameParticipantId(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

export function useMeetingSocket({
  id,
  myParticipantId,
  isJoined = false,
  isMembershipConfirmed = true,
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
  onSignalReceived,
  onPeerReady,
  onSfuTracksUpdated,
  setCurrentUserName,
  spawnReaction,
  onUnreadChatMessage,
  wsClientRef
}: any) {
  const navigate = useNavigate();

  const currentUserNameRef = useRef(currentUserName);
  const myParticipantIdRef = useRef(myParticipantId);
  const setMeetingRef = useRef(setMeeting);
  const setIsMicOnRef = useRef(setIsMicOn);
  const setIsVideoOnRef = useRef(setIsVideoOn);
  const setIsHandRaisedRef = useRef(setIsHandRaised);
  const showToastRef = useRef(showToast);
  const setIsSpeakingLocallyRef = useRef(setIsSpeakingLocally);
  const setAudioLevelRef = useRef(setAudioLevel);
  const replaceAudioTrackRef = useRef(replaceAudioTrack);
  const replaceVideoTrackRef = useRef(replaceVideoTrack);
  const isScreenSharingRef = useRef(Boolean(isScreenSharing));
  const onSignalReceivedRef = useRef(onSignalReceived);
  const onPeerReadyRef = useRef(onPeerReady);
  const onSfuTracksUpdatedRef = useRef(onSfuTracksUpdated);
  const setCurrentUserNameRef = useRef(setCurrentUserName);
  const spawnReactionRef = useRef(spawnReaction);
  const onUnreadChatMessageRef = useRef(onUnreadChatMessage);
  const seenMessageKeysRef = useRef<Set<string>>(new Set());
  const shownPollToastIdsRef = useRef<Set<string>>(new Set());
  const shownFileToastIdsRef = useRef<Set<string>>(new Set());
  const kickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  currentUserNameRef.current = currentUserName;
  myParticipantIdRef.current = myParticipantId;
  setMeetingRef.current = setMeeting;
  setIsMicOnRef.current = setIsMicOn;
  setIsVideoOnRef.current = setIsVideoOn;
  setIsHandRaisedRef.current = setIsHandRaised;
  showToastRef.current = showToast;
  setIsSpeakingLocallyRef.current = setIsSpeakingLocally;
  setAudioLevelRef.current = setAudioLevel;
  replaceAudioTrackRef.current = replaceAudioTrack;
  replaceVideoTrackRef.current = replaceVideoTrack;
  isScreenSharingRef.current = Boolean(isScreenSharing);
  onSignalReceivedRef.current = onSignalReceived;
  onPeerReadyRef.current = onPeerReady;
  onSfuTracksUpdatedRef.current = onSfuTracksUpdated;
  setCurrentUserNameRef.current = setCurrentUserName;
  spawnReactionRef.current = spawnReaction;
  onUnreadChatMessageRef.current = onUnreadChatMessage;

  useEffect(() => {
    if (!id || !isJoined || !isMembershipConfirmed) return;

    seenMessageKeysRef.current.clear();
    shownPollToastIdsRef.current.clear();
    shownFileToastIdsRef.current.clear();

    const ws = new MeetingWSClient(id);
    wsClientRef.current = ws;

    ws.on('open', () => {
      onPeerReadyRef.current?.();
    });

    ws.on('peer_ready', (payload) => {
      if (payload?.peerId) {
        onPeerReadyRef.current?.(payload.peerId);
      }
    });

    ws.on('sfu_tracks_updated', (payload) => {
      onSfuTracksUpdatedRef.current?.(payload);
    });

    ws.on('signal', (payload) => {
      const pid = myParticipantIdRef.current;
      const storedUid = getStoredUser()?.id;
      const to = payload.to;
      if (to && !isSameParticipantId(to, pid) && !isSameParticipantId(to, storedUid)) return;
      onSignalReceivedRef.current?.(payload.from, payload.signal);
    });

    ws.on('new_message', (msg: ChatMessage) => {
      const key = msg.id || `${msg.senderName}_${msg.timestamp}_${msg.text}`;
      const isFresh = !seenMessageKeysRef.current.has(key);
      if (isFresh) {
        seenMessageKeysRef.current.add(key);
        if (seenMessageKeysRef.current.size > 1000) {
          const oldest = seenMessageKeysRef.current.values().next().value;
          if (oldest) seenMessageKeysRef.current.delete(oldest);
        }
      }

      setMeetingRef.current?.((prev: any) => {
        if (!prev) return prev;
        const seen = new Set(prev.messages?.map((m: any) => m.id || `${m.senderName}_${m.timestamp}_${m.text}`));
        if (seen.has(key)) return prev;
        return { ...prev, messages: [...(prev.messages || []), msg] };
      });

      const pid = myParticipantIdRef.current;
      const storedUid = getStoredUser()?.id;
      const isMine = isSameParticipantId(msg.senderId, pid) || isSameParticipantId(msg.senderId, storedUid) || msg.senderName === currentUserNameRef.current;
      if (isFresh && !isMine && !msg.isAnnouncement) {
        onUnreadChatMessageRef.current?.();
      }
    });

    ws.on('agenda_updated', (agenda: AgendaItem[]) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, agenda } : prev);
    });

    ws.on('decisions_updated', (decisions: DecisionItem[]) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, decisions } : prev);
    });

    ws.on('actions_updated', (actions: ActionItem[]) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, actions } : prev);
    });

    ws.on('polls_updated', (polls: PollItem[]) => {
      let toastText: string | null = null;
      setMeetingRef.current?.((prev: any) => {
        if (!prev) return prev;
        if (polls && polls.length > (prev.polls?.length || 0)) {
          const newest = polls[0];
          const pollKey = newest?.id || newest?.question;
          if (newest?.question && newest.createdBy !== currentUserNameRef.current && pollKey && !shownPollToastIdsRef.current.has(pollKey)) {
            shownPollToastIdsRef.current.add(pollKey);
            toastText = `New poll: "${newest.question}"`;
          }
        }
        return { ...prev, polls };
      });
      if (toastText) {
        queueMicrotask(() => showToastRef.current?.(toastText));
      }
    });

    ws.on('notes_updated', (data: { notes: string }) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, notes: data.notes } : prev);
    });

    ws.on('files_updated', (files: any[]) => {
      let toastText: string | null = null;
      setMeetingRef.current?.((prev: any) => {
        if (!prev) return prev;
        if (files && files.length > (prev.files?.length || 0)) {
          const newest = files[0];
          const fileKey = newest?.id || newest?.name;
          if (newest?.name && newest.sender !== currentUserNameRef.current && newest.sender !== 'You' && fileKey && !shownFileToastIdsRef.current.has(fileKey)) {
            shownFileToastIdsRef.current.add(fileKey);
            toastText = `New file shared: "${newest.name}"`;
          }
        }
        return { ...prev, files };
      });
      if (toastText) {
        queueMicrotask(() => showToastRef.current?.(toastText));
      }
    });

    ws.on('qa_updated', (qa: QAItem[]) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, qa } : prev);
    });

    ws.on('reaction', (data) => {
      if (!data?.emoji) return;
      const pid = myParticipantIdRef.current;
      const storedUid = getStoredUser()?.id;
      const sid = data.senderId;
      const isFromMe = Boolean(
        sid && (
          (pid && (sid === pid || sid.startsWith(`${pid}_`) || pid.startsWith(`${sid}_`))) ||
          (storedUid && (sid === storedUid || sid.startsWith(`${storedUid}_`) || storedUid.startsWith(`${sid}_`)))
        )
      );
      if (!isFromMe) {
        spawnReactionRef.current?.(data.emoji);
      }
    });

    ws.on('meeting_updated', (updatedMeeting: any) => {
      if (updatedMeeting) {
        setMeetingRef.current?.((prev: any) => prev ? { ...prev, ...updatedMeeting } : updatedMeeting);
      }
    });

    ws.on('participants_updated', (participants: Participant[]) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, participants } : prev);
      const pid = myParticipantIdRef.current;
      const storedUid = getStoredUser()?.id;
      const me = participants.find(p => isSameParticipantId(p.id, pid) || isSameParticipantId(p.id, storedUid));
      if (me?.name && me.name !== currentUserNameRef.current) {
        setCurrentUserNameRef.current?.(me.name);
      }
    });

    ws.on('waiting_room_updated', (waitingParticipants) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, waitingParticipants } : prev);
    });

    ws.on('settings_updated', (updatedSettings: MeetingSettings) => {
      setMeetingRef.current?.((prev: any) => prev ? { ...prev, settings: updatedSettings } : prev);
      showToastRef.current?.('Meeting settings updated');
    });

    const releaseLocalVideo = () => {
      setIsVideoOnRef.current?.(false);
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t: any) => {
          t.enabled = false;
          try { t.stop(); } catch {}
          try { localStreamRef.current?.removeTrack(t); } catch {}
        });
      }
      if (!isScreenSharingRef.current) {
        replaceVideoTrackRef.current?.(null);
      }
    };

    ws.on('host_action', (payload) => {
      const pid = myParticipantIdRef.current;
      const storedUid = getStoredUser()?.id;
      const targetRef = payload.targetId || payload.participantId;
      const targetsMe = isSameParticipantId(targetRef, pid) || isSameParticipantId(targetRef, storedUid);

      if (payload.action === 'mute_all') {
        setIsMicOnRef.current?.(false);
        if (localStreamRef.current) {
          localStreamRef.current.getAudioTracks().forEach((t: any) => { t.enabled = false; });
        }
        setIsSpeakingLocallyRef.current?.(false);
        setAudioLevelRef.current?.(0);
        showToastRef.current?.('The host has muted all participants');
      } else if (payload.action === 'turn_off_cameras') {
        releaseLocalVideo();
        showToastRef.current?.('The host turned off participant cameras');
      } else if (payload.action === 'mute_participant' && targetsMe) {
        setIsMicOnRef.current?.(false);
        if (localStreamRef.current) {
          localStreamRef.current.getAudioTracks().forEach((t: any) => { t.enabled = false; });
        }
        setIsSpeakingLocallyRef.current?.(false);
        setAudioLevelRef.current?.(0);
        showToastRef.current?.('The host muted your microphone');
      } else if (payload.action === 'stop_video_participant' && targetsMe) {
        releaseLocalVideo();
        showToastRef.current?.('The host turned off your camera');
      } else if (payload.action === 'lock_meeting') {
        showToastRef.current?.(payload.locked ? 'Meeting has been locked by the host' : 'Meeting unlocked by the host');
      } else if (payload.action === 'participant_kicked' && targetsMe) {
        clearCallSessionState(id);
        showToastRef.current?.('You have been removed from the meeting by the host');
        if (kickTimerRef.current) clearTimeout(kickTimerRef.current);
        kickTimerRef.current = setTimeout(() => navigate('/'), 600);
      } else if (payload.action === 'host_transferred') {
        showToastRef.current?.(`${payload.targetName || 'Participant'} is now the host`);
      } else if (payload.action === 'role_assigned') {
        showToastRef.current?.(`Role assigned: ${payload.role}`);
      } else if (payload.action === 'lower_hand' && targetsMe) {
        setIsHandRaisedRef.current?.(false);
        showToastRef.current?.('The host lowered your hand');
      } else if (payload.action === 'lower_all_hands') {
        setIsHandRaisedRef.current?.(false);
        showToastRef.current?.('The host lowered all raised hands');
      }
    });

    ws.on('broadcast', (data) => {
      if (!data) return;
      if (data.action === 'reaction') {
        const emoji = data.payload?.emoji || data.emoji || '👍';
        spawnReactionRef.current?.(emoji);
      } else if (data.action === 'mute_all') {
        setIsMicOnRef.current?.(false);
        if (localStreamRef.current) {
          localStreamRef.current.getAudioTracks().forEach((t: any) => {
            t.stop();
            localStreamRef.current?.removeTrack(t);
          });
        }
        setIsSpeakingLocallyRef.current?.(false);
        setAudioLevelRef.current?.(0);
        replaceAudioTrackRef.current?.(null);
        showToastRef.current?.('The host has muted all participants');
      }
    });

    ws.on('meeting_ended', (data?: { meetingId?: string; reason?: string }) => {
      clearCallSessionState(id);
      if (data?.reason === 'deleted' || !id) {
        navigate('/', { replace: true });
      } else {
        navigate(`/meet/${id}/recap`, { replace: true });
      }
    });

    return () => {
      if (kickTimerRef.current) {
        clearTimeout(kickTimerRef.current);
        kickTimerRef.current = null;
      }
      ws.destroy();
      wsClientRef.current = null;
    };
  }, [id, myParticipantId, isJoined, isMembershipConfirmed, navigate, wsClientRef, localStreamRef]);
}
