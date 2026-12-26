import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { findUserById } from './db';
import { StoredUserRecord } from './db-schema';
import { UserAccount } from './types';

export const SESSION_COOKIE_NAME = 'fb_session';

// Ephemeral fallback secret shared across Next.js route bundles when SESSION_SECRET env var is unset
const globalForAuth = globalThis as unknown as { __forgeBenchSessionKey?: string };
if (!globalForAuth.__forgeBenchSessionKey) {
  globalForAuth.__forgeBenchSessionKey = crypto.randomBytes(32).toString('hex');
}

function getSigningKey(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET is required in production and cannot be empty.');
  }
  return globalForAuth.__forgeBenchSessionKey!;
}

const PBKDF2_PREFIX = 'pbkdf2';
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_MIN_ITERATIONS = 10_000;
const PBKDF2_MAX_ITERATIONS = 600_000;
const PBKDF2_SALT_BYTES = 16;
const PBKDF2_KEY_BITS = 256;

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function derivePbkdf2Bits(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const encoder = new TextEncoder();
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    PBKDF2_KEY_BITS
  );
  return new Uint8Array(derived);
}

/**
 * Returns true when a stored password hash uses the legacy scrypt format (`salt:keyHex`)
 * or a PBKDF2 iteration count lower than the current target.
 */
export function needsPasswordRehash(storedHash: string): boolean {
  if (!storedHash.startsWith(`${PBKDF2_PREFIX}$`)) return true;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number.parseInt(parts[1] || '', 10);
  if (!Number.isFinite(iterations)) return false;
  return iterations < PBKDF2_ITERATIONS;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(PBKDF2_SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const derived = await derivePbkdf2Bits(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const [, iterRaw, saltHex, hashHex] = parts;
    const iterations = Number.parseInt(iterRaw || '', 10);
    if (
      !Number.isFinite(iterations) ||
      iterations < PBKDF2_MIN_ITERATIONS ||
      iterations > PBKDF2_MAX_ITERATIONS
    ) {
      return false;
    }
    const salt = hexToBytes(saltHex || '');
    const expected = hexToBytes(hashHex || '');
    if (!salt || !expected || expected.length !== PBKDF2_KEY_BITS / 8) {
      return false;
    }
    const derived = await derivePbkdf2Bits(password, salt, iterations);
    return timingSafeEqualBytes(expected, derived);
  }

  // Legacy scrypt fallback for transparent upgrade on login
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;

  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export interface SessionPayload {
  sub: string;
  email: string;
  exp: number;
}

export function signSessionToken(user: StoredUserRecord, ttlSeconds = 86400 * 7): string {
  const payload: SessionPayload = {
    sub: user.id,
    email: user.email,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

export function toPublicAccount(record: StoredUserRecord): UserAccount {
  return {
    id: record.id,
    email: record.email,
    name: record.name,
    role: record.role,
    tokensUsedThisCycle: record.tokensUsedThisCycle,
    monthlyTokenQuota: record.monthlyTokenQuota,
    spendUsedUsd: record.spendUsedUsd,
    spendCapUsd: record.spendCapUsd,
    createdAt: record.createdAt,
  };
}

/**
 * Resolves the authenticated user from either Authorization: Bearer or HttpOnly fb_session cookie.
 */
export async function getAuthenticatedUserFromRequest(
  req: NextRequest
): Promise<StoredUserRecord | null> {
  const bearer = extractBearerToken(req.headers.get('authorization'));
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value || null;
  const token = bearer || cookieToken;
  if (!token) return null;

  const payload = verifySessionToken(token);
  if (!payload) return null;
  return findUserById(payload.sub);
}

/**
 * Validates Origin/Host CSRF guard for cookie-authenticated mutating routes.
 */
export function verifySameOriginRequest(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // non-browser / server-to-server call

  const forwardedHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!forwardedHost) return true;

  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === forwardedHost;
  } catch {
    return false;
  }
}

export function attachSessionCookie(res: NextResponse, req: NextRequest, token: string): void {
  const isHttps =
    req.nextUrl.protocol === 'https:' ||
    req.headers.get('x-forwarded-proto') === 'https';

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${86400 * 7}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.headers.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: NextResponse, req: NextRequest): void {
  const isHttps =
    req.nextUrl.protocol === 'https:' ||
    req.headers.get('x-forwarded-proto') === 'https';

  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.headers.append('Set-Cookie', parts.join('; '));
}
