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

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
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
