import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { serverStore, StoredUserRecord, TIER_QUOTAS } from '@/lib/db-schema';
import { hashPassword, signSessionToken, toPublicAccount } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  let body: { email?: string; password?: string; name?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Builder User';

  if (!email || !email.includes('@')) {
    return NextResponse.json({ error: 'Please provide a valid email address.' }, { status: 400 });
  }
  if (password.length < 6) {
    return NextResponse.json(
      { error: 'Password must be at least 6 characters long.' },
      { status: 400 }
    );
  }
  if (serverStore.usersByEmail.has(email)) {
    return NextResponse.json(
      { error: 'An account with this email already exists. Please log in.' },
      { status: 409 }
    );
  }

  const record: StoredUserRecord = {
    id: crypto.randomUUID(),
    email,
    name,
    passwordHash: hashPassword(password),
    role: 'Free',
    tokensUsedThisCycle: 0,
    monthlyTokenQuota: TIER_QUOTAS.Free,
    subscriptionStatus: 'inactive',
    createdAt: new Date().toISOString(),
  };

  serverStore.usersByEmail.set(email, record);
  serverStore.usersById.set(record.id, record);

  const token = signSessionToken(record);
  return NextResponse.json({
    token,
    user: toPublicAccount(record),
  });
}
