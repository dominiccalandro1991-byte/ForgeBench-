import crypto from 'node:crypto';
import { Pool } from '@neondatabase/serverless';
import {
  POSTGRES_SCHEMA_SQL,
  serverStore,
  StoredUserRecord,
  TIER_QUOTAS,
  TIER_SPEND_CAPS_USD,
} from './db-schema';
import {
  AppFile,
  RoutingMode,
  SandboxPreviewRecord,
  TelemetryEventRecord,
  TelemetrySummary,
  UserTier,
} from './types';

const globalForPg = globalThis as unknown as {
  __forgeBenchPgPool?: Pool | null;
  __forgeBenchSchemaReady?: Promise<boolean> | null;
};

export function isNeonDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function getPool(): Pool | null {
  const connStr = process.env.DATABASE_URL?.trim();
  if (!connStr) return null;

  if (!globalForPg.__forgeBenchPgPool) {
    // @neondatabase/serverless connects over HTTPS/WebSockets with TLS verified by default,
    // compatible with both Cloudflare Workers and Node.js runtimes.
    globalForPg.__forgeBenchPgPool = new Pool({
      connectionString: connStr,
      max: 8,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 6_000,
    });
  }
  return globalForPg.__forgeBenchPgPool;
}

/**
 * Runs idempotent additive Neon Postgres migrations once per server lifecycle.
 */
export async function ensureNeonSchema(): Promise<boolean> {
  const pool = getPool();
  if (!pool) return false;

  if (!globalForPg.__forgeBenchSchemaReady) {
    globalForPg.__forgeBenchSchemaReady = (async () => {
      try {
        await pool.query(POSTGRES_SCHEMA_SQL);
        return true;
      } catch (err) {
        console.error('[ForgeBench DB] Schema migration error:', err instanceof Error ? err.message : err);
        globalForPg.__forgeBenchSchemaReady = null;
        return false;
      }
    })();
  }
  return globalForPg.__forgeBenchSchemaReady;
}

/**
 * Ensures database operations NEVER silently fall back to isolate-local
 * `globalThis.serverStore` in production when DATABASE_URL is unset or unreachable.
 */
async function requireNeonOrDevStore(): Promise<Pool | null> {
  if (await ensureNeonSchema()) {
    return getPool()!;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      isNeonDatabaseConfigured()
        ? 'DATABASE_UNAVAILABLE: Neon PostgreSQL connection failed; in-memory serverStore fallback is disabled in production.'
        : 'DATABASE_URL_REQUIRED: DATABASE_URL must be configured in production; in-memory serverStore fallback is disabled.'
    );
  }
  return null;
}

function mapUserRow(row: Record<string, unknown>): StoredUserRecord {
  const role: UserTier =
    row.role === 'Builder' ? 'Builder' : row.role === 'Pro' ? 'Pro' : 'Free';
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role,
    tokensUsedThisCycle: Number(row.tokens_used_this_cycle ?? 0),
    monthlyTokenQuota: Number(row.monthly_token_quota ?? TIER_QUOTAS[role]),
    spendUsedUsd: Number(row.spend_used_usd ?? 0),
    spendCapUsd: Number(row.spend_cap_usd ?? TIER_SPEND_CAPS_USD[role]),
    stripeCustomerId: row.stripe_customer_id ? String(row.stripe_customer_id) : null,
    subscriptionStatus:
      row.subscription_status === 'active'
        ? 'active'
        : row.subscription_status === 'past_due'
        ? 'past_due'
        : row.subscription_status === 'canceled'
        ? 'canceled'
        : 'inactive',
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at || new Date().toISOString()),
  };
}

export async function findUserByEmail(email: string): Promise<StoredUserRecord | null> {
  const normalized = email.trim().toLowerCase().normalize('NFC');
  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query('SELECT * FROM users WHERE email = $1 LIMIT 1', [normalized]);
    if (res.rows[0]) return mapUserRow(res.rows[0]);
    return null;
  }
  return serverStore.usersByEmail.get(normalized) ?? null;
}

