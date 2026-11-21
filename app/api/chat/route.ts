import { NextRequest, NextResponse } from 'next/server';
import { serverStore } from '@/lib/db-schema';
import { verifyGroundingConfidence } from '@/lib/rag';
import { routeModel } from '@/lib/router';
import { getAuthenticatedUser } from '@/lib/server-auth';
import { estimateTokens } from '@/lib/tokenizer';
import { CitationSource, GroundingMode } from '@/lib/types';

interface ChatPayload {
  model?: string;
  autoRoute?: boolean;
  deepResearch?: boolean;
  agentMode?: boolean;
  freeTierOnly?: boolean;
  excludeModelIds?: string[];
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  max_tokens?: number;
  groundingMode?: GroundingMode;
  workspaceId?: string;
  simulateRateLimit?: boolean;
  ragContextSummary?: string;
  citations?: CitationSource[];
}

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

function buildSimulatedResponse(params: {
  userPrompt: string;
  model: string;
  temperature: number;
  groundingMode: GroundingMode;
  deepResearch?: boolean;
  ragContextSummary?: string;
  citations?: CitationSource[];
  routerReason?: string;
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
      `2. **Cascade Routing Decision**: Selected \`${params.model}\` with complexity C(x)=${(params.complexityScore ?? 0).toFixed(2)} under **${params.groundingMode}** policy.\n` +
      `3. **Verification Scope**: Any external benchmark numbers or undocumented deployment steps remain outside attached context.`;

    if (params.groundingMode === 'strict-grounded' || params.deepResearch) {
      return verifyGroundingConfidence(rawSynthesis, citations).annotatedText;
    }
    return rawSynthesis;
  }

  const basePreview =
    `### Open-Weight Gateway Preview (${params.model})\n\n` +
    `Processed your request under **${params.groundingMode}** mode (temperature \`${params.temperature.toFixed(2)}\`${
      typeof params.complexityScore === 'number' ? ` · C(x)=${params.complexityScore.toFixed(2)}` : ''
    }).\n\n` +
    `\`\`\`ts\n// Pareto-routed OpenRouter Unified Gateway payload\nconst requestSpec = {\n  model: "${params.model}",\n  temperature: ${params.temperature.toFixed(2)},\n  stream: true,\n};\n\`\`\`\n\n` +
    `*Note: Running in deterministic preview mode because \`OPENROUTER_API_KEY\` is not configured on the server and no session BYOK key was supplied.*`;

  if (params.deepResearch) {
    return (
      basePreview +
      `\n\nNo local RAG chunks matched this query, so specific domain facts cannot be verified from attached workspace documents [Unverified — not in attached sources].`
    );
  }
  return basePreview;
}

