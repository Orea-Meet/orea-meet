export type MeetingStatus = 'live' | 'ended';
export type MeetingAccess = 'anyone_link' | 'approved' | 'invite';
export type ParticipantRole = 'host' | 'co-host' | 'moderator' | 'speaker' | 'participant' | 'audience';
export type PermissionLevel = 'allowed' | 'ask_first' | 'host_only' | 'disabled';

export interface Participant {
  id: string;
  name: string;
  role: ParticipantRole;
  isSpeaking: boolean;
  isMicOn: boolean;
  isVideoOn: boolean;
  isHandRaised: boolean;
  handRaisedAt?: number;
  isScreenSharing?: boolean;
  joinedAt: string;
  stageRequested?: boolean;
  avatarUrl?: string;
}

export interface AgendaItem {
  id: string;
  title: string;
  durationMinutes: number;
  presenter: string;
  completed: boolean;
  notes?: string;
}

export interface DecisionItem {
  id: string;
  topic: string;
  decision: string;
  madeBy: string;
  timestamp: string;
}

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  dueDate: string;
  completed: boolean;
}

export interface AttendanceRecord {
  id: string;
  participantId?: string;
  name: string;
  role: string;
  joinedAt: string;
  joinedAtIso?: string;
  leftAt?: string;
  leftAtIso?: string;
  durationMinutes: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
  isAnnouncement?: boolean;
}

export interface PollOption {
  id: string;
  text: string;
  votes: number;
}

export interface PollItem {
  id: string;
  question: string;
  options: PollOption[];
  createdBy: string;
  votedUserIds?: string[];
  votesByUserId?: Record<string, string>;
  hasVoted?: boolean;
  active: boolean;
  status?: 'active' | 'closed';
}

export interface QAItem {
  id: string;
  question: string;
  askedBy: string;
  upvotes: number;
  upvotedUserIds?: string[];
  hasUpvoted?: boolean;
  answered: boolean;
  answer?: string;
  timestamp: string;
}