export async function findUserById(id: string): Promise<StoredUserRecord | null> {
  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    if (res.rows[0]) return mapUserRow(res.rows[0]);
    return null;
  }
  return serverStore.usersById.get(id) ?? null;
}

export async function findUserByStripeCustomerId(
  stripeCustomerId: string
): Promise<StoredUserRecord | null> {
  const cleanId = stripeCustomerId.trim();
  if (!cleanId) return null;
  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query('SELECT * FROM users WHERE stripe_customer_id = $1 LIMIT 1', [
      cleanId,
    ]);
    if (res.rows[0]) return mapUserRow(res.rows[0]);
    return null;
  }
  for (const user of serverStore.usersById.values()) {
    if (user.stripeCustomerId === cleanId) return user;
  }
  return null;
}

export async function createUser(params: {
  email: string;
  name: string;
  passwordHash: string;
}): Promise<StoredUserRecord> {
  const normalized = params.email.trim().toLowerCase().normalize('NFC');
  const id = crypto.randomUUID();

  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query(
      `INSERT INTO users (id, email, name, password_hash, role, monthly_token_quota, spend_cap_usd, subscription_status)
       VALUES ($1, $2, $3, $4, 'Free', $5, $6, 'inactive')
       RETURNING *`,
      [id, normalized, params.name, params.passwordHash, TIER_QUOTAS.Free, TIER_SPEND_CAPS_USD.Free]
    );
    return mapUserRow(res.rows[0]);
  }

  const record: StoredUserRecord = {
    id,
    email: normalized,
    name: params.name,
    passwordHash: params.passwordHash,
    role: 'Free',
    tokensUsedThisCycle: 0,
    monthlyTokenQuota: TIER_QUOTAS.Free,
    spendUsedUsd: 0,
    spendCapUsd: TIER_SPEND_CAPS_USD.Free,
    subscriptionStatus: 'inactive',
    createdAt: new Date().toISOString(),
  };
  serverStore.usersByEmail.set(normalized, record);
  serverStore.usersById.set(record.id, record);
  return record;
}

