import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  reconcileSpendAndQuotaAtomic,
  recordTelemetryEvent,
  recordUsageLedgerEntry,
  reserveSpendAndQuotaAtomic,
} from '@/lib/db';
import { getModelById } from '@/lib/models';
import { verifyGroundingConfidence } from '@/lib/rag';
import {
  buildCfAigMetadata,
  calculateActualRunCostUsd,
  estimateThinkingAndCost,
  routeModel,
} from '@/lib/router';
import { getAuthenticatedUserFromRequest, verifySameOriginRequest } from '@/lib/server-auth';
import { estimateTokens } from '@/lib/tokenizer';
import { CitationSource, GroundingMode, RoutingMode, UserTier } from '@/lib/types';

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

const chatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string(),
});

const chatRequestSchema = z.object({
  model: z.string().optional(),
  autoRoute: z.boolean().optional(),
  routingMode: z.enum(['cost', 'balanced', 'quality']).optional(),
  observeOnly: z.boolean().optional(),
  deepResearch: z.boolean().optional(),
  agentMode: z.boolean().optional(),
  freeTierOnly: z.boolean().optional(),
  excludeModelIds: z.array(z.string()).optional(),
  messages: z.array(chatMessageSchema).min(1),
  temperature: z.number().finite().min(0).max(1).optional(),
  max_tokens: z.number().finite().min(64).max(8192).optional(),
  groundingMode: z.enum(['strict-grounded', 'creative']).optional(),
  workspaceId: z.string().max(80).optional(),
  sessionId: z.string().max(80).optional(),
  requestSource: z.enum(['pro-chat', 'agent-studio', 'learning-lab']).optional(),
  simulateRateLimit: z.boolean().optional(),
  ragContextSummary: z.string().optional(),
  citations: z.array(z.any()).optional(),
});

// Stage-2: Prefer Cloudflare Workers native Rate Limiting binding (GUEST_RATE_LIMITER)
// shared across the edge PoP, with safe fallback to isolate memory in Node.js dev/test.
interface CfRateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface GuestRateLimitResult {
  allowed: boolean;
  retryAfterSec?: number;
  store: 'memory-isolate' | 'cloudflare-binding';
}

export interface GuestRateLimiter {
  check(ip: string): Promise<GuestRateLimitResult>;
}

const globalForGuest = globalThis as unknown as {
  __forgeBenchGuestUsage?: Map<string, { requests: number; windowStart: number }>;
};
if (!globalForGuest.__forgeBenchGuestUsage) {
  globalForGuest.__forgeBenchGuestUsage = new Map();
}
const GUEST_WINDOW_MS = 3600_000;
const GUEST_MAX_REQUESTS_PER_HOUR = 40;
const MAX_GUEST_MAP_ENTRIES = 10_000;

function isCfRateLimitBinding(value: unknown): value is CfRateLimitBinding {
  return (
    typeof value === 'object' &&
    value !== null &&
    'limit' in value &&
    typeof (value as { limit?: unknown }).limit === 'function'
  );
}

async function resolveCfGuestRateLimiter(): Promise<CfRateLimitBinding | null> {
  try {
    const cfMod = await import('@opennextjs/cloudflare');
    const ctx = await cfMod.getCloudflareContext({ async: true });
    const envRecord = ctx?.env as unknown as Record<string, unknown> | undefined;
    const binding = envRecord?.GUEST_RATE_LIMITER;
    return isCfRateLimitBinding(binding) ? binding : null;
  } catch {
    return null;
  }
}

const inMemoryIsolateGuestLimiter: GuestRateLimiter = {
  async check(ip: string): Promise<GuestRateLimitResult> {
    const now = Date.now();
    const map = globalForGuest.__forgeBenchGuestUsage!;

    if (map.size >= MAX_GUEST_MAP_ENTRIES) {
      for (const [key, entry] of map.entries()) {
        if (now - entry.windowStart > GUEST_WINDOW_MS) {
          map.delete(key);
        }
      }
      if (map.size >= MAX_GUEST_MAP_ENTRIES) {
        const oldestKey = map.keys().next().value;
        if (typeof oldestKey === 'string') map.delete(oldestKey);
      }
    }

    const existing = map.get(ip);
    if (!existing || now - existing.windowStart > GUEST_WINDOW_MS) {
      map.set(ip, { requests: 1, windowStart: now });
      return { allowed: true, store: 'memory-isolate' };
    }
    if (existing.requests >= GUEST_MAX_REQUESTS_PER_HOUR) {
      const retryAfterSec = Math.max(1, Math.ceil((GUEST_WINDOW_MS - (now - existing.windowStart)) / 1000));
      return { allowed: false, retryAfterSec, store: 'memory-isolate' };
    }
    existing.requests += 1;
    return { allowed: true, store: 'memory-isolate' };
  },
};

