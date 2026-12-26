import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  claimWebhookEventId,
  findUserByStripeCustomerId,
  releaseWebhookEventId,
  updateUserSubscriptionStatus,
  updateUserTierAndQuota,
} from '@/lib/db';
import { BillingProvider, UserTier } from '@/lib/types';

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024; // 256 KB hard cap before HMAC verification

async function readBoundedText(
  req: NextRequest,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false }> {
  const contentLength = req.headers.get('content-length');
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false };
    }
  }

  if (!req.body) {
    return { ok: true, text: '' };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false };
        }
        chunks.push(value);
      }
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(merged) };
}

function timingSafeHexEqual(expectedHex: string, candidateHex: string): boolean {
  const cleanCandidate = candidateHex.trim().toLowerCase();
  const cleanExpected = expectedHex.trim().toLowerCase();
  if (!cleanCandidate || !/^[0-9a-f]+$/.test(cleanCandidate)) return false;
  const a = Buffer.from(cleanExpected, 'utf8');
  const b = Buffer.from(cleanCandidate, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyStripeSignatureHeader(
  rawBody: string,
  sigHeader: string | null,
  secret: string,
  toleranceSeconds = 300
): boolean {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(',').map((p) => p.trim());
  const timestampPart = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1Sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).trim()).filter(Boolean);

  if (!timestampPart || !/^\d+$/.test(timestampPart) || v1Sigs.length === 0) {
    return false;
  }

  const tsSeconds = Number(timestampPart);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > toleranceSeconds) {
    return false;
  }

  const signedPayload = `${timestampPart}.${rawBody}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');

  let matched = false;
  for (const sig of v1Sigs) {
    if (timingSafeHexEqual(expected, sig)) {
      matched = true;
    }
  }
  return matched;
}

function verifyPaddleSignatureHeader(
  rawBody: string,
  sigHeader: string | null,
  secret: string,
  toleranceSeconds = 300
): boolean {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(';').map((p) => p.trim());
  const tsPart = parts.find((p) => p.startsWith('ts='))?.slice(3);
  const h1Sigs = parts.filter((p) => p.startsWith('h1=')).map((p) => p.slice(3).trim()).filter(Boolean);

  if (!tsPart || !/^\d+$/.test(tsPart) || h1Sigs.length === 0) {
    return false;
  }

  const tsSeconds = Number(tsPart);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > toleranceSeconds) {
    return false;
  }

  const signedPayload = `${tsPart}:${rawBody}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');

  let matched = false;
  for (const sig of h1Sigs) {
    if (timingSafeHexEqual(expected, sig)) {
      matched = true;
    }
  }
  return matched;
}

function timingSafeUtf8Equal(expected: string, candidate: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyPolarSignatureHeader(
  rawBody: string,
  sigHeader: string | null,
  timestampHeader: string | null,
  msgIdHeader: string | null,
  secret: string,
  toleranceSeconds = 300
): boolean {
  if (!sigHeader || !timestampHeader || !secret) return false;
  const tsClean = timestampHeader.trim();
  if (!/^\d+$/.test(tsClean)) return false;

  const tsSeconds = Number(tsClean);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > toleranceSeconds) {
    return false;
  }

  // Standard Webhooks signed payload: `${msgId}.${timestamp}.${rawBody}` (or `${timestamp}.${rawBody}` when msgId absent)
  const signedPayload = msgIdHeader?.trim()
    ? `${msgIdHeader.trim()}.${tsClean}.${rawBody}`
    : `${tsClean}.${rawBody}`;
  const tsOnlyPayload = `${tsClean}.${rawBody}`;

  const candidateSecrets: Array<string | Buffer> = [secret];
  if (secret.startsWith('whsec_')) {
    const decoded = Buffer.from(secret.slice(6), 'base64');
    if (decoded.length > 0) candidateSecrets.push(decoded);
  }

  // Support Standard Webhooks space-separated `v1,<b64>` signatures
  const tokens = sigHeader
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const stdB64Candidates: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] === 'v1' && tokens[i + 1]) {
      stdB64Candidates.push(tokens[i + 1]);
      i += 1;
    }
  }

  let matched = false;
  for (const key of candidateSecrets) {
    const expectedB64 = crypto.createHmac('sha256', key).update(signedPayload).digest('base64');
    for (const candidate of stdB64Candidates) {
      if (timingSafeUtf8Equal(expectedB64, candidate)) {
        matched = true;
      }
    }

    const expectedHex = crypto.createHmac('sha256', key).update(tsOnlyPayload).digest('hex');
    const cleanHex = sigHeader.replace(/^(v1=|h1=|sha256=)/, '').trim();
    if (timingSafeHexEqual(expectedHex, cleanHex)) {
      matched = true;
    }
  }

  return matched;
}

