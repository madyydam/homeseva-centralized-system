import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const BCRYPT_SALT_ROUNDS = 10;
const BCRYPT_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

/**
 * Checks if a string matches the standard modular crypt format for Bcrypt.
 */
export function isBcryptHash(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  return BCRYPT_REGEX.test(value);
}

/**
 * Hashes a plaintext password or PIN using bcrypt with salt rounds = 10.
 * Preserves leading/trailing whitespace intentionally so passwords aren't silently mutated.
 */
export async function hashCredential(plain: string): Promise<string> {
  if (typeof plain !== 'string' || plain.trim().length === 0) {
    throw new Error('Cannot hash empty credential.');
  }
  return await bcrypt.hash(plain, BCRYPT_SALT_ROUNDS);
}

export interface VerifyResult {
  isValid: boolean;
  needsRehash: boolean;
}

/**
 * Constant-time string comparison for legacy plaintext migration paths.
 */
function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB) && a.length === b.length;
}

/**
 * Verifies a plaintext input against either:
 * 1. An existing standard Bcrypt hash ($2b$10$...) -> uses bcrypt.compare()
 * 2. A legacy unhashed plaintext string (for zero-downtime migration) -> compares timing-safely and flags needsRehash=true
 */
export async function verifyCredential(
  plain: string | null | undefined,
  storedHashOrPlain: string | null | undefined
): Promise<VerifyResult> {
  if (typeof plain !== 'string' || typeof storedHashOrPlain !== 'string') {
    return { isValid: false, needsRehash: false };
  }
  if (!plain || !storedHashOrPlain) {
    return { isValid: false, needsRehash: false };
  }

  // If already a valid Bcrypt hash, verify via bcrypt without trimming password
  if (isBcryptHash(storedHashOrPlain)) {
    const isValid = await bcrypt.compare(plain, storedHashOrPlain);
    return { isValid, needsRehash: false };
  }

  // Zero-downtime backward compatibility for legacy plaintext rows:
  const isValid = timingSafeStringEqual(plain, storedHashOrPlain);
  return { isValid, needsRehash: isValid };
}