export async function updateUserTierAndQuota(params: {
  userId: string;
  tier: UserTier;
  stripeCustomerId?: string | null;
  subscriptionStatus?: StoredUserRecord['subscriptionStatus'];
}): Promise<StoredUserRecord | null> {
  const quota = TIER_QUOTAS[params.tier];
  const spendCap = TIER_SPEND_CAPS_USD[params.tier];
  const status: StoredUserRecord['subscriptionStatus'] =
    params.subscriptionStatus ?? (params.tier === 'Free' ? 'inactive' : 'active');

  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query(
      `UPDATE users
       SET role = $1,
           monthly_token_quota = $2,
           spend_cap_usd = $3,
           subscription_status = $4,
           stripe_customer_id = COALESCE($5, stripe_customer_id),
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [params.tier, quota, spendCap, status, params.stripeCustomerId ?? null, params.userId]
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  const user = serverStore.usersById.get(params.userId);
  if (!user) return null;
  user.role = params.tier;
  user.monthlyTokenQuota = quota;
  user.spendCapUsd = spendCap;
  user.subscriptionStatus = status;
  if (params.stripeCustomerId) {
    user.stripeCustomerId = params.stripeCustomerId;
  }
  return user;
}

/**
 * Updates subscription_status (and optionally downgrades tier/quota/cap to Free)
 * without ever re-upgrading from stale checkout metadata.
 */
export async function updateUserSubscriptionStatus(params: {
  userId: string;
  status: StoredUserRecord['subscriptionStatus'];
  downgradeToFree?: boolean;
  stripeCustomerId?: string | null;
}): Promise<StoredUserRecord | null> {
  if (params.downgradeToFree) {
    return updateUserTierAndQuota({
      userId: params.userId,
      tier: 'Free',
      stripeCustomerId: params.stripeCustomerId,
      subscriptionStatus: params.status,
    });
  }

  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query(
      `UPDATE users
       SET subscription_status = $1,
           stripe_customer_id = COALESCE($2, stripe_customer_id),
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [params.status, params.stripeCustomerId ?? null, params.userId]
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  const user = serverStore.usersById.get(params.userId);
  if (!user) return null;
  user.subscriptionStatus = params.status;
  if (params.stripeCustomerId) {
    user.stripeCustomerId = params.stripeCustomerId;
  }
  return user;
}

/**
 * Persists an upgraded password hash (e.g., transparent legacy scrypt -> Web Crypto PBKDF2 re-hash on login).
 */
export async function updateUserPasswordHash(userId: string, passwordHash: string): Promise<void> {
  const pool = await requireNeonOrDevStore();
  if (pool) {
    await pool.query(
      `UPDATE users
       SET password_hash = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [passwordHash, userId]
    );
    return;
  }

  const user = serverStore.usersById.get(userId);
  if (user) {
    user.passwordHash = passwordHash;
  }
}

/**
 * Atomically checks and reserves token quota & USD spend cap BEFORE upstream LLM invocation.
 */
export async function reserveSpendAndQuotaAtomic(params: {
  userId: string;
  estimatedTokens: number;
  estimatedCostUsd: number;
}): Promise<{ allowed: boolean; reason?: 'QUOTA_EXCEEDED' | 'SPEND_CAP_EXCEEDED'; user: StoredUserRecord | null }> {
  const safeTokens = Math.max(0, Math.round(params.estimatedTokens));
  const safeCost = Number.isFinite(params.estimatedCostUsd) ? Math.max(0, params.estimatedCostUsd) : 0;

  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query(
      `UPDATE users
       SET tokens_used_this_cycle = tokens_used_this_cycle + $1,
           spend_used_usd = spend_used_usd + $2,
           updated_at = NOW()
       WHERE id = $3
         AND tokens_used_this_cycle + $1 <= monthly_token_quota
         AND spend_used_usd + $2 <= spend_cap_usd
       RETURNING *`,
      [safeTokens, safeCost, params.userId]
    );

    if (res.rows[0]) {
      return { allowed: true, user: mapUserRow(res.rows[0]) };
    }

    const current = await findUserById(params.userId);
    if (!current) return { allowed: false, reason: 'QUOTA_EXCEEDED', user: null };
    const reason =
      current.spendUsedUsd + safeCost > current.spendCapUsd ? 'SPEND_CAP_EXCEEDED' : 'QUOTA_EXCEEDED';
    return { allowed: false, reason, user: current };
  }

  const user = serverStore.usersById.get(params.userId);
  if (!user) return { allowed: false, reason: 'QUOTA_EXCEEDED', user: null };

  if (user.spendUsedUsd + safeCost > user.spendCapUsd) {
    return { allowed: false, reason: 'SPEND_CAP_EXCEEDED', user };
  }
  if (user.tokensUsedThisCycle + safeTokens > user.monthlyTokenQuota) {
    return { allowed: false, reason: 'QUOTA_EXCEEDED', user };
  }

  user.tokensUsedThisCycle += safeTokens;
  user.spendUsedUsd = Math.round((user.spendUsedUsd + safeCost) * 1_000_000) / 1_000_000;
  return { allowed: true, user };
}

/**
 * Reconciles actual post-stream token usage and billed USD cost against the pre-call reservation.
 * If actual cost exceeds the reservation, the positive delta is added (even if near cap, so margin
 * loss is accurately recorded). If actual cost is lower (or 0 on upstream failure), the difference
 * is refunded down to zero.
 */
export async function reconcileSpendAndQuotaAtomic(params: {
  userId: string;
  reservedTokens: number;
  actualTokens: number;
  reservedCostUsd: number;
  actualCostUsd: number;
}): Promise<{ deltaTokens: number; deltaCostUsd: number; user: StoredUserRecord | null }> {
  const safeReservedTokens = Number.isFinite(params.reservedTokens)
    ? Math.max(0, Math.round(params.reservedTokens))
    : 0;
  const safeActualTokens = Number.isFinite(params.actualTokens)
    ? Math.max(0, Math.round(params.actualTokens))
    : 0;
  const safeReservedCost = Number.isFinite(params.reservedCostUsd)
    ? Math.max(0, params.reservedCostUsd)
    : 0;
  const safeActualCost = Number.isFinite(params.actualCostUsd)
    ? Math.max(0, params.actualCostUsd)
    : 0;

  const deltaTokens = safeActualTokens - safeReservedTokens;
  const deltaCostUsd = Math.round((safeActualCost - safeReservedCost) * 1_000_000) / 1_000_000;

  const pool = await requireNeonOrDevStore();
  if (pool) {
    if (deltaTokens === 0 && deltaCostUsd === 0) {
      return { deltaTokens, deltaCostUsd, user: await findUserById(params.userId) };
    }
    const res = await pool.query(
      `UPDATE users
       SET tokens_used_this_cycle = GREATEST(0, tokens_used_this_cycle + $1),
           spend_used_usd = GREATEST(0, spend_used_usd + $2),
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [deltaTokens, deltaCostUsd, params.userId]
    );
    return {
      deltaTokens,
      deltaCostUsd,
      user: res.rows[0] ? mapUserRow(res.rows[0]) : null,
    };
  }

  const user = serverStore.usersById.get(params.userId);
  if (!user) return { deltaTokens, deltaCostUsd, user: null };
  user.tokensUsedThisCycle = Math.max(0, user.tokensUsedThisCycle + deltaTokens);
  user.spendUsedUsd = Math.max(0, Math.round((user.spendUsedUsd + deltaCostUsd) * 1_000_000) / 1_000_000);
  return { deltaTokens, deltaCostUsd, user };
}

export async function recordUsageLedgerEntry(params: {
  userId: string;
  workspaceId: string;
  modelId: string;
  routingMode: RoutingMode;
  promptTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  estimatedCostUsd: number;
}): Promise<void> {
  const pool = await requireNeonOrDevStore();
  if (pool) {
    await pool.query(
      `INSERT INTO usage_ledger (user_id, workspace_id, model_id, routing_mode, prompt_tokens, completion_tokens, thinking_tokens, estimated_cost_usd)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        params.userId,
        params.workspaceId || 'default',
        params.modelId,
        params.routingMode,
        Math.max(0, Math.round(params.promptTokens)),
        Math.max(0, Math.round(params.completionTokens)),
        Math.max(0, Math.round(params.thinkingTokens)),
        Number.isFinite(params.estimatedCostUsd) ? Math.max(0, params.estimatedCostUsd) : 0,
      ]
    );
    return;
  }

  serverStore.usageLedger.push({
    id: `led-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId: params.userId,
    workspaceId: params.workspaceId || 'default',
    modelId: params.modelId,
    routingMode: params.routingMode,
    promptTokens: Math.max(0, Math.round(params.promptTokens)),
    completionTokens: Math.max(0, Math.round(params.completionTokens)),
    thinkingTokens: Math.max(0, Math.round(params.thinkingTokens)),
    estimatedCostUsd: Number.isFinite(params.estimatedCostUsd) ? Math.max(0, params.estimatedCostUsd) : 0,
    createdAt: new Date().toISOString(),
  });
}

/**
 * Idempotent webhook event_id deduplication. Returns true if newly claimed, false if already processed.
 */
export async function claimWebhookEventId(params: {
  provider: string;
  eventId: string;
  eventType: string;
  rawBody?: string;
}): Promise<boolean> {
  const payloadHash = crypto.createHash('sha256').update(params.rawBody || '').digest('hex');

  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query(
      `INSERT INTO webhook_events (provider, event_id, event_type, payload_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [params.provider, params.eventId, params.eventType, payloadHash]
    );
    return Boolean(res.rows[0]);
  }

  if (serverStore.processedWebhookEventIds.has(params.eventId)) {
    return false;
  }
  serverStore.processedWebhookEventIds.add(params.eventId);
  return true;
}

/**
 * Releases a previously claimed webhook event_id so provider retries can re-run if DB update threw.
 */
export async function releaseWebhookEventId(eventId: string): Promise<void> {
  const pool = await requireNeonOrDevStore();
  if (pool) {
    await pool.query('DELETE FROM webhook_events WHERE event_id = $1', [eventId]);
    return;
  }
  serverStore.processedWebhookEventIds.delete(eventId);
}

export async function recordTelemetryEvent(
  event: Omit<TelemetryEventRecord, 'id' | 'createdAt'>
): Promise<TelemetryEventRecord> {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  const pool = await requireNeonOrDevStore();
  if (pool) {
    await pool.query(
      `INSERT INTO telemetry_events (
         id, user_id, workspace_id, model_id, provider, routing_mode,
         latency_ms, tokens_per_sec, prompt_tokens, completion_tokens, thinking_tokens,
         cost_usd, frontier_baseline_usd, saved_usd, status_code
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        id,
        event.userId || null,
        event.workspaceId || 'default',
        event.modelId,
        event.provider,
        event.routingMode,
        Math.max(0, Math.round(event.latencyMs)),
        Number.isFinite(event.tokensPerSec) ? Math.max(0, event.tokensPerSec) : 0,
        Math.max(0, Math.round(event.promptTokens)),
        Math.max(0, Math.round(event.completionTokens)),
        Math.max(0, Math.round(event.thinkingTokens)),
        Number.isFinite(event.costUsd) ? Math.max(0, event.costUsd) : 0,
        Number.isFinite(event.frontierBaselineUsd) ? Math.max(0, event.frontierBaselineUsd) : 0,
        Number.isFinite(event.savedUsd) ? Math.max(0, event.savedUsd) : 0,
        event.statusCode,
      ]
    );
  }

  const record: TelemetryEventRecord = {
    ...event,
    id,
    isSyntheticDemo: false,
    createdAt,
  };
  serverStore.telemetryEvents.unshift(record);
  if (serverStore.telemetryEvents.length > 200) {
    serverStore.telemetryEvents.length = 200;
  }
  return record;
}

