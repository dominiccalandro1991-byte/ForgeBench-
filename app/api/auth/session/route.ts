import { NextRequest, NextResponse } from 'next/server';
import { isNeonDatabaseConfigured } from '@/lib/db';
import { getAuthenticatedUserFromRequest, toPublicAccount } from '@/lib/server-auth';

export async function GET(req: NextRequest) {
  const user = await getAuthenticatedUserFromRequest(req);
  return NextResponse.json(
    {
      authenticated: Boolean(user),
      user: user ? toPublicAccount(user) : null,
      capabilities: {
        hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
        hasServerOpenRouterKey: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
        hasStripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
        hasDatabaseConfigured: isNeonDatabaseConfigured(),
      },
    },
    {
      headers: {
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    }
  );
}
