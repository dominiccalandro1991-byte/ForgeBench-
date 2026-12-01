import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie, verifySameOriginRequest } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  }
  const res = NextResponse.json({ signedOut: true });
  clearSessionCookie(res, req);
  return res;
}
