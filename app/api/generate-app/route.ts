import { GoogleGenAI } from '@google/genai';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { validateSandboxFiles } from '@/lib/agent-schema';
import {
  reconcileSpendAndQuotaAtomic,
  recordTelemetryEvent,
  recordUsageLedgerEntry,
  reserveSpendAndQuotaAtomic,
} from '@/lib/db';
import { getModelById } from '@/lib/models';
import { buildCfAigMetadata, calculateActualRunCostUsd, estimateThinkingAndCost } from '@/lib/router';
import { getAuthenticatedUserFromRequest, verifySameOriginRequest } from '@/lib/server-auth';
import { INITIAL_SANDBOX_FILES } from '@/lib/seed-data';
import { estimateTokens } from '@/lib/tokenizer';
import { AppFile, UserTier } from '@/lib/types';

const appFileSchema = z.object({
  path: z.enum(['index.html', 'styles.css', 'app.js']),
  language: z.enum(['html', 'css', 'javascript']),
  content: z.string().min(1).max(40_000),
});

const generateAppRequestSchema = z.object({
  prompt: z.string().trim().min(3, 'Describe the app update in at least 3 characters.').max(2000),
  workspaceId: z.string().max(80).optional(),
  currentFiles: z.array(appFileSchema).max(6).optional(),
});

const generatedPayloadSchema = z.object({
  files: z.array(appFileSchema).min(1).max(3),
  summary: z.string().max(300).optional(),
});

