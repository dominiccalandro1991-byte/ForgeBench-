import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { claimWebhookEventId, updateUserTierAndQuota } from '@/lib/db';
import { BillingProvider, UserTier } from '@/lib/types';

function verifyHmacSignature(payload: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const sigClean = signatureHeader.replace(/^(v1=|h1=|sha256=)/, '').trim();
  const a = Buffer.from(expected);
  const b = Buffer.from(sigClean);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface ParsedWebhookPayload {
  id?: string;
  event_id?: string;
  type?: string;
  event_type?: string;
  provider?: BillingProvider;
  userId?: string;
  targetTier?: UserTier;
  data?: {
    id?: string;
    customer?: string;
    customer_id?: string;
    client_reference_id?: string;
    metadata?: Record<string, string>;
    custom_data?: Record<string, string>;
    object?: {
      id?: string;
      customer?: string;
      client_reference_id?: string;
      metadata?: Record<string, string>;
    };
  };
}

/**
 * Webhook handler supporting Stripe (Test & Live), Paddle, and Polar subscription sync events.
 * Verifies HMAC signatures and enforces idempotent event_id deduplication.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const paddleSecret = process.env.PADDLE_WEBHOOK_SECRET?.trim();
  const polarSecret = process.env.POLAR_WEBHOOK_SECRET?.trim();

  let detectedProvider: BillingProvider = 'stripe';

  if (req.headers.get('paddle-signature') || req.headers.get('x-billing-provider') === 'paddle') {
    detectedProvider = 'paddle';
    if (paddleSecret) {
      const sigHeader = req.headers.get('paddle-signature');
      const tsPart = sigHeader
        ?.split(';')
        .find((p) => p.trim().startsWith('ts='))
        ?.split('=')[1];
      const h1Part = sigHeader
        ?.split(';')
        .find((p) => p.trim().startsWith('h1='))
        ?.split('=')[1];
      const signedPayload = tsPart ? `${tsPart}:${rawBody}` : rawBody;
      if (!h1Part || !verifyHmacSignature(signedPayload, h1Part, paddleSecret)) {
        return NextResponse.json({ error: 'Invalid Paddle webhook signature.' }, { status: 400 });
      }
    }
  } else if (
    req.headers.get('webhook-signature') ||
    req.headers.get('x-polar-signature') ||
    req.headers.get('x-billing-provider') === 'polar'
  ) {
    detectedProvider = 'polar';
    if (polarSecret) {
      const sig = req.headers.get('webhook-signature') || req.headers.get('x-polar-signature');
      if (!verifyHmacSignature(rawBody, sig, polarSecret)) {
        return NextResponse.json({ error: 'Invalid Polar webhook signature.' }, { status: 400 });
      }
    }
  } else {
    detectedProvider = 'stripe';
    if (stripeSecret) {
      const sig = req.headers.get('stripe-signature');
      const v1Part = sig
        ?.split(',')
        .find((part) => part.startsWith('v1='))
        ?.slice(3);
      const timestamp = sig
        ?.split(',')
        .find((part) => part.startsWith('t='))
        ?.slice(2);
      const signedPayload = timestamp ? `${timestamp}.${rawBody}` : rawBody;
      if (!v1Part || !verifyHmacSignature(signedPayload, v1Part, stripeSecret)) {
        return NextResponse.json({ error: 'Invalid Stripe webhook signature.' }, { status: 400 });
      }
    }
  }

  let event: ParsedWebhookPayload;
  try {
    event = JSON.parse(rawBody) as ParsedWebhookPayload;
  } catch {
    return NextResponse.json({ error: 'Malformed webhook payload.' }, { status: 400 });
  }

  if (event.provider === 'paddle' || event.provider === 'polar' || event.provider === 'stripe') {
    detectedProvider = event.provider;
  }

  const eventType = event.type || event.event_type || 'subscription.synced';
  const eventId =
    event.id ||
    event.event_id ||
    `${detectedProvider}:${crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24)}`;

  const claimed = await claimWebhookEventId({
    provider: detectedProvider,
    eventId,
    eventType,
    rawBody,
  });

  if (!claimed) {
    return NextResponse.json({
      received: true,
      deduplicated: true,
      provider: detectedProvider,
      eventId,
      eventType,
    });
  }

  const meta =
    event.data?.object?.metadata ||
    event.data?.metadata ||
    event.data?.custom_data ||
    {};

  const userId =
    event.userId ||
    meta.userId ||
    event.data?.object?.client_reference_id ||
    event.data?.client_reference_id;

  const rawTier = event.targetTier || meta.targetTier;
  const stripeCustomerId =
    event.data?.object?.customer || event.data?.customer || event.data?.customer_id || null;

  const validTiers: ReadonlySet<UserTier> = new Set(['Free', 'Pro', 'Builder']);
  if (userId && rawTier && validTiers.has(rawTier as UserTier)) {
    await updateUserTierAndQuota({
      userId,
      tier: rawTier as UserTier,
      stripeCustomerId,
    });
  }

  return NextResponse.json({
    received: true,
    deduplicated: false,
    provider: detectedProvider,
    eventId,
    eventType,
  });
}
