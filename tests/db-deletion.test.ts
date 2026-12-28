import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { Database } from '../server/db';

interface PgRowState {
  users: Array<{ id: string; email: string }>;
  guestIdentities: Array<{ id: string }>;
  ideas: Array<{ id: string; author_id: string | null; author_name: string }>;
  meetingNotes: Array<{ id: string; author_id: string | null }>;
  newsletterSubscriptions: Array<{ id: string; user_id: string | null; email: string }>;
}

function createTransactionalPgPoolHarness(options?: {
  initial?: Partial<PgRowState>;
  failOnSqlMatch?: RegExp;
}) {
  const committed: PgRowState = {
    users: [...(options?.initial?.users || [])],
    guestIdentities: [...(options?.initial?.guestIdentities || [])],
    ideas: [...(options?.initial?.ideas || [])],
    meetingNotes: [...(options?.initial?.meetingNotes || [])],
    newsletterSubscriptions: [...(options?.initial?.newsletterSubscriptions || [])]
  };

  const executedSql: string[] = [];
  let releaseCount = 0;

  const cloneState = (s: PgRowState): PgRowState => ({
    users: s.users.map((r) => ({ ...r })),
    guestIdentities: s.guestIdentities.map((r) => ({ ...r })),
    ideas: s.ideas.map((r) => ({ ...r })),
    meetingNotes: s.meetingNotes.map((r) => ({ ...r })),
    newsletterSubscriptions: s.newsletterSubscriptions.map((r) => ({ ...r }))
  });

  const runSql = async (state: PgRowState, sql: string, params: any[] = []) => {
    const trimmed = sql.replace(/\s+/g, ' ').trim();
    executedSql.push(trimmed);

    if (options?.failOnSqlMatch && options.failOnSqlMatch.test(trimmed)) {
      throw new Error(`Simulated PostgreSQL error on: ${trimmed}`);
    }

    if (
      /^CREATE TABLE/i.test(trimmed) ||
      /^ALTER TABLE/i.test(trimmed) ||
      /^CREATE INDEX/i.test(trimmed) ||
      /^DROP TABLE/i.test(trimmed) ||
      /^UPDATE meeting_settings/i.test(trimmed) ||
      /^UPDATE changelog_entries/i.test(trimmed) ||
      /^UPDATE meetings/i.test(trimmed) ||
      /^UPDATE sessions/i.test(trimmed) ||
      /^DELETE FROM guest_sessions/i.test(trimmed) ||
      /^SELECT c\.conname/i.test(trimmed) ||
      /^UPDATE users SET role/i.test(trimmed)
    ) {
      return { rows: [], rowCount: 0 };
    }

    if (/^SELECT email FROM users WHERE id = \$1/i.test(trimmed)) {
      const user = state.users.find((u) => u.id === params[0]);
      return { rows: user ? [{ email: user.email }] : [], rowCount: user ? 1 : 0 };
    }

    if (/^UPDATE ideas SET author_id = NULL, author_name = 'Deleted User' WHERE author_id = \$1/i.test(trimmed)) {
      let count = 0;
      for (const idea of state.ideas) {
        if (idea.author_id === params[0]) {
          idea.author_id = null;
          idea.author_name = 'Deleted User';
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }

    if (/^UPDATE meeting_notes SET author_id = NULL WHERE author_id = \$1/i.test(trimmed)) {
      let count = 0;
      for (const note of state.meetingNotes) {
        if (note.author_id === params[0]) {
          note.author_id = null;
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }

    if (/^DELETE FROM newsletter_subscriptions WHERE user_id = \$1 OR LOWER\(email\) = \$2/i.test(trimmed)) {
      const before = state.newsletterSubscriptions.length;
      state.newsletterSubscriptions = state.newsletterSubscriptions.filter(
        (n) => n.user_id !== params[0] && n.email.toLowerCase() !== String(params[1]).toLowerCase()
      );
      return { rows: [], rowCount: before - state.newsletterSubscriptions.length };
    }

    if (/^DELETE FROM newsletter_subscriptions WHERE user_id = \$1$/i.test(trimmed)) {
      const before = state.newsletterSubscriptions.length;
      state.newsletterSubscriptions = state.newsletterSubscriptions.filter((n) => n.user_id !== params[0]);
      return { rows: [], rowCount: before - state.newsletterSubscriptions.length };
    }

    if (/^DELETE FROM users WHERE id = \$1/i.test(trimmed)) {
      const before = state.users.length;
      state.users = state.users.filter((u) => u.id !== params[0]);
      return { rows: [], rowCount: before - state.users.length };
    }

    if (/^DELETE FROM guest_identities WHERE id = \$1/i.test(trimmed)) {
      const before = state.guestIdentities.length;
      state.guestIdentities = state.guestIdentities.filter((g) => g.id !== params[0]);
      return { rows: [], rowCount: before - state.guestIdentities.length };
    }

    return { rows: [], rowCount: 0 };
  };

  const pool = {
    query: (sql: string, params?: any[]) => runSql(committed, sql, params),
    connect: async () => {
      let txState: PgRowState | null = null;
      return {
        query: async (sql: string, params?: any[]) => {
          const normalized = sql.replace(/\s+/g, ' ').trim();
          if (normalized === 'BEGIN') {
            executedSql.push('BEGIN');
            txState = cloneState(committed);
            return { rows: [], rowCount: 0 };
          }
          if (normalized === 'COMMIT') {
            executedSql.push('COMMIT');
            if (txState) {
              Object.assign(committed, cloneState(txState));
              txState = null;
            }
            return { rows: [], rowCount: 0 };
          }
          if (normalized === 'ROLLBACK') {
            executedSql.push('ROLLBACK');
            txState = null;
            return { rows: [], rowCount: 0 };
          }
          return runSql(txState || committed, sql, params);
        },
        release: () => {
          releaseCount += 1;
        }
      };
    }
  };

  return {
    pool: pool as unknown as Pool,
    committed,
    executedSql,
    getReleaseCount: () => releaseCount
  };
}

describe('PostgreSQL Transactional Account Deletion & Newsletter Schema', () => {
  it('creates newsletter_subscriptions during PostgreSQL schema initialization', async () => {
    const harness = createTransactionalPgPoolHarness();
    const pgDb = new Database({ pool: harness.pool, usePostgres: true });

    await pgDb.init();

    expect(pgDb.isUsingPostgres()).toBe(true);
    expect(harness.executedSql.some((s) => /CREATE TABLE IF NOT EXISTS newsletter_subscriptions/i.test(s))).toBe(true);
    expect(harness.executedSql.some((s) => /idx_newsletter_subscriptions_user_id/i.test(s))).toBe(true);
    expect(harness.getReleaseCount()).toBe(1);
  });

  it('commits transactional deletion of user, newsletter_subscriptions, ideas, and meeting_notes', async () => {
    const harness = createTransactionalPgPoolHarness({
      initial: {
        users: [{ id: 'usr_1', email: 'alice@example.com' }],
        ideas: [{ id: 'idea_1', author_id: 'usr_1', author_name: 'Alice' }],
        meetingNotes: [{ id: 'note_1', author_id: 'usr_1' }],
        newsletterSubscriptions: [
          { id: 'nl_1', user_id: 'usr_1', email: 'alice@example.com' },
          { id: 'nl_2', user_id: 'usr_other', email: 'bob@example.com' }
        ]
      }
    });
    const pgDb = new Database({ pool: harness.pool, usePostgres: true });

    const res = await pgDb.deleteUserAccountAndRelatedData('usr_1', 'alice@example.com');

    expect(res).toEqual({ deleted: true, deletedNewsletterSubscriptions: 1 });
    expect(harness.executedSql[0]).toBe('BEGIN');
    expect(harness.executedSql[harness.executedSql.length - 1]).toBe('COMMIT');
    expect(harness.executedSql).not.toContain('ROLLBACK');
    expect(harness.committed.users).toHaveLength(0);
    expect(harness.committed.newsletterSubscriptions).toEqual([
      { id: 'nl_2', user_id: 'usr_other', email: 'bob@example.com' }
    ]);
    expect(harness.committed.ideas[0]).toEqual({
      id: 'idea_1',
      author_id: null,
      author_name: 'Deleted User'
    });
    expect(harness.committed.meetingNotes[0]).toEqual({
      id: 'note_1',
      author_id: null
    });
    expect(harness.getReleaseCount()).toBe(1);
  });

  it('rolls back entire transaction and throws when meeting_notes author cleanup fails', async () => {
    const harness = createTransactionalPgPoolHarness({
      initial: {
        users: [{ id: 'usr_fail', email: 'fail@example.com' }],
        ideas: [{ id: 'idea_fail', author_id: 'usr_fail', author_name: 'FailUser' }],
        meetingNotes: [{ id: 'note_fail', author_id: 'usr_fail' }],
        newsletterSubscriptions: [{ id: 'nl_fail', user_id: 'usr_fail', email: 'fail@example.com' }]
      },
      failOnSqlMatch: /^UPDATE meeting_notes SET author_id = NULL/i
    });
    const pgDb = new Database({ pool: harness.pool, usePostgres: true });

    await expect(pgDb.deleteUserAccountAndRelatedData('usr_fail', 'fail@example.com')).rejects.toThrow(
      /Simulated PostgreSQL error/i
    );

    expect(harness.executedSql).toContain('BEGIN');
    expect(harness.executedSql).toContain('ROLLBACK');
    expect(harness.executedSql).not.toContain('COMMIT');
    // Committed state must remain untouched because transaction rolled back
    expect(harness.committed.users).toHaveLength(1);
    expect(harness.committed.ideas[0].author_id).toBe('usr_fail');
    expect(harness.committed.ideas[0].author_name).toBe('FailUser');
    expect(harness.committed.newsletterSubscriptions).toHaveLength(1);
    expect(harness.getReleaseCount()).toBe(1);
  });
});
