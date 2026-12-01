import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  recordTelemetryEvent,
  recordUsageLedgerEntry,
  reserveSpendAndQuotaAtomic,
} from '@/lib/db';
import { getModelById } from '@/lib/models';
import { verifyGroundingConfidence } from '@/lib/rag';
import { buildCfAigMetadata, routeModel } from '@/lib/router';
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

// Per-IP anonymous guest rate/spend limiter so unauthenticated callers cannot drain upstream API credits
const globalForGuest = globalThis as unknown as {
  __forgeBenchGuestUsage?: Map<string, { requests: number; windowStart: number }>;
};
if (!globalForGuest.__forgeBenchGuestUsage) {
  globalForGuest.__forgeBenchGuestUsage = new Map();
}
const GUEST_WINDOW_MS = 3600_000;
const GUEST_MAX_REQUESTS_PER_HOUR = 40;

function checkGuestRateCap(ip: string): boolean {
  const now = Date.now();
  const map = globalForGuest.__forgeBenchGuestUsage!;
  const existing = map.get(ip);
  if (!existing || now - existing.windowStart > GUEST_WINDOW_MS) {
    map.set(ip, { requests: 1, windowStart: now });
    return true;
  }
  if (existing.requests >= GUEST_MAX_REQUESTS_PER_HOUR) {
    return false;
  }
  existing.requests += 1;
  return true;
}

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
  const serverSpendCapUsd = user ? user.spendCapUsd : 0.25;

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
  const requestedModelMeta = requestedModelId ? getModelById(requestedModelId) : undefined;

  // Enforce server-side tier gating: Free users cannot escalate to paid-only frontier models
  const canUseRequestedModel =
    Boolean(requestedModelId) &&
    !body.autoRoute &&
    requestedModelId !== 'auto' &&
    (!serverFreeTierOnly || !requestedModelMeta || requestedModelMeta.isFree);

  const model = canUseRequestedModel ? requestedModelId! : routerDecision.selectedModel.id;
  const activeModelMeta = getModelById(model) || routerDecision.selectedModel;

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
    return NextResponse.json({
      observeOnly: true,
      model,
      routerDecision,
      cfAigMetadata: cfMetadata,
    });
  }

  const temperature = body.temperature ?? 0.2;
  const maxTokens = Math.round(body.max_tokens ?? 1200);
  const groundingMode: GroundingMode = body.groundingMode ?? 'strict-grounded';
  const promptTokens = sanitizedMessages.reduce((acc, m) => acc + estimateTokens(m.content), 0);
  const estimatedRunCostUsd = routerDecision.costEstimate.runCostUsd;

  // Enforce server-side spend cap & quota BEFORE calling GEMINI_API_KEY or OPENROUTER_API_KEY
  if (user) {
    const reservation = await reserveSpendAndQuotaAtomic({
      userId: user.id,
      estimatedTokens: promptTokens + 150,
      estimatedCostUsd: estimatedRunCostUsd,
    });
    if (!reservation.allowed) {
      return NextResponse.json(
        {
          error: reservation.reason || 'SPEND_CAP_EXCEEDED',
          message:
            reservation.reason === 'SPEND_CAP_EXCEEDED'
              ? `Monthly spend cap ($${user.spendCapUsd.toFixed(2)}) reached for ${user.role} tier. Upgrade in Access & Billing.`
              : `Monthly token quota (${user.monthlyTokenQuota.toLocaleString()} tok) reached for ${user.role} tier. Upgrade in Access & Billing.`,
        },
        { status: 402 }
      );
    }
  } else {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'local-guest';
    if (!checkGuestRateCap(ip)) {
      return NextResponse.json(
        {
          error: 'SPEND_CAP_EXCEEDED',
          message: 'Guest hourly request cap reached. Sign in or upgrade in Access & Billing to continue.',
        },
        { status: 402 }
      );
    }
  }

  // Deterministic 429 cascade test path
  if (body.simulateRateLimit) {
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

  const byokKey = req.headers.get('x-byok-openrouter-key')?.trim() || '';
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim() || byokKey;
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

      const sseStream = new ReadableStream({
        async start(controller) {
          try {
            for await (const chunk of streamResult) {
              if (req.signal.aborted) break;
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

            const latencyMs = Math.max(40, Date.now() - startMs);
            const completionTokens = Math.max(24, Math.ceil(assembledLength / 3.7));
            const thinkingTokens = routerDecision.costEstimate.thinkingTokens;
            const tokensPerSec = Math.round(((completionTokens / latencyMs) * 1000) * 10) / 10;

            await recordTelemetryEvent({
              userId: user?.id,
              workspaceId: body.workspaceId || 'default',
              modelId: geminiModelName,
              provider: 'gemini',
              routingMode,
              latencyMs,
              tokensPerSec,
              promptTokens,
              completionTokens,
              thinkingTokens,
              costUsd: estimatedRunCostUsd,
              frontierBaselineUsd: routerDecision.costEstimate.frontierBaselineRunCostUsd,
              savedUsd: Math.max(
                0,
                routerDecision.costEstimate.frontierBaselineRunCostUsd - estimatedRunCostUsd
              ),
              statusCode: 200,
            });
            if (user) {
              await recordUsageLedgerEntry({
                userId: user.id,
                workspaceId: body.workspaceId || 'default',
                modelId: geminiModelName,
                routingMode,
                promptTokens,
                completionTokens,
                thinkingTokens,
                estimatedCostUsd: estimatedRunCostUsd,
              });
            }
          } catch {
            try {
              controller.close();
            } catch {
              // ignore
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
          'X-CF-AIG-Metadata': cfMetadataHeader,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return new Response(null, { status: 499 });
      }
      // Fall through to OpenRouter if configured, otherwise return clean upstream error
      if (!openRouterKey) {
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
        }),
      });

      if (upstream.status === 429) {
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
        const errText = await upstream.text().catch(() => 'Upstream error');
        return NextResponse.json(
          {
            error: 'UPSTREAM_ERROR',
            message: `OpenRouter returned HTTP ${upstream.status}: ${errText.slice(0, 200)}`,
          },
          { status: upstream.status >= 400 ? upstream.status : 502 }
        );
      }

      const latencyMs = Math.max(80, Date.now() - startMs);
      await recordTelemetryEvent({
        userId: user?.id,
        workspaceId: body.workspaceId || 'default',
        modelId: openRouterModelId,
        provider: 'openrouter',
        routingMode,
        latencyMs,
        tokensPerSec: 94.0,
        promptTokens,
        completionTokens: 180,
        thinkingTokens: routerDecision.costEstimate.thinkingTokens,
        costUsd: estimatedRunCostUsd,
        frontierBaselineUsd: routerDecision.costEstimate.frontierBaselineRunCostUsd,
        savedUsd: Math.max(
          0,
          routerDecision.costEstimate.frontierBaselineRunCostUsd - estimatedRunCostUsd
        ),
        statusCode: 200,
      });

      if (user) {
        await recordUsageLedgerEntry({
          userId: user.id,
          workspaceId: body.workspaceId || 'default',
          modelId: openRouterModelId,
          routingMode,
          promptTokens,
          completionTokens: 180,
          thinkingTokens: routerDecision.costEstimate.thinkingTokens,
          estimatedCostUsd: estimatedRunCostUsd,
        });
      }

      return new Response(upstream.body, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Gateway-Mode': byokKey ? 'byok-session' : 'server-proxy',
          'X-Routed-Model': openRouterModelId,
          'X-Routing-Mode': routingMode,
          'X-Complexity-Score': String(routerDecision.complexityScore),
          'X-CF-AIG-Metadata': cfMetadataHeader,
        },
      });
    } catch (err) {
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
    thinkingTokens: routerDecision.costEstimate.thinkingTokens,
    costUsd: estimatedRunCostUsd,
    frontierBaselineUsd: routerDecision.costEstimate.frontierBaselineRunCostUsd,
    savedUsd: Math.max(
      0,
      routerDecision.costEstimate.frontierBaselineRunCostUsd - estimatedRunCostUsd
    ),
    statusCode: 200,
  });

  if (user) {
    await recordUsageLedgerEntry({
      userId: user.id,
      workspaceId: body.workspaceId || 'default',
      modelId: model,
      routingMode,
      promptTokens,
      completionTokens,
      thinkingTokens: routerDecision.costEstimate.thinkingTokens,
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
      'X-CF-AIG-Metadata': cfMetadataHeader,
    },
  });
}