interface ParsedWebhookPayload {
  id?: string;
  event_id?: string;
  type?: string;
  event_type?: string;
  userId?: string;
  targetTier?: UserTier;
  data?: {
    id?: string;
    status?: string;
    customer?: string;
    customer_id?: string;
    client_reference_id?: string;
    metadata?: Record<string, string>;
    custom_data?: Record<string, string>;
    object?: {
      id?: string;
      status?: string;
      customer?: string;
      client_reference_id?: string;
      metadata?: Record<string, string>;
    };
  };
}

/**
 * Webhook handler supporting Stripe (Test & Live), Paddle, and Polar subscription sync events.
 * Enforces 256 KB streaming body cap BEFORE reading/HMAC verifying, fails closed
 * (503 when signing secret is unset, 401 on missing/invalid/replayed signatures),
 * deduplicates event_id idempotently, and rolls back claimed event_id if DB update fails.
 */
export async function POST(req: NextRequest) {
  const bounded = await readBoundedText(req, MAX_WEBHOOK_BODY_BYTES);
  if (!bounded.ok) {
    return NextResponse.json(
      { error: 'PAYLOAD_TOO_LARGE', message: 'Webhook body exceeds 256 KB limit.' },
      { status: 413 }
    );
  }
  const rawBody = bounded.text;

  const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const paddleSecret = process.env.PADDLE_WEBHOOK_SECRET?.trim();
  const polarSecret = process.env.POLAR_WEBHOOK_SECRET?.trim();

  const stripeSigHeader = req.headers.get('stripe-signature');
  const paddleSigHeader = req.headers.get('paddle-signature');
  const polarSigHeader =
    req.headers.get('webhook-signature') || req.headers.get('x-polar-signature');
  const polarTimestampHeader =
    req.headers.get('webhook-timestamp') || req.headers.get('x-polar-timestamp');
  const polarMsgIdHeader =
    req.headers.get('webhook-id') || req.headers.get('x-polar-webhook-id');

  let detectedProvider: BillingProvider;

  if (paddleSigHeader) {
    detectedProvider = 'paddle';
    if (!paddleSecret) {
      return NextResponse.json(
        { error: 'WEBHOOK_UNCONFIGURED', message: 'PADDLE_WEBHOOK_SECRET is not configured.' },
        { status: 503 }
      );
    }
    if (!verifyPaddleSignatureHeader(rawBody, paddleSigHeader, paddleSecret, 300)) {
      return NextResponse.json({ error: 'Invalid Paddle webhook signature.' }, { status: 401 });
    }
  } else if (polarSigHeader) {
    detectedProvider = 'polar';
    if (!polarSecret) {
      return NextResponse.json(
        { error: 'WEBHOOK_UNCONFIGURED', message: 'POLAR_WEBHOOK_SECRET is not configured.' },
        { status: 503 }
      );
    }
    if (
      !verifyPolarSignatureHeader(
        rawBody,
        polarSigHeader,
        polarTimestampHeader,
        polarMsgIdHeader,
        polarSecret,
        300
      )
    ) {
      return NextResponse.json(
        { error: 'Missing, expired, or invalid Polar webhook signature.' },
        { status: 401 }
      );
    }
  } else {
    detectedProvider = 'stripe';
    if (!stripeSecret) {
      return NextResponse.json(
        { error: 'WEBHOOK_UNCONFIGURED', message: 'STRIPE_WEBHOOK_SECRET is not configured.' },
        { status: 503 }
      );
    }
    if (!stripeSigHeader || !verifyStripeSignatureHeader(rawBody, stripeSigHeader, stripeSecret, 300)) {
      return NextResponse.json(
        { error: 'Missing, expired, or invalid Stripe webhook signature.' },
        { status: 401 }
      );
    }
  }

  let event: ParsedWebhookPayload;
  try {
    event = JSON.parse(rawBody) as ParsedWebhookPayload;
  } catch {
    return NextResponse.json({ error: 'Malformed webhook payload.' }, { status: 400 });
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

  const stripeCustomerId =
    event.data?.object?.customer || event.data?.customer || event.data?.customer_id || null;

  const directUserId =
    event.userId ||
    meta.userId ||
    event.data?.object?.client_reference_id ||
    event.data?.client_reference_id ||
    null;

  const validPaidTiers: ReadonlySet<UserTier> = new Set(['Pro', 'Builder']);
  const rawTier = event.targetTier || meta.targetTier;
  const stripeStatus = (event.data?.object?.status || event.data?.status || '').toLowerCase();

  let actionTaken: string = 'ignored';

  try {
    let resolvedUserId = directUserId;
    if (!resolvedUserId && stripeCustomerId) {
      const matched = await findUserByStripeCustomerId(stripeCustomerId);
      resolvedUserId = matched?.id ?? null;
    }

    if (resolvedUserId) {
      switch (eventType) {
        case 'checkout.session.completed': {
          if (rawTier && validPaidTiers.has(rawTier as UserTier)) {
            await updateUserTierAndQuota({
              userId: resolvedUserId,
              tier: rawTier as UserTier,
              stripeCustomerId,
              subscriptionStatus: 'active',
            });
            actionTaken = `upgraded:${rawTier}`;
          }
          break;
        }
        case 'customer.subscription.updated': {
          if (stripeStatus === 'active' || stripeStatus === 'trialing') {
            await updateUserSubscriptionStatus({
              userId: resolvedUserId,
              status: 'active',
              stripeCustomerId,
            });
            actionTaken = 'status:active';
          } else if (
            stripeStatus === 'canceled' ||
            stripeStatus === 'unpaid' ||
            stripeStatus === 'incomplete_expired'
          ) {
            await updateUserSubscriptionStatus({
              userId: resolvedUserId,
              status: 'canceled',
              downgradeToFree: true,
              stripeCustomerId,
            });
            actionTaken = 'downgraded:Free';
          } else if (stripeStatus === 'past_due') {
            await updateUserSubscriptionStatus({
              userId: resolvedUserId,
              status: 'past_due',
              stripeCustomerId,
            });
            actionTaken = 'status:past_due';
          }
          break;
        }
        case 'customer.subscription.deleted': {
          await updateUserSubscriptionStatus({
            userId: resolvedUserId,
            status: 'canceled',
            downgradeToFree: true,
            stripeCustomerId,
          });
          actionTaken = 'downgraded:Free';
          break;
        }
        case 'invoice.payment_failed': {
          // Never re-upgrade from stale checkout metadata on failed payment events
          await updateUserSubscriptionStatus({
            userId: resolvedUserId,
            status: 'past_due',
            stripeCustomerId,
          });
          actionTaken = 'status:past_due';
          break;
        }
        default: {
          actionTaken = 'acknowledged';
          break;
        }
      }
    }
  } catch {
    // Release claimed event_id so Stripe retries are NOT silently dropped
    await releaseWebhookEventId(eventId).catch(() => undefined);
    return NextResponse.json(
      {
        error: 'WEBHOOK_PROCESSING_FAILED',
        message: 'Database update failed; event released for provider retry.',
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    received: true,
    deduplicated: false,
    provider: detectedProvider,
    eventId,
    eventType,
    action: actionTaken,
  });
}
