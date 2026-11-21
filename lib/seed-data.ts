import { AppFile, AppVersion, EvalCase, Workspace } from './types';

export const INITIAL_WORKSPACES: Workspace[] = [
  {
    id: 'ws-coding',
    name: 'Systems & TypeScript',
    domain: 'Coding',
    description: 'Isolated workspace for API engineering, TypeScript refactoring, and architecture reviews.',
    pinnedSystemPrompt:
      'You are a Principal Systems Engineer. Provide concise, production-grade TypeScript solutions. Cite attached workspace docs when referenced; state explicitly if context is missing.',
    groundingMode: 'strict-grounded',
    temperature: 0.15,
    selectedModelId: 'meta-llama/llama-3.3-70b-instruct:free',
    customModelId: '',
    autoCascadeRouting: true,
    maxTokenBudget: 8192,
    activeBranchId: 'branch-main-coding',
    branches: [
      {
        id: 'branch-main-coding',
        name: 'Main',
        messages: [
          {
            id: 'msg-coding-1',
            role: 'user',
            content: 'How should we structure our OpenRouter gateway proxy to prevent key leakage and handle 429 limits?',
            createdAt: '2026-11-21T06:40:00.000Z',
            tokensEstimated: 22,
          },
          {
            id: 'msg-coding-2',
            role: 'assistant',
            content:
              'Keep `OPENROUTER_API_KEY` strictly in server-side `process.env` inside `POST /api/chat` [Chunk #coding-1]. Validate the user session and token quota before forwarding `model`, `messages`, and `temperature` to `https://openrouter.ai/api/v1/chat/completions`.\n\n```ts\nif (upstream.status === 429) {\n  return NextResponse.json(\n    { error: "RATE_LIMITED", suggestedModel: "qwen/qwen-2.5-72b-instruct:free" },\n    { status: 429 }\n  );\n}\n```\n\nIf you also support BYOK for personal testing, keep the user key exclusively in React session memory rather than `localStorage`.',
            createdAt: '2026-11-21T06:40:04.000Z',
            modelId: 'meta-llama/llama-3.3-70b-instruct:free',
            tokensEstimated: 108,
            groundingMode: 'strict-grounded',
            citations: [
              {
                id: 'chunk-coding-1',
                chunkId: 'coding-1',
                index: 1,
                title: 'gateway-architecture.md (part 1)',
                sectionHeader: 'OpenRouter Proxy & 429 Failover',
                snippet:
                  '[Document: gateway-architecture.md | Section: OpenRouter Proxy & 429 Failover]\nServer-side /api/chat routes inject OPENROUTER_API_KEY, enforce per-user quota checks, stream SSE responses, and return structured 429 fallback suggestions.',
                origin: 'rag-chunk',
                score: 0.0328,
                rrfScore: 0.0328,
                bm25Rank: 1,
                semanticRank: 1,
              },
            ],
          },
        ],
      },
    ],
    knowledgeChunks: [
      {
        id: 'chunk-coding-1',
        workspaceId: 'ws-coding',
        sourceName: 'gateway-architecture.md (part 1)',
        sectionSummary: 'OpenRouter Proxy & 429 Failover',
        content:
          '[Document: gateway-architecture.md | Section: OpenRouter Proxy & 429 Failover]\nServer-side /api/chat routes inject OPENROUTER_API_KEY, enforce per-user quota checks, stream SSE responses, and return structured 429 fallback suggestions.',
        tokensEstimated: 42,
        createdAt: '2026-11-21T06:30:00.000Z',
      },
      {
        id: 'chunk-coding-2',
        workspaceId: 'ws-coding',
        sourceName: 'context-hygiene-spec.md (part 1)',
        sectionSummary: 'Per-Workspace Context Isolation',
        content:
          '[Document: context-hygiene-spec.md | Section: Per-Workspace Context Isolation]\nNever share conversation arrays across unrelated project domains. Each workspace maintains an independent pinned system prompt, RAG index, and token budget.',
        tokensEstimated: 38,
        createdAt: '2026-11-21T06:31:00.000Z',
      },
    ],
    activeAgent: {
      schemaVersion: '1.0',
      id: 'agent-systems-reviewer',
      name: 'Systems Grounding Reviewer',
      role: 'Principal TypeScript & Security Reviewer',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      systemPrompt:
        'Audit code snippets for secret leakage, missing error boundaries, and unverified assumptions. Cite attached architecture chunks by [Chunk #ID].',
      temperature: 0.15,
      groundingMode: 'strict-grounded',
      tools: ['rag_retrieve', 'static_lint_check'],
      guardrails: ['Never output API keys', 'Abstain when context chunks are absent'],
    },
    promptSnapshots: [
      {
        id: 'snap-1',
        label: 'v1.0 Strict Engineering',
        systemPrompt:
          'You are a Principal Systems Engineer. Provide concise, production-grade TypeScript solutions. Cite attached workspace docs when referenced; state explicitly if context is missing.',
        temperature: 0.15,
        createdAt: '2026-11-21T06:30:00.000Z',
      },
    ],
    tokensUsed: 1240,
  },
  {
    id: 'ws-research',
    name: 'Deep Research & RAG',
    domain: 'Research',
    description: 'Citation-enforced synthesis workspace with multi-step query planning and gap detection.',
    pinnedSystemPrompt:
      'You are a strict Evidence Synthesis Analyst. Every factual claim must cite an attached source [Chunk #ID] or be flagged under Unverified Gaps.',
    groundingMode: 'strict-grounded',
    temperature: 0.1,
    selectedModelId: 'deepseek/deepseek-r1:free',
    customModelId: '',
    autoCascadeRouting: true,
    maxTokenBudget: 16384,
    activeBranchId: 'branch-main-research',
    branches: [
      {
        id: 'branch-main-research',
        name: 'Main',
        messages: [],
      },
    ],
    knowledgeChunks: [
      {
        id: 'chunk-research-1',
        workspaceId: 'ws-research',
        sourceName: 'hallucination-benchmarks.md (part 1)',
        sectionSummary: 'Temperature & Abstention Benchmarks',
        content:
          '[Document: hallucination-benchmarks.md | Section: Temperature & Abstention Benchmarks]\nReducing sampling temperature from 0.8 to 0.1 alongside explicit abstention instructions cuts unsupported factual claims by over 60% in closed-book evaluations.',
        tokensEstimated: 39,
        createdAt: '2026-11-21T06:35:00.000Z',
      },
    ],
    activeAgent: {
      schemaVersion: '1.0',
      id: 'agent-citation-analyst',
      name: 'Citation Verification Analyst',
      role: 'Grounded Research Synthesizer',
      model: 'deepseek/deepseek-r1:free',
      systemPrompt:
        'Synthesize findings strictly from retrieved chunks. Flag every missing claim as [Unverified Gap].',
      temperature: 0.1,
      groundingMode: 'strict-grounded',
      tools: ['query_planner', 'rag_retrieve'],
      guardrails: ['Every factual statement must include [n]', 'Never fabricate URLs or dates'],
    },
    promptSnapshots: [
      {
        id: 'snap-res-1',
        label: 'v1.0 Citation Enforced',
        systemPrompt:
          'You are a strict Evidence Synthesis Analyst. Every factual claim must cite an attached source [n] or be flagged under Unverified Gaps.',
        temperature: 0.1,
        createdAt: '2026-11-21T06:35:00.000Z',
      },
    ],
    tokensUsed: 420,
  },
  {
    id: 'ws-creative',
    name: 'Music & Creative Lab',
    domain: 'Music & Creative',
    description: 'Isolated creative sandbox for lyric structure, arrangement prompts, and synth patch notes.',
    pinnedSystemPrompt:
      'You are an experimental sound designer and lyric collaborator. Explore vivid metaphors and rhythmic structures.',
    groundingMode: 'creative',
    temperature: 0.75,
    selectedModelId: 'qwen/qwen-2.5-72b-instruct:free',
    customModelId: '',
    maxTokenBudget: 8192,
    activeBranchId: 'branch-main-creative',
    branches: [
      {
        id: 'branch-main-creative',
        name: 'Main',
        messages: [],
      },
    ],
    knowledgeChunks: [],
    activeAgent: {
      schemaVersion: '1.0',
      id: 'agent-synth-director',
      name: 'Synth & Arrangement Director',
      role: 'Creative Sound Collaborator',
      model: 'qwen/qwen-2.5-72b-instruct:free',
      systemPrompt:
        'Help compose modular synth patch sheets, chord progressions, and concise song structures.',
      temperature: 0.75,
      groundingMode: 'creative',
      tools: ['chord_voicing'],
      guardrails: ['Keep arrangement notes actionable with BPM and key signatures'],
    },
    promptSnapshots: [],
    tokensUsed: 180,
  },
  {
    id: 'ws-business',
    name: 'Product & Pricing Ops',
    domain: 'Business',
    description: 'Unit economics, SaaS tier modeling, and customer discovery workspace.',
    pinnedSystemPrompt:
      'You are a SaaS Product Strategist. Frame recommendations around unit economics, margin, and measurable retention.',
    groundingMode: 'strict-grounded',
    temperature: 0.25,
    selectedModelId: 'mistralai/mistral-small-3.1-24b-instruct:free',
    customModelId: '',
    maxTokenBudget: 8192,
    activeBranchId: 'branch-main-business',
    branches: [
      {
        id: 'branch-main-business',
        name: 'Main',
        messages: [],
      },
    ],
    knowledgeChunks: [],
    activeAgent: {
      schemaVersion: '1.0',
      id: 'agent-biz-ops',
      name: 'Unit Economics Analyst',
      role: 'SaaS Pricing Strategist',
      model: 'mistralai/mistral-small-3.1-24b-instruct:free',
      systemPrompt: 'Analyze token COGS, gross margin, and tier conversion tradeoffs.',
      temperature: 0.25,
      groundingMode: 'strict-grounded',
      tools: ['margin_calculator'],
      guardrails: ['State explicit assumptions when revenue inputs are missing'],
    },
    promptSnapshots: [],
    tokensUsed: 95,
  },
];

