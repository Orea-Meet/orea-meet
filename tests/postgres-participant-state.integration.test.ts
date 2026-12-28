import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { buildPostgresSslConfig, Database } from '../server/db';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('PostgreSQL participant state', () => {
  const poolConfig = {
    connectionString: databaseUrl,
    ssl: databaseUrl ? buildPostgresSslConfig(databaseUrl, process.env.DATABASE_CA_CERT) : undefined
  };
  const adminPool = new Pool(poolConfig);
  const schemaName = `orea_participant_state_${randomUUID().replace(/-/g, '')}`;
  let scopedPool: Pool;
  let database: Database;
  let schemaCreated = false;

  beforeAll(async () => {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    schemaCreated = true;
    scopedPool = new Pool({
      ...poolConfig,
      options: `-c search_path=${schemaName}`
    });
    await scopedPool.query(`
      CREATE TABLE meeting_participants (
        id TEXT NOT NULL,
        meeting_id TEXT NOT NULL,
        PRIMARY KEY (meeting_id, id)
      )
    `);
    await scopedPool.query(`
      CREATE TABLE participant_states (
        participant_id VARCHAR(128) NOT NULL,
        meeting_id VARCHAR(128) NOT NULL,
        is_speaking BOOLEAN DEFAULT FALSE,
        is_mic_on BOOLEAN DEFAULT TRUE,
        is_video_on BOOLEAN DEFAULT TRUE,
        is_hand_raised BOOLEAN DEFAULT FALSE,
        hand_raised_at BIGINT,
        is_screen_sharing BOOLEAN DEFAULT FALSE,
        stage_requested BOOLEAN DEFAULT FALSE,
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (meeting_id, participant_id)
      )
    `);
    database = new Database({ pool: scopedPool, usePostgres: true });
  });

  afterAll(async () => {
    if (scopedPool) await scopedPool.end();
    if (schemaCreated) await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    await adminPool.end();
  });

  it('updates participant state when participant IDs are text and state IDs are varchar', async () => {
    await scopedPool.query(
      `INSERT INTO meeting_participants (id, meeting_id) VALUES ($1, $2)`,
      ['participant-1', 'meeting-1']
    );

    await database.updateParticipantState('meeting-1', 'participant-1', {
      isMicOn: false,
      isVideoOn: true
    });

    const result = await scopedPool.query(
      `SELECT is_mic_on, is_video_on FROM participant_states
       WHERE meeting_id = $1 AND participant_id = $2`,
      ['meeting-1', 'participant-1']
    );
    expect(result.rows).toEqual([{ is_mic_on: false, is_video_on: true }]);
  });
});
