import { Pool } from 'pg';
import crypto from 'crypto';
import tls from 'node:tls';
import { DEFAULT_MEETING_SETTINGS, MeetingSettings } from '../src/types.js';

export function loadLocalEnvFile(): void {
  if (process.env.VITEST || process.env.OREA_E2E_TEST || typeof process.loadEnvFile !== 'function') return;
  try {
    process.loadEnvFile();
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      console.warn('[Env] Failed to load .env file:', err?.message || err);
    }
  }
}

export function normalizeCaCertPem(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let value = raw.trim();
  if (!value) return undefined;

  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  if (!value) return undefined;

  value = value.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').trim();

  if (!value.includes('-----BEGIN ') && /^[A-Za-z0-9+/=\s]+$/.test(value)) {
    try {
      const decoded = Buffer.from(value.replace(/\s+/g, ''), 'base64').toString('utf8').replace(/\r\n?/g, '\n').trim();
      if (decoded.includes('-----BEGIN ') && decoded.includes('-----END ')) {
        value = decoded;
      }
    } catch {
      // Keep original value if base64 decoding fails
    }
  }

  const blockRegex = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;
  const normalizedBlocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(value)) !== null) {
    const label = match[1].trim();
    const body = match[2].replace(/\s+/g, '');
    if (!body) continue;
    const wrapped = body.match(/.{1,64}/g)?.join('\n') || body;
    normalizedBlocks.push(`-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----`);
  }

  if (normalizedBlocks.length > 0) {
    return normalizedBlocks.join('\n');
  }

  return undefined;
}

export function buildPostgresSslConfig(
  dbUrl: string,
  rawCaCert?: string | null
): { rejectUnauthorized: true; ca?: string[] } | undefined {
  const dbHostname = new URL(dbUrl).hostname;
  const isLoopbackDatabase = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(dbHostname);
  const isSsl = dbUrl.includes('sslmode=require') || !isLoopbackDatabase;
  if (!isSsl) return undefined;

  const trimmedRaw = typeof rawCaCert === 'string' ? rawCaCert.trim() : '';
  const normalizedCa = normalizeCaCertPem(trimmedRaw);
  if (trimmedRaw && !normalizedCa) {
    console.warn('[DB] Ignoring invalid DATABASE_CA_CERT value (expected a PEM certificate).');
  }

  return normalizedCa
    ? { rejectUnauthorized: true, ca: [...tls.rootCertificates, normalizedCa] }
    : { rejectUnauthorized: true };
}

loadLocalEnvFile();

export interface UserRow {
  id: string;
  google_sub?: string | null;
  xaccount_id?: string | null;
  name: string;
  email: string | null;
  handle: string;
  avatar_url?: string | null;
  created_at: string;
  last_seen?: string;
  isGuest?: boolean;
}

export interface SessionRow {
  id?: string;
  token: string;
  token_hash?: string;
  user_id: string;
  user_agent?: string | null;
  ip_address?: string | null;
  created_at: string;
  last_seen: string;
  last_seen_at?: string;
  expires_at?: string;
  revoked_at?: string;
}

export interface GuestIdentityRow {
  id: string;
  display_name: string;
  created_at: string;
  last_seen: string;
}

export interface GuestSessionRow {
  token: string;
  token_hash?: string;
  guest_id: string;
  created_at: string;
  last_seen: string;
  last_seen_at?: string;
  expires_at?: string;
  revoked_at?: string;
}

export interface MeetingDbRow {
  id: string;
  code: string;
  passcode?: string | null;
  title: string;
  host_user_id: string | null;
  host_guest_id: string | null;
  status: 'created' | 'live' | 'ended';
  access_mode: 'anyone_link' | 'approved' | 'invite';
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  last_activity_at?: string | null;
  blocked_participant_ids?: string[];
  breakouts_count?: number;
  breakouts_timer?: number;
  breakouts_active?: boolean;
}