const SYNTHETIC_BASELINE_EVENTS: TelemetryEventRecord[] = [
  {
    id: 'demo-tel-1',
    workspaceId: 'ws-coding',
    modelId: 'gemini-3.1-flash-lite',
    provider: 'gemini',
    routingMode: 'cost',
    latencyMs: 310,
    tokensPerSec: 168.4,
    promptTokens: 420,
    completionTokens: 380,
    thinkingTokens: 190,
    costUsd: 0.000202,
    frontierBaselineUsd: 0.01146,
    savedUsd: 0.011258,
    statusCode: 200,
    isSyntheticDemo: true,
    createdAt: '2026-12-01T11:40:00.000Z',
  },
  {
    id: 'demo-tel-2',
    workspaceId: 'ws-research',
    modelId: 'gemini-4-hydrogen',
    provider: 'gemini',
    routingMode: 'balanced',
    latencyMs: 540,
    tokensPerSec: 124.2,
    promptTokens: 890,
    completionTokens: 640,
    thinkingTokens: 420,
    costUsd: 0.00077,
    frontierBaselineUsd: 0.01857,
    savedUsd: 0.0178,
    statusCode: 200,
    isSyntheticDemo: true,
    createdAt: '2026-12-01T11:45:00.000Z',
  },
  {
    id: 'demo-tel-3',
    workspaceId: 'ws-coding',
    modelId: 'qwen/qwen-2.5-72b-instruct:free',
    provider: 'openrouter',
    routingMode: 'balanced',
    latencyMs: 780,
    tokensPerSec: 86.5,
    promptTokens: 1120,
    completionTokens: 710,
    thinkingTokens: 0,
    costUsd: 0,
    frontierBaselineUsd: 0.01401,
    savedUsd: 0.01401,
    statusCode: 200,
    isSyntheticDemo: true,
    createdAt: '2026-12-01T11:50:00.000Z',
  },
  {
    id: 'demo-tel-4',
    workspaceId: 'ws-research',
    modelId: 'deepseek/deepseek-r1:free',
    provider: 'openrouter',
    routingMode: 'quality',
    latencyMs: 1120,
    tokensPerSec: 64.1,
    promptTokens: 1450,
    completionTokens: 880,
    thinkingTokens: 960,
    costUsd: 0,
    frontierBaselineUsd: 0.03195,
    savedUsd: 0.03195,
    statusCode: 200,
    isSyntheticDemo: true,
    createdAt: '2026-12-01T11:55:00.000Z',
  },
];

