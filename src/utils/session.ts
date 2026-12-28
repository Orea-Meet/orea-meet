export interface CallJoinState {
  joined: boolean;
  name?: string;
  userId?: string;
  mic?: boolean;
  video?: boolean;
  present?: boolean;
  audioId?: string;
  videoId?: string;
  savedAt?: number;
}

const CALL_SESSION_PREFIX = 'orea_call_session_';
const PENDING_PW_PREFIX = 'orea_pending_pw_';

export function saveCallSessionState(meetingId: string, state: CallJoinState): void {
  if (!meetingId) return;
  try {
    sessionStorage.setItem(`${CALL_SESSION_PREFIX}${meetingId}`, JSON.stringify(state));
  } catch {}
}

export function getCallSessionState(meetingId?: string | null): CallJoinState | null {
  if (!meetingId) return null;
  try {
    const raw = sessionStorage.getItem(`${CALL_SESSION_PREFIX}${meetingId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CallJoinState;
    return parsed && parsed.joined ? parsed : null;
  } catch {
    return null;
  }
}

export function clearCallSessionState(meetingId?: string | null): void {
  if (!meetingId) return;
  try {
    sessionStorage.removeItem(`${CALL_SESSION_PREFIX}${meetingId}`);
  } catch {}
}

export function setPendingMeetingPassword(meetingId: string, password: string): void {
  if (!meetingId || !password) return;
  try {
    sessionStorage.setItem(`${PENDING_PW_PREFIX}${meetingId}`, password);
  } catch {}
}

export function getPendingMeetingPassword(meetingId?: string | null): string {
  if (!meetingId) return '';
  try {
    return sessionStorage.getItem(`${PENDING_PW_PREFIX}${meetingId}`) || '';
  } catch {
    return '';
  }
}

export function clearPendingMeetingPassword(meetingId?: string | null): void {
  if (!meetingId) return;
  try {
    sessionStorage.removeItem(`${PENDING_PW_PREFIX}${meetingId}`);
  } catch {}
}