export interface MeetingSettings {
  access: {
    visibility: 'open' | 'restricted' | 'invite_only';
    anyoneWithLink: boolean;
    guestsCanJoin: boolean;
    requireApproval: boolean;
    waitingRoom: boolean;
    hostMustJoinFirst: boolean;
    allowParticipantsBeforeHost: boolean;
    requireAuthentication: boolean;
    allowAnonymousGuests: boolean;
    locked: boolean;
    allowRejoining: boolean;
    blockRemovedUsers: boolean;
    admissionMode: 'automatic' | 'manual' | 'members_only';
  };
  participants: {
    useMicrophone: PermissionLevel;
    useCamera: PermissionLevel;
    shareScreen: PermissionLevel;
    shareWindow: PermissionLevel;
    shareBrowserTab: PermissionLevel;
    sendChat: PermissionLevel;
    sendPrivateMessages: PermissionLevel;
    sendReactions: PermissionLevel;
    raiseHand: PermissionLevel;
    askQuestions: PermissionLevel;
    answerPolls: PermissionLevel;
    uploadFiles: PermissionLevel;
    useWhiteboard: PermissionLevel;
    useTranscription: PermissionLevel;
    useCaptions: PermissionLevel;
    changeDisplayName: PermissionLevel;
    inviteOthers: PermissionLevel;
    joinBreakoutRooms: PermissionLevel;
    speakOnStage: PermissionLevel;
    requestStageAccess: PermissionLevel;
  };
  audio: {
    defaultMic: string;
    defaultSpeaker: string;
    joinMuted: boolean;
    echoCancellation: boolean;
    noiseSuppression: boolean;
    voiceIsolation: boolean;
    automaticGainControl: boolean;
    originalAudio: boolean;
    audioQuality: 'auto' | 'high' | 'speech';
    pushToTalk: boolean;
    audioOnlyFallback: boolean;
  };
  video: {
    defaultCamera: string;
    joinWithCameraOff: boolean;
    videoQuality: 'auto' | 'hd' | 'standard' | 'low';
    mirrorVideo: boolean;
    backgroundBlur: 'none' | 'subtle' | 'full';
    virtualBackground: string;
    portraitMode: boolean;
    automaticFraming: boolean;
    lowBandwidthMode: boolean;
    batteryOptimization: boolean;
  };
  presentation: {
    whoCanPresent: 'anyone' | 'host_cohost' | 'moderators';
    allowMultiplePresenters: boolean;
    systemAudio: boolean;
    tabAudio: boolean;
    cameraPresentation: boolean;
    presenterMode: boolean;
    presentationLayout: 'focus' | 'sidebar';
  };
  chat: {
    chatEnabled: boolean;
    whoCanSend: 'everyone' | 'host_moderator';
    privateChat: boolean;
    allowReplies: boolean;
    allowLinks: boolean;
    allowFiles: boolean;
    allowImages: boolean;
    mentions: boolean;
    chatModeration: boolean;
    slowModeSeconds: number;
    persistentRoomChat: boolean;
    saveChatHistory: boolean;
  };
  reactions: {
    enableReactions: boolean;
    allowedReactions: 'all' | 'curated';
    animatedReactions: boolean;
    reactionModeration: boolean;
    raiseHand: boolean;
    autoLowerHand: boolean;
    showReactionAnimations: boolean;
  };
  qa: {
    enableQA: boolean;
    anonymousQuestions: boolean;
    allowUpvotes: boolean;
    allowDownvotes: boolean;
    whoCanAsk: 'everyone' | 'moderators';
    whoCanAnswer: 'everyone' | 'moderators';
    moderatorApproval: boolean;
    autoPublishQuestions: boolean;
  };
  polls: {
    enablePolls: boolean;
    whoCanCreate: 'anyone' | 'host_moderator';
    singleChoice: boolean;
    multipleChoice: boolean;
    anonymousVoting: boolean;
    showResults: boolean;
    allowParticipantsToSeeResults: boolean;
  };
  breakouts: {
    enableBreakouts: boolean;
    numberOfRooms: number;
    assignment: 'auto' | 'manual' | 'participant_choice';
    roomTimerMinutes: number;
    roomChat: boolean;
    hostCanVisit: boolean;
    broadcastMessage: boolean;
  };
  stage: {
    stageEnabled: boolean;
    audienceMode: boolean;
    speakerRequests: boolean;
    moderatorApproval: boolean;
    audienceMic: boolean;
    audienceCamera: boolean;
    audienceChat: boolean;
    audienceReactions: boolean;
    audienceQA: boolean;
    stageLayout: 'spotlight' | 'grid';
  };
  captions: {
    liveCaptions: boolean;
    captionLanguage: string;
    translation: boolean;
    captionSize: 'small' | 'medium' | 'large';
    speakerLabels: boolean;
  };
  transcription: {
    transcriptionEnabled: boolean;
    whoCanStart: 'host_only' | 'everyone';
    automaticTranscription: boolean;
    speakerIdentification: boolean;
    language: string;
    saveTranscript: boolean;
  };
  whiteboard: {
    enableWhiteboard: boolean;
    whoCanEdit: 'everyone' | 'host_moderator';
    allowGuests: boolean;
    autoSave: boolean;
  };
  notes: {
    notesEnabled: boolean;
    whoCanEdit: 'everyone' | 'host_moderator' | 'host_only';
  };
  files: {
    fileSharingEnabled: boolean;
    whoCanUpload: 'everyone' | 'host_moderator';
    whoCanDownload: 'everyone' | 'host_moderator';
    guestAccess: boolean;
    fileSizeLimitMb: number;
  };
  privacy: {
    guestParticipation: boolean;
    anonymousParticipation: boolean;
    guestListVisibility: boolean;
    transcriptVisibility: 'everyone' | 'host_only';
  };
  security: {
    meetingAuthentication: boolean;
    waitingRoom: boolean;
    meetingLock: boolean;
    rejoinPolicy: 'allow' | 'require_approval' | 'block';
    blockRemovedUsers: boolean;
  };
  accessibility: {
    highContrast: boolean;
    reducedMotion: boolean;
    largeControls: boolean;
    screenReaderSupport: boolean;
    textScaling: 'normal' | 'large' | 'extra_large';
  };
  appearance: {
    theme: 'dark' | 'light' | 'auto';
    glassIntensity: 'subtle' | 'medium' | 'deep';
    gridDensity: 'comfortable' | 'compact';
    showParticipantNames: boolean;
    showConnectionIndicators: boolean;
    controlPosition: 'bottom' | 'floating';
  };
  layout: {
    mode: 'automatic' | 'grid' | 'speaker' | 'spotlight' | 'presentation';
    activeSpeakerPriority: boolean;
    sharedContentPriority: boolean;
  };
  network: {
    lowBandwidthMode: boolean;
    audioPriority: boolean;
    automaticRecovery: boolean;
  };
}