export function computeTelemetrySummary(
  events: TelemetryEventRecord[],
  isSyntheticDemo: boolean
): TelemetrySummary {
  if (events.length === 0) {
    return {
      totalRequests: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
      avgTokensPerSec: 0,
      errorRatePercent: 0,
      totalCostUsd: 0,
      totalFrontierBaselineUsd: 0,
      totalSavedUsd: 0,
      savingsPercent: 0,
      isSyntheticDemo,
      modeBreakdown: [
        { mode: 'cost', requests: 0, avgLatencyMs: 0, savedUsd: 0 },
        { mode: 'balanced', requests: 0, avgLatencyMs: 0, savedUsd: 0 },
        { mode: 'quality', requests: 0, avgLatencyMs: 0, savedUsd: 0 },
      ],
      recentEvents: [],
    };
  }

  const sortedLatencies = events.map((e) => e.latencyMs).sort((a, b) => a - b);
  const p95Index = Math.min(sortedLatencies.length - 1, Math.floor(sortedLatencies.length * 0.95));
  const avgLatencyMs = Math.round(
    events.reduce((s, e) => s + e.latencyMs, 0) / events.length
  );
  const p95LatencyMs = sortedLatencies[p95Index];
  const avgTokensPerSec =
    Math.round((events.reduce((s, e) => s + e.tokensPerSec, 0) / events.length) * 10) / 10;
  const errorCount = events.filter((e) => e.statusCode >= 400).length;
  const errorRatePercent = Math.round((errorCount / events.length) * 1000) / 10;

  const totalCostUsd = Math.round(events.reduce((s, e) => s + e.costUsd, 0) * 10000) / 10000;
  const totalFrontierBaselineUsd =
    Math.round(events.reduce((s, e) => s + e.frontierBaselineUsd, 0) * 10000) / 10000;
  const totalSavedUsd = Math.round(events.reduce((s, e) => s + e.savedUsd, 0) * 10000) / 10000;
  const savingsPercent =
    totalFrontierBaselineUsd > 0
      ? Math.round((totalSavedUsd / totalFrontierBaselineUsd) * 1000) / 10
      : 0;

  const modes: RoutingMode[] = ['cost', 'balanced', 'quality'];
  const modeBreakdown = modes.map((mode) => {
    const subset = events.filter((e) => e.routingMode === mode);
    return {
      mode,
      requests: subset.length,
      avgLatencyMs:
        subset.length > 0
          ? Math.round(subset.reduce((s, e) => s + e.latencyMs, 0) / subset.length)
          : 0,
      savedUsd: Math.round(subset.reduce((s, e) => s + e.savedUsd, 0) * 10000) / 10000,
    };
  });

  return {
    totalRequests: events.length,
    avgLatencyMs,
    p95LatencyMs,
    avgTokensPerSec,
    errorRatePercent,
    totalCostUsd,
    totalFrontierBaselineUsd,
    totalSavedUsd,
    savingsPercent,
    isSyntheticDemo,
    modeBreakdown,
    recentEvents: events.slice(0, 20),
  };
}

