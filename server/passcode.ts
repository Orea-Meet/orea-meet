import crypto from 'crypto';

/**
 * Hashes a meeting passcode using salted scrypt for storage.
 */
export function hashMeetingPasscode(raw: string): string {
  const clean = raw.trim().slice(0, 128);
  if (!clean) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/**
 * Constant-time meeting passcode verifier supporting salted scrypt hashes
 * and legacy SHA-256 fallback comparisons for older stored entries.
 */
export function verifyPasscodeConstantTime(supplied: unknown, stored?: string | null): boolean {
  if (!stored || !stored.trim()) return true;
  if (typeof supplied !== 'string') return false;
  const candidate = supplied.trim();
  const storedClean = stored.trim();
  if (storedClean.startsWith('scrypt:')) {
    const parts = storedClean.split(':');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    try {
      const derived = crypto.scryptSync(candidate, parts[1], 32);
      const expected = Buffer.from(parts[2], 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  const suppliedHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const storedHash = crypto.createHash('sha256').update(storedClean, 'utf8').digest();
  return crypto.timingSafeEqual(suppliedHash, storedHash);
}