export const DEFAULT_MEETING_SETTINGS: MeetingSettings = {
  access: {
    visibility: 'open',
    anyoneWithLink: true,
    guestsCanJoin: true,
    requireApproval: false,
    waitingRoom: false,
    hostMustJoinFirst: false,
    allowParticipantsBeforeHost: true,
    requireAuthentication: false,
    allowAnonymousGuests: true,
    locked: false,
    allowRejoining: true,
    blockRemovedUsers: true,
    admissionMode: 'automatic'
  },
  participants: {
    useMicrophone: 'allowed',
    useCamera: 'allowed',
    shareScreen: 'allowed',
    shareWindow: 'allowed',
    shareBrowserTab: 'allowed',
    sendChat: 'allowed',
    sendPrivateMessages: 'allowed',
    sendReactions: 'allowed',
    raiseHand: 'allowed',
    askQuestions: 'allowed',
    answerPolls: 'allowed',
    uploadFiles: 'allowed',
    useWhiteboard: 'allowed',
    useTranscription: 'allowed',
    useCaptions: 'allowed',
    changeDisplayName: 'allowed',
    inviteOthers: 'allowed',
    joinBreakoutRooms: 'allowed',
    speakOnStage: 'allowed',
    requestStageAccess: 'allowed'
  },
  audio: {
    defaultMic: '',
    defaultSpeaker: '',
    joinMuted: false,
    echoCancellation: true,
    noiseSuppression: true,
    voiceIsolation: true,
    automaticGainControl: true,
    originalAudio: false,
    audioQuality: 'auto',
    pushToTalk: false,
    audioOnlyFallback: false
  },
  video: {
    defaultCamera: '',
    joinWithCameraOff: false,
    videoQuality: 'auto',
    mirrorVideo: true,
    backgroundBlur: 'none',
    virtualBackground: '',
    portraitMode: false,
    automaticFraming: true,
    lowBandwidthMode: false,
    batteryOptimization: false
  },
  presentation: {
    whoCanPresent: 'anyone',
    allowMultiplePresenters: false,
    systemAudio: true,
    tabAudio: true,
    cameraPresentation: false,
    presenterMode: true,
    presentationLayout: 'focus'
  },
  chat: {
    chatEnabled: true,
    whoCanSend: 'everyone',
    privateChat: true,
    allowReplies: true,
    allowLinks: true,
    allowFiles: true,
    allowImages: true,
    mentions: true,
    chatModeration: false,
    slowModeSeconds: 0,
    persistentRoomChat: true,
    saveChatHistory: true
  },
  reactions: {
    enableReactions: true,
    allowedReactions: 'all',
    animatedReactions: true,
    reactionModeration: false,
    raiseHand: true,
    autoLowerHand: true,
    showReactionAnimations: true
  },
  qa: {
    enableQA: true,
    anonymousQuestions: true,
    allowUpvotes: true,
    allowDownvotes: false,
    whoCanAsk: 'everyone',
    whoCanAnswer: 'everyone',
    moderatorApproval: false,
    autoPublishQuestions: true
  },
  polls: {
    enablePolls: true,
    whoCanCreate: 'anyone',
    singleChoice: true,
    multipleChoice: true,
    anonymousVoting: true,
    showResults: true,
    allowParticipantsToSeeResults: true
  },
  breakouts: {
    enableBreakouts: true,
    numberOfRooms: 2,
    assignment: 'auto',
    roomTimerMinutes: 15,
    roomChat: true,
    hostCanVisit: true,
    broadcastMessage: true
  },
  stage: {
    stageEnabled: true,
    audienceMode: false,
    speakerRequests: true,
    moderatorApproval: true,
    audienceMic: false,
    audienceCamera: false,
    audienceChat: true,
    audienceReactions: true,
    audienceQA: true,
    stageLayout: 'spotlight'
  },
  captions: {
    liveCaptions: false,
    captionLanguage: 'en-US',
    translation: false,
    captionSize: 'medium',
    speakerLabels: true
  },
  transcription: {
    transcriptionEnabled: true,
    whoCanStart: 'host_only',
    automaticTranscription: false,
    speakerIdentification: true,
    language: 'en-US',
    saveTranscript: true
  },
  whiteboard: {
    enableWhiteboard: true,
    whoCanEdit: 'everyone',
    allowGuests: true,
    autoSave: true
  },
  notes: {
    notesEnabled: true,
    whoCanEdit: 'everyone'
  },
  files: {
    fileSharingEnabled: true,
    whoCanUpload: 'everyone',
    whoCanDownload: 'everyone',
    guestAccess: true,
    fileSizeLimitMb: 50
  },
  privacy: {
    guestParticipation: true,
    anonymousParticipation: true,
    guestListVisibility: true,
    transcriptVisibility: 'everyone'
  },
  security: {
    meetingAuthentication: false,
    waitingRoom: false,
    meetingLock: false,
    rejoinPolicy: 'allow',
    blockRemovedUsers: true
  },
  accessibility: {
    highContrast: false,
    reducedMotion: false,
    largeControls: false,
    screenReaderSupport: true,
    textScaling: 'normal'
  },
  appearance: {
    theme: 'dark',
    glassIntensity: 'medium',
    gridDensity: 'comfortable',
    showParticipantNames: true,
    showConnectionIndicators: true,
    controlPosition: 'bottom'
  },
  layout: {
    mode: 'automatic',
    activeSpeakerPriority: true,
    sharedContentPriority: true
  },
  network: {
    lowBandwidthMode: false,
    audioPriority: true,
    automaticRecovery: true
  }
};