export async function getTelemetrySummary(): Promise<TelemetrySummary> {
  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query(
      'SELECT * FROM telemetry_events ORDER BY created_at DESC LIMIT 100'
    );
    if (res.rows.length > 0) {
      const mapped: TelemetryEventRecord[] = res.rows.map((r) => ({
        id: String(r.id),
        userId: r.user_id ? String(r.user_id) : undefined,
        workspaceId: String(r.workspace_id || 'default'),
        modelId: String(r.model_id),
        provider: String(r.provider),
        routingMode:
          r.routing_mode === 'cost' || r.routing_mode === 'quality' ? r.routing_mode : 'balanced',
        latencyMs: Number(r.latency_ms ?? 0),
        tokensPerSec: Number(r.tokens_per_sec ?? 0),
        promptTokens: Number(r.prompt_tokens ?? 0),
        completionTokens: Number(r.completion_tokens ?? 0),
        thinkingTokens: Number(r.thinking_tokens ?? 0),
        costUsd: Number(r.cost_usd ?? 0),
        frontierBaselineUsd: Number(r.frontier_baseline_usd ?? 0),
        savedUsd: Number(r.saved_usd ?? 0),
        statusCode: Number(r.status_code ?? 200),
        isSyntheticDemo: false,
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));
      return computeTelemetrySummary(mapped, false);
    }
    return computeTelemetrySummary(SYNTHETIC_BASELINE_EVENTS, true);
  }

  if (serverStore.telemetryEvents.length > 0) {
    return computeTelemetrySummary(serverStore.telemetryEvents, false);
  }

  return computeTelemetrySummary(SYNTHETIC_BASELINE_EVENTS, true);
}

