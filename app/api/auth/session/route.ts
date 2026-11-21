import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser, toPublicAccount } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  const user = getAuthenticatedUser(req.headers.get('authorization'));
  return NextResponse.json({
    authenticated: Boolean(user),
    user: user ? toPublicAccount(user) : null,
    capabilities: {
      hasServerOpenRouterKey: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      hasStripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      hasDatabaseConfigured: Boolean(process.env.DATABASE_URL?.trim()),
    },
  });
}
