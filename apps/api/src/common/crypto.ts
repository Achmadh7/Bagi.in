import { createHash, randomBytes } from 'node:crypto';

export function generateSecureToken(bytes = 24): string {
  // 24 bytes = 192 bits of entropy, base64url encoded (no URL-unsafe characters).
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function normalizeDisplayName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function formatIdrMinor(minor: bigint): string {
  return minor.toString(10);
}

export function parseBigIntMinor(raw: string | number | bigint, fieldName: string): bigint {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw)) {
      throw new Error(`${fieldName} must be a safe integer`);
    }
    return BigInt(raw);
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`${fieldName} must be an integer string`);
  }
  return BigInt(trimmed);
}