export interface NewsletterSubscriptionRow {
  id: string;
  userId: string | null;
  email: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export class Database {
  private pool: Pool | null = null;
  private usePostgres = false;
  private readonly isProduction = process.env.NODE_ENV === 'production';
  private cleanupTimer: NodeJS.Timeout | null = null;

  // In-memory relational fallback stores
  private memUsers = new Map<string, UserRow>();
  private memSessions = new Map<string, SessionRow>();
  private memGuestIdentities = new Map<string, GuestIdentityRow>();
  private memGuestSessions = new Map<string, GuestSessionRow>();

  // Normalized in-memory meeting relational stores
  private memMeetings = new Map<string, MeetingDbRow>();
  private memMeetingSettings = new Map<string, MeetingSettings>();
  private memMeetingParticipants = new Map<string, any>(); // participantId -> participant
  private memParticipantStates = new Map<string, any>(); // participantId -> state
  private memMeetingJoinRequests = new Map<string, any>(); // requestId -> request
  private memMeetingPermissionOverrides = new Map<string, any>();
  private memMeetingMessages = new Map<string, any>(); // msgId -> msg
  private memPolls = new Map<string, any>(); // pollId -> poll
  private memPollOptions = new Map<string, any[]>(); // pollId -> options[]
  private memPollVotes = new Map<string, any[]>(); // pollId -> votes[]
  private memQuestions = new Map<string, any>(); // qId -> question
  private memQuestionVotes = new Map<string, Set<string>>(); // qId -> Set of userIds
  private memAgendaItems = new Map<string, any>(); // agendaId -> item
  private memMeetingDecisions = new Map<string, any>(); // decId -> decision
  private memActionItems = new Map<string, any>(); // actId -> action
  private memAttendanceSessions = new Map<string, any>(); // attId -> attendance
  private memMeetingNotes = new Map<string, string>(); // meetingId -> notes content
  private memWhiteboards = new Map<string, { data: string; stickyNotes: any[] }>(); // meetingId -> whiteboard
  private memFiles = new Map<string, any>(); // fileId -> file
  private memFileObjects = new Map<string, { meetingId: string; mimeType: string; sizeBytes: number; data: Buffer }>();
  private memTranscripts = new Map<string, any>();
  private memTranscriptSegments = new Map<string, any[]>();
  private memBreakoutRooms = new Map<string, any>(); // breakoutId -> room
  private memBreakoutParticipants = new Map<string, Set<string>>(); // breakoutId -> Set of participantIds
  private memBreakoutMeta = new Map<string, { count: number; timer: number; active: boolean }>();
  private memBlockedParticipants = new Map<string, string[]>();
  private memIdeas = new Map<string, any>();
  private memChangelogEntries = new Map<string, any>();
  private memAdminConfig = new Map<string, string>();
  private memNewsletterSubscriptions = new Map<string, NewsletterSubscriptionRow>();

  constructor(options?: { pool?: Pool | null; usePostgres?: boolean }) {
    if (options && 'pool' in options) {
      this.pool = options.pool ?? null;
      this.usePostgres = Boolean(options.usePostgres ?? options.pool);
      return;
    }

    loadLocalEnvFile();
    const dbUrl = process.env.DATABASE_URL;
    if (dbUrl) {
      this.pool = new Pool({
        connectionString: dbUrl,
        ssl: buildPostgresSslConfig(dbUrl, process.env.DATABASE_CA_CERT),
        max: 8,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
      });

      this.pool.on('error', (err) => {
        console.error('[DB] Unexpected idle PostgreSQL client error:', err);
      });

      console.log('[DB] PostgreSQL pool configured with provided DATABASE_URL.');
    } else if (this.isProduction) {
      throw new Error('[DB] FATAL: DATABASE_URL is required in production. In-memory fallback is disabled.');
    } else {
      console.log('[DB] No DATABASE_URL provided. Initializing in-memory datastore (development/testing only).');
    }
  }

  public isUsingPostgres(): boolean {
    return this.usePostgres;
  }

  private sanitizeMeetingSettings(raw: any): MeetingSettings {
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

  public async ping(): Promise<boolean> {
    if (!this.usePostgres || !this.pool) {
      return !this.isProduction;
    }
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  public async init(): Promise<void> {
    if (this.pool) {
      console.log('[DB] Testing PostgreSQL connection and verifying relational tables...');
      try {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');

          // 1. users
          await client.query(`
            CREATE TABLE IF NOT EXISTS users (
              id VARCHAR(128) PRIMARY KEY,
              google_sub VARCHAR(128) UNIQUE,
              xaccount_id VARCHAR(128) UNIQUE,
              name VARCHAR(255) NOT NULL,
              email VARCHAR(255) UNIQUE,
              handle VARCHAR(128),
              avatar_url TEXT,
              role VARCHAR(32) NOT NULL DEFAULT 'user',
              created_at TIMESTAMPTZ DEFAULT NOW(),
              last_seen TIMESTAMPTZ DEFAULT NOW()
            )
          `);
          await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS xaccount_id VARCHAR(128) UNIQUE`);
          await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(32) NOT NULL DEFAULT 'user'`);

          // 2. guest_identities
          await client.query(`
            CREATE TABLE IF NOT EXISTS guest_identities (
              id VARCHAR(128) PRIMARY KEY,
              display_name VARCHAR(255) NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              last_seen TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 3. sessions
          await client.query(`
            CREATE TABLE IF NOT EXISTS sessions (
              token VARCHAR(128) PRIMARY KEY,
              id VARCHAR(128),
              token_hash VARCHAR(128),
              user_id VARCHAR(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              user_agent TEXT,
              ip_address VARCHAR(128),
              created_at TIMESTAMPTZ DEFAULT NOW(),
              last_seen TIMESTAMPTZ DEFAULT NOW(),
              last_seen_at TIMESTAMPTZ DEFAULT NOW(),
              expires_at TIMESTAMPTZ,
              revoked_at TIMESTAMPTZ
            )
          `);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id VARCHAR(128)`);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS token_hash VARCHAR(128)`);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent TEXT`);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip_address VARCHAR(128)`);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ DEFAULT NOW()`);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`);
          await client.query(`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ`);
          await client.query(`UPDATE sessions SET id = 'sess_' || SUBSTRING(COALESCE(token_hash, token) FROM 1 FOR 16) WHERE id IS NULL`);
          await client.query(`CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)`);
          await client.query(`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`);

          // 4. guest_sessions
          await client.query(`
            CREATE TABLE IF NOT EXISTS guest_sessions (
              token VARCHAR(128) PRIMARY KEY,
              token_hash VARCHAR(128),
              guest_id VARCHAR(128) NOT NULL REFERENCES guest_identities(id) ON DELETE CASCADE,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              last_seen TIMESTAMPTZ DEFAULT NOW(),
              last_seen_at TIMESTAMPTZ DEFAULT NOW(),
              expires_at TIMESTAMPTZ,
              revoked_at TIMESTAMPTZ
            )
          `);
          await client.query(`ALTER TABLE guest_sessions ADD COLUMN IF NOT EXISTS token_hash VARCHAR(128)`);
          await client.query(`ALTER TABLE guest_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ DEFAULT NOW()`);
          await client.query(`ALTER TABLE guest_sessions ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`);
          await client.query(`ALTER TABLE guest_sessions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ`);
          await client.query(`CREATE INDEX IF NOT EXISTS idx_guest_sessions_token_hash ON guest_sessions(token_hash)`);
          await client.query(`CREATE INDEX IF NOT EXISTS idx_guest_sessions_guest_id ON guest_sessions(guest_id)`);
          // Ensure guest_sessions.guest_id foreign key enforces ON DELETE CASCADE even on pre-existing schemas
          await client.query(`DELETE FROM guest_sessions WHERE guest_id NOT IN (SELECT id FROM guest_identities)`);
          const fkCheck = await client.query(`
            SELECT c.conname, c.confdeltype
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN pg_class r ON c.confrelid = r.oid
            WHERE t.relname = 'guest_sessions' AND r.relname = 'guest_identities' AND c.contype = 'f'
          `);
          const hasCascadeFk = fkCheck.rows.some((row: any) => row.confdeltype === 'c');
          if (!hasCascadeFk) {
            for (const row of fkCheck.rows) {
              await client.query(`ALTER TABLE guest_sessions DROP CONSTRAINT IF EXISTS "${String(row.conname).replace(/"/g, '')}"`);
            }
            await client.query(`
              ALTER TABLE guest_sessions
              ADD CONSTRAINT guest_sessions_guest_id_fkey
              FOREIGN KEY (guest_id) REFERENCES guest_identities(id) ON DELETE CASCADE
            `);
          }

          // 5. meetings (Clean normalized table: id, code, passcode, title, host_user_id, host_guest_id, status, access_mode, created_at, started_at, ended_at)
          await client.query(`
            CREATE TABLE IF NOT EXISTS meetings (
              id VARCHAR(128) PRIMARY KEY,
              code VARCHAR(64) UNIQUE,
              passcode VARCHAR(255),
              title VARCHAR(255) NOT NULL,
              host_user_id VARCHAR(128) REFERENCES users(id) ON DELETE SET NULL,
              host_guest_id VARCHAR(128) REFERENCES guest_identities(id) ON DELETE SET NULL,
              status VARCHAR(32) NOT NULL DEFAULT 'created',
              access_mode VARCHAR(64) NOT NULL DEFAULT 'anyone_link',
              created_at TIMESTAMPTZ DEFAULT NOW(),
              started_at TIMESTAMPTZ,
              ended_at TIMESTAMPTZ,
              last_activity_at TIMESTAMPTZ DEFAULT NOW(),
              blocked_participant_ids JSONB DEFAULT '[]'::jsonb,
              breakouts_count INT DEFAULT 2,
              breakouts_timer INT DEFAULT 15,
              breakouts_active BOOLEAN DEFAULT FALSE
            )
          `);
          await client.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS passcode VARCHAR(255)`);
          await client.query(`ALTER TABLE meetings ALTER COLUMN passcode TYPE VARCHAR(255)`).catch(() => {});
          await client.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ DEFAULT NOW()`);
          await client.query(`UPDATE meetings SET last_activity_at = COALESCE(ended_at, started_at, created_at, NOW()) WHERE last_activity_at IS NULL`);
          await client.query(`CREATE INDEX IF NOT EXISTS idx_meetings_status_activity ON meetings(status, last_activity_at, ended_at)`);
          await client.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS blocked_participant_ids JSONB DEFAULT '[]'::jsonb`);
          await client.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS breakouts_count INT DEFAULT 2`);
          await client.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS breakouts_timer INT DEFAULT 15`);
          await client.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS breakouts_active BOOLEAN DEFAULT FALSE`);

          // 6. meeting_settings
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_settings (
              meeting_id VARCHAR(128) PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
              settings JSONB NOT NULL,
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 7. meeting_participants
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_participants (
              id VARCHAR(128) NOT NULL,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              user_id VARCHAR(128) REFERENCES users(id) ON DELETE SET NULL,
              guest_id VARCHAR(128) REFERENCES guest_identities(id) ON DELETE SET NULL,
              name VARCHAR(255) NOT NULL,
              role VARCHAR(32) NOT NULL DEFAULT 'participant',
              avatar_url TEXT,
              joined_at TIMESTAMPTZ DEFAULT NOW(),
              left_at TIMESTAMPTZ,
              PRIMARY KEY (meeting_id, id)
            )
          `);

          // 8. participant_states
          await client.query(`
            CREATE TABLE IF NOT EXISTS participant_states (
              participant_id VARCHAR(128) NOT NULL,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              is_speaking BOOLEAN DEFAULT FALSE,
              is_mic_on BOOLEAN DEFAULT TRUE,
              is_video_on BOOLEAN DEFAULT TRUE,
              is_hand_raised BOOLEAN DEFAULT FALSE,
              hand_raised_at BIGINT,
              is_screen_sharing BOOLEAN DEFAULT FALSE,
              stage_requested BOOLEAN DEFAULT FALSE,
              updated_at TIMESTAMPTZ DEFAULT NOW(),
              PRIMARY KEY (meeting_id, participant_id),
              FOREIGN KEY (meeting_id, participant_id) REFERENCES meeting_participants(meeting_id, id) ON DELETE CASCADE
            )
          `);
          await client.query(`ALTER TABLE participant_states ADD COLUMN IF NOT EXISTS hand_raised_at BIGINT`);

          // 9. meeting_join_requests
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_join_requests (
              id VARCHAR(128) NOT NULL,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              user_id VARCHAR(128) REFERENCES users(id) ON DELETE SET NULL,
              guest_id VARCHAR(128) REFERENCES guest_identities(id) ON DELETE SET NULL,
              name VARCHAR(255) NOT NULL,
              avatar_url TEXT,
              status VARCHAR(32) NOT NULL DEFAULT 'waiting',
              is_mic_on BOOLEAN DEFAULT TRUE,
              is_video_on BOOLEAN DEFAULT TRUE,
              requested_at TIMESTAMPTZ DEFAULT NOW(),
              resolved_at TIMESTAMPTZ,
              PRIMARY KEY (meeting_id, id)
            )
          `);

          // 10. meeting_permission_overrides
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_permission_overrides (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              participant_id VARCHAR(128),
              permission_key VARCHAR(128) NOT NULL,
              permission_value VARCHAR(64) NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              FOREIGN KEY (meeting_id, participant_id) REFERENCES meeting_participants(meeting_id, id) ON DELETE CASCADE
            )
          `);

          // Idempotent migration: upgrade single-column PKs to composite (meeting_id, id) so one user can be in multiple meetings
          const mpPkCheck = await client.query(`
            SELECT c.conname, string_agg(a.attname, ',' ORDER BY k.ord) AS pk_cols
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
            JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
            WHERE t.relname = 'meeting_participants' AND c.contype = 'p'
            GROUP BY c.conname
          `);
          const mpPkCols = mpPkCheck.rows[0]?.pk_cols;
          if (mpPkCols && mpPkCols !== 'meeting_id,id') {
            const dependentFks = await client.query(`
              SELECT t.relname AS table_name, c.conname
              FROM pg_constraint c
              JOIN pg_class t ON c.conrelid = t.oid
              JOIN pg_class r ON c.confrelid = r.oid
              WHERE r.relname = 'meeting_participants' AND c.contype = 'f'
            `);
            for (const row of dependentFks.rows) {
              const tName = String(row.table_name).replace(/"/g, '');
              const cName = String(row.conname).replace(/"/g, '');
              await client.query(`ALTER TABLE "${tName}" DROP CONSTRAINT IF EXISTS "${cName}"`);
            }
            const psPkCheck = await client.query(`
              SELECT c.conname
              FROM pg_constraint c
              JOIN pg_class t ON c.conrelid = t.oid
              WHERE t.relname = 'participant_states' AND c.contype = 'p'
            `);
            for (const row of psPkCheck.rows) {
              await client.query(`ALTER TABLE participant_states DROP CONSTRAINT IF EXISTS "${String(row.conname).replace(/"/g, '')}"`);
            }
            for (const row of mpPkCheck.rows) {
              await client.query(`ALTER TABLE meeting_participants DROP CONSTRAINT IF EXISTS "${String(row.conname).replace(/"/g, '')}"`);
            }
            await client.query(`ALTER TABLE meeting_participants ADD PRIMARY KEY (meeting_id, id)`);
            await client.query(`
              DELETE FROM participant_states ps
              WHERE NOT EXISTS (
                SELECT 1 FROM meeting_participants mp
                WHERE mp.meeting_id = ps.meeting_id AND mp.id = ps.participant_id
              )
            `);
            await client.query(`ALTER TABLE participant_states ADD PRIMARY KEY (meeting_id, participant_id)`);
            await client.query(`
              ALTER TABLE participant_states
              ADD CONSTRAINT participant_states_meeting_participant_fkey
              FOREIGN KEY (meeting_id, participant_id) REFERENCES meeting_participants(meeting_id, id) ON DELETE CASCADE
            `);
            await client.query(`
              DELETE FROM meeting_permission_overrides ov
              WHERE ov.participant_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM meeting_participants mp
                WHERE mp.meeting_id = ov.meeting_id AND mp.id = ov.participant_id
              )
            `);
            await client.query(`
              ALTER TABLE meeting_permission_overrides
              ADD CONSTRAINT meeting_permission_overrides_meeting_participant_fkey
              FOREIGN KEY (meeting_id, participant_id) REFERENCES meeting_participants(meeting_id, id) ON DELETE CASCADE
            `);
          }

          const jrPkCheck = await client.query(`
            SELECT c.conname, string_agg(a.attname, ',' ORDER BY k.ord) AS pk_cols
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
            JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
            WHERE t.relname = 'meeting_join_requests' AND c.contype = 'p'
            GROUP BY c.conname
          `);
          const jrPkCols = jrPkCheck.rows[0]?.pk_cols;
          if (jrPkCols && jrPkCols !== 'meeting_id,id') {
            for (const row of jrPkCheck.rows) {
              await client.query(`ALTER TABLE meeting_join_requests DROP CONSTRAINT IF EXISTS "${String(row.conname).replace(/"/g, '')}"`);
            }
            await client.query(`ALTER TABLE meeting_join_requests ADD PRIMARY KEY (meeting_id, id)`);
          }

          // 11. meeting_messages
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_messages (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              sender_id VARCHAR(128) NOT NULL,
              sender_name VARCHAR(255) NOT NULL,
              recipient_id VARCHAR(128),
              text TEXT NOT NULL,
              is_announcement BOOLEAN DEFAULT FALSE,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 12. polls
          await client.query(`
            CREATE TABLE IF NOT EXISTS polls (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              question TEXT NOT NULL,
              created_by VARCHAR(128) NOT NULL,
              status VARCHAR(32) NOT NULL DEFAULT 'active',
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 13. poll_options
          await client.query(`
            CREATE TABLE IF NOT EXISTS poll_options (
              id VARCHAR(128) PRIMARY KEY,
              poll_id VARCHAR(128) NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
              text TEXT NOT NULL,
              order_index INT DEFAULT 0
            )
          `);

          // 14. poll_votes
          await client.query(`
            CREATE TABLE IF NOT EXISTS poll_votes (
              id VARCHAR(128) PRIMARY KEY,
              poll_id VARCHAR(128) NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
              option_id VARCHAR(128) NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
              user_id VARCHAR(128) NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              CONSTRAINT unq_poll_vote UNIQUE(poll_id, user_id)
            )
          `);

          // 15. questions (Q&A)
          await client.query(`
            CREATE TABLE IF NOT EXISTS questions (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              question TEXT NOT NULL,
              asked_by VARCHAR(128) NOT NULL,
              answered BOOLEAN DEFAULT FALSE,
              answer TEXT,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 16. question_votes
          await client.query(`
            CREATE TABLE IF NOT EXISTS question_votes (
              id VARCHAR(128) PRIMARY KEY,
              question_id VARCHAR(128) NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
              user_id VARCHAR(128) NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              CONSTRAINT unq_question_vote UNIQUE(question_id, user_id)
            )
          `);

          // 17. agenda_items
          await client.query(`
            CREATE TABLE IF NOT EXISTS agenda_items (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              title TEXT NOT NULL,
              duration_minutes INT DEFAULT 15,
              presenter VARCHAR(255) DEFAULT '',
              completed BOOLEAN DEFAULT FALSE,
              notes TEXT,
              order_index INT DEFAULT 0,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 18. meeting_decisions
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_decisions (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              topic TEXT NOT NULL,
              decision TEXT NOT NULL,
              made_by VARCHAR(255) NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 19. action_items
          await client.query(`
            CREATE TABLE IF NOT EXISTS action_items (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              task TEXT NOT NULL,
              assignee VARCHAR(255) DEFAULT '',
              due_date VARCHAR(64) DEFAULT '',
              completed BOOLEAN DEFAULT FALSE,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 20. attendance_sessions
          await client.query(`
            CREATE TABLE IF NOT EXISTS attendance_sessions (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              participant_id VARCHAR(128) NOT NULL,
              name VARCHAR(255) NOT NULL,
              role VARCHAR(64) NOT NULL,
              joined_at TIMESTAMPTZ DEFAULT NOW(),
              left_at TIMESTAMPTZ,
              duration_minutes INT DEFAULT 0
            )
          `);

          // 21. meeting_notes
          await client.query(`
            CREATE TABLE IF NOT EXISTS meeting_notes (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              content TEXT NOT NULL DEFAULT '',
              author_id VARCHAR(128),
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 22. whiteboards
          await client.query(`
            CREATE TABLE IF NOT EXISTS whiteboards (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              data TEXT NOT NULL DEFAULT '',
              sticky_notes JSONB DEFAULT '[]'::jsonb,
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 23. files
          await client.query(`
            CREATE TABLE IF NOT EXISTS files (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) REFERENCES meetings(id) ON DELETE CASCADE,
              name VARCHAR(255) NOT NULL,
              size_bytes BIGINT DEFAULT 0,
              type VARCHAR(128) DEFAULT '',
              url TEXT NOT NULL,
              storage_key VARCHAR(255),
              uploaded_by_id VARCHAR(128),
              uploaded_by VARCHAR(255) NOT NULL,
              uploaded_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);
          await client.query(`ALTER TABLE files ADD COLUMN IF NOT EXISTS storage_key VARCHAR(255)`);
          await client.query(`ALTER TABLE files ADD COLUMN IF NOT EXISTS uploaded_by_id VARCHAR(128)`);

          // 23b. file_objects (Private DB-backed object storage when external S3 is not configured)
          await client.query(`
            CREATE TABLE IF NOT EXISTS file_objects (
              storage_key VARCHAR(255) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              mime_type VARCHAR(255) NOT NULL DEFAULT 'application/octet-stream',
              size_bytes BIGINT NOT NULL DEFAULT 0,
              data BYTEA NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // Drop legacy recordings table if present
          await client.query(`DROP TABLE IF EXISTS recordings CASCADE`);

          // 25. transcripts
          await client.query(`
            CREATE TABLE IF NOT EXISTS transcripts (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              language VARCHAR(32) DEFAULT 'en-US',
              full_text TEXT DEFAULT '',
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 26. transcript_segments
          await client.query(`
            CREATE TABLE IF NOT EXISTS transcript_segments (
              id VARCHAR(128) PRIMARY KEY,
              transcript_id VARCHAR(128) NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
              speaker_id VARCHAR(128),
              speaker_name VARCHAR(255) NOT NULL,
              text TEXT NOT NULL,
              start_time_seconds FLOAT DEFAULT 0,
              end_time_seconds FLOAT DEFAULT 0,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 27. breakout_rooms
          await client.query(`
            CREATE TABLE IF NOT EXISTS breakout_rooms (
              id VARCHAR(128) PRIMARY KEY,
              meeting_id VARCHAR(128) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
              name VARCHAR(255) NOT NULL,
              room_index INT DEFAULT 1,
              status VARCHAR(32) DEFAULT 'active',
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 28. breakout_participants
          await client.query(`
            CREATE TABLE IF NOT EXISTS breakout_participants (
              id VARCHAR(128) PRIMARY KEY,
              breakout_room_id VARCHAR(128) NOT NULL REFERENCES breakout_rooms(id) ON DELETE CASCADE,
              participant_id VARCHAR(128) NOT NULL,
              joined_at TIMESTAMPTZ DEFAULT NOW(),
              CONSTRAINT unq_breakout_participant UNIQUE(breakout_room_id, participant_id)
            )
          `);

          // 29. rooms (Persistent Rooms)
          await client.query(`
            CREATE TABLE IF NOT EXISTS rooms (
              id VARCHAR(128) PRIMARY KEY,
              code VARCHAR(64) UNIQUE,
              name VARCHAR(255) NOT NULL,
              description TEXT DEFAULT '',
              owner_user_id VARCHAR(128) REFERENCES users(id) ON DELETE SET NULL,
              is_locked BOOLEAN DEFAULT FALSE,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 30. room_members
          await client.query(`
            CREATE TABLE IF NOT EXISTS room_members (
              id VARCHAR(128) PRIMARY KEY,
              room_id VARCHAR(128) NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
              user_id VARCHAR(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              role VARCHAR(32) DEFAULT 'member',
              joined_at TIMESTAMPTZ DEFAULT NOW(),
              CONSTRAINT unq_room_member UNIQUE(room_id, user_id)
            )
          `);

          // 31. organizations
          await client.query(`
            CREATE TABLE IF NOT EXISTS organizations (
              id VARCHAR(128) PRIMARY KEY,
              name VARCHAR(255) NOT NULL,
              handle VARCHAR(128) UNIQUE,
              description TEXT DEFAULT '',
              avatar_url TEXT,
              owner_user_id VARCHAR(128) REFERENCES users(id) ON DELETE SET NULL,
              created_at TIMESTAMPTZ DEFAULT NOW(),
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 32. organization_members
          await client.query(`
            CREATE TABLE IF NOT EXISTS organization_members (
              id VARCHAR(128) PRIMARY KEY,
              organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
              user_id VARCHAR(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              role VARCHAR(32) DEFAULT 'member',
              joined_at TIMESTAMPTZ DEFAULT NOW(),
              CONSTRAINT unq_organization_member UNIQUE(organization_id, user_id)
            )
          `);

          // 33. ideas (Community feature requests & ideas)
          await client.query(`
            CREATE TABLE IF NOT EXISTS ideas (
              id VARCHAR(128) PRIMARY KEY,
              title VARCHAR(255) NOT NULL,
              description TEXT DEFAULT '',
              category VARCHAR(64) DEFAULT 'Feature',
              status VARCHAR(32) DEFAULT 'Open',
              author_id VARCHAR(128),
              author_name VARCHAR(255) NOT NULL DEFAULT 'Community Member',
              created_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 34. changelog_entries
          await client.query(`
            CREATE TABLE IF NOT EXISTS changelog_entries (
              id VARCHAR(128) PRIMARY KEY,
              version VARCHAR(32) NOT NULL,
              date_label VARCHAR(64) NOT NULL,
              title VARCHAR(255) NOT NULL,
              summary TEXT DEFAULT '',
              highlights_json TEXT DEFAULT '[]',
              created_at TIMESTAMPTZ DEFAULT NOW(),
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 35. admin_config (Internal key-value seed state, e.g. changelog seed flag)
          await client.query(`
            CREATE TABLE IF NOT EXISTS admin_config (
              key VARCHAR(128) PRIMARY KEY,
              value TEXT NOT NULL,
              updated_at TIMESTAMPTZ DEFAULT NOW()
            )
          `);

          // 36. newsletter_subscriptions (Optional opt-in email/user subscription store purged on account deletion)
          await client.query(`
            CREATE TABLE IF NOT EXISTS newsletter_subscriptions (
              id VARCHAR(128) PRIMARY KEY,
              user_id VARCHAR(128) REFERENCES users(id) ON DELETE SET NULL,
              email VARCHAR(255) NOT NULL,
              status VARCHAR(32) NOT NULL DEFAULT 'active',
              created_at TIMESTAMPTZ DEFAULT NOW(),
              updated_at TIMESTAMPTZ DEFAULT NOW(),
              CONSTRAINT unq_newsletter_email UNIQUE(email)
            )
          `);
          await client.query(
            `CREATE INDEX IF NOT EXISTS idx_newsletter_subscriptions_user_id ON newsletter_subscriptions(user_id)`
          );
          await client.query(
            `CREATE INDEX IF NOT EXISTS idx_newsletter_subscriptions_email_lower ON newsletter_subscriptions (LOWER(email))`
          );

          // Clean up old legacy tables and deprecated recording metadata if any
          await client.query(`DROP TABLE IF EXISTS idea_votes CASCADE`);
          await client.query(`DROP TABLE IF EXISTS orea_meetings CASCADE`);
          await client.query(`DROP TABLE IF EXISTS orea_rooms CASCADE`);
          await client.query(`
            UPDATE meeting_settings
            SET settings = (
              (settings - 'recording')
              || CASE WHEN jsonb_typeof(settings->'participants') = 'object' THEN jsonb_build_object('participants', (settings->'participants') - 'record') ELSE '{}'::jsonb END
              || CASE WHEN jsonb_typeof(settings->'privacy') = 'object' THEN jsonb_build_object('privacy', (settings->'privacy') - 'recordingVisibility') ELSE '{}'::jsonb END
            ),
            updated_at = NOW()
            WHERE settings ? 'recording'
               OR (jsonb_typeof(settings->'participants') = 'object' AND (settings->'participants') ? 'record')
               OR (jsonb_typeof(settings->'privacy') = 'object' AND (settings->'privacy') ? 'recordingVisibility')
          `);
          await client.query(`
            UPDATE changelog_entries
            SET highlights_json = REPLACE(
              highlights_json,
              'Peer-to-peer audio, video, screen sharing, and local recording.',
              'Peer-to-peer audio, video, and real-time screen sharing.'
            ),
            updated_at = NOW()
            WHERE id = 'chg_seed_1_1'
              AND highlights_json LIKE '%local recording%'
          `);

          await client.query('COMMIT');
          this.usePostgres = true;
          console.log('[DB] PostgreSQL normalized relational schema initialized successfully.');
        } catch (schemaErr) {
          await client.query('ROLLBACK').catch(() => {});
          if (this.isProduction) {
            throw schemaErr;
          }
          console.warn('[DB] PostgreSQL table initialization failed, falling back to in-memory store (non-production):', schemaErr);
          this.usePostgres = false;
        } finally {
          client.release();
        }
      } catch (connErr) {
        if (this.isProduction) {
          throw connErr;
        }
        console.warn('[DB] PostgreSQL connection error, falling back to in-memory store (non-production):', connErr);
        this.usePostgres = false;
      }
    } else {
      if (this.isProduction) {
        throw new Error('[DB] FATAL: PostgreSQL pool unavailable in production.');
      }
      this.usePostgres = false;
    }

    await this.seedInitialChangelogIfNeeded();
    await this.cleanupInactiveGuests();
    this.startGuestCleanupTimer();
    console.log(`[DB] Database ready (Mode: ${this.usePostgres ? 'PostgreSQL Relational' : 'In-Memory Relational'}).`);
  }

  private startGuestCleanupTimer(): void {
    if (!this.cleanupTimer) {
      this.cleanupTimer = setInterval(() => {
        this.cleanupInactiveGuests().catch((err) => {
          console.error('[DB] Error during guest inactivity cleanup:', err);
        });
      }, 30 * 60 * 1000);
    }
  }

  // 72-Hour Inactivity Cleanup for Guests
  public async cleanupInactiveGuests(): Promise<number> {
    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(`
          DELETE FROM guest_sessions
          WHERE (expires_at IS NOT NULL AND expires_at < NOW())
             OR guest_id IN (
               SELECT id FROM guest_identities WHERE last_seen < NOW() - INTERVAL '72 hours'
             )
        `);
        const res = await this.pool.query(`
          DELETE FROM guest_identities
          WHERE last_seen < NOW() - INTERVAL '72 hours'
          RETURNING id
        `);
        if (res.rowCount && res.rowCount > 0) {
          console.log(`[DB] Cleaned up ${res.rowCount} inactive guest identities (> 72h inactivity).`);
        }
        return res.rowCount || 0;
      } catch (err) {
        console.error('[DB] Failed to cleanup inactive guests in PostgreSQL:', err);
        if (this.isProduction) throw err;
      }
    }

    const nowMs = Date.now();
    const cutoff = nowMs - 72 * 60 * 60 * 1000;
    let count = 0;
    for (const [id, guest] of this.memGuestIdentities.entries()) {
      const lastSeenTime = new Date(guest.last_seen).getTime();
      if (lastSeenTime < cutoff) {
        this.memGuestIdentities.delete(id);
        for (const [token, sess] of this.memGuestSessions.entries()) {
          if (sess.guest_id === id) {
            this.memGuestSessions.delete(token);
          }
        }
        count++;
      }
    }
    for (const [token, sess] of this.memGuestSessions.entries()) {
      if ((sess.expires_at && new Date(sess.expires_at).getTime() <= nowMs) || !this.memGuestIdentities.has(sess.guest_id)) {
        this.memGuestSessions.delete(token);
      }
    }
    return count;
  }

  // Google OAuth permanent user
  public async createOrUpdateGoogleUser(name: string, email: string, avatarUrl?: string, googleSub?: string): Promise<UserRow> {
    const normalizedEmail = email.toLowerCase().trim();
    const handle = '';
    const now = new Date().toISOString();

    if (this.usePostgres && this.pool) {
      try {
        let existing: UserRow | null = null;
        if (googleSub) {
          const subRes = await this.pool.query(
            `SELECT id, google_sub, name, email, handle, avatar_url, created_at, last_seen FROM users WHERE google_sub = $1 LIMIT 1`,
            [googleSub]
          );
          if (subRes.rows.length > 0) {
            const row = subRes.rows[0];
            existing = {
              id: row.id,
              google_sub: row.google_sub || googleSub,
              name: row.name,
              email: row.email,
              handle: '',
              avatar_url: row.avatar_url || null,
              created_at: new Date(row.created_at).toISOString(),
              last_seen: row.last_seen ? new Date(row.last_seen).toISOString() : undefined,
              isGuest: false
            };
          }
        }
        if (!existing) {
          existing = await this.getUserByEmail(normalizedEmail);
        }

        if (existing) {
          await this.pool.query(
            `UPDATE users
             SET name = $1, avatar_url = COALESCE($2, avatar_url), google_sub = COALESCE($3, google_sub), last_seen = NOW()
             WHERE id = $4`,
            [name.trim(), avatarUrl || null, googleSub || null, existing.id]
          );
          return {
            ...existing,
            name: name.trim(),
            google_sub: googleSub || existing.google_sub,
            avatar_url: avatarUrl || existing.avatar_url,
            handle: '',
            last_seen: now,
            isGuest: false
          };
        }

        const id = googleSub ? `usr_${googleSub}` : `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const user: UserRow = {
          id,
          google_sub: googleSub || null,
          name: name.trim(),
          email: normalizedEmail,
          handle,
          avatar_url: avatarUrl || null,
          created_at: now,
          last_seen: now,
          isGuest: false
        };

        await this.pool.query(
          `INSERT INTO users (id, google_sub, name, email, handle, avatar_url, created_at, last_seen)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
             google_sub = COALESCE(EXCLUDED.google_sub, users.google_sub),
             last_seen = NOW()`,
          [id, googleSub || null, user.name, normalizedEmail, handle, avatarUrl || null, now, now]
        );

        return user;
      } catch (err) {
        console.error('[DB] PostgreSQL createOrUpdateGoogleUser error:', err);
        if (this.isProduction) throw err;
      }
    }

    // In-memory
    let existingUser: UserRow | null = null;
    for (const u of this.memUsers.values()) {
      if ((googleSub && u.google_sub === googleSub) || u.email === normalizedEmail) {
        existingUser = u;
        break;
      }
    }

    if (existingUser) {
      existingUser.name = name.trim();
      if (avatarUrl) existingUser.avatar_url = avatarUrl;
      if (googleSub) existingUser.google_sub = googleSub;
      existingUser.handle = '';
      existingUser.last_seen = now;
      return { ...existingUser, handle: '' };
    }

    const id = googleSub ? `usr_${googleSub}` : `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const user: UserRow = {
      id,
      google_sub: googleSub || null,
      name: name.trim(),
      email: normalizedEmail,
      handle,
      avatar_url: avatarUrl || null,
      created_at: now,
      last_seen: now,
      isGuest: false
    };
    this.memUsers.set(id, user);
    return { ...user };
  }

  // Xaccount OAuth permanent user
  public async createOrUpdateXaccountUser(profile: {
    xaccountId: string;
    name: string;
    username?: string;
    email?: string | null;
    avatarUrl?: string | null;
    verified?: boolean;
  }): Promise<UserRow> {
    const cleanXaccountId = profile.xaccountId.trim();
    const cleanName = (profile.name || profile.username || 'Xaccount User').trim().slice(0, 120);
    const handle = '';
    const normalizedEmail =
      profile.email && profile.email.trim() && profile.verified !== false
        ? profile.email.toLowerCase().trim()
        : null;
    const now = new Date().toISOString();

    if (this.usePostgres && this.pool) {
      try {
        let existing: UserRow | null = null;
        const xaccRes = await this.pool.query(
          `SELECT id, google_sub, xaccount_id, name, email, handle, avatar_url, created_at, last_seen FROM users WHERE xaccount_id = $1 LIMIT 1`,
          [cleanXaccountId]
        );
        if (xaccRes.rows.length > 0) {
          const row = xaccRes.rows[0];
          existing = {
            id: row.id,
            google_sub: row.google_sub || null,
            xaccount_id: row.xaccount_id || cleanXaccountId,
            name: row.name,
            email: row.email,
            handle: '',
            avatar_url: row.avatar_url || null,
            created_at: new Date(row.created_at).toISOString(),
            last_seen: row.last_seen ? new Date(row.last_seen).toISOString() : undefined,
            isGuest: false
          };
        }
        if (!existing && normalizedEmail) {
          existing = await this.getUserByEmail(normalizedEmail);
        }

        if (existing) {
          let emailToSet: string | null = existing.email;
          if (!emailToSet && normalizedEmail) {
            const emailOwner = await this.getUserByEmail(normalizedEmail);
            if (!emailOwner || emailOwner.id === existing.id) {
              emailToSet = normalizedEmail;
            }
          }
          await this.pool.query(
            `UPDATE users
             SET name = $1,
                 handle = '',
                 avatar_url = COALESCE($2, avatar_url),
                 xaccount_id = COALESCE(xaccount_id, $3),
                 email = COALESCE(email, $4),
                 last_seen = NOW()
             WHERE id = $5`,
            [cleanName, profile.avatarUrl || null, cleanXaccountId, emailToSet, existing.id]
          );
          return {
            ...existing,
            name: cleanName,
            handle: '',
            xaccount_id: existing.xaccount_id || cleanXaccountId,
            email: emailToSet,
            avatar_url: profile.avatarUrl || existing.avatar_url,
            last_seen: now,
            isGuest: false
          };
        }

        const safeIdSuffix = cleanXaccountId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
        const id = `usr_xacc_${safeIdSuffix || crypto.randomBytes(6).toString('hex')}`;
        const user: UserRow = {
          id,
          google_sub: null,
          xaccount_id: cleanXaccountId,
          name: cleanName,
          email: normalizedEmail,
          handle,
          avatar_url: profile.avatarUrl || null,
          created_at: now,
          last_seen: now,
          isGuest: false
        };

        await this.pool.query(
          `INSERT INTO users (id, xaccount_id, name, email, handle, avatar_url, created_at, last_seen)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             handle = EXCLUDED.handle,
             avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
             xaccount_id = COALESCE(EXCLUDED.xaccount_id, users.xaccount_id),
             email = COALESCE(users.email, EXCLUDED.email),
             last_seen = NOW()`,
          [id, cleanXaccountId, user.name, normalizedEmail, handle, profile.avatarUrl || null, now, now]
        );

        return user;
      } catch (err) {
        console.error('[DB] PostgreSQL createOrUpdateXaccountUser error:', err);
        if (this.isProduction) throw err;
      }
    }

    // In-memory fallback
    let existingUser: UserRow | null = null;
    for (const u of this.memUsers.values()) {
      if (u.xaccount_id === cleanXaccountId || (normalizedEmail && u.email === normalizedEmail)) {
        existingUser = u;
        break;
      }
    }

    if (existingUser) {
      existingUser.name = cleanName;
      existingUser.handle = '';
      if (profile.avatarUrl) existingUser.avatar_url = profile.avatarUrl;
      if (!existingUser.xaccount_id) existingUser.xaccount_id = cleanXaccountId;
      if (!existingUser.email && normalizedEmail) existingUser.email = normalizedEmail;
      existingUser.last_seen = now;
      return { ...existingUser };
    }

    const safeIdSuffix = cleanXaccountId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
    const id = `usr_xacc_${safeIdSuffix || crypto.randomBytes(6).toString('hex')}`;
    const user: UserRow = {
      id,
      google_sub: null,
      xaccount_id: cleanXaccountId,
      name: cleanName,
      email: normalizedEmail,
      handle,
      avatar_url: profile.avatarUrl || null,
      created_at: now,
      last_seen: now,
      isGuest: false
    };
    this.memUsers.set(id, user);
    return { ...user };
  }

  private hashToken(token: string): string {
    if (!token) return '';
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  // Temporary Guest User creation
  public async createGuestUser(displayName: string): Promise<{ user: UserRow; token: string }> {
    const cleanName = displayName.trim() || 'Guest';
    const guestId = `guest_${crypto.randomBytes(6).toString('hex')}`;
    const rawToken = `gsess_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + 72 * 60 * 60 * 1000).toISOString(); // 72h lifecycle

    if (this.usePostgres && this.pool) {
      try {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');

          await client.query(
            `INSERT INTO guest_identities (id, display_name, created_at, last_seen)
             VALUES ($1, $2, $3, $3)`,
            [guestId, cleanName, nowIso]
          );

          await client.query(
            `INSERT INTO guest_sessions (token, token_hash, guest_id, created_at, last_seen, last_seen_at, expires_at)
             VALUES ($1, $2, $3, $4, $4, $4, $5)`,
            [tokenHash, tokenHash, guestId, nowIso, expiresAtIso]
          );

          await client.query('COMMIT');

          const user: UserRow = {
            id: guestId,
            name: cleanName,
            email: null,
            handle: '',
            created_at: nowIso,
            last_seen: nowIso,
            isGuest: true
          };

          return { user, token: rawToken };
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      } catch (err) {
        console.error('[DB] PostgreSQL createGuestUser error:', err);
        if (this.isProduction) throw err;
      }
    }

    // In-memory fallback
    this.memGuestIdentities.set(guestId, {
      id: guestId,
      display_name: cleanName,
      created_at: nowIso,
      last_seen: nowIso
    });
    this.memGuestSessions.set(tokenHash, {
      token: tokenHash,
      token_hash: tokenHash,
      guest_id: guestId,
      created_at: nowIso,
      last_seen: nowIso,
      last_seen_at: nowIso,
      expires_at: expiresAtIso
    });

    const user: UserRow = {
      id: guestId,
      name: cleanName,
      email: null,
      handle: '',
      created_at: nowIso,
      last_seen: nowIso,
      isGuest: true
    };
    return { user, token: rawToken };
  }

  public async getUserByEmail(email: string): Promise<UserRow | null> {
    const normalizedEmail = email.toLowerCase().trim();
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `SELECT id, google_sub, xaccount_id, name, email, handle, avatar_url, created_at, last_seen FROM users WHERE email = $1 LIMIT 1`,
          [normalizedEmail]
        );
        if (res.rows.length > 0) {
          const row = res.rows[0];
          return {
            id: row.id,
            google_sub: row.google_sub || null,
            xaccount_id: row.xaccount_id || null,
            name: row.name,
            email: row.email,
            handle: '',
            avatar_url: row.avatar_url || null,
            created_at: new Date(row.created_at).toISOString(),
            last_seen: row.last_seen ? new Date(row.last_seen).toISOString() : undefined,
            isGuest: false
          };
        }
        return null;
      } catch (err) {
        console.error('[DB] PostgreSQL getUserByEmail error:', err);
        if (this.isProduction) throw err;
      }
    }

    for (const u of this.memUsers.values()) {
      if (u.email === normalizedEmail) {
        return {
          ...u,
          handle: ''
        };
      }
    }
    return null;
  }

  public async getUserById(id: string): Promise<UserRow | null> {
    if (id.startsWith('guest_')) {
      if (this.usePostgres && this.pool) {
        try {
          const res = await this.pool.query(
            `SELECT id, display_name, created_at, last_seen
             FROM guest_identities
             WHERE id = $1 AND last_seen >= NOW() - INTERVAL '72 hours'
             LIMIT 1`,
            [id]
          );
          if (res.rows.length > 0) {
            const row = res.rows[0];
            return {
              id: row.id,
              name: row.display_name,
              email: null,
              handle: '',
              created_at: new Date(row.created_at).toISOString(),
              last_seen: new Date(row.last_seen).toISOString(),
              isGuest: true
            };
          }
          return null;
        } catch (err) {
          console.error('[DB] PostgreSQL getUserById (guest) error:', err);
          if (this.isProduction) throw err;
        }
      }

      const g = this.memGuestIdentities.get(id);
      if (g) {
        return {
          id: g.id,
          name: g.display_name,
          email: null,
          handle: '',
          created_at: g.created_at,
          last_seen: g.last_seen,
          isGuest: true
        };
      }
      return null;
    }

    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `SELECT id, google_sub, xaccount_id, name, email, handle, avatar_url, created_at, last_seen FROM users WHERE id = $1 LIMIT 1`,
          [id]
        );
        if (res.rows.length > 0) {
          const row = res.rows[0];
          return {
            id: row.id,
            google_sub: row.google_sub || null,
            xaccount_id: row.xaccount_id || null,
            name: row.name,
            email: row.email,
            handle: '',
            avatar_url: row.avatar_url || null,
            created_at: new Date(row.created_at).toISOString(),
            last_seen: row.last_seen ? new Date(row.last_seen).toISOString() : undefined,
            isGuest: false
          };
        }
        return null;
      } catch (err) {
        console.error('[DB] PostgreSQL getUserById error:', err);
        if (this.isProduction) throw err;
      }
    }

    const u = this.memUsers.get(id);
    return u ? { ...u } : null;
  }

  public async getUserByToken(rawToken: string): Promise<UserRow | null> {
    if (!rawToken) return null;
    const tokenHash = this.hashToken(rawToken);

    if (this.usePostgres && this.pool) {
      try {
        // 1. Check guest sessions
        if (rawToken.startsWith('gsess_')) {
          const res = await this.pool.query(
            `SELECT g.id, g.display_name, g.created_at, g.last_seen, s.token_hash
             FROM guest_sessions s
             JOIN guest_identities g ON s.guest_id = g.id
             WHERE (s.token_hash = $1 OR s.token = $2 OR s.token = $1)
               AND (s.revoked_at IS NULL)
               AND (s.expires_at IS NULL OR s.expires_at > NOW())
               AND (g.last_seen >= NOW() - INTERVAL '72 hours')
             LIMIT 1`,
            [tokenHash, rawToken]
          );
          if (res.rows.length > 0) {
            const row = res.rows[0];
            const lastSeenTime = row.last_seen ? new Date(row.last_seen).getTime() : 0;
            if (Date.now() - lastSeenTime > 60000) {
              this.pool.query(`UPDATE guest_identities SET last_seen = NOW() WHERE id = $1`, [row.id]).catch(() => {});
              this.pool.query(
                `UPDATE guest_sessions SET last_seen = NOW(), last_seen_at = NOW() WHERE token_hash = $1 OR token = $2 OR token = $1`,
                [tokenHash, rawToken]
              ).catch(() => {});
            }

            return {
              id: row.id,
              name: row.display_name,
              email: null,
              handle: '',
              created_at: new Date(row.created_at).toISOString(),
              last_seen: new Date().toISOString(),
              isGuest: true
            };
          }
          return null;
        }

        // 2. Check permanent Google user sessions
        const res = await this.pool.query(
          `SELECT u.id, u.google_sub, u.xaccount_id, u.name, u.email, u.handle, u.avatar_url, u.created_at, u.last_seen
           FROM sessions s
           JOIN users u ON s.user_id = u.id
           WHERE (s.token_hash = $1 OR s.token = $2 OR s.token = $1)
             AND (s.revoked_at IS NULL)
             AND (s.expires_at IS NULL OR s.expires_at > NOW())
           LIMIT 1`,
          [tokenHash, rawToken]
        );

        if (res.rows.length > 0) {
          const row = res.rows[0];
          const lastSeenTime = row.last_seen ? new Date(row.last_seen).getTime() : 0;
          if (Date.now() - lastSeenTime > 60000) {
            this.pool.query(`UPDATE users SET last_seen = NOW() WHERE id = $1`, [row.id]).catch(() => {});
            this.pool.query(
              `UPDATE sessions SET last_seen = NOW(), last_seen_at = NOW() WHERE token_hash = $1 OR token = $2 OR token = $1`,
              [tokenHash, rawToken]
            ).catch(() => {});
          }

          return {
            id: row.id,
            google_sub: row.google_sub || null,
            xaccount_id: row.xaccount_id || null,
            name: row.name,
            email: row.email,
            handle: '',
            avatar_url: row.avatar_url || null,
            created_at: new Date(row.created_at).toISOString(),
            last_seen: new Date().toISOString(),
            isGuest: false
          };
        }
      } catch (err) {
        console.error('[DB] PostgreSQL getUserByToken error:', err);
        if (this.isProduction) throw err;
      }
    }

    // In-memory fallback
    if (rawToken.startsWith('gsess_')) {
      const gSess = this.memGuestSessions.get(tokenHash) || this.memGuestSessions.get(rawToken);
      if (gSess && !gSess.revoked_at && (!gSess.expires_at || new Date(gSess.expires_at).getTime() > Date.now())) {
        const g = this.memGuestIdentities.get(gSess.guest_id);
        if (g) {
          const now = new Date().toISOString();
          g.last_seen = now;
          gSess.last_seen = now;
          gSess.last_seen_at = now;
          return {
            id: g.id,
            name: g.display_name,
            email: null,
            handle: '',
            created_at: g.created_at,
            last_seen: g.last_seen,
            isGuest: true
          };
        }
      }
      return null;
    }

    const sess = this.memSessions.get(tokenHash) || this.memSessions.get(rawToken);
    if (sess && !sess.revoked_at && (!sess.expires_at || new Date(sess.expires_at).getTime() > Date.now())) {
      const u = this.memUsers.get(sess.user_id);
      if (u) {
        const now = new Date().toISOString();
        u.last_seen = now;
        sess.last_seen = now;
        sess.last_seen_at = now;
        return {
          ...u,
          handle: ''
        };
      }
    }

    return null;
  }

  public async updateUser(id: string, updates: { name?: string }): Promise<UserRow | null> {
    if (id.startsWith('guest_')) {
      if (updates.name && updates.name.trim()) {
        const cleanName = updates.name.trim();
        if (this.usePostgres && this.pool) {
          try {
            const res = await this.pool.query(
              `UPDATE guest_identities SET display_name = $1, last_seen = NOW() WHERE id = $2 RETURNING id, display_name, created_at, last_seen`,
              [cleanName, id]
            );
            if (res.rows.length > 0) {
              const row = res.rows[0];
              return {
                id: row.id,
                name: row.display_name,
                email: null,
                handle: '',
                created_at: new Date(row.created_at).toISOString(),
                last_seen: new Date(row.last_seen).toISOString(),
                isGuest: true
              };
            }
          } catch (err) {
            console.error('[DB] PostgreSQL updateUser guest error:', err);
            if (this.isProduction) throw err;
          }
        }

        const g = this.memGuestIdentities.get(id);
        if (g) {
          g.display_name = cleanName;
          g.last_seen = new Date().toISOString();
          return {
            id: g.id,
            name: g.display_name,
            email: null,
            handle: '',
            created_at: g.created_at,
            last_seen: g.last_seen,
            isGuest: true
          };
        }
      }
      return this.getUserById(id);
    }

    const current = await this.getUserById(id);
    if (!current) return null;

    const newName = updates.name ? updates.name.trim() : current.name;
    const newHandle = '';

    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `UPDATE users SET name = $1, handle = $2, last_seen = NOW() WHERE id = $3 RETURNING id, name, email, handle, avatar_url, created_at, last_seen`,
          [newName, newHandle, id]
        );
        if (res.rows.length > 0) {
          const row = res.rows[0];
          return {
            id: row.id,
            name: row.name,
            email: row.email,
            handle: '',
            avatar_url: row.avatar_url || null,
            created_at: new Date(row.created_at).toISOString(),
            last_seen: new Date(row.last_seen).toISOString(),
            isGuest: false
          };
        }
      } catch (err) {
        console.error('[DB] PostgreSQL updateUser error:', err);
        if (this.isProduction) throw err;
      }
    }

    const u = this.memUsers.get(id);
    if (u) {
      u.name = newName;
      u.handle = newHandle;
      u.last_seen = new Date().toISOString();
      return {
        ...u,
        handle: ''
      };
    }

    return null;
  }

  // Sessions
  public async createSession(
    userId: string,
    meta?: { userAgent?: string; ipAddress?: string }
  ): Promise<string> {
    const rawToken = `tok_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = this.hashToken(rawToken);
    const sessionId = `sess_${crypto.randomBytes(8).toString('hex')}`;
    const userAgent = meta?.userAgent ? meta.userAgent.slice(0, 512) : null;
    const ipAddress = meta?.ipAddress ? meta.ipAddress.replace(/^::ffff:/, '').slice(0, 128) : null;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(); // 30-day session

    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO sessions (token, id, token_hash, user_id, user_agent, ip_address, created_at, last_seen, last_seen_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7, $8)`,
          [tokenHash, sessionId, tokenHash, userId, userAgent, ipAddress, nowIso, expiresAtIso]
        );
        return rawToken;
      } catch (err) {
        console.error('[DB] PostgreSQL createSession error:', err);
        if (this.isProduction) throw err;
      }
    }

    this.memSessions.set(tokenHash, {
      id: sessionId,
      token: tokenHash,
      token_hash: tokenHash,
      user_id: userId,
      user_agent: userAgent,
      ip_address: ipAddress,
      created_at: nowIso,
      last_seen: nowIso,
      last_seen_at: nowIso,
      expires_at: expiresAtIso
    });
    return rawToken;
  }

  public async getUserSessions(
    userId: string,
    currentRawToken?: string
  ): Promise<Array<{
    id: string;
    userAgent: string | null;
    ipAddress: string | null;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string | null;
    isCurrent: boolean;
  }>> {
    const currentHash = currentRawToken ? this.hashToken(currentRawToken) : '';

    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `SELECT id, token, token_hash, user_agent, ip_address, created_at, last_seen, last_seen_at, expires_at
           FROM sessions
           WHERE user_id = $1
             AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > NOW())
           ORDER BY COALESCE(last_seen_at, last_seen, created_at) DESC`,
          [userId]
        );
        return res.rows.map((r) => {
          const isCurrent = Boolean(
            currentHash &&
            (r.token_hash === currentHash || r.token === currentRawToken || r.token === currentHash)
          );
          const sessId = r.id || `sess_${String(r.token_hash || r.token || '').slice(0, 16)}`;
          return {
            id: sessId,
            userAgent: r.user_agent || null,
            ipAddress: r.ip_address || null,
            createdAt: new Date(r.created_at).toISOString(),
            lastSeenAt: new Date(r.last_seen_at || r.last_seen || r.created_at).toISOString(),
            expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
            isCurrent
          };
        });
      } catch (err) {
        console.error('[DB] PostgreSQL getUserSessions error:', err);
        if (this.isProduction) throw err;
      }
    }

    const list: Array<{
      id: string;
      userAgent: string | null;
      ipAddress: string | null;
      createdAt: string;
      lastSeenAt: string;
      expiresAt: string | null;
      isCurrent: boolean;
    }> = [];
    const nowMs = Date.now();
    for (const s of this.memSessions.values()) {
      if (s.user_id !== userId) continue;
      if (s.revoked_at) continue;
      if (s.expires_at && new Date(s.expires_at).getTime() <= nowMs) continue;
      const isCurrent = Boolean(
        currentHash &&
        (s.token_hash === currentHash || s.token === currentRawToken || s.token === currentHash)
      );
      list.push({
        id: s.id || `sess_${String(s.token_hash || s.token).slice(0, 16)}`,
        userAgent: s.user_agent || null,
        ipAddress: s.ip_address || null,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at || s.last_seen || s.created_at,
        expiresAt: s.expires_at || null,
        isCurrent
      });
    }
    return list.sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
  }

  public async revokeUserSessionById(
    userId: string,
    sessionId: string,
    currentRawToken?: string
  ): Promise<'revoked' | 'not_found' | 'is_current'> {
    const currentHash = currentRawToken ? this.hashToken(currentRawToken) : '';

    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `SELECT token, token_hash, id
           FROM sessions
           WHERE user_id = $1
             AND (id = $2 OR ('sess_' || SUBSTRING(COALESCE(token_hash, token) FROM 1 FOR 16)) = $2)
             AND revoked_at IS NULL
           LIMIT 1`,
          [userId, sessionId]
        );
        if (res.rowCount === 0) return 'not_found';
        const row = res.rows[0];
        const isCurrent = Boolean(
          currentHash &&
          (row.token_hash === currentHash || row.token === currentRawToken || row.token === currentHash)
        );
        if (isCurrent) return 'is_current';
        await this.pool.query(
          `DELETE FROM sessions WHERE user_id = $1 AND token = $2`,
          [userId, row.token]
        );
        return 'revoked';
      } catch (err) {
        console.error('[DB] PostgreSQL revokeUserSessionById error:', err);
        if (this.isProduction) throw err;
      }
    }

    for (const [k, s] of this.memSessions.entries()) {
      if (s.user_id !== userId) continue;
      const sId = s.id || `sess_${String(s.token_hash || s.token).slice(0, 16)}`;
      if (sId !== sessionId) continue;
      const isCurrent = Boolean(
        currentHash &&
        (s.token_hash === currentHash || s.token === currentRawToken || s.token === currentHash)
      );
      if (isCurrent) return 'is_current';
      this.memSessions.delete(k);
      return 'revoked';
    }
    return 'not_found';
  }

  public async revokeOtherUserSessions(userId: string, currentRawToken: string): Promise<number> {
    const currentHash = this.hashToken(currentRawToken);

    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `DELETE FROM sessions
           WHERE user_id = $1
             AND COALESCE(token_hash, '') <> $2
             AND token <> $3
             AND token <> $2`,
          [userId, currentHash, currentRawToken]
        );
        return res.rowCount || 0;
      } catch (err) {
        console.error('[DB] PostgreSQL revokeOtherUserSessions error:', err);
        if (this.isProduction) throw err;
      }
    }

    let count = 0;
    for (const [k, s] of this.memSessions.entries()) {
      if (s.user_id !== userId) continue;
      const isCurrent = s.token_hash === currentHash || s.token === currentRawToken || s.token === currentHash;
      if (!isCurrent) {
        this.memSessions.delete(k);
        count++;
      }
    }
    return count;
  }

  // Heartbeat - updates last_seen timestamp
  public async touchHeartbeat(rawToken: string): Promise<boolean> {
    if (!rawToken) return false;
    const user = await this.getUserByToken(rawToken);
    if (!user) return false;

    const tokenHash = this.hashToken(rawToken);

    if (this.usePostgres && this.pool) {
      try {
        if (user.isGuest) {
          await this.pool.query(`UPDATE guest_identities SET last_seen = NOW() WHERE id = $1`, [user.id]);
          await this.pool.query(
            `UPDATE guest_sessions SET last_seen = NOW(), last_seen_at = NOW() WHERE token_hash = $1 OR token = $2 OR token = $1`,
            [tokenHash, rawToken]
          );
        } else {
          await this.pool.query(`UPDATE users SET last_seen = NOW() WHERE id = $1`, [user.id]);
          await this.pool.query(
            `UPDATE sessions SET last_seen = NOW(), last_seen_at = NOW() WHERE token_hash = $1 OR token = $2 OR token = $1`,
            [tokenHash, rawToken]
          );
        }
        return true;
      } catch (err) {
        console.error('[DB] PostgreSQL touchHeartbeat error:', err);
        if (this.isProduction) throw err;
      }
    }

    const now = new Date().toISOString();
    if (user.isGuest) {
      const g = this.memGuestIdentities.get(user.id);
      if (g) g.last_seen = now;
      const gs = this.memGuestSessions.get(tokenHash) || this.memGuestSessions.get(rawToken);
      if (gs) {
        gs.last_seen = now;
        gs.last_seen_at = now;
      }
    } else {
      const u = this.memUsers.get(user.id);
      if (u) u.last_seen = now;
      const s = this.memSessions.get(tokenHash) || this.memSessions.get(rawToken);
      if (s) {
        s.last_seen = now;
        s.last_seen_at = now;
      }
    }
    return true;
  }

  // Logout / Invalidate
  public async deleteSession(rawToken: string): Promise<void> {
    if (!rawToken) return;
    const tokenHash = this.hashToken(rawToken);

    if (this.usePostgres && this.pool) {
      try {
        // Look up guest_id before deleting session
        const guestRes = await this.pool.query(
          `SELECT guest_id FROM guest_sessions WHERE token_hash = $1 OR token = $2 OR token = $1 LIMIT 1`,
          [tokenHash, rawToken]
        );
        const guestId = guestRes.rows[0]?.guest_id;

        // Delete session
        await this.pool.query(`DELETE FROM sessions WHERE token_hash = $1 OR token = $2 OR token = $1`, [tokenHash, rawToken]);
        await this.pool.query(`DELETE FROM guest_sessions WHERE token_hash = $1 OR token = $2 OR token = $1`, [tokenHash, rawToken]);

        // Delete guest identity if no remaining sessions exist
        if (guestId) {
          const countRes = await this.pool.query(`SELECT COUNT(*) as cnt FROM guest_sessions WHERE guest_id = $1`, [guestId]);
          if (parseInt(countRes.rows[0]?.cnt || '0', 10) === 0) {
            await this.pool.query(`DELETE FROM guest_identities WHERE id = $1`, [guestId]);
          }
        }
      } catch (err) {
        console.error('[DB] PostgreSQL deleteSession error:', err);
        if (this.isProduction) throw err;
      }
    }

    const gs = this.memGuestSessions.get(tokenHash) || this.memGuestSessions.get(rawToken);
    if (gs) {
      const guestId = gs.guest_id;
      this.memGuestSessions.delete(tokenHash);
      this.memGuestSessions.delete(rawToken);
      let remainingCount = 0;
      for (const sess of this.memGuestSessions.values()) {
        if (sess.guest_id === guestId) remainingCount++;
      }
      if (remainingCount === 0) {
        this.memGuestIdentities.delete(guestId);
      }
    }
    this.memSessions.delete(tokenHash);
    this.memSessions.delete(rawToken);
  }

  // Requirement 4: Background cleanup process for 72h inactive guests
  public async cleanupExpiredGuests(activeParticipantGuestIds: string[] = []): Promise<number> {
    let deletedCount = 0;
    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(
          `DELETE FROM guest_sessions
           WHERE (expires_at IS NOT NULL AND expires_at < NOW())
              OR guest_id IN (
                SELECT id FROM guest_identities
                WHERE last_seen < NOW() - INTERVAL '72 hours'
                  AND id NOT IN (SELECT unnest($1::text[]))
              )`,
          [activeParticipantGuestIds]
        );
        const res = await this.pool.query(
          `DELETE FROM guest_identities
           WHERE last_seen < NOW() - INTERVAL '72 hours'
             AND id NOT IN (SELECT unnest($1::text[]))
           RETURNING id`,
          [activeParticipantGuestIds]
        );
        deletedCount = res.rowCount || 0;
        if (deletedCount > 0) {
          console.log(`[DB Background Cleanup] Purged ${deletedCount} inactive guests older than 72 hours.`);
        }
        return deletedCount;
      } catch (err) {
        console.error('[DB] PostgreSQL cleanupExpiredGuests error:', err);
        if (this.isProduction) throw err;
      }
    }

    // In-memory fallback
    const nowMs = Date.now();
    const cutoff = nowMs - 72 * 60 * 60 * 1000;
    const activeSet = new Set(activeParticipantGuestIds);

    for (const [id, guest] of this.memGuestIdentities.entries()) {
      const lastSeenTime = guest.last_seen ? new Date(guest.last_seen).getTime() : 0;
      if (lastSeenTime < cutoff && !activeSet.has(id)) {
        this.memGuestIdentities.delete(id);
        for (const [tHash, gs] of this.memGuestSessions.entries()) {
          if (gs.guest_id === id) {
            this.memGuestSessions.delete(tHash);
          }
        }
        deletedCount++;
      }
    }
    for (const [tHash, gs] of this.memGuestSessions.entries()) {
      if ((gs.expires_at && new Date(gs.expires_at).getTime() <= nowMs) || !this.memGuestIdentities.has(gs.guest_id)) {
        this.memGuestSessions.delete(tHash);
      }
    }
    return deletedCount;
  }

  public async cleanupExpiredSessions(): Promise<number> {
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `DELETE FROM sessions WHERE revoked_at IS NOT NULL OR (expires_at IS NOT NULL AND expires_at < NOW())`
        );
        return res.rowCount || 0;
      } catch (err) {
        console.error('[DB] PostgreSQL cleanupExpiredSessions error:', err);
        if (this.isProduction) throw err;
      }
    }

    let removed = 0;
    const nowMs = Date.now();
    for (const [k, s] of this.memSessions.entries()) {
      if (s.revoked_at || (s.expires_at && new Date(s.expires_at).getTime() <= nowMs)) {
        this.memSessions.delete(k);
        removed++;
      }
    }
    return removed;
  }

  // Normalized Meetings Relational Persistence
  public async saveMeeting(meeting: any): Promise<void> {
    const id = meeting.id;
    const code = meeting.code || (id.length === 6 ? id : Math.floor(100000 + Math.random() * 900000).toString());
    const passcode = typeof meeting.passcode === 'string' && meeting.passcode.trim().length > 0 ? meeting.passcode.trim() : null;
    const title = meeting.title || `Meeting ${code}`;
    const status: 'created' | 'live' | 'ended' = meeting.status === 'ended' ? 'ended' : (meeting.status || 'live');
    const accessMode: 'anyone_link' | 'approved' | 'invite' = meeting.access || meeting.access_mode || 'anyone_link';
    const createdAt = meeting.createdAt || new Date().toISOString();
    const startedAt = meeting.started_at || (status === 'live' ? createdAt : null);
    const endedAt = meeting.ended_at || (status === 'ended' ? new Date().toISOString() : null);
    const lastActivityAt = meeting.lastActivityAt || endedAt || new Date().toISOString();

    const explicitHostUserId = meeting.hostUserId || meeting.host_user_id || null;
    const explicitHostGuestId = meeting.hostGuestId || meeting.host_guest_id || null;
    const hostUserId =
      explicitHostUserId ||
      (!explicitHostGuestId ? meeting.participants?.find((p: any) => p.role === 'host' && !p.id.startsWith('guest_'))?.id : null) ||
      null;
    const hostGuestId =
      explicitHostGuestId ||
      (!explicitHostUserId ? meeting.participants?.find((p: any) => p.role === 'host' && p.id.startsWith('guest_'))?.id : null) ||
      null;

    if (this.usePostgres && this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');

        let validHostUserId: string | null = null;
        let validHostGuestId: string | null = null;

        if (hostUserId) {
          const userCheck = await client.query('SELECT id FROM users WHERE id = $1', [hostUserId]);
          if (userCheck.rows.length > 0) {
            validHostUserId = hostUserId;
          }
        }

        if (hostGuestId) {
          const guestCheck = await client.query('SELECT id FROM guest_identities WHERE id = $1', [hostGuestId]);
          if (guestCheck.rows.length > 0) {
            validHostGuestId = hostGuestId;
          }
        }

        const blockedIds: string[] = Array.isArray(meeting.blockedParticipantIds)
          ? Array.from(new Set<string>(meeting.blockedParticipantIds.map((b: any) => String(b).trim()).filter(Boolean)))
          : [];
        const breakoutsCount = Math.min(Math.max(Math.floor(Number(meeting.breakoutsCount) || (Array.isArray(meeting.breakouts) && meeting.breakouts.length > 0 ? meeting.breakouts.length : 2)), 1), 20);
        const breakoutsTimer = Math.min(Math.max(Math.floor(Number(meeting.breakoutsTimer) || 15), 1), 180);
        const breakoutsActive = Boolean(meeting.breakoutsActive);

        // 1. meetings table
        await client.query(`
          INSERT INTO meetings (
            id, code, passcode, title, host_user_id, host_guest_id, status, access_mode, created_at, started_at, ended_at, last_activity_at,
            blocked_participant_ids, breakouts_count, breakouts_timer, breakouts_active
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
          ON CONFLICT (id) DO UPDATE SET
            passcode = EXCLUDED.passcode,
            title = EXCLUDED.title,
            status = EXCLUDED.status,
            access_mode = EXCLUDED.access_mode,
            host_user_id = EXCLUDED.host_user_id,
            host_guest_id = EXCLUDED.host_guest_id,
            started_at = COALESCE(EXCLUDED.started_at, meetings.started_at),
            ended_at = EXCLUDED.ended_at,
            last_activity_at = EXCLUDED.last_activity_at,
            blocked_participant_ids = EXCLUDED.blocked_participant_ids,
            breakouts_count = EXCLUDED.breakouts_count,
            breakouts_timer = EXCLUDED.breakouts_timer,
            breakouts_active = EXCLUDED.breakouts_active
        `, [
          id, code, passcode, title, validHostUserId, validHostGuestId, status, accessMode, createdAt, startedAt, endedAt, lastActivityAt,
          JSON.stringify(blockedIds), breakoutsCount, breakoutsTimer, breakoutsActive
        ]);

        // 2. meeting_settings
        if (meeting.settings) {
          const cleanSettings = this.sanitizeMeetingSettings(meeting.settings);
          await client.query(`
            INSERT INTO meeting_settings (meeting_id, settings, updated_at)
            VALUES ($1, $2, NOW())
            ON CONFLICT (meeting_id) DO UPDATE SET
              settings = EXCLUDED.settings,
              updated_at = NOW()
          `, [id, JSON.stringify(cleanSettings)]);
        }

        // 3. meeting_participants & participant_states
        if (Array.isArray(meeting.participants)) {
          // Delete participants not in current list
          const activePIds = meeting.participants.map((p: any) => p.id);
          if (activePIds.length > 0) {
            await client.query(`DELETE FROM meeting_participants WHERE meeting_id = $1 AND id NOT IN (${activePIds.map((_: any, i: number) => `$${i + 2}`).join(',')})`, [id, ...activePIds]);
          } else {
            await client.query(`DELETE FROM meeting_participants WHERE meeting_id = $1`, [id]);
          }

          for (const p of meeting.participants) {
            const pId = p.id;
            let pUserId: string | null = p.id && p.id.startsWith('usr_') ? p.id : null;
            let pGuestId: string | null = p.id && p.id.startsWith('guest_') ? p.id : null;

            if (pUserId) {
              const uCheck = await client.query('SELECT id FROM users WHERE id = $1', [pUserId]);
              if (uCheck.rows.length === 0) pUserId = null;
            }
            if (pGuestId) {
              const gCheck = await client.query('SELECT id FROM guest_identities WHERE id = $1', [pGuestId]);
              if (gCheck.rows.length === 0) pGuestId = null;
            }

            const role = p.role || 'participant';
            const pName = p.name || 'Participant';
            const avatarUrl = p.avatarUrl || null;

            await client.query(`
              INSERT INTO meeting_participants (id, meeting_id, user_id, guest_id, name, role, avatar_url, joined_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
              ON CONFLICT (meeting_id, id) DO UPDATE SET
                user_id = EXCLUDED.user_id,
                guest_id = EXCLUDED.guest_id,
                name = EXCLUDED.name,
                role = EXCLUDED.role,
                avatar_url = EXCLUDED.avatar_url
            `, [pId, id, pUserId, pGuestId, pName, role, avatarUrl]);

            await client.query(`
              INSERT INTO participant_states (participant_id, meeting_id, is_speaking, is_mic_on, is_video_on, is_hand_raised, hand_raised_at, is_screen_sharing, stage_requested, updated_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
              ON CONFLICT (meeting_id, participant_id) DO UPDATE SET
                is_speaking = EXCLUDED.is_speaking,
                is_mic_on = EXCLUDED.is_mic_on,
                is_video_on = EXCLUDED.is_video_on,
                is_hand_raised = EXCLUDED.is_hand_raised,
                hand_raised_at = EXCLUDED.hand_raised_at,
                is_screen_sharing = EXCLUDED.is_screen_sharing,
                stage_requested = EXCLUDED.stage_requested,
                updated_at = NOW()
            `, [
              pId, id,
              Boolean(p.isSpeaking),
              p.isMicOn !== false,
              p.isVideoOn !== false,
              Boolean(p.isHandRaised),
              p.isHandRaised && typeof p.handRaisedAt === 'number' ? Math.floor(p.handRaisedAt) : null,
              Boolean(p.isScreenSharing),
              Boolean(p.stageRequested)
            ]);
          }
        }

        // 4. meeting_join_requests (waiting room - sync deletions & upserts)
        if (Array.isArray(meeting.waitingParticipants)) {
          const activeWaitIds = meeting.waitingParticipants.map((w: any) => w.id).filter(Boolean);
          if (activeWaitIds.length > 0) {
            await client.query(`DELETE FROM meeting_join_requests WHERE meeting_id = $1 AND id NOT IN (${activeWaitIds.map((_: any, i: number) => `$${i + 2}`).join(',')})`, [id, ...activeWaitIds]);
          } else {
            await client.query(`DELETE FROM meeting_join_requests WHERE meeting_id = $1`, [id]);
          }
          for (const w of meeting.waitingParticipants) {
            await client.query(`
              INSERT INTO meeting_join_requests (id, meeting_id, name, status, is_mic_on, is_video_on, requested_at)
              VALUES ($1, $2, $3, $4, $5, $6, NOW())
              ON CONFLICT (meeting_id, id) DO UPDATE SET
                name = EXCLUDED.name,
                status = EXCLUDED.status,
                is_mic_on = EXCLUDED.is_mic_on,
                is_video_on = EXCLUDED.is_video_on
            `, [w.id, id, w.name || 'Guest', w.status || 'waiting', w.isMicOn !== false, w.isVideoOn !== false]);
          }
        }

        // 5. meeting_messages
        if (Array.isArray(meeting.messages)) {
          for (const msg of meeting.messages) {
            await client.query(`
              INSERT INTO meeting_messages (id, meeting_id, sender_id, sender_name, text, is_announcement, created_at)
              VALUES ($1, $2, $3, $4, $5, $6, NOW())
              ON CONFLICT (id) DO NOTHING
            `, [msg.id, id, msg.senderId || 'anon', msg.senderName || 'User', msg.text, Boolean(msg.isAnnouncement)]);
          }
        }

        // 6. polls & poll_options & poll_votes (sync deletions & upserts)
        if (Array.isArray(meeting.polls)) {
          const activePollIds = meeting.polls.map((poll: any) => poll.id).filter(Boolean);
          if (activePollIds.length > 0) {
            await client.query(`DELETE FROM polls WHERE meeting_id = $1 AND id NOT IN (${activePollIds.map((_: any, i: number) => `$${i + 2}`).join(',')})`, [id, ...activePollIds]);
          } else {
            await client.query(`DELETE FROM polls WHERE meeting_id = $1`, [id]);
          }
          for (const poll of meeting.polls) {
            await client.query(`
              INSERT INTO polls (id, meeting_id, question, created_by, status, created_at)
              VALUES ($1, $2, $3, $4, $5, NOW())
              ON CONFLICT (id) DO UPDATE SET
                status = EXCLUDED.status
            `, [poll.id, id, poll.question, poll.createdBy || 'Host', poll.status || (poll.active ? 'active' : 'closed')]);

            if (Array.isArray(poll.options)) {
              for (let idx = 0; idx < poll.options.length; idx++) {
                const opt = poll.options[idx];
                await client.query(`
                  INSERT INTO poll_options (id, poll_id, text, order_index)
                  VALUES ($1, $2, $3, $4)
                  ON CONFLICT (id) DO NOTHING
                `, [opt.id, poll.id, opt.text, idx]);
              }
            }

            if (Array.isArray(poll.votedUserIds)) {
              for (const vUserId of poll.votedUserIds) {
                const vId = `pv_${poll.id}_${vUserId}`;
                const matchedOptId = poll.votesByUserId?.[vUserId] || poll.options?.[0]?.id || 'opt_default';
                await client.query(`
                  INSERT INTO poll_votes (id, poll_id, option_id, user_id, created_at)
                  VALUES ($1, $2, $3, $4, NOW())
                  ON CONFLICT (poll_id, user_id) DO UPDATE SET
                    option_id = EXCLUDED.option_id
                `, [vId, poll.id, matchedOptId, vUserId]);
              }
            }
          }
        }

        // 7. questions (Q&A) & question_votes
        if (Array.isArray(meeting.qa)) {
          for (const q of meeting.qa) {
            await client.query(`
              INSERT INTO questions (id, meeting_id, question, asked_by, answered, answer, created_at)
              VALUES ($1, $2, $3, $4, $5, $6, NOW())
              ON CONFLICT (id) DO UPDATE SET
                answered = EXCLUDED.answered,
                answer = EXCLUDED.answer
            `, [q.id, id, q.question, q.askedBy || 'User', Boolean(q.answered), q.answer || null]);

            if (Array.isArray(q.upvotedUserIds)) {
              for (const voterId of q.upvotedUserIds) {
                const qvId = `qv_${q.id}_${voterId}`;
                await client.query(`
                  INSERT INTO question_votes (id, question_id, user_id, created_at)
                  VALUES ($1, $2, $3, NOW())
                  ON CONFLICT (question_id, user_id) DO NOTHING
                `, [qvId, q.id, voterId]);
              }
            }
          }
        }

        // 8. agenda_items
        if (Array.isArray(meeting.agenda)) {
          for (let idx = 0; idx < meeting.agenda.length; idx++) {
            const ag = meeting.agenda[idx];
            await client.query(`
              INSERT INTO agenda_items (id, meeting_id, title, duration_minutes, presenter, completed, notes, order_index, created_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
              ON CONFLICT (id) DO UPDATE SET
                title = EXCLUDED.title,
                duration_minutes = EXCLUDED.duration_minutes,
                presenter = EXCLUDED.presenter,
                completed = EXCLUDED.completed,
                notes = EXCLUDED.notes
            `, [ag.id, id, ag.title, ag.durationMinutes || 15, ag.presenter || '', Boolean(ag.completed), ag.notes || null, idx]);
          }
        }

        // 9. meeting_decisions
        if (Array.isArray(meeting.decisions)) {
          for (const d of meeting.decisions) {
            await client.query(`
              INSERT INTO meeting_decisions (id, meeting_id, topic, decision, made_by, created_at)
              VALUES ($1, $2, $3, $4, $5, NOW())
              ON CONFLICT (id) DO NOTHING
            `, [d.id, id, d.topic, d.decision, d.madeBy || 'Team']);
          }
        }

        // 10. action_items
        if (Array.isArray(meeting.actions)) {
          for (const a of meeting.actions) {
            await client.query(`
              INSERT INTO action_items (id, meeting_id, task, assignee, due_date, completed, created_at)
              VALUES ($1, $2, $3, $4, $5, $6, NOW())
              ON CONFLICT (id) DO UPDATE SET
                task = EXCLUDED.task,
                assignee = EXCLUDED.assignee,
                due_date = EXCLUDED.due_date,
                completed = EXCLUDED.completed
            `, [a.id, id, a.task, a.assignee || '', a.dueDate || '', Boolean(a.completed)]);
          }
        }

        // 11. attendance_sessions
        if (Array.isArray(meeting.attendance)) {
          for (const att of meeting.attendance) {
            const pId = att.participantId || att.id.replace(/^att_/, '').replace(/_\d+$/, '');
            const joinedAtIso = att.joinedAtIso || new Date().toISOString();
            const durationMins = typeof att.durationMinutes === 'number' && !Number.isNaN(att.durationMinutes)
              ? Math.max(0, Math.round(att.durationMinutes))
              : 0;
            await client.query(`
              INSERT INTO attendance_sessions (id, meeting_id, participant_id, name, role, joined_at, duration_minutes, left_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
              ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                role = EXCLUDED.role,
                duration_minutes = EXCLUDED.duration_minutes,
                left_at = COALESCE(EXCLUDED.left_at, attendance_sessions.left_at)
            `, [att.id, id, pId, att.name || 'User', att.role || 'Participant', joinedAtIso, durationMins, att.leftAtIso || null]);
          }
        }

        // 12. meeting_notes
        if (typeof meeting.notes === 'string') {
          const notesId = `notes_${id}`;
          await client.query(`
            INSERT INTO meeting_notes (id, meeting_id, content, updated_at)
            VALUES ($1, $2, $3, NOW())
            ON CONFLICT (id) DO UPDATE SET
              content = EXCLUDED.content,
              updated_at = NOW()
          `, [notesId, id, meeting.notes]);
        }

        // 13. whiteboards
        if (meeting.whiteboardData !== undefined || meeting.stickyNotes !== undefined) {
          const wbId = `wb_${id}`;
          await client.query(`
            INSERT INTO whiteboards (id, meeting_id, data, sticky_notes, updated_at)
            VALUES ($1, $2, $3, $4, NOW())
            ON CONFLICT (id) DO UPDATE SET
              data = EXCLUDED.data,
              sticky_notes = EXCLUDED.sticky_notes,
              updated_at = NOW()
          `, [wbId, id, meeting.whiteboardData || '', JSON.stringify(meeting.stickyNotes || [])]);
        }

        // 14. files (sync insertions and deletions)
        if (Array.isArray(meeting.files)) {
          const activeFileIds = meeting.files.map((f: any) => f.id).filter(Boolean);
          if (activeFileIds.length > 0) {
            await client.query(`DELETE FROM files WHERE meeting_id = $1 AND id NOT IN (${activeFileIds.map((_: any, i: number) => `$${i + 2}`).join(',')})`, [id, ...activeFileIds]);
          } else {
            await client.query(`DELETE FROM files WHERE meeting_id = $1`, [id]);
          }
          for (const f of meeting.files) {
            await client.query(`
              INSERT INTO files (id, meeting_id, name, size_bytes, type, url, storage_key, uploaded_by_id, uploaded_by, uploaded_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
              ON CONFLICT (id) DO NOTHING
            `, [f.id, id, f.name, Number(f.sizeBytes) || 0, f.mimeType || f.type || '', f.url || '', f.storageKey || null, f.uploadedById || null, f.sender || 'User']);
          }
        }

        // 15. breakout_rooms (sync deletions & upserts)
        if (Array.isArray(meeting.breakouts)) {
          const normalizedBreakouts = meeting.breakouts.map((br: any, idx: number) => ({
            id: br?.id || `br_${id}_${idx}`,
            name: br?.name || `Room ${idx + 1}`,
            roomIndex: Number(br?.roomIndex) || idx + 1,
            status: br?.status || (meeting.breakoutsActive ? 'active' : 'draft')
          }));
          const activeBrIds = normalizedBreakouts.map((b: any) => b.id);
          if (activeBrIds.length > 0) {
            await client.query(
              `DELETE FROM breakout_rooms WHERE meeting_id = $1 AND id NOT IN (${activeBrIds.map((_: any, i: number) => `$${i + 2}`).join(',')})`,
              [id, ...activeBrIds]
            );
          } else {
            await client.query(`DELETE FROM breakout_rooms WHERE meeting_id = $1`, [id]);
          }
          for (const br of normalizedBreakouts) {
            await client.query(`
              INSERT INTO breakout_rooms (id, meeting_id, name, room_index, status)
              VALUES ($1, $2, $3, $4, $5)
              ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                room_index = EXCLUDED.room_index,
                status = EXCLUDED.status
            `, [br.id, id, br.name, br.roomIndex, br.status]);
          }
        }

        await client.query('COMMIT');
        return;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[DB] PostgreSQL saveMeeting transaction error:', err);
        if (this.isProduction) throw err;
      } finally {
        client.release();
      }
    }

    const blockedIds: string[] = Array.isArray(meeting.blockedParticipantIds)
      ? Array.from(new Set<string>(meeting.blockedParticipantIds.map((b: any) => String(b).trim()).filter(Boolean)))
      : [];
    const breakoutsCount = Math.min(Math.max(Math.floor(Number(meeting.breakoutsCount) || (Array.isArray(meeting.breakouts) && meeting.breakouts.length > 0 ? meeting.breakouts.length : 2)), 1), 20);
    const breakoutsTimer = Math.min(Math.max(Math.floor(Number(meeting.breakoutsTimer) || 15), 1), 180);
    const breakoutsActive = Boolean(meeting.breakoutsActive);

    // Normalized In-Memory Store update
    this.memMeetings.set(id, {
      id,
      code,
      passcode,
      title,
      host_user_id: hostUserId,
      host_guest_id: hostGuestId,
      status,
      access_mode: accessMode,
      created_at: createdAt,
      started_at: startedAt,
      ended_at: endedAt,
      last_activity_at: lastActivityAt,
      blocked_participant_ids: blockedIds,
      breakouts_count: breakoutsCount,
      breakouts_timer: breakoutsTimer,
      breakouts_active: breakoutsActive
    });
    this.memBlockedParticipants.set(id, blockedIds);
    this.memBreakoutMeta.set(id, { count: breakoutsCount, timer: breakoutsTimer, active: breakoutsActive });

    if (meeting.settings) {
      this.memMeetingSettings.set(id, this.sanitizeMeetingSettings(meeting.settings));
    }

    if (Array.isArray(meeting.participants)) {
      for (const [pKey, existing] of this.memMeetingParticipants.entries()) {
        if (existing.meetingId === id) {
          this.memMeetingParticipants.delete(pKey);
          this.memParticipantStates.delete(pKey);
        }
      }
      for (const p of meeting.participants) {
        const pKey = `${id}:${p.id}`;
        this.memMeetingParticipants.set(pKey, { ...p, meetingId: id });
        this.memParticipantStates.set(pKey, {
          isSpeaking: p.isSpeaking,
          isMicOn: p.isMicOn,
          isVideoOn: p.isVideoOn,
          isHandRaised: p.isHandRaised,
          handRaisedAt: p.isHandRaised && typeof p.handRaisedAt === 'number' ? p.handRaisedAt : undefined,
          isScreenSharing: p.isScreenSharing,
          stageRequested: p.stageRequested
        });
      }
    }

    if (Array.isArray(meeting.waitingParticipants)) {
      for (const [wKey, existing] of this.memMeetingJoinRequests.entries()) {
        if (existing.meetingId === id) this.memMeetingJoinRequests.delete(wKey);
      }
      for (const w of meeting.waitingParticipants) {
        this.memMeetingJoinRequests.set(`${id}:${w.id}`, { ...w, meetingId: id });
      }
    }

    if (Array.isArray(meeting.messages)) {
      for (const m of meeting.messages) {
        this.memMeetingMessages.set(m.id, { ...m, meetingId: id });
      }
    }

    if (Array.isArray(meeting.polls)) {
      for (const [pollId, existing] of this.memPolls.entries()) {
        if (existing.meetingId === id) {
          this.memPolls.delete(pollId);
          this.memPollOptions.delete(pollId);
          this.memPollVotes.delete(pollId);
        }
      }
      for (const poll of meeting.polls) {
        this.memPolls.set(poll.id, { ...poll, meetingId: id });
        this.memPollOptions.set(poll.id, poll.options || []);
        this.memPollVotes.set(poll.id, poll.votedUserIds || []);
      }
    }

    if (Array.isArray(meeting.qa)) {
      for (const q of meeting.qa) {
        this.memQuestions.set(q.id, { ...q, meetingId: id });
        this.memQuestionVotes.set(q.id, new Set(q.upvotedUserIds || []));
      }
    }

    if (Array.isArray(meeting.agenda)) {
      for (const ag of meeting.agenda) {
        this.memAgendaItems.set(ag.id, { ...ag, meetingId: id });
      }
    }

    if (Array.isArray(meeting.decisions)) {
      for (const d of meeting.decisions) {
        this.memMeetingDecisions.set(d.id, { ...d, meetingId: id });
      }
    }

    if (Array.isArray(meeting.actions)) {
      for (const a of meeting.actions) {
        this.memActionItems.set(a.id, { ...a, meetingId: id });
      }
    }

    if (Array.isArray(meeting.attendance)) {
      for (const att of meeting.attendance) {
        this.memAttendanceSessions.set(att.id, { ...att, meetingId: id });
      }
    }

    if (typeof meeting.notes === 'string') {
      this.memMeetingNotes.set(id, meeting.notes);
    }

    if (meeting.whiteboardData !== undefined || meeting.stickyNotes !== undefined) {
      this.memWhiteboards.set(id, {
        data: meeting.whiteboardData || '',
        stickyNotes: meeting.stickyNotes || []
      });
    }

    if (Array.isArray(meeting.files)) {
      for (const [fId, f] of this.memFiles.entries()) {
        if (f.meetingId === id) this.memFiles.delete(fId);
      }
      for (const f of meeting.files) {
        this.memFiles.set(f.id, { ...f, meetingId: id });
      }
    }

    if (Array.isArray(meeting.breakouts)) {
      for (const [brId, br] of this.memBreakoutRooms.entries()) {
        if (br.meetingId === id) this.memBreakoutRooms.delete(brId);
      }
      meeting.breakouts.forEach((br: any, idx: number) => {
        const brId = br?.id || `br_${id}_${idx}`;
        this.memBreakoutRooms.set(brId, {
          id: brId,
          meetingId: id,
          name: br?.name || `Room ${idx + 1}`,
          roomIndex: Number(br?.roomIndex) || idx + 1,
          status: br?.status || (meeting.breakoutsActive ? 'active' : 'draft')
        });
      });
    }
  }

  public async updateParticipantState(
    meetingId: string,
    participantId: string,
    state: {
      isSpeaking?: boolean;
      isMicOn?: boolean;
      isVideoOn?: boolean;
      isHandRaised?: boolean;
      handRaisedAt?: number | null;
      isScreenSharing?: boolean;
      stageRequested?: boolean;
    }
  ): Promise<void> {
    if (!meetingId || !participantId) return;

    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO participant_states (
             participant_id, meeting_id, is_speaking, is_mic_on, is_video_on, is_hand_raised, hand_raised_at, is_screen_sharing, stage_requested, updated_at
           )
           SELECT $1::text, $2::text, $3, $4, $5, $6, $7, $8, $9, NOW()
           WHERE EXISTS (
             SELECT 1 FROM meeting_participants
             WHERE id::text = $1::text AND meeting_id::text = $2::text
           )
           ON CONFLICT (meeting_id, participant_id) DO UPDATE SET
             is_speaking = EXCLUDED.is_speaking,
             is_mic_on = EXCLUDED.is_mic_on,
             is_video_on = EXCLUDED.is_video_on,
             is_hand_raised = EXCLUDED.is_hand_raised,
             hand_raised_at = EXCLUDED.hand_raised_at,
             is_screen_sharing = EXCLUDED.is_screen_sharing,
             stage_requested = EXCLUDED.stage_requested,
             updated_at = NOW()`,
          [
            participantId,
            meetingId,
            Boolean(state.isSpeaking),
            state.isMicOn !== false,
            state.isVideoOn !== false,
            Boolean(state.isHandRaised),
            state.isHandRaised && typeof state.handRaisedAt === 'number' ? Math.floor(state.handRaisedAt) : null,
            Boolean(state.isScreenSharing),
            Boolean(state.stageRequested)
          ]
        );
        return;
      } catch (err) {
        console.error('[DB] PostgreSQL updateParticipantState error:', err);
        if (this.isProduction) throw err;
      }
    }

    const stateKey = `${meetingId}:${participantId}`;
    const existing = this.memParticipantStates.get(stateKey) || {};
    this.memParticipantStates.set(stateKey, {
      ...existing,
      ...(typeof state.isSpeaking === 'boolean' ? { isSpeaking: state.isSpeaking } : {}),
      ...(typeof state.isMicOn === 'boolean' ? { isMicOn: state.isMicOn } : {}),
      ...(typeof state.isVideoOn === 'boolean' ? { isVideoOn: state.isVideoOn } : {}),
      ...(typeof state.isHandRaised === 'boolean' ? { isHandRaised: state.isHandRaised } : {}),
      ...(state.isHandRaised === false ? { handRaisedAt: undefined } : typeof state.handRaisedAt === 'number' ? { handRaisedAt: state.handRaisedAt } : {}),
      ...(typeof state.isScreenSharing === 'boolean' ? { isScreenSharing: state.isScreenSharing } : {}),
      ...(typeof state.stageRequested === 'boolean' ? { stageRequested: state.stageRequested } : {})
    });
  }

  // Relational Query Meeting
  public async getMeeting(idOrCode: string): Promise<any | null> {
    const clean = idOrCode.trim();
    const digits = clean.replace(/[\s-]/g, '');

    if (this.usePostgres && this.pool) {
      let client: any = null;
      try {
        client = await this.pool.connect();
        const mRes = await client.query(
          `SELECT id, code, passcode, title, host_user_id, host_guest_id, status, access_mode, created_at, started_at, ended_at, last_activity_at,
                  blocked_participant_ids, breakouts_count, breakouts_timer, breakouts_active
           FROM meetings
           WHERE id = $1 OR code = $2 OR code = $3
           LIMIT 1`,
          [clean, clean, digits]
        );

        if (mRes.rows.length === 0) return null;
        const m = mRes.rows[0];
        const meetingId = m.id;

        // Fetch related tables via the single client connection sequentially
        const settingsRes = await client.query(`SELECT settings FROM meeting_settings WHERE meeting_id = $1 LIMIT 1`, [meetingId]);
        const participantsRes = await client.query(`
          SELECT p.id, p.name, p.role, p.avatar_url, p.joined_at,
                 s.is_speaking, s.is_mic_on, s.is_video_on, s.is_hand_raised, s.hand_raised_at, s.is_screen_sharing, s.stage_requested
          FROM meeting_participants p
          LEFT JOIN participant_states s ON p.meeting_id = s.meeting_id AND p.id = s.participant_id
          WHERE p.meeting_id = $1
          ORDER BY p.joined_at ASC
        `, [meetingId]);
        const joinReqsRes = await client.query(`SELECT id, name, avatar_url, status, is_mic_on, is_video_on, requested_at FROM meeting_join_requests WHERE meeting_id = $1 ORDER BY requested_at ASC`, [meetingId]);
        const messagesRes = await client.query(`SELECT id, sender_id, sender_name, text, is_announcement, created_at FROM meeting_messages WHERE meeting_id = $1 ORDER BY created_at ASC`, [meetingId]);
        const pollsRes = await client.query(`SELECT id, question, created_by, status, created_at FROM polls WHERE meeting_id = $1 ORDER BY created_at DESC`, [meetingId]);
        const pollOptsRes = await client.query(`SELECT id, poll_id, text, order_index FROM poll_options WHERE poll_id IN (SELECT id FROM polls WHERE meeting_id = $1) ORDER BY order_index ASC`, [meetingId]);
        const pollVotesRes = await client.query(`SELECT id, poll_id, option_id, user_id FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE meeting_id = $1)`, [meetingId]);
        const qaRes = await client.query(`SELECT id, question, asked_by, answered, answer, created_at FROM questions WHERE meeting_id = $1 ORDER BY created_at DESC`, [meetingId]);
        const qaVotesRes = await client.query(`SELECT question_id, user_id FROM question_votes WHERE question_id IN (SELECT id FROM questions WHERE meeting_id = $1)`, [meetingId]);
        const agendaRes = await client.query(`SELECT id, title, duration_minutes, presenter, completed, notes, order_index FROM agenda_items WHERE meeting_id = $1 ORDER BY order_index ASC`, [meetingId]);
        const decisionsRes = await client.query(`SELECT id, topic, decision, made_by, created_at FROM meeting_decisions WHERE meeting_id = $1 ORDER BY created_at ASC`, [meetingId]);
        const actionsRes = await client.query(`SELECT id, task, assignee, due_date, completed, created_at FROM action_items WHERE meeting_id = $1 ORDER BY created_at ASC`, [meetingId]);
        const attendanceRes = await client.query(`SELECT id, participant_id, name, role, duration_minutes, joined_at, left_at FROM attendance_sessions WHERE meeting_id = $1 ORDER BY joined_at ASC`, [meetingId]);
        const notesRes = await client.query(`SELECT content FROM meeting_notes WHERE meeting_id = $1 LIMIT 1`, [meetingId]);
        const whiteboardRes = await client.query(`SELECT data, sticky_notes FROM whiteboards WHERE meeting_id = $1 LIMIT 1`, [meetingId]);
        const filesRes = await client.query(`SELECT id, name, size_bytes, type, url, storage_key, uploaded_by_id, uploaded_by, uploaded_at FROM files WHERE meeting_id = $1 ORDER BY uploaded_at DESC`, [meetingId]);
        const breakoutsRes = await client.query(`SELECT id, name, room_index, status FROM breakout_rooms WHERE meeting_id = $1 ORDER BY room_index ASC`, [meetingId]);

        const settings = this.sanitizeMeetingSettings(settingsRes.rows[0]?.settings);

        const participants = participantsRes.rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          role: r.role,
          avatarUrl: r.avatar_url,
          joinedAt: new Date(r.joined_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isSpeaking: Boolean(r.is_speaking),
          isMicOn: r.is_mic_on !== false,
          isVideoOn: r.is_video_on !== false,
          isHandRaised: Boolean(r.is_hand_raised),
          handRaisedAt: r.hand_raised_at ? Number(r.hand_raised_at) : undefined,
          isScreenSharing: Boolean(r.is_screen_sharing),
          stageRequested: Boolean(r.stage_requested)
        }));

        const waitingParticipants = joinReqsRes.rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          avatarUrl: r.avatar_url,
          status: r.status,
          isMicOn: r.is_mic_on !== false,
          isVideoOn: r.is_video_on !== false,
          requestedAt: new Date(r.requested_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }));

        const messages = messagesRes.rows.map((r: any) => ({
          id: r.id,
          senderId: r.sender_id,
          senderName: r.sender_name,
          text: r.text,
          isAnnouncement: Boolean(r.is_announcement),
          timestamp: new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }));

        // Map poll options & votes
        const pollOptsByPoll: Record<string, any[]> = {};
        for (const opt of pollOptsRes.rows) {
          if (!pollOptsByPoll[opt.poll_id]) pollOptsByPoll[opt.poll_id] = [];
          pollOptsByPoll[opt.poll_id].push({
            id: opt.id,
            text: opt.text,
            votes: 0
          });
        }
        const pollVotesByPoll: Record<string, string[]> = {};
        const pollVoteMapByPoll: Record<string, Record<string, string>> = {};
        for (const pv of pollVotesRes.rows) {
          if (!pollVotesByPoll[pv.poll_id]) pollVotesByPoll[pv.poll_id] = [];
          if (!pollVoteMapByPoll[pv.poll_id]) pollVoteMapByPoll[pv.poll_id] = {};
          pollVotesByPoll[pv.poll_id].push(pv.user_id);
          pollVoteMapByPoll[pv.poll_id][pv.user_id] = pv.option_id;
          // Increment option votes
          const optList = pollOptsByPoll[pv.poll_id] || [];
          const targetOpt = optList.find(o => o.id === pv.option_id);
          if (targetOpt) targetOpt.votes += 1;
        }

        const polls = pollsRes.rows.map((r: any) => ({
          id: r.id,
          question: r.question,
          createdBy: r.created_by,
          status: r.status,
          active: r.status === 'active',
          options: pollOptsByPoll[r.id] || [],
          votedUserIds: pollVotesByPoll[r.id] || [],
          votesByUserId: pollVoteMapByPoll[r.id] || {}
        }));

        // Map QA upvotes
        const qaVotesByQ: Record<string, string[]> = {};
        for (const qv of qaVotesRes.rows) {
          if (!qaVotesByQ[qv.question_id]) qaVotesByQ[qv.question_id] = [];
          qaVotesByQ[qv.question_id].push(qv.user_id);
        }

        const qa = qaRes.rows.map((r: any) => {
          const upvoters = qaVotesByQ[r.id] || [];
          return {
            id: r.id,
            question: r.question,
            askedBy: r.asked_by,
            answered: Boolean(r.answered),
            answer: r.answer || undefined,
            upvotes: upvoters.length,
            upvotedUserIds: upvoters,
            timestamp: new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          };
        });

        const agenda = agendaRes.rows.map((r: any) => ({
          id: r.id,
          title: r.title,
          durationMinutes: r.duration_minutes || 15,
          presenter: r.presenter || '',
          completed: Boolean(r.completed),
          notes: r.notes || undefined
        }));

        const decisions = decisionsRes.rows.map((r: any) => ({
          id: r.id,
          topic: r.topic,
          decision: r.decision,
          madeBy: r.made_by,
          timestamp: new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }));

        const actions = actionsRes.rows.map((r: any) => ({
          id: r.id,
          task: r.task,
          assignee: r.assignee || '',
          dueDate: r.due_date || '',
          completed: Boolean(r.completed)
        }));

        const attendance = attendanceRes.rows.map((r: any) => ({
          id: r.id,
          participantId: r.participant_id || undefined,
          name: r.name,
          role: r.role,
          durationMinutes: r.duration_minutes ?? 0,
          joinedAt: new Date(r.joined_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          joinedAtIso: r.joined_at ? new Date(r.joined_at).toISOString() : undefined,
          leftAt: r.left_at ? new Date(r.left_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : undefined,
          leftAtIso: r.left_at ? new Date(r.left_at).toISOString() : undefined
        }));

        const notes = notesRes.rows[0]?.content || '';
        const whiteboard = whiteboardRes.rows[0];
        const files = filesRes.rows.map((r: any) => {
          const bytes = Number(r.size_bytes) || 0;
          const formattedSize = bytes < 1024
            ? `${bytes} B`
            : bytes < 1024 * 1024
              ? `${(bytes / 1024).toFixed(1)} KB`
              : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
          return {
            id: r.id,
            name: r.name,
            size: formattedSize,
            sizeBytes: bytes,
            mimeType: r.type || 'application/octet-stream',
            sender: r.uploaded_by,
            uploadedById: r.uploaded_by_id || undefined,
            storageKey: r.storage_key || undefined,
            timestamp: r.uploaded_at ? new Date(r.uploaded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : undefined,
            url: r.url
          };
        });

        const breakouts = breakoutsRes.rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          roomIndex: r.room_index,
          status: r.status || 'active'
        }));

        const codeVal = m.code || (meetingId.length === 6 ? meetingId : '000000');
        const formattedCode = `${codeVal.slice(0, 3)}-${codeVal.slice(3)}`;
        const blockedParticipantIds = Array.isArray(m.blocked_participant_ids)
          ? m.blocked_participant_ids.map((b: any) => String(b)).filter(Boolean)
          : [];

        return {
          id: meetingId,
          code: codeVal,
          formattedCode,
          passcode: m.passcode || undefined,
          title: m.title,
          host_user_id: m.host_user_id || undefined,
          host_guest_id: m.host_guest_id || undefined,
          status: m.status,
          access: m.access_mode,
          durationSeconds: m.created_at
            ? Math.max(0, Math.floor((((m.status === 'ended' && m.ended_at) ? new Date(m.ended_at).getTime() : Date.now()) - new Date(m.created_at).getTime()) / 1000))
            : 0,
          createdAt: new Date(m.created_at).toISOString(),
          started_at: m.started_at ? new Date(m.started_at).toISOString() : undefined,
          ended_at: m.ended_at ? new Date(m.ended_at).toISOString() : undefined,
          lastActivityAt: m.last_activity_at ? new Date(m.last_activity_at).toISOString() : undefined,
          participants,
          waitingParticipants,
          messages,
          polls,
          qa,
          agenda,
          decisions,
          actions,
          attendance,
          notes,
          whiteboardData: whiteboard?.data || null,
          stickyNotes: whiteboard?.sticky_notes || [],
          files,
          breakouts,
          breakoutsCount: typeof m.breakouts_count === 'number' ? m.breakouts_count : (breakouts.length || 2),
          breakoutsTimer: typeof m.breakouts_timer === 'number' ? m.breakouts_timer : 15,
          breakoutsActive: Boolean(m.breakouts_active),
          blockedParticipantIds,
          settings
        };
      } catch (err) {
        console.error('[DB] PostgreSQL getMeeting error:', err);
        if (this.isProduction) throw err;
      } finally {
        if (client) client.release();
      }
    }

    // In-memory relational fetch
    let foundMeeting: MeetingDbRow | null = null;
    for (const m of this.memMeetings.values()) {
      if (m.id === clean || m.code === clean || m.code === digits) {
        foundMeeting = m;
        break;
      }
    }
    if (!foundMeeting) return null;

    const mId = foundMeeting.id;
    const participants: any[] = [];
    for (const [pKey, p] of this.memMeetingParticipants.entries()) {
      if (p.meetingId === mId) {
        const state = this.memParticipantStates.get(pKey) || {};
        participants.push({ ...p, ...state });
      }
    }

    const waitingParticipants: any[] = [];
    for (const w of this.memMeetingJoinRequests.values()) {
      if (w.meetingId === mId) waitingParticipants.push({ ...w });
    }

    const messages: any[] = [];
    for (const msg of this.memMeetingMessages.values()) {
      if (msg.meetingId === mId) messages.push({ ...msg });
    }

    const polls: any[] = [];
    for (const poll of this.memPolls.values()) {
      if (poll.meetingId === mId) {
        polls.push({
          ...poll,
          options: this.memPollOptions.get(poll.id) || [],
          votedUserIds: this.memPollVotes.get(poll.id) || []
        });
      }
    }

    const qa: any[] = [];
    for (const q of this.memQuestions.values()) {
      if (q.meetingId === mId) {
        const upvoters = Array.from(this.memQuestionVotes.get(q.id) || []);
        qa.push({
          ...q,
          upvotes: upvoters.length,
          upvotedUserIds: upvoters
        });
      }
    }

    const agenda: any[] = [];
    for (const ag of this.memAgendaItems.values()) {
      if (ag.meetingId === mId) agenda.push({ ...ag });
    }

    const decisions: any[] = [];
    for (const d of this.memMeetingDecisions.values()) {
      if (d.meetingId === mId) decisions.push({ ...d });
    }

    const actions: any[] = [];
    for (const a of this.memActionItems.values()) {
      if (a.meetingId === mId) actions.push({ ...a });
    }

    const attendance: any[] = [];
    for (const att of this.memAttendanceSessions.values()) {
      if (att.meetingId === mId) attendance.push({ ...att });
    }

    const files: any[] = [];
    for (const f of this.memFiles.values()) {
      if (f.meetingId === mId) files.push({ ...f });
    }

    const breakouts: any[] = [];
    for (const br of this.memBreakoutRooms.values()) {
      if (br.meetingId === mId) {
        breakouts.push({ id: br.id, name: br.name, roomIndex: br.roomIndex, status: br.status });
      }
    }
    breakouts.sort((a, b) => (a.roomIndex || 0) - (b.roomIndex || 0));

    const wb = this.memWhiteboards.get(mId);
    const codeVal = foundMeeting.code || (mId.length === 6 ? mId : '000000');
    const formattedCode = `${codeVal.slice(0, 3)}-${codeVal.slice(3)}`;
    const brMeta = this.memBreakoutMeta.get(mId);

    return {
      id: mId,
      code: codeVal,
      formattedCode,
      passcode: foundMeeting.passcode || undefined,
      title: foundMeeting.title,
      host_user_id: foundMeeting.host_user_id || undefined,
      host_guest_id: foundMeeting.host_guest_id || undefined,
      status: foundMeeting.status,
      access: foundMeeting.access_mode,
      durationSeconds: foundMeeting.created_at
        ? Math.max(0, Math.floor((((foundMeeting.status === 'ended' && foundMeeting.ended_at) ? new Date(foundMeeting.ended_at).getTime() : Date.now()) - new Date(foundMeeting.created_at).getTime()) / 1000))
        : 0,
      createdAt: foundMeeting.created_at,
      started_at: foundMeeting.started_at || undefined,
      ended_at: foundMeeting.ended_at || undefined,
      lastActivityAt: foundMeeting.last_activity_at || undefined,
      participants,
      waitingParticipants,
      messages,
      polls,
      qa,
      agenda,
      decisions,
      actions,
      attendance,
      notes: this.memMeetingNotes.get(mId) || '',
      whiteboardData: wb?.data || null,
      stickyNotes: wb?.stickyNotes || [],
      files,
      breakouts,
      breakoutsCount: brMeta?.count ?? (breakouts.length || 2),
      breakoutsTimer: brMeta?.timer ?? 15,
      breakoutsActive: brMeta?.active ?? false,
      blockedParticipantIds: this.memBlockedParticipants.get(mId) || foundMeeting.blocked_participant_ids || [],
      settings: this.sanitizeMeetingSettings(this.memMeetingSettings.get(mId))
    };
  }

  public async getAllMeetings(statusFilter?: string | string[]): Promise<any[]> {
    if (this.usePostgres && this.pool) {
      try {
        let query = `SELECT id FROM meetings ORDER BY created_at DESC`;
        let params: any[] = [];
        if (statusFilter) {
          const statuses = Array.isArray(statusFilter) ? statusFilter : [statusFilter];
          query = `SELECT id FROM meetings WHERE status = ANY($1) ORDER BY created_at DESC`;
          params = [statuses];
        }
        const res = await this.pool.query(query, params);
        const list: any[] = [];
        const batchSize = 3;
        for (let i = 0; i < res.rows.length; i += batchSize) {
          const chunk = res.rows.slice(i, i + batchSize);
          const resolved = await Promise.all(chunk.map((r: any) => this.getMeeting(r.id)));
          list.push(...resolved);
        }
        return list.filter(Boolean);
      } catch (err) {
        console.error('[DB] PostgreSQL getAllMeetings error:', err);
        if (this.isProduction) throw err;
      }
    }

    const list: any[] = [];
    const statuses = statusFilter ? (Array.isArray(statusFilter) ? statusFilter : [statusFilter]) : null;
    for (const m of this.memMeetings.values()) {
      if (!statuses || statuses.includes(m.status)) {
        const full = await this.getMeeting(m.id);
        if (full) list.push(full);
      }
    }
    return list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }

  public async deleteMeeting(id: string): Promise<void> {
    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(`DELETE FROM meetings WHERE id = $1`, [id]);
      } catch (err) {
        console.error('[DB] PostgreSQL deleteMeeting error:', err);
        if (this.isProduction) throw err;
      }
    }

    this.memMeetings.delete(id);
    this.memMeetingSettings.delete(id);
    this.memMeetingNotes.delete(id);
    this.memWhiteboards.delete(id);
    this.memBlockedParticipants.delete(id);
    this.memBreakoutMeta.delete(id);

    // Clean child collections
    for (const [pId, p] of this.memMeetingParticipants.entries()) {
      if (p.meetingId === id) {
        this.memMeetingParticipants.delete(pId);
        this.memParticipantStates.delete(pId);
      }
    }
    for (const [wId, w] of this.memMeetingJoinRequests.entries()) {
      if (w.meetingId === id) this.memMeetingJoinRequests.delete(wId);
    }
    for (const [mId, m] of this.memMeetingMessages.entries()) {
      if (m.meetingId === id) this.memMeetingMessages.delete(mId);
    }
    for (const [pollId, poll] of this.memPolls.entries()) {
      if (poll.meetingId === id) {
        this.memPolls.delete(pollId);
        this.memPollOptions.delete(pollId);
        this.memPollVotes.delete(pollId);
      }
    }
    for (const [qId, q] of this.memQuestions.entries()) {
      if (q.meetingId === id) {
        this.memQuestions.delete(qId);
        this.memQuestionVotes.delete(qId);
      }
    }
    for (const [agId, ag] of this.memAgendaItems.entries()) {
      if (ag.meetingId === id) this.memAgendaItems.delete(agId);
    }
    for (const [dId, d] of this.memMeetingDecisions.entries()) {
      if (d.meetingId === id) this.memMeetingDecisions.delete(dId);
    }
    for (const [aId, a] of this.memActionItems.entries()) {
      if (a.meetingId === id) this.memActionItems.delete(aId);
    }
    for (const [attId, att] of this.memAttendanceSessions.entries()) {
      if (att.meetingId === id) this.memAttendanceSessions.delete(attId);
    }
    for (const [fId, f] of this.memFiles.entries()) {
      if (f.meetingId === id) this.memFiles.delete(fId);
    }
    for (const [brId, br] of this.memBreakoutRooms.entries()) {
      if (br.meetingId === id) {
        this.memBreakoutRooms.delete(brId);
        this.memBreakoutParticipants.delete(brId);
      }
    }
    for (const [key, obj] of this.memFileObjects.entries()) {
      if (obj.meetingId === id) this.memFileObjects.delete(key);
    }
    for (const [ovId, ov] of this.memMeetingPermissionOverrides.entries()) {
      if (ov?.meetingId === id) this.memMeetingPermissionOverrides.delete(ovId);
    }
    for (const [tId, tr] of this.memTranscripts.entries()) {
      if (tr?.meetingId === id) {
        this.memTranscripts.delete(tId);
        this.memTranscriptSegments.delete(tId);
      }
    }
  }

  public async touchMeetingsActivity(meetingIds: string[]): Promise<void> {
    const cleanIds = Array.from(new Set((meetingIds || []).map(id => String(id).trim()).filter(Boolean)));
    if (cleanIds.length === 0) return;

    const nowIso = new Date().toISOString();
    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(
          `UPDATE meetings
           SET last_activity_at = NOW()
           WHERE id = ANY($1::text[]) AND status <> 'ended'`,
          [cleanIds]
        );
        return;
      } catch (err) {
        console.error('[DB] PostgreSQL touchMeetingsActivity error:', err);
        if (this.isProduction) throw err;
      }
    }

    for (const id of cleanIds) {
      const m = this.memMeetings.get(id);
      if (m && m.status !== 'ended') {
        m.last_activity_at = nowIso;
      }
    }
  }

  public async cleanupMeetings(options: {
    activeWsMeetingIds?: string[];
    staleLiveIdleMs?: number;
    emptyLiveIdleMs?: number;
    endedRetentionMs?: number;
  } = {}): Promise<{ endedIds: string[]; purgedIds: string[] }> {
    const activeSet = new Set(
      (options.activeWsMeetingIds || []).map(id => String(id).trim()).filter(Boolean)
    );
    const activeArr = Array.from(activeSet);
    const staleLiveIdleMs = Math.max(60_000, Number(options.staleLiveIdleMs) || 30 * 60 * 1000);
    const emptyLiveIdleMs = Math.max(30_000, Number(options.emptyLiveIdleMs) || 2 * 60 * 1000);
    const endedRetentionMs = Math.max(60 * 60 * 1000, Number(options.endedRetentionMs) || 24 * 60 * 60 * 1000);

    const endedIds: string[] = [];
    const purgedIds: string[] = [];

    if (this.usePostgres && this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');

        // 1. Auto-end abandoned live/created meetings with 0 active WebSockets
        const staleRes = await client.query(
          `SELECT id,
                  GREATEST(created_at, LEAST(NOW(), COALESCE(last_activity_at, started_at, created_at, NOW()))) AS end_ts
           FROM meetings
           WHERE status IN ('live', 'created')
             AND NOT (id = ANY($1::text[]))
             AND (
               COALESCE(last_activity_at, started_at, created_at, NOW()) < NOW() - ($2::bigint * INTERVAL '1 millisecond')
               OR (
                 COALESCE(last_activity_at, started_at, created_at, NOW()) < NOW() - ($3::bigint * INTERVAL '1 millisecond')
                 AND NOT EXISTS (
                   SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id = meetings.id
                 )
               )
             )`,
          [activeArr, staleLiveIdleMs, emptyLiveIdleMs]
        );

        for (const row of staleRes.rows) {
          const mId = String(row.id);
          const endTs = row.end_ts || new Date().toISOString();
          endedIds.push(mId);

          await client.query(
            `UPDATE attendance_sessions
             SET left_at = $2::timestamptz,
                 duration_minutes = GREATEST(0, ROUND(EXTRACT(EPOCH FROM ($2::timestamptz - joined_at)) / 60.0))::int
             WHERE meeting_id = $1 AND left_at IS NULL`,
            [mId, endTs]
          );

          await client.query(`DELETE FROM meeting_participants WHERE meeting_id = $1`, [mId]);

          await client.query(
            `UPDATE meetings
             SET status = 'ended',
                 ended_at = COALESCE(ended_at, $2::timestamptz)
             WHERE id = $1 AND status <> 'ended'`,
            [mId, endTs]
          );
        }

        // 2. Ephemeral purge of expired ended meetings (cascades to files, file_objects, messages, attendance, etc.)
        const purgeRes = await client.query(
          `DELETE FROM meetings
           WHERE status = 'ended'
             AND NOT (id = ANY($1::text[]))
             AND COALESCE(ended_at, last_activity_at, created_at, NOW()) < NOW() - ($2::bigint * INTERVAL '1 millisecond')
           RETURNING id`,
          [activeArr, endedRetentionMs]
        );
        for (const row of purgeRes.rows) {
          purgedIds.push(String(row.id));
        }

        await client.query('COMMIT');
        return { endedIds, purgedIds };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[DB] PostgreSQL cleanupMeetings error:', err);
        if (this.isProduction) throw err;
      } finally {
        client.release();
      }
    }

    // In-memory fallback cleanup
    const nowMs = Date.now();
    for (const m of Array.from(this.memMeetings.values())) {
      if (activeSet.has(m.id)) continue;

      if (m.status === 'live' || m.status === 'created') {
        const createdMs = m.created_at ? new Date(m.created_at).getTime() : nowMs;
        const rawAct = m.last_activity_at || m.started_at || m.created_at;
        const actMs = rawAct && !Number.isNaN(new Date(rawAct).getTime()) ? new Date(rawAct).getTime() : createdMs;

        let hasParticipants = false;
        for (const p of this.memMeetingParticipants.values()) {
          if (p.meetingId === m.id) {
            hasParticipants = true;
            break;
          }
        }

        const isStaleIdle = nowMs - actMs >= staleLiveIdleMs;
        const isEmptyIdle = !hasParticipants && nowMs - actMs >= emptyLiveIdleMs;

        if (isStaleIdle || isEmptyIdle) {
          const clampedEndMs = Math.max(createdMs, Math.min(nowMs, actMs));
          const endDate = new Date(clampedEndMs);
          const endIso = endDate.toISOString();
          const endTimeLabel = endDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

          for (const att of this.memAttendanceSessions.values()) {
            if (att.meetingId === m.id && !att.leftAtIso && !att.leftAt) {
              att.leftAtIso = endIso;
              att.leftAt = endTimeLabel;
              const jMs = att.joinedAtIso ? new Date(att.joinedAtIso).getTime() : NaN;
              if (!Number.isNaN(jMs)) {
                att.durationMinutes = Math.max(0, Math.round((clampedEndMs - jMs) / 60000));
              }
            }
          }

          for (const [pId, p] of this.memMeetingParticipants.entries()) {
            if (p.meetingId === m.id) {
              this.memMeetingParticipants.delete(pId);
              this.memParticipantStates.delete(pId);
            }
          }

          m.status = 'ended';
          m.ended_at = m.ended_at || endIso;
          endedIds.push(m.id);
        }
      } else if (m.status === 'ended') {
        const refTs = m.ended_at || m.last_activity_at || m.created_at;
        const refMs = refTs ? new Date(refTs).getTime() : nowMs;
        if (!Number.isNaN(refMs) && nowMs - refMs >= endedRetentionMs) {
          await this.deleteMeeting(m.id);
          purgedIds.push(m.id);
        }
      }
    }

    return { endedIds, purgedIds };
  }

  public async saveFileObject(storageKey: string, meetingId: string, mimeType: string, data: Buffer): Promise<void> {
    if (this.usePostgres && this.pool) {
      await this.pool.query(
        `INSERT INTO file_objects (storage_key, meeting_id, mime_type, size_bytes, data, created_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (storage_key) DO NOTHING`,
        [storageKey, meetingId, mimeType, data.length, data]
      );
      return;
    }
    this.memFileObjects.set(storageKey, {
      meetingId,
      mimeType,
      sizeBytes: data.length,
      data
    });
  }

  public async getFileObject(storageKey: string): Promise<{ mimeType: string; sizeBytes: number; data: Buffer } | null> {
    if (this.usePostgres && this.pool) {
      const res = await this.pool.query(
        `SELECT mime_type, size_bytes, data FROM file_objects WHERE storage_key = $1 LIMIT 1`,
        [storageKey]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      return {
        mimeType: row.mime_type || 'application/octet-stream',
        sizeBytes: Number(row.size_bytes) || row.data?.length || 0,
        data: Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data)
      };
    }
    const obj = this.memFileObjects.get(storageKey);
    return obj ? { mimeType: obj.mimeType, sizeBytes: obj.sizeBytes, data: obj.data } : null;
  }

  public async deleteFileObject(storageKey: string): Promise<void> {
    if (this.usePostgres && this.pool) {
      await this.pool.query(`DELETE FROM file_objects WHERE storage_key = $1`, [storageKey]);
      return;
    }
    this.memFileObjects.delete(storageKey);
  }

  // Ideas & Community Suggestions
  public async getIdeas(): Promise<any[]> {
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `SELECT id, title, description, category, status, author_id, author_name, created_at
           FROM ideas
           ORDER BY created_at DESC`
        );
        return res.rows.map((r: any) => ({
          id: r.id,
          title: r.title,
          description: r.description || '',
          category: r.category || 'Feature',
          status: r.status || 'Open',
          authorId: r.author_id || null,
          authorName: r.author_name || 'Community Member',
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString()
        }));
      } catch (err) {
        console.error('[DB] PostgreSQL getIdeas error:', err);
        if (this.isProduction) throw err;
      }
    }

    return Array.from(this.memIdeas.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public async createIdea(input: {
    title: string;
    description: string;
    category: string;
    authorId?: string | null;
    authorName: string;
  }): Promise<any> {
    const id = `idea_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const createdAt = new Date().toISOString();
    const cleanTitle = input.title.trim().slice(0, 160);
    const cleanDesc = (input.description || '').trim().slice(0, 1500);
    const category = ['Feature', 'Improvement', 'Design', 'Other'].includes(input.category) ? input.category : 'Feature';
    const authorName = (input.authorName || 'Community Member').trim().slice(0, 80);

    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO ideas (id, title, description, category, status, author_id, author_name, created_at)
           VALUES ($1, $2, $3, $4, 'Open', $5, $6, $7)`,
          [id, cleanTitle, cleanDesc, category, input.authorId || null, authorName, createdAt]
        );
        return {
          id,
          title: cleanTitle,
          description: cleanDesc,
          category,
          status: 'Open',
          authorId: input.authorId || null,
          authorName,
          createdAt
        };
      } catch (err) {
        console.error('[DB] PostgreSQL createIdea error:', err);
        if (this.isProduction) throw err;
      }
    }

    const row = {
      id,
      title: cleanTitle,
      description: cleanDesc,
      category,
      status: 'Open',
      authorId: input.authorId || null,
      authorName,
      createdAt
    };
    this.memIdeas.set(id, row);
    return row;
  }

  public async updateIdeaStatus(id: string, status: string): Promise<any | null> {
    const validStatus = ['Open', 'Planned', 'Shipped'].includes(status) ? status : 'Open';
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `UPDATE ideas
           SET status = $1
           WHERE id = $2
           RETURNING id, title, description, category, status, author_id, author_name, created_at`,
          [validStatus, id]
        );
        if (res.rowCount === 0) return null;
        const r = res.rows[0];
        return {
          id: r.id,
          title: r.title,
          description: r.description || '',
          category: r.category || 'Feature',
          status: r.status || 'Open',
          authorId: r.author_id || null,
          authorName: r.author_name || 'Community Member',
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString()
        };
      } catch (err) {
        console.error('[DB] PostgreSQL updateIdeaStatus error:', err);
        if (this.isProduction) throw err;
      }
    }

    const existing = this.memIdeas.get(id);
    if (!existing) return null;
    existing.status = validStatus;
    return existing;
  }

  public async deleteIdea(id: string): Promise<boolean> {
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(`DELETE FROM ideas WHERE id = $1`, [id]);
        return Boolean(res.rowCount && res.rowCount > 0);
      } catch (err) {
        console.error('[DB] PostgreSQL deleteIdea error:', err);
        if (this.isProduction) throw err;
      }
    }
    return this.memIdeas.delete(id);
  }

  // Changelog Entries (Seeded once on initial setup)
  private async seedInitialChangelogIfNeeded(): Promise<void> {
    const v19Entry = {
      id: 'chg_seed_1_9',
      version: '1.9',
      date: 'Dec 2026',
      title: 'Call scaling, AudioWorklet voice isolation, Express 5 & PWA support',
      summary: 'Upgraded media traversal and room scaling, hardened security headers and passcode storage, added installable PWA support, shortcut guide, chronological hand-raise queue, and automated smoke tests.',
      highlights: [
        'Added: Server-issued ephemeral TURN credentials (/api/ice-servers), automatic SFU routing for larger rooms, WebRTC Encoded Transform E2EE, and AudioWorklet noise suppression.',
        'Security: Migrated Express 4 to Express 5, added scrypt salted passcode hashing with constant-time verification, and enforced Helmet CSP & Permissions-Policy headers.',
        'Added: Installable PWA manifest, icons, offline banner, and install prompt for mobile and desktop browsers.',
        'Added: Accessible ? keyboard shortcuts guide and chronological hand-raise queue with host lowering controls.',
        'Testing: Added Vitest API/auth/signaling smoke tests and Playwright end-to-end responsive verification.'
      ],
      createdAt: '2026-12-18T12:00:00.000Z'
    };

    const v18Entry = {
      id: 'chg_seed_1_8',
      version: '1.8',
      date: 'Dec 2026',
      title: 'Push-to-Talk, Data Saver, adaptive Wi-Fi & security hardening',
      summary: 'Built for unstable networks and busy calls with adaptive WebRTC media, zero-feedback mic tools, pre-join audio checks, and hardened waiting-room passcode protection.',
      highlights: [
        'Added: Push-to-Talk (hold Space while muted to speak) and automatic muted-speaking detection banner via Web Audio API.',
        'Added: One-click Audio-Only / Data Saver mode to pause incoming video while keeping voice and screen sharing active.',
        'Improved: Adaptive weak-Wi-Fi video via getStats() packet-loss monitoring, audio-prioritized SDP constraints, and automatic resolution scaling.',
        'Added: Pre-Join speaker selector with a 2-second test chime, plus a Tab Audio reminder and infinity-mirror guard when sharing the active call tab.',
        'Security: Enforced rate-limited, constant-time SHA-256 passcode verification on waiting-room requests and upgraded core Express, WebSocket, Router, and Vite packages.'
      ],
      createdAt: '2026-12-18T00:00:00.000Z'
    };

    const v17Entry = {
      id: 'chg_seed_1_7',
      version: '1.7',
      date: 'Dec 2026',
      title: 'Remote video effects, protected URLs, and persistent chat',
      summary: 'Fixed live background blur visibility across peers, scrubbed sensitive tokens and passcodes from URLs, and preserved in-call chat across refreshes.',
      highlights: [
        'Fixed: Baked live Background Blur (Focus, Soft, Deep) and video tone effects into the outgoing WebRTC MediaStream track so remote participants see active effects.',
        'Security: Removed passcodes, participant IDs, names, and WebSocket auth tokens from browser URLs using sessionStorage, React Router state, and in-band WebSocket auth frames.',
        'Added: Refresh-resilient in-call chat persistence in sessionStorage with one-click .txt chat export.',
        'Improved: Redesigned the site footer with official GitHub open-source, Facebook, and Instagram links.'
      ],
      createdAt: '2026-12-12T00:00:00.000Z'
    };

    const v16Entry = {
      id: 'chg_seed_1_6',
      version: '1.6',
      date: 'Dec 2026',
      title: 'Unified live room, Activities access, and post-call recaps',
      summary: 'Refined the pre-join and live meeting experience with cleaner controls, direct access to Polls, Notes & Files, automatic post-call recaps, and persisted device preferences.',
      highlights: [
        'Refined the pre-join stage and live meeting room with a compact floating top bar and clean 6-control dock.',
        'Connected the Activities drawer (Polls, Collaborative Notes, and Shared Files) inside the live More menu alongside configurable Shared Notes permissions.',
        'Automatically routed ended calls to the preserved Meeting Recap view with exportable notes, polls, and attendance.',
        'Persisted audio/video device preferences across sessions, removed unverified background presets and claims, and bounded Postgres meeting queries.'
      ],
      createdAt: '2026-12-04T00:00:00.000Z'
    };

    const v15Entry = {
      id: 'chg_seed_1_5',
      version: '1.5',
      date: 'Dec 2026',
      title: 'Strictly ephemeral meetings with zero recording',
      summary: 'Removed all meeting recording capabilities across the app, settings, and storage layer so calls stay live and unrecorded.',
      highlights: [
        'Removed the meeting recording control and browser media capture from the in-call menu.',
        'Removed all recording permissions, visibility flags, and configuration options from meeting settings.',
        'Eliminated recording storage structures and updated the Privacy Policy to reflect a strictly non-recorded experience.'
      ],
      createdAt: '2026-12-01T00:00:00.000Z'
    };

    const initialEntries = [
      v19Entry,
      v18Entry,
      v17Entry,
      v16Entry,
      v15Entry,
      {
        id: 'chg_seed_1_4',
        version: '1.4',
        date: 'Nov 2026',
        title: 'Self-hosted fonts, Cloudflare STUN, and Ideas',
        summary: 'Smaller network footprint with fewer external dependencies and direct community feedback.',
        highlights: [
          'Bundled Plus Jakarta Sans and JetBrains Mono locally with zero third-party font requests.',
          'Switched default WebRTC NAT traversal to Cloudflare STUN with optional TURN relay configuration.',
          'Removed browser SpeechRecognition captions so microphone audio remains strictly peer-to-peer.',
          'Added Changelog and Ideas pages accessible directly from the header.'
        ],
        createdAt: '2026-11-12T00:00:00.000Z'
      },
      {
        id: 'chg_seed_1_3',
        version: '1.3',
        date: 'Oct 2026',
        title: 'Streamlined sign-in and light mode contrast',
        summary: 'Refined authentication, pre-join checks, and monochrome surface balance across themes.',
        highlights: [
          'Simplified login flow supporting Google OAuth or instant guest entry.',
          'Balanced light and dark mode contrast across the pre-join stage, toolbar, and side panels.',
          'Clean microphone, camera, and speaker switching during live calls with hardware track cleanup.'
        ],
        createdAt: '2026-10-15T00:00:00.000Z'
      },
      {
        id: 'chg_seed_1_2',
        version: '1.2',
        date: 'Sep 2026',
        title: 'Authoritative host controls and live collaboration',
        summary: 'Added session-verified moderation and shared workspace tools inside every room.',
        highlights: [
          'Waiting room admission queue with admit, admit all, and deny prompts.',
          'Host moderation for mute all, camera lock, meeting lock, and participant roles.',
          'In-meeting chat, polls, shared notes, file sharing, reactions, and post-meeting recaps.'
        ],
        createdAt: '2026-09-10T00:00:00.000Z'
      },
      {
        id: 'chg_seed_1_1',
        version: '1.1',
        date: 'Aug 2026',
        title: 'Orea Meet foundation',
        summary: 'Launched encrypted peer-to-peer WebRTC meetings with no artificial time limits.',
        highlights: [
          'Instant meeting creation and 6-digit invite codes with optional passcodes.',
          'Peer-to-peer audio, video, and real-time screen sharing.',
          'PostgreSQL persistence with automatic in-memory fallback for local development.'
        ],
        createdAt: '2026-08-05T00:00:00.000Z'
      }
    ];

    if (this.usePostgres && this.pool) {
      try {
        const seededRes = await this.pool.query(`SELECT value FROM admin_config WHERE key = 'changelog_seeded'`);
        if (!seededRes.rowCount || seededRes.rowCount === 0) {
          const countRes = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM changelog_entries`);
          if ((Number(countRes.rows[0]?.cnt) || 0) === 0) {
            for (const entry of initialEntries) {
              await this.pool.query(
                `INSERT INTO changelog_entries (id, version, date_label, title, summary, highlights_json, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
                 ON CONFLICT (id) DO NOTHING`,
                [entry.id, entry.version, entry.date, entry.title, entry.summary, JSON.stringify(entry.highlights), entry.createdAt]
              );
            }
          }
          await this.pool.query(
            `INSERT INTO admin_config (key, value) VALUES ('changelog_seeded', '1') ON CONFLICT (key) DO NOTHING`
          );
        }

        const incrementalSeeds: Array<{ key: string; entry: typeof v16Entry }> = [
          { key: 'changelog_seeded_1_5', entry: v15Entry },
          { key: 'changelog_seeded_1_6', entry: v16Entry },
          { key: 'changelog_seeded_1_7', entry: v17Entry },
          { key: 'changelog_seeded_1_8', entry: v18Entry },
          { key: 'changelog_seeded_1_9', entry: v19Entry },
        ];
        for (const seed of incrementalSeeds) {
          const seedRes = await this.pool.query(`SELECT value FROM admin_config WHERE key = $1`, [seed.key]);
          if (!seedRes.rowCount || seedRes.rowCount === 0) {
            await this.pool.query(
              `INSERT INTO changelog_entries (id, version, date_label, title, summary, highlights_json, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
               ON CONFLICT (id) DO NOTHING`,
              [
                seed.entry.id,
                seed.entry.version,
                seed.entry.date,
                seed.entry.title,
                seed.entry.summary,
                JSON.stringify(seed.entry.highlights),
                seed.entry.createdAt
              ]
            );
            await this.pool.query(
              `INSERT INTO admin_config (key, value) VALUES ($1, '1') ON CONFLICT (key) DO NOTHING`,
              [seed.key]
            );
          }
        }
        return;
      } catch (err) {
        console.error('[DB] PostgreSQL seedInitialChangelogIfNeeded error:', err);
        if (this.isProduction) throw err;
      }
    }

    if (!this.memAdminConfig.has('changelog_seeded')) {
      for (const entry of initialEntries) {
        this.memChangelogEntries.set(entry.id, { ...entry, updatedAt: entry.createdAt });
      }
      this.memAdminConfig.set('changelog_seeded', '1');
      this.memAdminConfig.set('changelog_seeded_1_5', '1');
      this.memAdminConfig.set('changelog_seeded_1_6', '1');
      this.memAdminConfig.set('changelog_seeded_1_7', '1');
      this.memAdminConfig.set('changelog_seeded_1_8', '1');
      this.memAdminConfig.set('changelog_seeded_1_9', '1');
    } else {
      const memIncrementalSeeds: Array<{ key: string; entry: typeof v16Entry }> = [
        { key: 'changelog_seeded_1_5', entry: v15Entry },
        { key: 'changelog_seeded_1_6', entry: v16Entry },
        { key: 'changelog_seeded_1_7', entry: v17Entry },
        { key: 'changelog_seeded_1_8', entry: v18Entry },
        { key: 'changelog_seeded_1_9', entry: v19Entry },
      ];
      for (const seed of memIncrementalSeeds) {
        if (!this.memAdminConfig.has(seed.key)) {
          if (!this.memChangelogEntries.has(seed.entry.id)) {
            this.memChangelogEntries.set(seed.entry.id, { ...seed.entry, updatedAt: seed.entry.createdAt });
          }
          this.memAdminConfig.set(seed.key, '1');
        }
      }
    }
  }

  public async getChangelogEntries(): Promise<any[]> {
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `SELECT id, version, date_label, title, summary, highlights_json, created_at, updated_at
           FROM changelog_entries
           ORDER BY created_at DESC`
        );
        return res.rows.map((r: any) => {
          let highlights: string[] = [];
          try {
            const parsed = JSON.parse(r.highlights_json || '[]');
            if (Array.isArray(parsed)) highlights = parsed.map(String);
          } catch {}
          return {
            id: r.id,
            version: r.version,
            date: r.date_label,
            title: r.title,
            summary: r.summary || '',
            highlights,
            createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
            updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : undefined
          };
        });
      } catch (err) {
        console.error('[DB] PostgreSQL getChangelogEntries error:', err);
        if (this.isProduction) throw err;
      }
    }

    return Array.from(this.memChangelogEntries.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public async createChangelogEntry(input: {
    version: string;
    date: string;
    title: string;
    summary: string;
    highlights: string[];
  }): Promise<any> {
    const id = `chg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const cleanVersion = input.version.trim().replace(/^v/i, '').slice(0, 32);
    const cleanDate = input.date.trim().slice(0, 64);
    const cleanTitle = input.title.trim().slice(0, 200);
    const cleanSummary = (input.summary || '').trim().slice(0, 1000);
    const cleanHighlights = (Array.isArray(input.highlights) ? input.highlights : [])
      .map((h) => String(h).trim())
      .filter(Boolean)
      .slice(0, 20);

    if (this.usePostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO changelog_entries (id, version, date_label, title, summary, highlights_json, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [id, cleanVersion, cleanDate, cleanTitle, cleanSummary, JSON.stringify(cleanHighlights), now]
        );
        return {
          id,
          version: cleanVersion,
          date: cleanDate,
          title: cleanTitle,
          summary: cleanSummary,
          highlights: cleanHighlights,
          createdAt: now,
          updatedAt: now
        };
      } catch (err) {
        console.error('[DB] PostgreSQL createChangelogEntry error:', err);
        if (this.isProduction) throw err;
      }
    }

    const row = {
      id,
      version: cleanVersion,
      date: cleanDate,
      title: cleanTitle,
      summary: cleanSummary,
      highlights: cleanHighlights,
      createdAt: now,
      updatedAt: now
    };
    this.memChangelogEntries.set(id, row);
    return row;
  }

  public async updateChangelogEntry(
    id: string,
    input: { version: string; date: string; title: string; summary: string; highlights: string[] }
  ): Promise<any | null> {
    const now = new Date().toISOString();
    const cleanVersion = input.version.trim().replace(/^v/i, '').slice(0, 32);
    const cleanDate = input.date.trim().slice(0, 64);
    const cleanTitle = input.title.trim().slice(0, 200);
    const cleanSummary = (input.summary || '').trim().slice(0, 1000);
    const cleanHighlights = (Array.isArray(input.highlights) ? input.highlights : [])
      .map((h) => String(h).trim())
      .filter(Boolean)
      .slice(0, 20);

    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(
          `UPDATE changelog_entries
           SET version = $1, date_label = $2, title = $3, summary = $4, highlights_json = $5, updated_at = $6
           WHERE id = $7
           RETURNING id, version, date_label, title, summary, highlights_json, created_at, updated_at`,
          [cleanVersion, cleanDate, cleanTitle, cleanSummary, JSON.stringify(cleanHighlights), now, id]
        );
        if (res.rowCount === 0) return null;
        const r = res.rows[0];
        return {
          id: r.id,
          version: r.version,
          date: r.date_label,
          title: r.title,
          summary: r.summary || '',
          highlights: cleanHighlights,
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : now,
          updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : now
        };
      } catch (err) {
        console.error('[DB] PostgreSQL updateChangelogEntry error:', err);
        if (this.isProduction) throw err;
      }
    }

    const existing = this.memChangelogEntries.get(id);
    if (!existing) return null;
    const updated = {
      ...existing,
      version: cleanVersion,
      date: cleanDate,
      title: cleanTitle,
      summary: cleanSummary,
      highlights: cleanHighlights,
      updatedAt: now
    };
    this.memChangelogEntries.set(id, updated);
    return updated;
  }

  public async deleteChangelogEntry(id: string): Promise<boolean> {
    if (this.usePostgres && this.pool) {
      try {
        const res = await this.pool.query(`DELETE FROM changelog_entries WHERE id = $1`, [id]);
        return Boolean(res.rowCount && res.rowCount > 0);
      } catch (err) {
        console.error('[DB] PostgreSQL deleteChangelogEntry error:', err);
        if (this.isProduction) throw err;
      }
    }
    return this.memChangelogEntries.delete(id);
  }

  // Newsletter subscriptions & account deletion
  public async upsertNewsletterSubscription(
    email: string,
    userId?: string | null
  ): Promise<NewsletterSubscriptionRow> {
    const normalizedEmail = email.trim().toLowerCase();
    const now = new Date().toISOString();
    const id = `nl_${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 16)}`;

    if (this.usePostgres && this.pool) {
      const res = await this.pool.query(
        `INSERT INTO newsletter_subscriptions (id, user_id, email, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'active', $4, $4)
         ON CONFLICT (email) DO UPDATE
           SET user_id = COALESCE(EXCLUDED.user_id, newsletter_subscriptions.user_id),
               status = 'active',
               updated_at = EXCLUDED.updated_at
         RETURNING id, user_id, email, status, created_at, updated_at`,
        [id, userId ?? null, normalizedEmail, now]
      );
      const r = res.rows[0];
      return {
        id: r.id,
        userId: r.user_id ?? null,
        email: r.email,
        status: r.status,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : now,
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : now
      };
    }

    const existing = this.memNewsletterSubscriptions.get(normalizedEmail);
    const row: NewsletterSubscriptionRow = {
      id: existing?.id || id,
      userId: userId ?? existing?.userId ?? null,
      email: normalizedEmail,
      status: 'active',
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    this.memNewsletterSubscriptions.set(normalizedEmail, row);
    return row;
  }

  public async deleteUserAccount(id: string): Promise<boolean> {
    const result = await this.deleteUserAccountAndRelatedData(id);
    return result.deleted;
  }

  public async deleteUserAccountAndRelatedData(
    id: string,
    email?: string | null
  ): Promise<{ deleted: boolean; deletedNewsletterSubscriptions: number }> {
    let deleted = false;
    let deletedNewsletterSubscriptions = 0;
    let resolvedEmail = (email || '').trim().toLowerCase();

    if (this.usePostgres && this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');

        if (!resolvedEmail) {
          const emailRes = await client.query(`SELECT email FROM users WHERE id = $1`, [id]);
          resolvedEmail = (emailRes.rows[0]?.email || '').trim().toLowerCase();
        }

        // Anonymize authored records so personal identifiers are removed while preserving room/idea continuity
        await client.query(
          `UPDATE ideas SET author_id = NULL, author_name = 'Deleted User' WHERE author_id = $1`,
          [id]
        );
        await client.query(
          `UPDATE meeting_notes SET author_id = NULL WHERE author_id = $1`,
          [id]
        );

        const nlDel = resolvedEmail
          ? await client.query(
              `DELETE FROM newsletter_subscriptions WHERE user_id = $1 OR LOWER(email) = $2`,
              [id, resolvedEmail]
            )
          : await client.query(
              `DELETE FROM newsletter_subscriptions WHERE user_id = $1`,
              [id]
            );
        deletedNewsletterSubscriptions = nlDel.rowCount || 0;

        const res1 = await client.query(`DELETE FROM users WHERE id = $1`, [id]);
        const res2 = await client.query(`DELETE FROM guest_identities WHERE id = $1`, [id]);
        deleted = Boolean((res1.rowCount && res1.rowCount > 0) || (res2.rowCount && res2.rowCount > 0));

        await client.query('COMMIT');
        return { deleted, deletedNewsletterSubscriptions };
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          console.error('[DB] PostgreSQL account deletion rollback failed:', rollbackError);
          throw new AggregateError(
            [err, rollbackError],
            'Account deletion failed and transaction rollback also failed'
          );
        }
        console.error('[DB] PostgreSQL deleteUserAccountAndRelatedData error:', err);
        throw err;
      } finally {
        client.release();
      }
    }

    const memUser = this.memUsers.get(id);
    if (memUser) {
      if (!resolvedEmail && memUser.email) {
        resolvedEmail = String(memUser.email).trim().toLowerCase();
      }
      if (this.memUsers.delete(id)) deleted = true;
      for (const [k, s] of this.memSessions.entries()) {
        if (s.user_id === id) this.memSessions.delete(k);
      }
    }
    if (this.memGuestIdentities.delete(id)) deleted = true;
    for (const [k, gs] of this.memGuestSessions.entries()) {
      if (gs.guest_id === id) this.memGuestSessions.delete(k);
    }
    for (const [subKey, sub] of this.memNewsletterSubscriptions.entries()) {
      const matchesUser = sub.userId === id;
      const matchesEmail = Boolean(resolvedEmail && sub.email.toLowerCase() === resolvedEmail);
      if (matchesUser || matchesEmail) {
        this.memNewsletterSubscriptions.delete(subKey);
        deletedNewsletterSubscriptions += 1;
      }
    }
    for (const [ideaId, idea] of this.memIdeas.entries()) {
      if (idea?.authorId === id) {
        this.memIdeas.set(ideaId, { ...idea, authorId: null, authorName: 'Deleted User' });
      }
    }
    return { deleted, deletedNewsletterSubscriptions };
  }
}

export const db = new Database();
