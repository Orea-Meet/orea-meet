import { DEFAULT_MEETING_SETTINGS, MeetingSettings } from '../src/types.js';

export interface PublicMeetingSummary {
  id: string;
  code: string;
  title: string;
  status: 'live' | 'ended';
  access: 'anyone_link' | 'approved' | 'invite';
  hasPasscode: boolean;
}

export function paramStr(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return String(val[0] || '').trim();
  return typeof val === 'string' ? val.trim() : '';
}

export function describeSessionDevice(userAgent?: string | null): {
  deviceLabel: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown';
} {
  const ua = (userAgent || '').trim();
  if (!ua) {
    return { deviceLabel: 'Web Browser', deviceType: 'unknown' };
  }

  let deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown' = 'desktop';
  if (/iPad|Tablet/i.test(ua)) {
    deviceType = 'tablet';
  } else if (/Mobile|iPhone|Android/i.test(ua)) {
    deviceType = 'mobile';
  }

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let os = '';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return {
    deviceLabel: os ? `${browser} on ${os}` : browser,
    deviceType
  };
}

export function sanitizeFileItemForClient(file: any, meetingId: string) {
  if (!file) return file;
  const { storageKey: _ignored, ...rest } = file;
  return {
    ...rest,
    url: `/api/meetings/${encodeURIComponent(meetingId)}/files/${encodeURIComponent(file.id)}/download`
  };
}

export function maskIpAddress(ip?: string | null): string | null {
  if (!ip) return null;
  const trimmed = String(ip).replace(/^::ffff:/, '').trim();
  if (!trimmed) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed)) {
    const parts = trimmed.split('.');
    return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
  }
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':').filter(Boolean);
    return parts.length >= 2 ? `${parts[0]}:${parts[1]}::*` : 'IPv6';
  }
  return null;
}

function matchesIdPrefix(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

export function sanitizePollForClient(poll: any, viewerUserId?: string | null) {
  if (!poll || typeof poll !== 'object') return poll;
  const { votedUserIds, votesByUserId: _ignoredMap, ...rest } = poll;
  const hasVoted = viewerUserId && Array.isArray(votedUserIds)
    ? votedUserIds.some((id: string) => matchesIdPrefix(id, viewerUserId))
    : undefined;
  return {
    ...rest,
    ...(hasVoted !== undefined ? { hasVoted } : {})
  };
}

export function sanitizePollsForBroadcast(polls: any[]): any[] {
  if (!Array.isArray(polls)) return [];
  return polls.map((p) => sanitizePollForClient(p));
}

export function sanitizeQaForClient(item: any, viewerUserId?: string | null) {
  if (!item || typeof item !== 'object') return item;
  const { upvotedUserIds, ...rest } = item;
  const hasUpvoted = viewerUserId && Array.isArray(upvotedUserIds)
    ? upvotedUserIds.some((id: string) => matchesIdPrefix(id, viewerUserId))
    : undefined;
  return {
    ...rest,
    ...(hasUpvoted !== undefined ? { hasUpvoted } : {})
  };
}

export function sanitizeQaForBroadcast(items: any[]): any[] {
  if (!Array.isArray(items)) return [];
  return items.map((item) => sanitizeQaForClient(item));
}

export function toPublicMeetingSummary(meeting: any): PublicMeetingSummary {
  return {
    id: meeting.id,
    code: meeting.code || meeting.id,
    title: 'Live Meeting',
    status: meeting.status,
    access: meeting.access,
    hasPasscode: Boolean(meeting.passcode && String(meeting.passcode).trim().length > 0)
  };
}

export function sanitizeMeetingSettings(raw: any): MeetingSettings {
  const baseDefaults: MeetingSettings = JSON.parse(JSON.stringify(DEFAULT_MEETING_SETTINGS));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return baseDefaults;
  }
  const sanitized: any = {};
  for (const section of Object.keys(baseDefaults) as Array<keyof MeetingSettings>) {
    const defaultSection = baseDefaults[section] as Record<string, any>;
    const rawSection = raw[section];
    const nextSection: Record<string, any> = { ...defaultSection };
    if (rawSection && typeof rawSection === 'object' && !Array.isArray(rawSection)) {
      for (const field of Object.keys(defaultSection)) {
        if (Object.prototype.hasOwnProperty.call(rawSection, field) && rawSection[field] !== undefined) {
          nextSection[field] = rawSection[field];
        }
      }
    }
    sanitized[section] = nextSection;
  }
  return sanitized as MeetingSettings;
}

export function sanitizeMeetingForClient<T extends Record<string, any>>(
  meeting: T,
  options: { isHost: boolean; isParticipantOrHost: boolean; viewerUserId?: string | null }
): T | PublicMeetingSummary {
  if (!options.isParticipantOrHost) {
    return toPublicMeetingSummary(meeting);
  }
  const hasPasscode = Boolean(meeting.passcode && String(meeting.passcode).trim().length > 0);
  const {
    passcode: _rawPasscode,
    host_user_id: rawHostUserId,
    host_guest_id: rawHostGuestId,
    waitingParticipants: rawWaitingParticipants,
    blockedParticipantIds: rawBlockedParticipantIds,
    ...safeMeeting
  } = meeting;
  return {
    ...safeMeeting,
    hasPasscode,
    ...(options.isHost
      ? {
          host_user_id: rawHostUserId,
          host_guest_id: rawHostGuestId,
          waitingParticipants: rawWaitingParticipants,
          blockedParticipantIds: rawBlockedParticipantIds
        }
      : {}),
    settings: sanitizeMeetingSettings(meeting.settings),
    notes: meeting.notes || '',
    polls: Array.isArray(meeting.polls)
      ? meeting.polls.map((p: any) => sanitizePollForClient(p, options.viewerUserId))
      : [],
    qa: Array.isArray(meeting.qa)
      ? meeting.qa.map((q: any) => sanitizeQaForClient(q, options.viewerUserId))
      : [],
    files: (meeting.files || []).map((f: any) => sanitizeFileItemForClient(f, meeting.id))
  } as unknown as T;
}

export function sanitizeMeetingForBroadcast<T extends Record<string, any>>(meeting: T): T | PublicMeetingSummary {
  return sanitizeMeetingForClient(meeting, { isHost: false, isParticipantOrHost: true });
}

export function sanitizeParticipants<T extends Record<string, any>>(participants: T[]): T[] {
  if (!Array.isArray(participants)) return [];
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (let i = 0; i < participants.length; i++) {
    const p = participants[i];
    if (!p) continue;
    const cleanName = String(p.name || 'Participant').trim();
    const uniqueId = p.id || `usr_${Date.now()}_${i}`;

    if (seenIds.has(uniqueId)) {
      const existing = result.find(r => r.id === uniqueId);
      if (existing) {
        (existing as any).isMicOn = p.isMicOn;
        (existing as any).isVideoOn = p.isVideoOn;
        if (p.role === 'host') (existing as any).role = 'host';
      }
      continue;
    }

    seenIds.add(uniqueId);
    result.push({
      ...p,
      id: uniqueId,
      name: cleanName
    });
  }

  return result;
}

export function sanitizeMessages<T extends Record<string, any>>(messages: T[]): T[] {
  if (!Array.isArray(messages)) return [];
  const seenIds = new Set<string>();
  const result: T[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;
    const uniqueId = m.id || `msg_${Date.now()}_${i}`;
    if (seenIds.has(uniqueId)) {
      continue;
    }
    seenIds.add(uniqueId);
    result.push({
      ...m,
      id: uniqueId
    });
  }
  return result;
}
