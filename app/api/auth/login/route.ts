import { NextRequest, NextResponse } from 'next/server';
import { serverStore } from '@/lib/db-schema';
import { signSessionToken, toPublicAccount, verifyPassword } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  let body: { email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
  }

  const record = serverStore.usersByEmail.get(email);
  if (!record || !verifyPassword(password, record.passwordHash)) {
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  }

  const token = signSessionToken(record);
  return NextResponse.json({
    token,
    user: toPublicAccount(record),
  });
}
