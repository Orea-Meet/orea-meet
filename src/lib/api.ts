import {
  Meeting,
  MeetingSettings,
  UserProfile,
  ChatMessage,
  AgendaItem,
  DecisionItem,
  ActionItem,
  PollItem,
  QAItem,
  AuthResponse,
  IdeaItem,
  IdeaCategory,
  ChangelogEntry,
  UserSessionInfo
} from '../types';

const BASE_URL = '/api';
const TOKEN_KEY = 'orea_auth_token';
const USER_KEY = 'orea_auth_user';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setStoredAuth(token: string, user: UserProfile): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage issues
  }
}

export function getStoredUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearStoredAuth(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // Ignore storage issues
  }
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const authHeaders: Record<string, string> = {};
  if (token) {
    authHeaders['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${url}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...(options?.headers || {})
    }
  });

  if (!res.ok) {
    let errorMessage = '';
    try {
      const errJson = await res.json();
      errorMessage = errJson.error || errJson.message || '';
    } catch {
      errorMessage = await res.text().catch(() => '');
    }
    const err = new Error(errorMessage || `Request failed with status ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export const api = {
  // Authentication (Google OAuth, Xaccount OAuth & Guest Identity)
  async googleAuth(payload: { credential?: string; access_token?: string }): Promise<AuthResponse> {
    const res = await fetchJson<AuthResponse>('/auth/google', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    setStoredAuth(res.token, res.user);
    if (res.user.name) {
      localStorage.setItem('orea_user_name', res.user.name);
    }
    return res;
  },

  async xaccountGetAuthUrl(): Promise<{ url: string; claimSecret?: string }> {
    return fetchJson<{ url: string; claimSecret?: string }>('/auth/xaccount/url', {
      method: 'GET',
      credentials: 'include'
    });
  },

  async xaccountGetStatus(claimSecret?: string): Promise<{ connected: boolean; error?: string }> {
    return fetchJson<{ connected: boolean; error?: string }>('/auth/xaccount/status', {
      method: 'GET',
      credentials: 'include',
      headers: claimSecret ? { 'X-OAuth-Claim': claimSecret } : {}
    });
  },

  async xaccountComplete(claimSecret?: string): Promise<AuthResponse> {
    const res = await fetchJson<AuthResponse>('/auth/xaccount/complete', {
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify(claimSecret ? { claimSecret } : {})
    });
    setStoredAuth(res.token, res.user);
    if (res.user.name) {
      localStorage.setItem('orea_user_name', res.user.name);
    }
    return res;
  },

  async guestAuth(displayName: string): Promise<AuthResponse> {
    const res = await fetchJson<AuthResponse>('/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ username: displayName, name: displayName, display_name: displayName })
    });
    setStoredAuth(res.token, res.user);
    if (res.user.name) {
      localStorage.setItem('orea_user_name', res.user.name);
    }
    return res;
  },

  async createGuestUser(username: string): Promise<UserProfile> {
    const res = await this.guestAuth(username);
    return res.user;
  },

  async heartbeat(): Promise<{ success: boolean; timestamp?: string }> {
    try {
      return await fetchJson<{ success: boolean; timestamp?: string }>('/auth/heartbeat', {
        method: 'POST'
      });
    } catch (err: any) {
      if (err?.status === 401) clearStoredAuth();
      throw err;
    }
  },

  async getMe(): Promise<UserProfile> {
    try {
      const res = await fetchJson<{ user: UserProfile }>('/auth/me');
      if (res?.user) {
        const token = getStoredToken();
        if (token) setStoredAuth(token, res.user);
      }
      return res.user;
    } catch (err: any) {
      if (err?.status === 401) clearStoredAuth();
      throw err;
    }
  },

  async logout(): Promise<void> {
    try {
      await fetchJson('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    } finally {
      clearStoredAuth();
      localStorage.removeItem('orea_user_name');
      try {
        Object.keys(sessionStorage).forEach((k) => {
          if (k.startsWith('orea_call_session_') || k.startsWith('orea_pending_pw_')) {
            sessionStorage.removeItem(k);
          }
        });
      } catch {}
    }
  },

  async signOut(): Promise<void> {
    return this.logout();
  },

  async getUser(): Promise<UserProfile> {
    try {
      const user = await fetchJson<UserProfile>('/user');
      const token = getStoredToken();
      if (token && user) {
        setStoredAuth(token, user);
      }
      return user;
    } catch (err: any) {
      if (err?.status === 401) clearStoredAuth();
      throw err;
    }
  },

  async getUserSessions(): Promise<UserSessionInfo[]> {
    try {
      return await fetchJson<UserSessionInfo[]>('/auth/sessions');
    } catch (err: any) {
      if (err?.status === 401) clearStoredAuth();
      throw err;
    }
  },

  async revokeUserSession(sessionId: string): Promise<{ success: boolean }> {
    return fetchJson<{ success: boolean }>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE'
    });
  },

  async revokeOtherUserSessions(): Promise<{ success: boolean; revokedCount: number }> {
    return fetchJson<{ success: boolean; revokedCount: number }>('/auth/sessions', {
      method: 'DELETE'
    });
  },

  async updateUser(data: Partial<UserProfile>): Promise<UserProfile> {
    const user = await fetchJson<UserProfile>('/user', {
      method: 'PUT',
      body: JSON.stringify(data)
    });
    const token = getStoredToken();
    if (token) {
      setStoredAuth(token, user);
    }
    return user;
  },

  async deleteAccount(): Promise<{ success: boolean; deletedNewsletterSubscriptions: number }> {
    const res = await fetchJson<{ success: boolean; deletedNewsletterSubscriptions: number }>('/user', {
      method: 'DELETE'
    });
    clearStoredAuth();
    localStorage.removeItem('orea_user_name');
    localStorage.removeItem('orea_participant_id');
    try {
      Object.keys(sessionStorage).forEach((k) => {
        if (k.startsWith('orea_call_session_') || k.startsWith('orea_pending_pw_')) {
          sessionStorage.removeItem(k);
        }
      });
    } catch {}
    return res;
  },

  async getMeetings(): Promise<Meeting[]> {
    return fetchJson<Meeting[]>('/meetings');
  },

  async getMeeting(id: string): Promise<Meeting> {
    return fetchJson<Meeting>(`/meetings/${encodeURIComponent(id)}`);
  },

  async checkMeeting(id: string) {
    return fetchJson<{ exists: boolean; ended?: boolean; requiresPassword?: boolean; title?: string; code?: string; error?: string }>(`/meetings/${encodeURIComponent(id)}/check`);
  },

  async verifyMeetingPassword(id: string, password: string) {
    return fetchJson<{ valid: boolean; error?: string }>(`/meetings/${encodeURIComponent(id)}/verify-password`, {
      method: 'POST',
      body: JSON.stringify({ password })
    });
  },

  async createMeeting(payload: {
    title: string;
    access?: 'anyone_link' | 'approved' | 'invite';
    passcode?: string;
  }): Promise<Meeting> {
    return fetchJson<Meeting>('/meetings', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async updateMeeting(id: string, updates: { title?: string; access?: 'anyone_link' | 'approved' | 'invite'; passcode?: string; password?: string }): Promise<Meeting> {
    return fetchJson<Meeting>(`/meetings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    });
  },

  async joinMeeting(id: string, payload: { name?: string; participantId?: string; isMicOn?: boolean; isVideoOn?: boolean; password?: string }) {
    return fetchJson<{ success: boolean; waiting?: boolean; status?: string; requestId?: string; participantId?: string; meeting?: Meeting }>(`/meetings/${encodeURIComponent(id)}/join`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async requestWaitingRoom(id: string, payload: { name: string; participantId?: string; requestId?: string; isMicOn?: boolean; isVideoOn?: boolean }) {
    return fetchJson<{ success: boolean; status: string; requestId: string; waitingParticipants?: any[] }>(`/meetings/${encodeURIComponent(id)}/waiting-room/request`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async checkWaitingStatus(id: string, requestId: string) {
    return fetchJson<{ status: 'waiting' | 'approved' | 'denied' | 'unknown'; requestId?: string; name?: string }>(`/meetings/${encodeURIComponent(id)}/waiting-room/status/${encodeURIComponent(requestId)}`);
  },

  async admitWaitingParticipant(id: string, payload: { requestId?: string; name?: string }) {
    return fetchJson<{ success: boolean; participant?: any; waitingParticipants?: any[] }>(`/meetings/${encodeURIComponent(id)}/waiting-room/admit`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async admitAllWaitingParticipants(id: string) {
    return fetchJson<{ success: boolean; waitingParticipants?: any[] }>(`/meetings/${encodeURIComponent(id)}/waiting-room/admit-all`, {
      method: 'POST'
    });
  },

  async denyWaitingParticipant(id: string, payload: { requestId?: string; name?: string }) {
    return fetchJson<{ success: boolean; requestId?: string }>(`/meetings/${encodeURIComponent(id)}/waiting-room/deny`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async cancelWaitingRequest(id: string, payload: { requestId?: string; name?: string }) {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}/waiting-room/cancel`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async leaveMeeting(id: string, name?: string, participantId?: string) {
    return fetchJson<{ success: boolean; ended?: boolean }>(`/meetings/${encodeURIComponent(id)}/leave`, {
      method: 'POST',
      body: JSON.stringify({ name, participantId })
    });
  },

  async endMeeting(id: string) {
    return fetchJson<{ success: boolean; message?: string }>(`/meetings/${encodeURIComponent(id)}/end`, {
      method: 'POST'
    });
  },

  async deleteMeeting(id: string) {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  },

  async updateParticipantState(id: string, payload: { name: string; participantId?: string; isMicOn?: boolean; isVideoOn?: boolean; isSpeaking?: boolean; isHandRaised?: boolean; isScreenSharing?: boolean }) {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}/participant-state`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async sendSignal(id: string, payload: { to?: string; from: string; signal: unknown }) {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}/signal`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async getIceServers() {
    return fetchJson<{
      iceServers: RTCIceServer[];
      ttlSeconds: number;
      hasTurn: boolean;
    }>('/ice-servers');
  },

  async getSfuConfig(id: string) {
    return fetchJson<{
      sfuAvailable: boolean;
      provider: 'cloudflare-calls' | 'mesh-adaptive';
      meshThreshold: number;
      tracks: Array<{ participantId: string; sessionId: string; trackName: string; kind?: string }>;
    }>(`/meetings/${encodeURIComponent(id)}/sfu/config`);
  },

  async createSfuSession(id: string) {
    return fetchJson<{
      available: boolean;
      fallback?: string;
      sessionId?: string;
    }>(`/meetings/${encodeURIComponent(id)}/sfu/session`, {
      method: 'POST'
    });
  },

  async negotiateSfuTracks(id: string, payload: { sessionId: string; tracks: any[]; sessionDescription?: RTCSessionDescriptionInit }) {
    return fetchJson<{
      requiresImmediateRenegotiation?: boolean;
      sessionDescription?: RTCSessionDescriptionInit;
      tracks?: any[];
    }>(`/meetings/${encodeURIComponent(id)}/sfu/tracks`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async renegotiateSfu(id: string, payload: { sessionId: string; sessionDescription: RTCSessionDescriptionInit }) {
    return fetchJson<{ sessionDescription?: RTCSessionDescriptionInit }>(`/meetings/${encodeURIComponent(id)}/sfu/renegotiate`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  },

  async getMessages(id: string): Promise<ChatMessage[]> {
    return fetchJson<ChatMessage[]>(`/meetings/${encodeURIComponent(id)}/messages`);
  },

  async sendMessage(id: string, text: string, senderName?: string, senderId?: string, isAnnouncement?: boolean): Promise<ChatMessage> {
    return fetchJson<ChatMessage>(`/meetings/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text, senderName, senderId, isAnnouncement })
    });
  },

  async addAgendaItem(id: string, payload: { title: string; durationMinutes?: number; presenter?: string }): Promise<AgendaItem> {
    return fetchJson<AgendaItem>(`/meetings/${encodeURIComponent(id)}/agenda`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async toggleAgendaItem(id: string, itemId: string, completed: boolean): Promise<AgendaItem> {
    return fetchJson<AgendaItem>(`/meetings/${encodeURIComponent(id)}/agenda/${encodeURIComponent(itemId)}`, {
      method: 'PUT',
      body: JSON.stringify({ completed })
    });
  },

  async addDecision(id: string, payload: { topic: string; decision: string }): Promise<DecisionItem> {
    return fetchJson<DecisionItem>(`/meetings/${encodeURIComponent(id)}/decisions`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async addAction(id: string, payload: { task: string; assignee?: string; dueDate?: string }): Promise<ActionItem> {
    return fetchJson<ActionItem>(`/meetings/${encodeURIComponent(id)}/actions`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async toggleAction(id: string, actionId: string, completed: boolean): Promise<ActionItem> {
    return fetchJson<ActionItem>(`/meetings/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}`, {
      method: 'PUT',
      body: JSON.stringify({ completed })
    });
  },

  async createPoll(id: string, payload: { question: string; options: string[] }): Promise<PollItem> {
    return fetchJson<PollItem>(`/meetings/${encodeURIComponent(id)}/polls`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async votePoll(id: string, pollId: string, optionId: string, voterId?: string): Promise<PollItem> {
    return fetchJson<PollItem>(`/meetings/${encodeURIComponent(id)}/polls/${encodeURIComponent(pollId)}/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId, voterId })
    });
  },

  async closePoll(id: string, pollId: string): Promise<PollItem> {
    return fetchJson<PollItem>(`/meetings/${encodeURIComponent(id)}/polls/${encodeURIComponent(pollId)}/close`, {
      method: 'POST'
    });
  },

  async deletePoll(id: string, pollId: string): Promise<{ success: boolean }> {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}/polls/${encodeURIComponent(pollId)}`, {
      method: 'DELETE'
    });
  },

  async postQA(id: string, question: string): Promise<QAItem> {
    return fetchJson<QAItem>(`/meetings/${encodeURIComponent(id)}/qa`, {
      method: 'POST',
      body: JSON.stringify({ question })
    });
  },

  async upvoteQA(id: string, qaId: string): Promise<QAItem> {
    return fetchJson<QAItem>(`/meetings/${encodeURIComponent(id)}/qa/${encodeURIComponent(qaId)}/upvote`, {
      method: 'POST'
    });
  },

  async answerQA(id: string, qaId: string, answer?: string): Promise<QAItem> {
    return fetchJson<QAItem>(`/meetings/${encodeURIComponent(id)}/qa/${encodeURIComponent(qaId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answer })
    });
  },

  async setParticipantRole(id: string, pId: string, role: string) {
    return fetchJson(`/meetings/${encodeURIComponent(id)}/participants/${encodeURIComponent(pId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role })
    });
  },

  async muteAllParticipants(id: string) {
    return fetchJson<{ success: boolean; meeting?: Meeting }>(`/meetings/${encodeURIComponent(id)}/mute-all`, {
      method: 'POST'
    });
  },

  async lockMeeting(id: string, locked?: boolean) {
    return fetchJson<{ success: boolean; locked?: boolean; meeting?: Meeting }>(`/meetings/${encodeURIComponent(id)}/lock`, {
      method: 'POST',
      body: JSON.stringify({ locked })
    });
  },

  async removeParticipant(id: string, pId: string, block = false) {
    return fetchJson<{ success: boolean; meeting?: Meeting }>(`/meetings/${encodeURIComponent(id)}/participants/${encodeURIComponent(pId)}/remove`, {
      method: 'POST',
      body: JSON.stringify({ block })
    });
  },

  async getMeetingSettings(id: string): Promise<MeetingSettings> {
    return fetchJson<MeetingSettings>(`/meetings/${encodeURIComponent(id)}/settings`);
  },

  async updateMeetingSettings(id: string, settings: Partial<MeetingSettings>): Promise<MeetingSettings> {
    return fetchJson<MeetingSettings>(`/meetings/${encodeURIComponent(id)}/settings`, {
      method: 'PUT',
      body: JSON.stringify(settings)
    });
  },

  async executeHostAction(id: string, payload: { action: string; targetId?: string; role?: string; value?: any }) {
    return fetchJson<{ success: boolean; meeting?: Meeting; message?: string }>(`/meetings/${encodeURIComponent(id)}/host-action`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async sendReaction(id: string, emoji: string) {
    return fetchJson(`/meetings/${encodeURIComponent(id)}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji })
    });
  },

  async getNotes(id: string): Promise<{ notes: string }> {
    return fetchJson<{ notes: string }>(`/meetings/${encodeURIComponent(id)}/notes`);
  },

  async saveNotes(id: string, notes: string): Promise<{ success: boolean; notes: string }> {
    return fetchJson<{ success: boolean; notes: string }>(`/meetings/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ notes })
    });
  },

  async getFiles(id: string): Promise<any[]> {
    return fetchJson<any[]>(`/meetings/${encodeURIComponent(id)}/files`);
  },

  async uploadFile(id: string, file: File | Blob, filename?: string): Promise<any> {
    const token = getStoredToken();
    const formData = new FormData();
    const finalName = filename || (file instanceof File ? file.name : `upload-${Date.now()}.webm`);
    formData.append('file', file, finalName);

    const res = await fetch(`${BASE_URL}/meetings/${encodeURIComponent(id)}/files`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData
    });

    if (!res.ok) {
      let errorMessage = '';
      try {
        const errJson = await res.json();
        errorMessage = errJson.error || errJson.message || '';
      } catch {
        errorMessage = await res.text().catch(() => '');
      }
      throw new Error(errorMessage || `File upload failed with status ${res.status}`);
    }
    return res.json();
  },

  async downloadFile(id: string, fileId: string, filename: string): Promise<void> {
    const token = getStoredToken();
    const res = await fetch(
      `${BASE_URL}/meetings/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}/download`,
      {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      }
    );
    if (!res.ok) {
      let errorMessage = '';
      try {
        const errJson = await res.json();
        errorMessage = errJson.error || errJson.message || '';
      } catch {
        errorMessage = await res.text().catch(() => '');
      }
      throw new Error(errorMessage || `File download failed with status ${res.status}`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename || 'download';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },

  async deleteFile(id: string, fileId: string): Promise<{ success: boolean }> {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE'
    });
  },

  async getWhiteboard(id: string): Promise<{ whiteboardData?: string; stickyNotes?: any[] }> {
    return fetchJson<{ whiteboardData?: string; stickyNotes?: any[] }>(`/meetings/${encodeURIComponent(id)}/whiteboard`);
  },

  async saveWhiteboard(id: string, payload: { whiteboardData?: string; stickyNotes?: any[] }): Promise<{ success: boolean }> {
    return fetchJson<{ success: boolean }>(`/meetings/${encodeURIComponent(id)}/whiteboard`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async getBreakouts(id: string): Promise<{ count: number; timer: number; active: boolean; rooms: any[] }> {
    return fetchJson<{ count: number; timer: number; active: boolean; rooms: any[] }>(`/meetings/${encodeURIComponent(id)}/breakouts`);
  },

  async updateBreakouts(id: string, payload: { count?: number; timer?: number; active?: boolean; rooms?: any[] }): Promise<{ success: boolean; active: boolean }> {
    return fetchJson<{ success: boolean; active: boolean }>(`/meetings/${encodeURIComponent(id)}/breakouts`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async getIdeas(): Promise<IdeaItem[]> {
    return fetchJson<IdeaItem[]>('/ideas');
  },

  async createIdea(payload: { title: string; description?: string; category: IdeaCategory }): Promise<IdeaItem> {
    return fetchJson<IdeaItem>('/ideas', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async getChangelog(): Promise<ChangelogEntry[]> {
    return fetchJson<ChangelogEntry[]>('/changelog');
  }
};