function buildPresetFallbackFiles(prompt: string): AppFile[] {
  const lower = prompt.toLowerCase();

  if (lower.includes('markdown') || lower.includes('note')) {
    return [
      {
        path: 'index.html',
        language: 'html',
        content: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Markdown Scratchpad</title><link rel="stylesheet" href="styles.css" /></head>
<body>
  <div class="grid">
    <textarea id="editor"># ForgeBench Scratchpad\n\n- Zero-dependency preview\n- Safe isolated sandbox</textarea>
    <div id="preview"></div>
  </div>
  <script src="app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        language: 'css',
        content: `body{margin:0;background:#0b0f17;color:#e2e8f0;font-family:system-ui,sans-serif;padding:16px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;height:calc(100vh - 32px)}
textarea,#preview{border:1px solid #1e293b;border-radius:8px;padding:14px;background:#111827;color:#f8fafc;font-size:13px}
textarea{font-family:ui-monospace,monospace;resize:none}`,
      },
      {
        path: 'app.js',
        language: 'javascript',
        content: `const ed = document.getElementById('editor');
const prev = document.getElementById('preview');
function esc(str){
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function sync(){
  const html = esc(ed.value)
    .replace(/^# (.+)$/gm, '<h2>$1</h2>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/\\n/g, '<br/>');
  prev.innerHTML = html;
  console.log('Rendered ' + ed.value.length + ' chars');
}
ed.addEventListener('input', sync);
sync();`,
      },
    ];
  }

  if (lower.includes('latency') || lower.includes('monitor') || lower.includes('benchmark')) {
    return [
      {
        path: 'index.html',
        language: 'html',
        content: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Model Latency Probe</title><link rel="stylesheet" href="styles.css" /></head>
<body>
  <main class="wrap">
    <h2>Open-Weight Endpoint Latency Comparison</h2>
    <button id="runBtn">Run Simulated Probe</button>
    <div id="bars" class="bars"></div>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        language: 'css',
        content: `body{margin:0;padding:24px;background:#0b0f17;color:#e2e8f0;font-family:system-ui,sans-serif}
.wrap{max-width:560px;margin:0 auto;border:1px solid #1e293b;border-radius:8px;padding:20px;background:#111827}
button{background:#4f46e5;color:#fff;border:0;border-radius:6px;padding:8px 14px;cursor:pointer;font-weight:600}
.bars{margin-top:16px;display:grid;gap:10px}
.item{display:grid;gap:4px;font-size:12px}
.track{height:8px;background:#1e293b;border-radius:4px;overflow:hidden}
.fill{height:100%;background:#10b981}`,
      },
      {
        path: 'app.js',
        language: 'javascript',
        content: `const btn = document.getElementById('runBtn');
const bars = document.getElementById('bars');
function sample(){
  const models = [
    { name: 'Gemini 4 Hydrogen', ms: 165 + Math.round(Math.random()*65) },
    { name: 'Llama 3.3 70B', ms: 260 + Math.round(Math.random()*95) },
    { name: 'DeepSeek R1', ms: 540 + Math.round(Math.random()*140) }
  ];
  bars.innerHTML = models.map(m => \`<div class="item"><div>\${m.name}: \${m.ms} ms</div><div class="track"><div class="fill" style="width:\${Math.min(100, m.ms/8)}%"></div></div></div>\`).join('');
  console.log('Probe completed for ' + models.length + ' routed endpoints');
}
btn.addEventListener('click', sample);
sample();`,
      },
    ];
  }

  const safeTitle = prompt.slice(0, 48).replace(/[<>&"']/g, '');
  return INITIAL_SANDBOX_FILES.map((file) =>
    file.path === 'index.html'
      ? {
          ...file,
          content: file.content.replace(
            '<h1>Open-Weight Token Cost Estimator</h1>',
            `<h1>${safeTitle}</h1>`
          ),
        }
      : file
  );
}

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

const SYSTEM_PROMPT = `You are a frontend sandbox code generator. Return ONLY a valid JSON object matching:
{
  "summary": "short description",
  "files": [
    { "path": "index.html", "language": "html", "content": "..." },
    { "path": "styles.css", "language": "css", "content": "..." },
    { "path": "app.js", "language": "javascript", "content": "..." }
  ]
}
Rules:
- Use zero external CDNs, zero fetch/network calls, and zero nested iframes.
- Link styles.css and app.js cleanly from index.html.
- Escape any user-supplied text before inserting into HTML.`;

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

  const parsed = generateAppRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid app generation payload.' },
      { status: 400 }
    );
  }

  const { prompt, workspaceId, currentFiles } = parsed.data;
  const user = await getAuthenticatedUserFromRequest(req);

  // Fail closed so unauthenticated callers can never burn server GEMINI_API_KEY / OPENROUTER_API_KEY
  if (!user) {
    return NextResponse.json(
      {
        error: 'AUTH_REQUIRED',
        message: 'Sign in under Access & Billing to run multi-file app generation.',
      },
      { status: 401 }
    );
  }

  const serverTier: UserTier = user.role;
  const serverSpendCapUsd = user.spendCapUsd;

  const promptTokens =
    estimateTokens(SYSTEM_PROMPT) +
    estimateTokens(prompt) +
    (currentFiles?.reduce((acc, f) => acc + estimateTokens(f.content), 0) ?? 0);

  const genModelMeta = getModelById('gemini-3.1-flash-lite');
  const genEstimate = genModelMeta
    ? estimateThinkingAndCost({
        model: genModelMeta,
        prompt: `${prompt}\n${currentFiles?.map((f) => f.content).join('\n') ?? ''}`,
        complexityScore: 0.6,
        routingMode: 'balanced',
        estimatedOutputTokens: 2000,
      })
    : null;
  const estimatedReserveCostUsd = Math.max(0.005, genEstimate?.runCostUsd ?? 0.005);
  const estimatedReserveTokens = promptTokens + (genEstimate?.outputTokens ?? 2000);

  const reservation = await reserveSpendAndQuotaAtomic({
    userId: user.id,
    estimatedTokens: estimatedReserveTokens,
    estimatedCostUsd: estimatedReserveCostUsd,
  });
  if (!reservation.allowed) {
    return NextResponse.json(
      {
        error: reservation.reason || 'SPEND_CAP_EXCEEDED',
        message:
          'Monthly spend cap or token quota reached. Switch to a :free model with your own BYOK key or upgrade in Access & Billing.',
      },
      { status: 402 }
    );
  }

  let didReserve = true;
  const releaseReservation = async () => {
    if (!didReserve) return;
    didReserve = false;
    await reconcileSpendAndQuotaAtomic({
      userId: user.id,
      reservedTokens: estimatedReserveTokens,
      actualTokens: 0,
      reservedCostUsd: estimatedReserveCostUsd,
      actualCostUsd: 0,
    }).catch(() => undefined);
  };

  const reconcileActualGeneration = async (params: {
    modelId: string;
    provider: 'gemini' | 'openrouter';
    actualPromptTokens: number;
    actualCompletionTokens: number;
    actualThinkingTokens: number;
    statusCode: number;
  }): Promise<number> => {
    const meta = getModelById(params.modelId) ?? genModelMeta;
    const actualCostUsd = meta
      ? calculateActualRunCostUsd({
          model: meta,
          promptTokens: params.actualPromptTokens,
          completionTokens: params.actualCompletionTokens,
          thinkingTokens: params.actualThinkingTokens,
        })
      : estimatedReserveCostUsd;
    const actualTotalTokens =
      params.actualPromptTokens + params.actualCompletionTokens + params.actualThinkingTokens;

    if (didReserve) {
      didReserve = false;
      await reconcileSpendAndQuotaAtomic({
        userId: user.id,
        reservedTokens: estimatedReserveTokens,
        actualTokens: actualTotalTokens,
        reservedCostUsd: estimatedReserveCostUsd,
        actualCostUsd,
      }).catch(() => undefined);
    }

    const latencyMs = Math.max(50, Date.now() - startMs);
    await recordTelemetryEvent({
      userId: user.id,
      workspaceId: workspaceId || 'default',
      modelId: params.modelId,
      provider: params.provider,
      routingMode: 'balanced',
      latencyMs,
      tokensPerSec: Math.round(((params.actualCompletionTokens / latencyMs) * 1000) * 10) / 10,
      promptTokens: params.actualPromptTokens,
      completionTokens: params.actualCompletionTokens,
      thinkingTokens: params.actualThinkingTokens,
      costUsd: actualCostUsd,
      frontierBaselineUsd: 0.03,
      savedUsd: Math.max(0, 0.03 - actualCostUsd),
      statusCode: params.statusCode,
    }).catch(() => undefined);

    await recordUsageLedgerEntry({
      userId: user.id,
      workspaceId: workspaceId || 'default',
      modelId: params.modelId,
      routingMode: 'balanced',
      promptTokens: params.actualPromptTokens,
      completionTokens: params.actualCompletionTokens,
      thinkingTokens: params.actualThinkingTokens,
      estimatedCostUsd: actualCostUsd,
    }).catch(() => undefined);

    return actualCostUsd;
  };

  const geminiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim() || '';

  const userPromptBlock = [
    `Request: ${prompt}`,
    currentFiles?.length
      ? `Current files:\n${currentFiles.map((f) => `--- ${f.path} ---\n${f.content.slice(0, 4000)}`).join('\n\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const { headerValue: cfMetadataHeader } = buildCfAigMetadata({
    tenantId: user ? `tenant-${user.id.slice(0, 8)}` : 'public-sandbox',
    userId: user ? user.id : 'guest-session',
    tier: serverTier,
    routingMode: 'balanced',
    engine: geminiKey ? 'gemini' : 'openrouter',
    sessionId: `app-builder-${workspaceId || 'default'}`,
    projectId: workspaceId || 'default',
    requestSource: 'pro-chat',
    costCapUsd: serverSpendCapUsd,
  });

  if (geminiKey) {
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
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: userPromptBlock,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: 'application/json',
        },
      });
      const geminiUsage = (
        response as {
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            thoughtsTokenCount?: number;
          };
        }
      ).usageMetadata;
      const actualPromptTokens =
        typeof geminiUsage?.promptTokenCount === 'number' && Number.isFinite(geminiUsage.promptTokenCount)
          ? Math.max(0, Math.round(geminiUsage.promptTokenCount))
          : promptTokens;
      const actualCompletionTokens =
        typeof geminiUsage?.candidatesTokenCount === 'number' &&
        Number.isFinite(geminiUsage.candidatesTokenCount)
          ? Math.max(0, Math.round(geminiUsage.candidatesTokenCount))
          : estimateTokens(response.text || '');
      const actualThinkingTokens =
        typeof geminiUsage?.thoughtsTokenCount === 'number' && Number.isFinite(geminiUsage.thoughtsTokenCount)
          ? Math.max(0, Math.round(geminiUsage.thoughtsTokenCount))
          : 0;

      const decoded = extractJsonObject(response.text || '{}');
      const validated = generatedPayloadSchema.safeParse(decoded);
      if (!validated.success) {
        await reconcileActualGeneration({
          modelId: 'gemini-3.1-flash-lite',
          provider: 'gemini',
          actualPromptTokens,
          actualCompletionTokens,
          actualThinkingTokens,
          statusCode: 502,
        });
        return NextResponse.json(
          { error: 'Model output did not match required multi-file JSON schema.' },
          { status: 502 }
        );
      }
      const staticIssues = validateSandboxFiles(validated.data.files);
      if (staticIssues.length > 0) {
        await reconcileActualGeneration({
          modelId: 'gemini-3.1-flash-lite',
          provider: 'gemini',
          actualPromptTokens,
          actualCompletionTokens,
          actualThinkingTokens,
          statusCode: 502,
        });
        return NextResponse.json(
          { error: `Generated app failed sandbox guardrail: ${staticIssues[0].message}` },
          { status: 502 }
        );
      }

      const actualCostUsd = await reconcileActualGeneration({
        modelId: 'gemini-3.1-flash-lite',
        provider: 'gemini',
        actualPromptTokens,
        actualCompletionTokens,
        actualThinkingTokens,
        statusCode: 200,
      });

      return NextResponse.json(
        {
          mode: 'gemini-live',
          model: 'gemini-3.1-flash-lite',
          isFallback: false,
          summary: validated.data.summary || `Generated from prompt: ${prompt.slice(0, 60)}`,
          files: validated.data.files,
        },
        {
          headers: {
            'X-Generator-Mode': 'gemini-live',
            'X-Actual-Cost-Usd': actualCostUsd.toFixed(6),
          },
        }
      );
    } catch (err) {
      await releaseReservation();
      return NextResponse.json(
        {
          error: 'GENERATION_FAILED',
          message: err instanceof Error ? err.message : 'Gemini app generation failed.',
        },
        { status: 502 }
      );
    }
  }

  if (openRouterKey) {
    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: req.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openRouterKey}`,
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'ForgeBench App Builder',
          'cf-aig-metadata': cfMetadataHeader,
        },
        body: JSON.stringify({
          model: 'qwen/qwen-2.5-72b-instruct:free',
          temperature: 0.2,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPromptBlock },
          ],
        }),
      });
      if (!upstream.ok) {
        await releaseReservation();
        return NextResponse.json(
          { error: `OpenRouter returned HTTP ${upstream.status}.` },
          { status: upstream.status >= 400 ? upstream.status : 502 }
        );
      }
      const payload = (await upstream.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          completion_tokens_details?: { reasoning_tokens?: number };
        };
      };
      const rawContent = payload.choices?.[0]?.message?.content || '{}';
      const actualPromptTokens =
        typeof payload.usage?.prompt_tokens === 'number' && Number.isFinite(payload.usage.prompt_tokens)
          ? Math.max(0, Math.round(payload.usage.prompt_tokens))
          : promptTokens;
      const actualCompletionTokens =
        typeof payload.usage?.completion_tokens === 'number' && Number.isFinite(payload.usage.completion_tokens)
          ? Math.max(0, Math.round(payload.usage.completion_tokens))
          : estimateTokens(rawContent);
      const actualThinkingTokens =
        typeof payload.usage?.completion_tokens_details?.reasoning_tokens === 'number' &&
        Number.isFinite(payload.usage.completion_tokens_details.reasoning_tokens)
          ? Math.max(0, Math.round(payload.usage.completion_tokens_details.reasoning_tokens))
          : 0;

      const decoded = extractJsonObject(rawContent);
      const validated = generatedPayloadSchema.safeParse(decoded);
      if (!validated.success) {
        await reconcileActualGeneration({
          modelId: 'qwen/qwen-2.5-72b-instruct:free',
          provider: 'openrouter',
          actualPromptTokens,
          actualCompletionTokens,
          actualThinkingTokens,
          statusCode: 502,
        });
        return NextResponse.json(
          { error: 'Model output did not match required multi-file JSON schema.' },
          { status: 502 }
        );
      }
      const staticIssues = validateSandboxFiles(validated.data.files);
      if (staticIssues.length > 0) {
        await reconcileActualGeneration({
          modelId: 'qwen/qwen-2.5-72b-instruct:free',
          provider: 'openrouter',
          actualPromptTokens,
          actualCompletionTokens,
          actualThinkingTokens,
          statusCode: 502,
        });
        return NextResponse.json(
          { error: `Generated app failed sandbox guardrail: ${staticIssues[0].message}` },
          { status: 502 }
        );
      }

      const actualCostUsd = await reconcileActualGeneration({
        modelId: 'qwen/qwen-2.5-72b-instruct:free',
        provider: 'openrouter',
        actualPromptTokens,
        actualCompletionTokens,
        actualThinkingTokens,
        statusCode: 200,
      });

      return NextResponse.json(
        {
          mode: 'openrouter-live',
          model: 'qwen/qwen-2.5-72b-instruct:free',
          isFallback: false,
          summary: validated.data.summary || `Generated from prompt: ${prompt.slice(0, 60)}`,
          files: validated.data.files,
        },
        {
          headers: {
            'X-Generator-Mode': 'openrouter-live',
            'X-Actual-Cost-Usd': actualCostUsd.toFixed(6),
          },
        }
      );
    } catch (err) {
      await releaseReservation();
      if (err instanceof Error && err.name === 'AbortError') {
        return new Response(null, { status: 499 });
      }
      return NextResponse.json(
        {
          error: 'GENERATION_FAILED',
          message: err instanceof Error ? err.message : 'OpenRouter app generation failed.',
        },
        { status: 502 }
      );
    }
  }

  // Explicit deterministic preset fallback when no upstream API keys are configured — refund reservation
  await releaseReservation();
  const fallbackFiles = buildPresetFallbackFiles(prompt);
  return NextResponse.json(
    {
      mode: 'preset-fallback',
      model: 'local-preset-fallback',
      isFallback: true,
      notice:
        'Demo Preset Fallback: configure GEMINI_API_KEY or OPENROUTER_API_KEY on the server for live multi-file LLM generation.',
      summary: `Preset template matched for "${prompt.slice(0, 60)}"`,
      files: fallbackFiles,
    },
    { headers: { 'X-Generator-Mode': 'preset-fallback' } }
  );
}