export async function saveSandboxPreview(params: {
  title: string;
  files: AppFile[];
  workspaceId?: string;
  createdBy?: string | null;
}): Promise<SandboxPreviewRecord> {
  const id = `prv_${crypto.randomBytes(5).toString('hex')}`;
  const createdAt = new Date().toISOString();

  const pool = await requireNeonOrDevStore();
  if (pool) {
    await pool.query(
      `INSERT INTO sandbox_previews (id, title, files, workspace_id, created_by)
       VALUES ($1, $2, $3::jsonb, $4, $5)`,
      [
        id,
        params.title.slice(0, 120),
        JSON.stringify(params.files),
        params.workspaceId || null,
        params.createdBy || null,
      ]
    );
    return {
      id,
      title: params.title.slice(0, 120),
      files: params.files,
      workspaceId: params.workspaceId,
      createdBy: params.createdBy ?? null,
      createdAt,
    };
  }

  const record: SandboxPreviewRecord = {
    id,
    title: params.title.slice(0, 120),
    files: params.files,
    workspaceId: params.workspaceId,
    createdBy: params.createdBy ?? null,
    createdAt,
  };
  serverStore.sandboxPreviews.set(id, record);
  return record;
}

export async function getSandboxPreview(id: string): Promise<SandboxPreviewRecord | null> {
  const cleanId = id.trim();
  if (!/^prv_[a-f0-9]{10}$/.test(cleanId)) return null;

  const pool = await requireNeonOrDevStore();
  if (pool) {
    const res = await pool.query('SELECT * FROM sandbox_previews WHERE id = $1 LIMIT 1', [cleanId]);
    if (res.rows[0]) {
      const r = res.rows[0];
      return {
        id: String(r.id),
        title: String(r.title),
        files: Array.isArray(r.files) ? (r.files as AppFile[]) : [],
        workspaceId: r.workspace_id ? String(r.workspace_id) : undefined,
        createdBy: r.created_by ? String(r.created_by) : null,
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };
    }
    return null;
  }

  return serverStore.sandboxPreviews.get(cleanId) ?? null;
}
