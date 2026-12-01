import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { updateUserTierAndQuota } from '@/lib/db';
import { TIER_PRICE_CENTS, TIER_QUOTAS } from '@/lib/db-schema';
import {
  getAuthenticatedUserFromRequest,
  toPublicAccount,
  verifySameOriginRequest,
} from '@/lib/server-auth';
import { BillingProvider, UserTier } from '@/lib/types';

const checkoutSchema = z.object({
  targetTier: z.enum(['Free', 'Pro', 'Builder']),
  provider: z.enum(['stripe', 'paddle', 'polar']).default('stripe'),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  }

  const user = await getAuthenticatedUserFromRequest(req);
  if (!user) {
    return NextResponse.json(
      { error: 'Please sign in or create an account before upgrading your plan.' },
      { status: 401 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = checkoutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid checkout request.' },
      { status: 400 }
    );
  }

  const targetTier: UserTier = parsed.data.targetTier;
  const provider: BillingProvider = parsed.data.provider;

  const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
  const isStripeTestKey = Boolean(stripeKey && stripeKey.startsWith('sk_test_'));

  if (stripeKey && provider === 'stripe' && targetTier !== 'Free') {
    const unitAmount = String(TIER_PRICE_CENTS[targetTier]);
    const originFallback = req.nextUrl.origin || 'http://localhost:3000';
    const appUrl = (process.env.APP_URL?.trim() || originFallback).replace(/\/+$/, '');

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
      client_reference_id: user.id,
      'metadata[userId]': user.id,
      'metadata[targetTier]': targetTier,
      'subscription_data[metadata][userId]': user.id,
      'subscription_data[metadata][targetTier]': targetTier,
    });

    try {
      const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });

      if (!stripeRes.ok) {
        const errPayload = await stripeRes.text().catch(() => '');
        return NextResponse.json(
          {
            error: `Stripe Checkout API returned HTTP ${stripeRes.status}. Verify STRIPE_SECRET_KEY and APP_URL.`,
            details: errPayload.slice(0, 180),
          },
          { status: 502 }
        );
      }

      const session = (await stripeRes.json()) as { id: string; url: string };
      return NextResponse.json({
        mode: isStripeTestKey ? 'stripe-test-mode' : 'stripe-live-mode',
        provider: 'stripe',
        checkoutUrl: session.url,
        sessionId: session.id,
        user: toPublicAccount(user),
      });
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? `Stripe Checkout request failed: ${err.message}`
              : 'Stripe Checkout request failed.',
        },
        { status: 502 }
      );
    }
  }

  // Zero-card sandbox upgrade path when STRIPE_SECRET_KEY is not configured or testing Paddle/Polar webhooks
  const updated = await updateUserTierAndQuota({
    userId: user.id,
    tier: targetTier,
  });

  const providerLabel =
    provider === 'stripe'
      ? 'Stripe Sandbox Test (STRIPE_SECRET_KEY unset)'
      : provider === 'paddle'
      ? 'Paddle Webhook-Ready Sandbox'
      : 'Polar Webhook-Ready Sandbox';

  return NextResponse.json({
    mode: `${provider}-sandbox-test`,
    provider,
    message: `Plan updated to ${targetTier} (${TIER_QUOTAS[targetTier].toLocaleString()} tokens/month) via ${providerLabel}.`,
    user: toPublicAccount(updated || user),
  });
}
