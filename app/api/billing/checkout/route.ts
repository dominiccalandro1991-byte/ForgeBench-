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

async function fetchStripeWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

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
      const stripeRes = await fetchStripeWithTimeout('https://api.stripe.com/v1/checkout/sessions', {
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

  const allowDevMockBilling =
    process.env.ALLOW_DEV_MOCK_BILLING === 'true' && process.env.NODE_ENV !== 'production';

  if (targetTier === 'Free') {
    const canceledSubscriptionIds: string[] = [];

    if (user.role !== 'Free' && user.stripeCustomerId) {
      if (!stripeKey) {
        if (!allowDevMockBilling) {
          return NextResponse.json(
            {
              error: 'STRIPE_UNCONFIGURED',
              message:
                'Cannot downgrade paid Stripe subscriber while STRIPE_SECRET_KEY is unset. Configure STRIPE_SECRET_KEY to cancel the recurring subscription first.',
            },
            { status: 503 }
          );
        }
      } else {
        try {
          const listRes = await fetchStripeWithTimeout(
            `https://api.stripe.com/v1/subscriptions?customer=${encodeURIComponent(user.stripeCustomerId)}&status=all&limit=10`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${stripeKey}` },
            }
          );

          if (!listRes.ok) {
            return NextResponse.json(
              {
                error: 'STRIPE_CANCEL_FAILED',
                message: `Failed to list Stripe subscriptions (HTTP ${listRes.status}). Account tier was not downgraded.`,
              },
              { status: 502 }
            );
          }

          const listPayload = (await listRes.json()) as {
            data?: Array<{ id: string; status?: string }>;
          };
          const activeSubs = (listPayload.data || []).filter(
            (sub) =>
              typeof sub.id === 'string' &&
              sub.id.length > 0 &&
              (sub.status === 'active' || sub.status === 'trialing' || sub.status === 'past_due')
          );

          for (const sub of activeSubs) {
            const cancelRes = await fetchStripeWithTimeout(
              `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(sub.id)}`,
              {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${stripeKey}` },
              }
            );
            if (!cancelRes.ok) {
              return NextResponse.json(
                {
                  error: 'STRIPE_CANCEL_FAILED',
                  message: `Failed to cancel Stripe subscription ${sub.id} (HTTP ${cancelRes.status}). Account tier was not downgraded.`,
                },
                { status: 502 }
              );
            }
            canceledSubscriptionIds.push(sub.id);
          }
        } catch (err) {
          return NextResponse.json(
            {
              error: 'STRIPE_CANCEL_FAILED',
              message:
                err instanceof Error
                  ? `Stripe subscription cancellation failed: ${err.message}. Account tier was not downgraded.`
                  : 'Stripe subscription cancellation failed. Account tier was not downgraded.',
            },
            { status: 502 }
          );
        }
      }
    }

    const updated = await updateUserTierAndQuota({
      userId: user.id,
      tier: 'Free',
      subscriptionStatus: 'canceled',
    });
    return NextResponse.json({
      mode: 'downgrade-free',
      provider,
      canceledSubscriptionIds,
      message: `Plan updated to Free (${TIER_QUOTAS.Free.toLocaleString()} tokens/month).`,
      user: toPublicAccount(updated || user),
    });
  }

  if (provider !== 'stripe') {
    if (!allowDevMockBilling) {
      return NextResponse.json(
        {
          error: 'PROVIDER_UNSUPPORTED',
          message: `Direct checkout via ${provider} is not supported. Use Stripe Checkout or wait for verified ${provider} webhook fulfillment.`,
        },
        { status: 400 }
      );
    }

    const updated = await updateUserTierAndQuota({
      userId: user.id,
      tier: targetTier,
    });
    return NextResponse.json({
      mode: `${provider}-dev-mock`,
      provider,
      message: `Plan updated to ${targetTier} (${TIER_QUOTAS[targetTier].toLocaleString()} tokens/month) via ALLOW_DEV_MOCK_BILLING.`,
      user: toPublicAccount(updated || user),
    });
  }

  if (!stripeKey) {
    if (!allowDevMockBilling) {
      return NextResponse.json(
        {
          error: 'STRIPE_UNCONFIGURED',
          message: 'Stripe Checkout is not configured on this server (STRIPE_SECRET_KEY is unset).',
        },
        { status: 503 }
      );
    }

    const updated = await updateUserTierAndQuota({
      userId: user.id,
      tier: targetTier,
    });
    return NextResponse.json({
      mode: 'stripe-dev-mock',
      provider: 'stripe',
      message: `Plan updated to ${targetTier} (${TIER_QUOTAS[targetTier].toLocaleString()} tokens/month) via ALLOW_DEV_MOCK_BILLING.`,
      user: toPublicAccount(updated || user),
    });
  }

  return NextResponse.json(
    {
      error: 'STRIPE_UNCONFIGURED',
      message: 'Unable to initiate Stripe Checkout session.',
    },
    { status: 503 }
  );
}
