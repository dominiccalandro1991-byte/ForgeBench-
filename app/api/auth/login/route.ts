import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { findUserByEmail } from '@/lib/db';
import {
  attachSessionCookie,
  signSessionToken,
  toPublicAccount,
  verifyPassword,
  verifySameOriginRequest,
} from '@/lib/server-auth';

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required.'),
  password: z.string().min(1, 'Password is required.').max(128),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Email and password are required.' },
      { status: 400 }
    );
  }

  const record = await findUserByEmail(parsed.data.email.trim().toLowerCase().normalize('NFC'));
  if (!record || !verifyPassword(parsed.data.password, record.passwordHash)) {
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  }

  const token = signSessionToken(record);
  const res = NextResponse.json({
    token,
    user: toPublicAccount(record),
  });
  attachSessionCookie(res, req, token);
  return res;
}
