import { NextRequest, NextResponse } from 'next/server';
import { TIER_QUOTAS } from '@/lib/db-schema';
import { getAuthenticatedUser, toPublicAccount } from '@/lib/server-auth';
import { BillingProvider, UserTier } from '@/lib/types';

export async function POST(req: NextRequest) {
  const user = getAuthenticatedUser(req.headers.get('authorization'));
  if (!user) {
    return NextResponse.json(
      { error: 'Please sign in or create an account before upgrading your plan.' },
      { status: 401 }
    );
  }

  let body: { targetTier?: UserTier; provider?: BillingProvider };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const targetTier: UserTier =
    body.targetTier === 'Builder' ? 'Builder' : body.targetTier === 'Pro' ? 'Pro' : 'Free';

  const provider: BillingProvider =
    body.provider === 'paddle' ? 'paddle' : body.provider === 'polar' ? 'polar' : 'stripe';

  // Stripe Test Mode (sk_test_...) or Live Mode via Stripe REST API
  const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
  const isStripeTestKey = Boolean(stripeKey && stripeKey.startsWith('sk_test_'));

  if (stripeKey && provider === 'stripe' && targetTier !== 'Free') {
    const appUrl = process.env.APP_URL || 'http://localhost:3000';
    const unitAmount = targetTier === 'Builder' ? '7900' : '2400';
    const params = new URLSearchParams({
      mode: 'subscription',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': unitAmount,
      'line_items[0][price_data][recurring][interval]': 'month',
      'line_items[0][price_data][product_data][name]': `ForgeBench ${targetTier} Plan`,
      'line_items[0][quantity]': '1',
      success_url: `${appUrl}/?checkout=success&tier=${targetTier}`,
      cancel_url: `${appUrl}/?checkout=cancelled`,
      customer_email: user.email,
      'metadata[userId]': user.id,
      'metadata[targetTier]': targetTier,
    });

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    if (stripeRes.ok) {
      const session = (await stripeRes.json()) as { id: string; url: string };
      return NextResponse.json({
        mode: isStripeTestKey ? 'stripe-test-mode' : 'stripe-live-mode',
        provider: 'stripe',
        checkoutUrl: session.url,
        sessionId: session.id,
        user: toPublicAccount(user),
      });
    }
  }

  // Zero-card Stripe Test Mode / Paddle / Polar sandbox upgrade path
  user.role = targetTier;
  user.monthlyTokenQuota = TIER_QUOTAS[targetTier];
  user.subscriptionStatus = targetTier === 'Free' ? 'inactive' : 'active';

  const providerLabel =
    provider === 'stripe'
      ? 'Stripe Test Mode (no live card required)'
      : provider === 'paddle'
      ? 'Paddle Webhook-Ready Sandbox'
      : 'Polar Webhook-Ready Sandbox';

  return NextResponse.json({
    mode: `${provider}-sandbox-test`,
    provider,
    message: `Plan updated to ${targetTier} (${TIER_QUOTAS[targetTier].toLocaleString()} tokens/month) via ${providerLabel}.`,
    user: toPublicAccount(user),
  });
}
