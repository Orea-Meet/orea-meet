import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { buildPostgresSslConfig, Database } from '../server/db';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('PostgreSQL account deletion', () => {
  const poolConfig = {
    connectionString: databaseUrl,
    ssl: databaseUrl ? buildPostgresSslConfig(databaseUrl, process.env.DATABASE_CA_CERT) : undefined
  };
  const adminPool = new Pool(poolConfig);
  const schemaName = `orea_deletion_${randomUUID().replace(/-/g, '')}`;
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
    database = new Database({ pool: scopedPool, usePostgres: true });
    await database.init();
  }, 60000);

  beforeEach(async () => {
    await scopedPool.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    if (scopedPool) await scopedPool.end();
    if (schemaCreated) await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    await adminPool.end();
  }, 60000);

  it('transactionally deletes a registered user and matching newsletter subscription', async () => {
    await scopedPool.query(
      `INSERT INTO users (id, name, email, handle) VALUES ($1, $2, $3, $4)`,
      ['pg-user-1', 'Postgres User', 'postgres-user@example.com', 'postgres-user']
    );
    await scopedPool.query(
      `INSERT INTO newsletter_subscriptions (id, user_id, email) VALUES ($1, $2, $3)`,
      ['pg-newsletter-1', 'pg-user-1', 'postgres-user@example.com']
    );

    const result = await database.deleteUserAccountAndRelatedData(
      'pg-user-1',
      'postgres-user@example.com'
    );

    expect(result.deleted).toBe(true);
    expect(result.deletedNewsletterSubscriptions).toBe(1);
    expect((await scopedPool.query(`SELECT * FROM users WHERE id = $1`, ['pg-user-1'])).rowCount).toBe(0);
    expect(
      (await scopedPool.query(`SELECT * FROM newsletter_subscriptions WHERE user_id = $1`, ['pg-user-1']))
        .rowCount
    ).toBe(0);
  }, 30000);
});
