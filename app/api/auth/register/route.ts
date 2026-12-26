import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createUser, findUserByEmail } from '@/lib/db';
import {
  attachSessionCookie,
  hashPassword,
  signSessionToken,
  toPublicAccount,
  verifySameOriginRequest,
} from '@/lib/server-auth';

const registerSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address.'),
  password: z.string().min(6, 'Password must be at least 6 characters long.').max(128),
  name: z.string().trim().min(1).max(80).optional(),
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

  const parsed = registerSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid registration payload.' },
      { status: 400 }
    );
  }

  const email = parsed.data.email.trim().toLowerCase().normalize('NFC');
  const existing = await findUserByEmail(email);
  if (existing) {
    return NextResponse.json(
      { error: 'An account with this email already exists. Please log in.' },
      { status: 409 }
    );
  }

  const record = await createUser({
    email,
    name: parsed.data.name || 'Builder User',
    passwordHash: await hashPassword(parsed.data.password),
  });

  const token = signSessionToken(record);
  const res = NextResponse.json({
    token,
    user: toPublicAccount(record),
  });
  attachSessionCookie(res, req, token);
  return res;
}
