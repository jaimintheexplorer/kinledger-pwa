const PBKDF2_PREFIX = 'pbkdf2$';
const PBKDF2_ITERATIONS = 100000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = clean.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function derivePbkdf2Hex(password: string, salt: Uint8Array, iterations: number): Promise<string> {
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
      salt: salt.buffer as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

/**
 * Hashes a user password/PIN using salted PBKDF2-SHA256 via Web Crypto API.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hashHex = await derivePbkdf2Hex(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hashHex}`;
}

/**
 * Verifies a password/PIN against either our salted PBKDF2 format
 * or a legacy 64-char SHA-256 hex hash written by the Android app.
 */
export async function verifyPassword(password: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const trimmed = storedHash.trim();

  if (trimmed.startsWith(PBKDF2_PREFIX)) {
    const parts = trimmed.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isFinite(iterations) || iterations < 1000) return false;
    const salt = hexToBytes(parts[2]);
    const expectedHex = parts[3];
    const derivedHex = await derivePbkdf2Hex(password, salt, iterations);
    return timingSafeEqual(derivedHex.toLowerCase(), expectedHex.toLowerCase());
  }

  // Android SHA-256 hex compatibility
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
    const candidateHex = await sha256Hex(password);
    return timingSafeEqual(candidateHex.toLowerCase(), trimmed.toLowerCase());
  }

  // Android salted SHA-256 format: salt:hash
  if (trimmed.includes(':')) {
    const [salt, hash] = trimmed.split(':');
    if (salt && hash && /^[a-fA-F0-9]{64}$/.test(hash)) {
      const candidate1 = await sha256Hex(`${salt}:${password}`);
      const candidate2 = await sha256Hex(`${salt}${password}`);
      return (
        timingSafeEqual(candidate1.toLowerCase(), hash.toLowerCase()) ||
        timingSafeEqual(candidate2.toLowerCase(), hash.toLowerCase())
      );
    }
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