export async function POST(req: NextRequest) {
  let body: ChatPayload;
  try {
    body = (await req.json()) as ChatPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ error: 'messages array must be non-empty.' }, { status: 400 });
  }

  const sanitizedMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  for (const msg of body.messages) {
    if (
      !msg ||
      typeof msg !== 'object' ||
      (msg.role !== 'system' && msg.role !== 'user' && msg.role !== 'assistant') ||
      typeof msg.content !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Every message must contain a valid role and string content.' },
        { status: 400 }
      );
    }
    sanitizedMessages.push({ role: msg.role, content: msg.content });
  }

  const lastUserMsg =
    [...sanitizedMessages].reverse().find((m) => m.role === 'user' && m.content.trim().length > 0)
      ?.content || '';
  if (!lastUserMsg) {
    return NextResponse.json(
      { error: 'At least one non-empty user message is required.' },
      { status: 400 }
    );
  }

  const historyWithoutSystem = sanitizedMessages.filter((m) => m.role !== 'system');
  const excludedModels = Array.isArray(body.excludeModelIds)
    ? body.excludeModelIds.filter((id): id is string => typeof id === 'string')
    : [];

  const routerDecision = routeModel(lastUserMsg, historyWithoutSystem, {
    deepResearch: Boolean(body.deepResearch),
    agentMode: Boolean(body.agentMode),
    freeTierOnly: body.freeTierOnly ?? true,
    excludeModelIds: excludedModels,
  });

  const model =
    body.autoRoute || body.model === 'auto' || !body.model?.trim()
      ? routerDecision.selectedModel.id
      : body.model.trim();

  const temperature =
    typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.max(0, Math.min(1, body.temperature))
      : 0.2;
  const maxTokens =
    typeof body.max_tokens === 'number' && Number.isFinite(body.max_tokens)
      ? Math.max(64, Math.min(8192, Math.round(body.max_tokens)))
      : 1200;
  const groundingMode: GroundingMode =
    body.groundingMode === 'creative' ? 'creative' : 'strict-grounded';

  // Validate session & quota if caller is authenticated
  const user = getAuthenticatedUser(req.headers.get('authorization'));
  const promptTokens = sanitizedMessages.reduce((acc, m) => acc + estimateTokens(m.content), 0);

  if (user && user.tokensUsedThisCycle + promptTokens > user.monthlyTokenQuota) {
    return NextResponse.json(
      {
        error: 'QUOTA_EXCEEDED',
        message: 'Monthly token quota reached for your current plan. Upgrade in Access & Billing.',
      },
      { status: 402 }
    );
  }

  // Deterministic 429 path electing next highest-U(m, x) model from Pareto router
  if (body.simulateRateLimit) {
    const nextDecision = routeModel(lastUserMsg, historyWithoutSystem, {
      deepResearch: Boolean(body.deepResearch),
      agentMode: Boolean(body.agentMode),
      freeTierOnly: body.freeTierOnly ?? true,
      excludeModelIds: [...excludedModels, model],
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

  // Server-side OPENROUTER_API_KEY takes precedence; optional session-memory BYOK header for personal testing
  const byokKey = req.headers.get('x-byok-openrouter-key')?.trim() || '';
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() || byokKey;

  if (apiKey) {
    try {
      const upstream = await fetch(OPENROUTER_ENDPOINT, {
        method: 'POST',
        signal: req.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'ForgeBench AI Workbench',
        },
        body: JSON.stringify({
          model,
          messages: sanitizedMessages,
          temperature,
          max_tokens: maxTokens,
          stream: true,
        }),
      });

      if (upstream.status === 429) {
        const nextDecision = routeModel(lastUserMsg, historyWithoutSystem, {
          deepResearch: Boolean(body.deepResearch),
          agentMode: Boolean(body.agentMode),
          freeTierOnly: body.freeTierOnly ?? true,
          excludeModelIds: [...excludedModels, model],
        });
        return NextResponse.json(
          {
            error: 'RATE_LIMITED',
            message: `OpenRouter free tier rate-limited ${model}. Cascading to next highest Pareto-U model: ${nextDecision.selectedModel.name}.`,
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

      if (user) {
        user.tokensUsedThisCycle += promptTokens + 150;
        serverStore.usageLedger.push({
          id: `led-${Date.now()}`,
          userId: user.id,
          workspaceId: body.workspaceId || 'default',
          modelId: model,
          promptTokens,
          completionTokens: 150,
          createdAt: new Date().toISOString(),
        });
      }

      return new Response(upstream.body, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Gateway-Mode': byokKey ? 'byok-session' : 'server-proxy',
          'X-Routed-Model': model,
          'X-Complexity-Score': String(routerDecision.complexityScore),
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

  // Deterministic SSE simulation stream when no OPENROUTER_API_KEY / BYOK key is configured
  const fullText = buildSimulatedResponse({
    userPrompt: lastUserMsg,
    model,
    temperature,
    groundingMode,
    deepResearch: Boolean(body.deepResearch),
    ragContextSummary: body.ragContextSummary,
    citations: Array.isArray(body.citations) ? body.citations : [],
    routerReason: routerDecision.reason,
    complexityScore: routerDecision.complexityScore,
  });

  const completionTokens = estimateTokens(fullText);
  if (user) {
    user.tokensUsedThisCycle += promptTokens + completionTokens;
    serverStore.usageLedger.push({
      id: `led-${Date.now()}`,
      userId: user.id,
      workspaceId: body.workspaceId || 'default',
      modelId: model,
      promptTokens,
      completionTokens,
      createdAt: new Date().toISOString(),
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
          await new Promise((resolve) => setTimeout(resolve, 14));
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
      'X-Complexity-Score': String(routerDecision.complexityScore),
    },
  });
}