export interface WaitingParticipant {
  id: string;
  name: string;
  requestedAt: string;
  avatarUrl?: string;
  status: 'waiting' | 'approved' | 'denied';
  isMicOn?: boolean;
  isVideoOn?: boolean;
}

export interface Meeting {
  id: string;
  code?: string;
  formattedCode?: string;
  passcode?: string;
  hasPasscode?: boolean;
  title: string;
  host_user_id?: string;
  host_guest_id?: string;
  status: MeetingStatus;
  access: MeetingAccess;
  durationSeconds: number;
  createdAt: string;
  started_at?: string;
  ended_at?: string;
  participants: Participant[];
  waitingParticipants?: WaitingParticipant[];
  agenda: AgendaItem[];
  decisions: DecisionItem[];
  actions: ActionItem[];
  attendance: AttendanceRecord[];
  messages: ChatMessage[];
  polls: PollItem[];
  qa: QAItem[];
  notes?: string;
  files?: any[];
  whiteboardData?: string | null;
  stickyNotes?: any[];
  breakoutsCount?: number;
  breakoutsTimer?: number;
  breakoutsActive?: boolean;
  breakouts?: any[];
  settings?: MeetingSettings;
  blockedParticipantIds?: string[];
}

export interface UserProfile {
  id: string;
  name: string;
  display_name?: string;
  email?: string;
  handle: string;
  avatar?: string;
  avatar_url?: string;
  organization?: string;
  createdAt?: string;
  last_seen?: string;
  lastSeen?: string;
  isGuest?: boolean;
}

export interface UserSessionInfo {
  id: string;
  deviceLabel: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string | null;
  isCurrent: boolean;
}

export interface AuthResponse {
  user: UserProfile;
  token: string;
}

export type IdeaCategory = 'Feature' | 'Improvement' | 'Design' | 'Other';
export type IdeaStatus = 'Open' | 'Planned' | 'Shipped';

export interface IdeaItem {
  id: string;
  title: string;
  description: string;
  category: IdeaCategory;
  status: IdeaStatus;
  authorName: string;
  authorId?: string | null;
  createdAt: string;
}

export interface ChangelogEntry {
  id: string;
  version: string;
  date: string;
  title: string;
  summary: string;
  highlights: string[];
  createdAt: string;
  updatedAt?: string;
}
