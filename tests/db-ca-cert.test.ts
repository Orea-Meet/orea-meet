import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import tls from 'node:tls';
import { buildPostgresSslConfig, normalizeCaCertPem } from '../server/db';

function createSelfSignedTestPem(): string {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const der = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const body = der.toString('base64').match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;
}

describe('DATABASE_CA_CERT normalization and PostgreSQL SSL config', () => {
  const samplePem = createSelfSignedTestPem();

  it('normalizes single-lined PEM with escaped newlines', () => {
    const singleLine = samplePem.replace(/\n/g, '\\n');
    expect(normalizeCaCertPem(singleLine)).toBe(samplePem);
    expect(normalizeCaCertPem(`"${singleLine}"`)).toBe(samplePem);
  });

  it('normalizes single-lined PEM flattened with spaces', () => {
    const spaceFlattened = samplePem.replace(/\n/g, ' ');
    const normalized = normalizeCaCertPem(spaceFlattened);
    expect(normalized).toBe(samplePem);
  });

  it('normalizes base64-encoded PEM certificates', () => {
    const b64 = Buffer.from(samplePem, 'utf8').toString('base64');
    expect(normalizeCaCertPem(b64)).toBe(samplePem);
  });

  it('returns undefined for empty or invalid values', () => {
    expect(normalizeCaCertPem('')).toBeUndefined();
    expect(normalizeCaCertPem('   ')).toBeUndefined();
    expect(normalizeCaCertPem('not-a-certificate')).toBeUndefined();
    expect(normalizeCaCertPem(null)).toBeUndefined();
  });

  it('includes normalized custom CA alongside Node root certificates for remote Postgres', () => {
    const singleLine = samplePem.replace(/\n/g, '\\n');
    const ssl = buildPostgresSslConfig('postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:5432/postgres', singleLine);
    expect(ssl).toBeDefined();
    expect(ssl?.rejectUnauthorized).toBe(true);
    expect(ssl?.ca).toBeDefined();
    expect(ssl!.ca!.length).toBe(tls.rootCertificates.length + 1);
    expect(ssl!.ca![ssl!.ca!.length - 1]).toBe(samplePem);
  });

  it('skips SSL for loopback URLs without sslmode=require and keeps strict defaults otherwise', () => {
    expect(buildPostgresSslConfig('postgresql://postgres:postgres@localhost:5432/orea')).toBeUndefined();
    expect(buildPostgresSslConfig('postgresql://postgres:postgres@localhost:5432/orea?sslmode=require')).toEqual({
      rejectUnauthorized: true
    });
    expect(buildPostgresSslConfig('postgresql://user:pass@db.example.com:5432/orea', '')).toEqual({
      rejectUnauthorized: true
    });
  });
});