const guestRateLimiter: GuestRateLimiter = {
  async check(ip: string): Promise<GuestRateLimitResult> {
    const cfBinding = await resolveCfGuestRateLimiter();
    if (cfBinding) {
      try {
        const outcome = await cfBinding.limit({ key: `guest:${ip}` });
        if (!outcome.success) {
          return { allowed: false, retryAfterSec: 60, store: 'cloudflare-binding' };
        }
        return { allowed: true, store: 'cloudflare-binding' };
      } catch {
        // Fall through to isolate limiter if binding call fails transiently
      }
    }
    return inMemoryIsolateGuestLimiter.check(ip);
  },
};

function buildSimulatedResponse(params: {
  userPrompt: string;
  model: string;
  engine: string;
  routingMode: RoutingMode;
  temperature: number;
  groundingMode: GroundingMode;
  deepResearch?: boolean;
  ragContextSummary?: string;
  citations?: CitationSource[];
  complexityScore?: number;
}): string {
  const promptLower = params.userPrompt.toLowerCase();
  const citations = params.citations || [];
  const hasRag =
    citations.length > 0 ||
    Boolean(params.ragContextSummary && params.ragContextSummary.trim().length > 0);

  if (
    params.groundingMode === 'strict-grounded' &&
    /\b(secret|internal codename|2029|lunar datacenter|zephyr)\b/.test(promptLower) &&
    !hasRag
  ) {
    return (
      `I cannot verify this request against your active workspace context.\n\n` +
      `- **Grounding Mode**: \`Strict Grounded\` (temperature \`${params.temperature.toFixed(2)}\`)\n` +
      `- **Missing Evidence**: No matching knowledge chunks were attached for "${params.userPrompt.slice(0, 80)}".\n\n` +
      `Attach relevant documentation in **Agent Studio -> Local RAG Base** or switch to **Creative** mode to brainstorm.`
    );
  }

  if (hasRag) {
    const firstCite = citations[0];
    const chunkTag = firstCite?.chunkId ? `[Chunk #${firstCite.chunkId}]` : '[Chunk #1]';
    const rrfNote =
      typeof firstCite?.rrfScore === 'number'
        ? ` (RRF=${firstCite.rrfScore.toFixed(4)}, BM25=#${firstCite.bm25Rank ?? '-'}, Sem=#${firstCite.semanticRank ?? '-'})`
        : '';

    const rawSynthesis =
      `### Hybrid RRF Grounded Synthesis (${params.model})\n\n` +
      `Based on the attached workspace knowledge chunk ${chunkTag}${rrfNote}, here is the grounded analysis:\n\n` +
      `1. **Context Alignment**: ${firstCite ? firstCite.snippet.replace(/^\[Document:[^\n]+\]\n?/, '').slice(0, 220) : 'Your active RAG context directly addresses this workflow with explicit token and isolation guarantees.'} ${chunkTag}\n` +
      `2. **Cost-Aware Routing Decision**: Selected \`${params.model}\` (${params.engine}) under \`routingMode=${params.routingMode}\` with complexity C(x)=${(params.complexityScore ?? 0).toFixed(2)}.\n` +
      `3. **Verification Scope**: Any external benchmark numbers or undocumented deployment steps remain outside attached context.`;

    if (params.groundingMode === 'strict-grounded' || params.deepResearch) {
      return verifyGroundingConfidence(rawSynthesis, citations).annotatedText;
    }
    return rawSynthesis;
  }

  const basePreview =
    `### Unified Gateway Preview (${params.model})\n\n` +
    `Processed your request under **${params.groundingMode}** mode (\`routingMode=${params.routingMode}\`, engine \`${params.engine}\`, temperature \`${params.temperature.toFixed(2)}\`${
      typeof params.complexityScore === 'number' ? ` · C(x)=${params.complexityScore.toFixed(2)}` : ''
    }).\n\n` +
    `\`\`\`ts\n// Cost-aware routed payload with cf-aig-metadata telemetry\nconst requestSpec = {\n  model: "${params.model}",\n  routingMode: "${params.routingMode}",\n  stream: true,\n};\n\`\`\`\n\n` +
    `*Note: Running in deterministic preview mode because server \`GEMINI_API_KEY\` / \`OPENROUTER_API_KEY\` are unset and no session BYOK key was supplied.*`;

  if (params.deepResearch) {
    return (
      basePreview +
      `\n\nNo local RAG chunks matched this query, so specific domain facts cannot be verified from attached workspace documents [Unverified — not in attached sources].`
    );
  }
  return basePreview;
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  }

  const startMs = Date.now();

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid chat payload.' },
      { status: 400 }
    );
  }
  const body = parsed.data;

  const sanitizedMessages = body.messages;
  const lastUserMsg =
    [...sanitizedMessages].reverse().find((m) => m.role === 'user' && m.content.trim().length > 0)
      ?.content || '';
  if (!lastUserMsg) {
    return NextResponse.json(
      { error: 'At least one non-empty user message is required.' },
      { status: 400 }
    );
  }

  // Derive user, tier, and spend cap strictly server-side
  const user = await getAuthenticatedUserFromRequest(req);
  const serverTier: UserTier = user ? user.role : 'Free';
  const serverFreeTierOnly = serverTier === 'Free';
  const serverSpendCapUsd = user ? user.spendCapUsd : 0.10;

  const historyWithoutSystem = sanitizedMessages.filter((m) => m.role !== 'system');
  const excludedModels = body.excludeModelIds || [];
  const routingMode: RoutingMode = body.routingMode || 'balanced';

  const routerDecision = routeModel(lastUserMsg, historyWithoutSystem, {
    routingMode,
    observeOnly: Boolean(body.observeOnly),
    deepResearch: Boolean(body.deepResearch),
    agentMode: Boolean(body.agentMode),
    freeTierOnly: serverFreeTierOnly,
    excludeModelIds: excludedModels,
    estimatedOutputTokens: body.max_tokens,
  });

  const requestedModelId = body.model?.trim();
  const isAutoModel = !requestedModelId || body.autoRoute || requestedModelId === 'auto';
  const requestedModelMeta = isAutoModel ? undefined : getModelById(requestedModelId!);

  // Strict allowlist: reject any unregistered model ID immediately
  if (!isAutoModel && !requestedModelMeta) {
    return NextResponse.json(
      {
        error: 'MODEL_NOT_ALLOWED',
        message: `Model "${requestedModelId}" is not in the approved ForgeBench model catalog.`,
      },
      { status: 400 }
    );
  }

  // Enforce server-side tier gating: Free users cannot escalate to paid-only frontier models
  if (!isAutoModel && requestedModelMeta && serverFreeTierOnly && !requestedModelMeta.isFree) {
    return NextResponse.json(
      {
        error: 'TIER_UPGRADE_REQUIRED',
        message: `Model "${requestedModelMeta.name}" requires a Pro or Builder plan.`,
      },
      { status: 403 }
    );
  }

  const model = !isAutoModel && requestedModelMeta ? requestedModelMeta.id : routerDecision.selectedModel.id;
  const activeModelMeta = getModelById(model) || routerDecision.selectedModel;

  const activeCostEstimate = estimateThinkingAndCost({
    model: activeModelMeta,
    prompt: lastUserMsg,
    history: historyWithoutSystem,
    complexityScore: routerDecision.complexityScore,
    routingMode,
    estimatedOutputTokens: body.max_tokens,
  });

  const { metadata: cfMetadata, headerValue: cfMetadataHeader } = buildCfAigMetadata({
    tenantId: user ? `tenant-${user.id.slice(0, 8)}` : 'public-sandbox',
    userId: user ? user.id : 'guest-session',
    tier: serverTier,
    routingMode,
    engine: activeModelMeta.engine,
    sessionId: body.sessionId || 'workbench-session',
    projectId: body.workspaceId || 'default',
    requestSource: body.requestSource || 'pro-chat',
    costCapUsd: serverSpendCapUsd,
  });

  // Observe Mode dry-run returns routing plan & cost estimate without invoking LLMs or deducting spend
  if (body.observeOnly) {
    return NextResponse.json(
      {
        observeOnly: true,
        model,
        routerDecision: {
          ...routerDecision,
          selectedModel: activeModelMeta,
          costEstimate: activeCostEstimate,
        },
        cfAigMetadata: cfMetadata,
      },
      {
        headers: {
          'X-Estimated-Cost-Usd': activeCostEstimate.runCostUsd.toFixed(6),
        },
      }
    );
  }

  const temperature = body.temperature ?? 0.2;
  const maxTokens = Math.round(body.max_tokens ?? 1200);
  const groundingMode: GroundingMode = body.groundingMode ?? 'strict-grounded';
  const promptTokens = sanitizedMessages.reduce((acc, m) => acc + estimateTokens(m.content), 0);
  const estimatedRunCostUsd = activeCostEstimate.runCostUsd;

  const byokKey = req.headers.get('x-byok-openrouter-key')?.trim() || '';
  const hasByokKey = byokKey.length > 0;
  const reservedTokens = promptTokens + 150;
  const reservedCostUsd = estimatedRunCostUsd;
  let didReserve = false;

  const releaseReservation = async () => {
    if (!didReserve || !user) return;
    didReserve = false;
    await reconcileSpendAndQuotaAtomic({
      userId: user.id,
      reservedTokens,
      actualTokens: 0,
      reservedCostUsd,
      actualCostUsd: 0,
    }).catch(() => undefined);
  };

  // Enforce server-side spend cap & quota BEFORE calling GEMINI_API_KEY or OPENROUTER_API_KEY.
  // Skip the server USD spend-cap gate when the caller supplies their own BYOK key.
  if (user && !hasByokKey) {
    const reservation = await reserveSpendAndQuotaAtomic({
      userId: user.id,
      estimatedTokens: reservedTokens,
      estimatedCostUsd: reservedCostUsd,
    });
    if (!reservation.allowed) {
      return NextResponse.json(
        {
          error: reservation.reason || 'SPEND_CAP_EXCEEDED',
          message:
            reservation.reason === 'SPEND_CAP_EXCEEDED'
              ? `Monthly spend cap ($${user.spendCapUsd.toFixed(2)}) reached for ${user.role} tier. Switch to a :free OpenRouter model or add your own BYOK key in Access & Billing.`
              : `Monthly token quota (${user.monthlyTokenQuota.toLocaleString()} tok) reached for ${user.role} tier. Switch to a :free OpenRouter model or add your own BYOK key in Access & Billing.`,
        },
        { status: 402 }
      );
    }
    didReserve = true;
  } else if (!hasByokKey) {
    const ip =
      req.headers.get('cf-connecting-ip') ||
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'local-guest';
    const limitResult = await guestRateLimiter.check(ip);
    if (!limitResult.allowed) {
      return NextResponse.json(
        {
          error: 'SPEND_CAP_EXCEEDED',
          message: 'Guest hourly request cap reached. Switch to a :free model with your own BYOK key or sign in under Access & Billing to continue.',
        },
        {
          status: 402,
          headers: limitResult.retryAfterSec
            ? { 'Retry-After': String(limitResult.retryAfterSec) }
            : undefined,
        }
      );
    }
  }

  // Deterministic 429 cascade test path
  if (body.simulateRateLimit) {
    await releaseReservation();
    const nextDecision = routeModel(lastUserMsg, historyWithoutSystem, {
      routingMode,
      deepResearch: Boolean(body.deepResearch),
      agentMode: Boolean(body.agentMode),
      freeTierOnly: serverFreeTierOnly,
      excludeModelIds: [...excludedModels, model],
    });
    await recordTelemetryEvent({
      userId: user?.id,
      workspaceId: body.workspaceId || 'default',
      modelId: model,
      provider: activeModelMeta.engine,
      routingMode,
      latencyMs: Date.now() - startMs,
      tokensPerSec: 0,
      promptTokens,
      completionTokens: 0,
      thinkingTokens: 0,
      costUsd: 0,
      frontierBaselineUsd: routerDecision.costEstimate.frontierBaselineRunCostUsd,
      savedUsd: 0,
      statusCode: 429,
    });
    return NextResponse.json(
      {
        error: 'RATE_LIMITED',
        message: `Upstream rate limit (429) on ${model}. Cascading to next highest Pareto-U model: ${nextDecision.selectedModel.name}.`,
        suggestedFallbackModel: nextDecision.selectedModel.id,
        suggestedFallbackName: nextDecision.selectedModel.name,
        nextRouterDecision: nextDecision,
      },
      { status: 429 }
    );
  }

  // Prioritize caller-supplied BYOK key ahead of server OPENROUTER_API_KEY
  const openRouterKey = byokKey || process.env.OPENROUTER_API_KEY?.trim() || '';
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || '';

  // 1. Gemini Server-Side SDK Path (when routed model uses Gemini engine and GEMINI_API_KEY is present)
  if (activeModelMeta.engine === 'gemini' && geminiKey && !byokKey) {
    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
            'cf-aig-metadata': cfMetadataHeader,
          },
        },
      });

      const systemText = sanitizedMessages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');

      const conversationContents = sanitizedMessages
        .filter((m) => m.role !== 'system')
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
        .join('\n\n');

      const thinkingLevel =
        routingMode === 'cost'
          ? ThinkingLevel.LOW
          : routingMode === 'quality'
          ? ThinkingLevel.HIGH
          : ThinkingLevel.MEDIUM;

      const geminiModelName =
        model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

      const streamResult = await ai.models.generateContentStream({
        model: geminiModelName,
        contents: conversationContents,
        config: {
          ...(systemText ? { systemInstruction: systemText } : {}),
          ...(geminiModelName === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel } }
            : {}),
        },
      });

      const encoder = new TextEncoder();
      let assembledLength = 0;
      let actualPromptTokens = promptTokens;
      let actualCompletionTokens = 0;
      let actualThinkingTokens = 0;
      let sawUsageMetadata = false;

      const sseStream = new ReadableStream({
        async start(controller) {
          try {
            for await (const chunk of streamResult) {
              if (req.signal.aborted) break;
              const usage = (
                chunk as {
                  usageMetadata?: {
                    promptTokenCount?: number;
                    candidatesTokenCount?: number;
                    thoughtsTokenCount?: number;
                  };
                }
              ).usageMetadata;
              if (usage) {
                sawUsageMetadata = true;
                if (typeof usage.promptTokenCount === 'number' && Number.isFinite(usage.promptTokenCount)) {
                  actualPromptTokens = Math.max(0, Math.round(usage.promptTokenCount));
                }
                if (typeof usage.candidatesTokenCount === 'number' && Number.isFinite(usage.candidatesTokenCount)) {
                  actualCompletionTokens = Math.max(0, Math.round(usage.candidatesTokenCount));
                }
                if (typeof usage.thoughtsTokenCount === 'number' && Number.isFinite(usage.thoughtsTokenCount)) {
                  actualThinkingTokens = Math.max(0, Math.round(usage.thoughtsTokenCount));
                }
              }
              const text = chunk.text || '';
              if (text) {
                assembledLength += text.length;
                const ssePayload = JSON.stringify({
                  choices: [{ delta: { content: text } }],
                });
                controller.enqueue(encoder.encode(`data: ${ssePayload}\n\n`));
              }
            }
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          } catch {
            try {
              controller.close();
            } catch {
              // ignore
            }
          } finally {
            const latencyMs = Math.max(40, Date.now() - startMs);
            if (!sawUsageMetadata) {
              actualCompletionTokens = assembledLength > 0 ? Math.max(1, Math.ceil(assembledLength / 3.7)) : 0;
              actualThinkingTokens = assembledLength > 0 ? activeCostEstimate.thinkingTokens : 0;
            }
            const actualCostUsd = calculateActualRunCostUsd({
              model: activeModelMeta,
              promptTokens: actualPromptTokens,
              completionTokens: actualCompletionTokens,
              thinkingTokens: actualThinkingTokens,
            });
            const actualTotalTokens = actualPromptTokens + actualCompletionTokens + actualThinkingTokens;
            const tokensPerSec = Math.round(((actualCompletionTokens / latencyMs) * 1000) * 10) / 10;

            if (didReserve && user) {
              didReserve = false;
              await reconcileSpendAndQuotaAtomic({
                userId: user.id,
                reservedTokens,
                actualTokens: actualTotalTokens,
                reservedCostUsd,
                actualCostUsd,
              }).catch(() => undefined);
            }

            await recordTelemetryEvent({
              userId: user?.id,
              workspaceId: body.workspaceId || 'default',
              modelId: geminiModelName,
              provider: 'gemini',
              routingMode,
              latencyMs,
              tokensPerSec,
              promptTokens: actualPromptTokens,
              completionTokens: actualCompletionTokens,
              thinkingTokens: actualThinkingTokens,
              costUsd: actualCostUsd,
              frontierBaselineUsd: activeCostEstimate.frontierBaselineRunCostUsd,
              savedUsd: Math.max(0, activeCostEstimate.frontierBaselineRunCostUsd - actualCostUsd),
              statusCode: 200,
            }).catch(() => undefined);
            if (user && !hasByokKey) {
              await recordUsageLedgerEntry({
                userId: user.id,
                workspaceId: body.workspaceId || 'default',
                modelId: geminiModelName,
                routingMode,
                promptTokens: actualPromptTokens,
                completionTokens: actualCompletionTokens,
                thinkingTokens: actualThinkingTokens,
                estimatedCostUsd: actualCostUsd,
              }).catch(() => undefined);
            }
          }
        },
      });

      return new Response(sseStream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Gateway-Mode': 'gemini-server-sdk',
          'X-Routed-Model': geminiModelName,
          'X-Routing-Mode': routingMode,
          'X-Complexity-Score': String(routerDecision.complexityScore),
          'X-Estimated-Cost-Usd': estimatedRunCostUsd.toFixed(6),
          'X-CF-AIG-Metadata': cfMetadataHeader,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        await releaseReservation();
        return new Response(null, { status: 499 });
      }
      // Fall through to OpenRouter if configured, otherwise release reservation and return clean upstream error
      if (!openRouterKey) {
        await releaseReservation();
        return NextResponse.json(
          {
            error: 'GEMINI_UPSTREAM_ERROR',
            message: err instanceof Error ? err.message : 'Gemini upstream error.',
          },
          { status: 502 }
        );
      }
    }
  }

  // 2. OpenRouter Unified Gateway Path (passes cf-aig-metadata)
  const openRouterModelId =
    activeModelMeta.engine === 'gemini'
      ? 'meta-llama/llama-3.3-70b-instruct:free'
      : model;

  if (openRouterKey) {
    try {
      const upstream = await fetch(OPENROUTER_ENDPOINT, {
        method: 'POST',
        signal: req.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openRouterKey}`,
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'ForgeBench AI Workbench',
          'cf-aig-metadata': cfMetadataHeader,
        },
        body: JSON.stringify({
          model: openRouterModelId,
          messages: sanitizedMessages,
          temperature,
          max_tokens: maxTokens,
          stream: true,
          stream_options: { include_usage: true },
        }),
      });

      if (upstream.status === 429) {
        await releaseReservation();
        const nextDecision = routeModel(lastUserMsg, historyWithoutSystem, {
          routingMode,
          deepResearch: Boolean(body.deepResearch),
          agentMode: Boolean(body.agentMode),
          freeTierOnly: serverFreeTierOnly,
          excludeModelIds: [...excludedModels, openRouterModelId],
        });
        await recordTelemetryEvent({
          userId: user?.id,
          workspaceId: body.workspaceId || 'default',
          modelId: openRouterModelId,
          provider: 'openrouter',
          routingMode,
          latencyMs: Date.now() - startMs,
          tokensPerSec: 0,
          promptTokens,
          completionTokens: 0,
          thinkingTokens: 0,
          costUsd: 0,
          frontierBaselineUsd: routerDecision.costEstimate.frontierBaselineRunCostUsd,
          savedUsd: 0,
          statusCode: 429,
        });
        return NextResponse.json(
          {
            error: 'RATE_LIMITED',
            message: `OpenRouter rate-limited ${openRouterModelId}. Cascading to next highest Pareto-U model: ${nextDecision.selectedModel.name}.`,
            suggestedFallbackModel: nextDecision.selectedModel.id,
            suggestedFallbackName: nextDecision.selectedModel.name,
            nextRouterDecision: nextDecision,
          },
          { status: 429 }
        );
      }

      if (!upstream.ok || !upstream.body) {
        await releaseReservation();
        const errText = await upstream.text().catch(() => 'Upstream error');
        return NextResponse.json(
          {
            error: 'UPSTREAM_ERROR',
            message: `OpenRouter returned HTTP ${upstream.status}: ${errText.slice(0, 200)}`,
          },
          { status: upstream.status >= 400 ? upstream.status : 502 }
        );
      }

      const billedModelMeta = getModelById(openRouterModelId) || activeModelMeta;
      const decoder = new TextDecoder('utf-8');
      let lineBuffer = '';
      let deltaChars = 0;
      let sawUsage = false;
      let actualPromptTokens = promptTokens;
      let actualCompletionTokens = 0;
      let actualThinkingTokens = 0;
      let finalized = false;

      const parseSseLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const payloadText = trimmed.slice(5).trim();
        if (!payloadText || payloadText === '[DONE]') return;
        try {
          const parsedChunk = JSON.parse(payloadText) as {
            choices?: Array<{ delta?: { content?: string; reasoning?: string } }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              completion_tokens_details?: { reasoning_tokens?: number };
            };
          };
          const delta = parsedChunk.choices?.[0]?.delta;
          if (typeof delta?.content === 'string') deltaChars += delta.content.length;
          if (parsedChunk.usage) {
            sawUsage = true;
            if (typeof parsedChunk.usage.prompt_tokens === 'number' && Number.isFinite(parsedChunk.usage.prompt_tokens)) {
              actualPromptTokens = Math.max(0, Math.round(parsedChunk.usage.prompt_tokens));
            }
            if (
              typeof parsedChunk.usage.completion_tokens === 'number' &&
              Number.isFinite(parsedChunk.usage.completion_tokens)
            ) {
              actualCompletionTokens = Math.max(0, Math.round(parsedChunk.usage.completion_tokens));
            }
            const rTok = parsedChunk.usage.completion_tokens_details?.reasoning_tokens;
            if (typeof rTok === 'number' && Number.isFinite(rTok)) {
              actualThinkingTokens = Math.max(0, Math.round(rTok));
            }
          }
        } catch {
          // Ignore malformed/partial SSE JSON lines
        }
      };

      const finalizeOpenRouterUsage = async () => {
        if (finalized) return;
        finalized = true;
        if (lineBuffer.trim()) {
          parseSseLine(lineBuffer);
          lineBuffer = '';
        }
        const latencyMs = Math.max(40, Date.now() - startMs);
        if (!sawUsage) {
          actualCompletionTokens = deltaChars > 0 ? Math.max(1, Math.ceil(deltaChars / 3.7)) : 0;
          actualThinkingTokens = deltaChars > 0 ? activeCostEstimate.thinkingTokens : 0;
        }
        const actualCostUsd = hasByokKey
          ? 0
          : calculateActualRunCostUsd({
              model: billedModelMeta,
              promptTokens: actualPromptTokens,
              completionTokens: actualCompletionTokens,
              thinkingTokens: actualThinkingTokens,
            });
        const actualTotalTokens = actualPromptTokens + actualCompletionTokens + actualThinkingTokens;
        const tokensPerSec = Math.round(((actualCompletionTokens / latencyMs) * 1000) * 10) / 10;

        if (didReserve && user) {
          didReserve = false;
          await reconcileSpendAndQuotaAtomic({
            userId: user.id,
            reservedTokens,
            actualTokens: actualTotalTokens,
            reservedCostUsd,
            actualCostUsd,
          }).catch(() => undefined);
        }

        await recordTelemetryEvent({
          userId: user?.id,
          workspaceId: body.workspaceId || 'default',
          modelId: openRouterModelId,
          provider: 'openrouter',
          routingMode,
          latencyMs,
          tokensPerSec,
          promptTokens: actualPromptTokens,
          completionTokens: actualCompletionTokens,
          thinkingTokens: actualThinkingTokens,
          costUsd: actualCostUsd,
          frontierBaselineUsd: activeCostEstimate.frontierBaselineRunCostUsd,
          savedUsd: Math.max(0, activeCostEstimate.frontierBaselineRunCostUsd - actualCostUsd),
          statusCode: 200,
        }).catch(() => undefined);

        if (user && !hasByokKey) {
          await recordUsageLedgerEntry({
            userId: user.id,
            workspaceId: body.workspaceId || 'default',
            modelId: openRouterModelId,
            routingMode,
            promptTokens: actualPromptTokens,
            completionTokens: actualCompletionTokens,
            thinkingTokens: actualThinkingTokens,
            estimatedCostUsd: actualCostUsd,
          }).catch(() => undefined);
        }
      };

      const usageTransform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          lineBuffer += decoder.decode(chunk, { stream: true });
          const lines = lineBuffer.split(/\r?\n/);
          lineBuffer = lines.pop() ?? '';
          for (const line of lines) {
            parseSseLine(line);
          }
          controller.enqueue(chunk);
        },
        async flush() {
          lineBuffer += decoder.decode();
          await finalizeOpenRouterUsage();
        },
      });

      const meteredBody = upstream.body.pipeThrough(usageTransform);

      return new Response(meteredBody, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Gateway-Mode': hasByokKey ? 'byok-session' : 'server-proxy',
          'X-Routed-Model': openRouterModelId,
          'X-Routing-Mode': routingMode,
          'X-Complexity-Score': String(routerDecision.complexityScore),
          'X-Estimated-Cost-Usd': (hasByokKey ? 0 : estimatedRunCostUsd).toFixed(6),
          'X-CF-AIG-Metadata': cfMetadataHeader,
        },
      });
    } catch (err) {
      await releaseReservation();
      if (err instanceof Error && err.name === 'AbortError') {
        return new Response(null, { status: 499 });
      }
      return NextResponse.json(
        {
          error: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : 'Failed to reach OpenRouter gateway.',
        },
        { status: 502 }
      );
    }
  }

  // 3. Deterministic SSE simulation stream when no upstream keys are configured
  const fullText = buildSimulatedResponse({
    userPrompt: lastUserMsg,
    model,
    engine: activeModelMeta.engine,
    routingMode,
    temperature,
    groundingMode,
    deepResearch: Boolean(body.deepResearch),
    ragContextSummary: body.ragContextSummary,
    citations: Array.isArray(body.citations) ? (body.citations as CitationSource[]) : [],
    complexityScore: routerDecision.complexityScore,
  });

  const completionTokens = estimateTokens(fullText);
  const simLatencyMs = Math.max(110, Date.now() - startMs + 95);
  const simTps = Math.round(((completionTokens / simLatencyMs) * 1000) * 10) / 10;

  await recordTelemetryEvent({
    userId: user?.id,
    workspaceId: body.workspaceId || 'default',
    modelId: model,
    provider: activeModelMeta.engine,
    routingMode,
    latencyMs: simLatencyMs,
    tokensPerSec: simTps,
    promptTokens,
    completionTokens,
    thinkingTokens: activeCostEstimate.thinkingTokens,
    costUsd: hasByokKey ? 0 : estimatedRunCostUsd,
    frontierBaselineUsd: activeCostEstimate.frontierBaselineRunCostUsd,
    savedUsd: Math.max(
      0,
      activeCostEstimate.frontierBaselineRunCostUsd - (hasByokKey ? 0 : estimatedRunCostUsd)
    ),
    statusCode: 200,
  });

  if (user && !hasByokKey) {
    await recordUsageLedgerEntry({
      userId: user.id,
      workspaceId: body.workspaceId || 'default',
      modelId: model,
      routingMode,
      promptTokens,
      completionTokens,
      thinkingTokens: activeCostEstimate.thinkingTokens,
      estimatedCostUsd: estimatedRunCostUsd,
    });
  }

  const encoder = new TextEncoder();
  const words = fullText.split(/(\s+)/);
  let cancelled = false;

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for (let i = 0; i < words.length; i += 3) {
          if (cancelled || req.signal.aborted) {
            try {
              controller.close();
            } catch {
              // already closed
            }
            return;
          }
          const chunkText = words.slice(i, i + 3).join('');
          const ssePayload = JSON.stringify({
            choices: [{ delta: { content: chunkText } }],
          });
          controller.enqueue(encoder.encode(`data: ${ssePayload}\n\n`));
          await new Promise((resolve) => setTimeout(resolve, 12));
        }
        if (!cancelled && !req.signal.aborted) {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      } catch {
        try {
          controller.close();
        } catch {
          // ignore double-close
        }
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Gateway-Mode': 'demo-simulator',
      'X-Routed-Model': model,
      'X-Routing-Mode': routingMode,
      'X-Complexity-Score': String(routerDecision.complexityScore),
      'X-Estimated-Cost-Usd': (hasByokKey ? 0 : estimatedRunCostUsd).toFixed(6),
      'X-CF-AIG-Metadata': cfMetadataHeader,
    },
  });
}
