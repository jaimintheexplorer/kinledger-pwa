const ANDROID_PBKDF2_PREFIX = 'pbkdf2_sha256$';
const DEFAULT_ITERATIONS = 120000;
const MIN_ITERATIONS = 10000;
const MAX_ITERATIONS = 1000000;
const SALT_BYTES = 16;
const DERIVED_KEY_BITS = 256;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const clean = b64.trim().replace(/\s+/g, '');
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[a-fA-F0-9]+$/.test(clean)) return null;
  const len = clean.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2Bytes(
  password: string,
  salt: Uint8Array,
  iterations: number,
  keyBits = DERIVED_KEY_BITS
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    keyBits
  );
  return new Uint8Array(bits);
}

/**
 * Hashes a password using the exact KinLedger Android wire format:
 * pbkdf2_sha256$<iterations>$<base64Salt>$<base64DerivedKey>
 * Defaults: iterations=120000, salt=16 random bytes, derivedKey=256 bits (32 bytes), standard Base64.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2Bytes(password, salt, DEFAULT_ITERATIONS, DERIVED_KEY_BITS);
  return `${ANDROID_PBKDF2_PREFIX}${DEFAULT_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

/**
 * Verifies a password against the KinLedger Android PBKDF2-SHA256 Base64 wire format:
 * pbkdf2_sha256$<iterations>$<base64Salt>$<base64DerivedKey>
 * Accepts iterations in 10_000..1_000_000 and salt.length >= 8; constant-time byte comparison.
 * Also supports legacy hex PBKDF2 hashes if present.
 */
export async function verifyPassword(
  password: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const trimmed = storedHash.trim();

  // Primary Android Schema v6 format: pbkdf2_sha256$<iterations>$<base64Salt>$<base64DerivedKey>
  if (trimmed.startsWith(ANDROID_PBKDF2_PREFIX)) {
    const parts = trimmed.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (
      !Number.isInteger(iterations) ||
      iterations < MIN_ITERATIONS ||
      iterations > MAX_ITERATIONS
    ) {
      return false;
    }
    const salt = base64ToBytes(parts[2]);
    const expected = base64ToBytes(parts[3]);
    if (!salt || !expected || salt.length < 8 || expected.length === 0) {
      return false;
    }
    const derived = await derivePbkdf2Bytes(password, salt, iterations, expected.length * 8);
    return timingSafeEqualBytes(derived, expected);
  }

  // Legacy hex format fallback: pbkdf2$<iterations>$<hexSalt>$<hexDerivedKey>
  if (trimmed.startsWith('pbkdf2$')) {
    const parts = trimmed.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
      return false;
    }
    const salt = hexToBytes(parts[2]);
    const expected = hexToBytes(parts[3]);
    if (!salt || !expected || salt.length < 8 || expected.length === 0) {
      return false;
    }
    const derived = await derivePbkdf2Bytes(password, salt, iterations, expected.length * 8);
    return timingSafeEqualBytes(derived, expected);
  }

  return false;
}

export function generateId(prefix = 'kl'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `${prefix}_${bytesToHex(bytes)}`;
}