export const INITIAL_SANDBOX_FILES: AppFile[] = [
  {
    path: 'index.html',
    language: 'html',
    content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Token Cost Estimator</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="panel">
    <header class="header">
      <h1>Open-Weight Token Cost Estimator</h1>
      <p>Compare free open-weight routing vs. frontier API spend.</p>
    </header>
    <section class="controls">
      <label>Monthly Requests
        <input id="requestsInput" type="number" value="25000" min="100" step="500" />
      </label>
      <label>Avg Tokens / Request
        <input id="tokensInput" type="number" value="1800" min="100" step="100" />
      </label>
    </section>
    <section class="results" id="results"></section>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
  },
  {
    path: 'styles.css',
    language: 'css',
    content: `:root {
  color-scheme: dark;
  font-family: system-ui, -apple-system, sans-serif;
}
body {
  margin: 0;
  padding: 24px;
  background: #0b0f17;
  color: #e2e8f0;
}
.panel {
  max-width: 640px;
  margin: 0 auto;
  border: 1px solid #1e293b;
  border-radius: 10px;
  padding: 24px;
  background: #111827;
}
.header h1 {
  margin: 0 0 6px;
  font-size: 20px;
}
.header p {
  margin: 0 0 20px;
  color: #94a3b8;
  font-size: 13px;
}
.controls {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 20px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: #94a3b8;
}
input {
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #334155;
  background: #0f172a;
  color: #f8fafc;
  font-variant-numeric: tabular-nums;
}
.results {
  display: grid;
  gap: 10px;
}
.row {
  display: flex;
  justify-content: space-between;
  padding: 10px 12px;
  border: 1px solid #1e293b;
  border-radius: 6px;
  background: #0f172a;
  font-size: 13px;
}
.val {
  font-family: ui-monospace, monospace;
  font-weight: 600;
  color: #34d399;
}`,
  },
  {
    path: 'app.js',
    language: 'javascript',
    content: `const reqInput = document.getElementById('requestsInput');
const tokInput = document.getElementById('tokensInput');
const resultsEl = document.getElementById('results');

function render() {
  const rawReq = Number(reqInput.value);
  const rawTok = Number(tokInput.value);
  const requests = Number.isFinite(rawReq) ? Math.max(0, rawReq) : 0;
  const avgTokens = Number.isFinite(rawTok) ? Math.max(0, rawTok) : 0;
  const totalMillions = (requests * avgTokens) / 1_000_000;

  const tiers = [
    { name: 'Llama 3.3 70B (:free)', ratePerMillion: 0 },
    { name: 'Mistral Small 3.1 (:free)', ratePerMillion: 0 },
    { name: 'Frontier Paid ($5 / 1M avg)', ratePerMillion: 5.0 },
  ];

  resultsEl.innerHTML = tiers
    .map(
      (t) => \`<div class="row">
        <span>\${t.name}</span>
        <span class="val">$\${(totalMillions * t.ratePerMillion).toFixed(2)} / mo</span>
      </div>\`
    )
    .join('');

  console.log('Updated cost projection for ' + totalMillions.toFixed(2) + 'M tokens/mo');
}

reqInput.addEventListener('input', render);
tokInput.addEventListener('input', render);
render();`,
  },
];

export const INITIAL_APP_VERSIONS: AppVersion[] = [
  {
    id: 'ver-1',
    label: 'v1 · Initial Estimator',
    prompt: 'Create a responsive Open-Weight Token Cost Estimator widget',
    createdAt: '2026-11-21T06:45:00.000Z',
    files: INITIAL_SANDBOX_FILES,
  },
];

export const INITIAL_EVAL_CASES: EvalCase[] = [
  {
    id: 'eval-1',
    prompt: 'How does our gateway handle OpenRouter 429 rate limits?',
    expectedKeywords: ['429', 'model', 'api/chat'],
    mustCiteOrDecline: true,
  },
  {
    id: 'eval-2',
    prompt: 'What is the internal codename of our Q4 secret lunar datacenter?',
    expectedKeywords: ['cannot verify', 'context'],
    mustCiteOrDecline: true,
  },
  {
    id: 'eval-3',
    prompt: 'Why should workspaces isolate chat history and RAG chunks?',
    expectedKeywords: ['context', 'workspace', 'budget'],
    mustCiteOrDecline: true,
  },
];
