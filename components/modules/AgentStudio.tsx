'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  FileUp,
  FlaskConical,
  History,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  evaluateAgentResponse,
  serializeAgentConfig,
  validateAgentConfig,
} from '@/lib/agent-schema';
import { OPENROUTER_MODELS } from '@/lib/models';
import {
  chunkDocument,
  exportToJsonl,
  formatShortChunkId,
  retrieveRelevantChunks,
  verifyGroundingConfidence,
} from '@/lib/rag';
import { INITIAL_EVAL_CASES } from '@/lib/seed-data';
import { getSimulatedLLMReply } from '@/lib/tokenizer';
import { AgentConfig, EvalCase, EvalRunResult, Workspace } from '@/lib/types';

interface AgentStudioProps {
  workspace: Workspace;
  onUpdateWorkspace: (updater: (ws: Workspace) => Workspace) => void;
}

type StudioTab = 'schema' | 'rag' | 'evals' | 'lora';

const SAMPLE_EXTERNAL_AGENT_JSON = JSON.stringify(
  {
    schemaVersion: '1.0',
    id: 'ext-compliance-auditor',
    name: 'Release Compliance Auditor',
    role: 'API Security & Grounding Gatekeeper',
    model: 'qwen/qwen-2.5-72b-instruct:free',
    systemPrompt:
      'Review every API handler for leaked credentials, unvalidated inputs, and missing citations. Refuse unverified claims.',
    temperature: 0.1,
    groundingMode: 'strict-grounded',
    tools: ['rag_retrieve', 'schema_validate'],
    guardrails: ['Never output raw secrets', 'Flag unverified claims explicitly'],
  },
  null,
  2
);

export default function AgentStudio({ workspace, onUpdateWorkspace }: AgentStudioProps) {
  const [tab, setTab] = useState<StudioTab>('schema');

  // Agent Import/Export State
  const [agentJsonInput, setAgentJsonInput] = useState<string>(() =>
    serializeAgentConfig(workspace.activeAgent)
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [snapshotLabel, setSnapshotLabel] = useState<string>('');

  // Local RAG State
  const [ragDocName, setRagDocName] = useState<string>('custom-notes.md');
  const [ragDocText, setRagDocText] = useState<string>('');
  const [ragSearchQuery, setRagSearchQuery] = useState<string>('');

  // Eval Runner State
  const [evalCases] = useState<EvalCase[]>(INITIAL_EVAL_CASES);
  const [variantAModel, setVariantAModel] = useState<string>(OPENROUTER_MODELS[0].id);
  const [variantBModel, setVariantBModel] = useState<string>(OPENROUTER_MODELS[1].id);
  const [variantATemp, setVariantATemp] = useState<number>(0.1);
  const [variantBTemp, setVariantBTemp] = useState<number>(0.85);
  const [evalResults, setEvalResults] = useState<EvalRunResult[]>([]);

  // LoRA Export State
  const [goldenUser, setGoldenUser] = useState<string>('');
  const [goldenAssistant, setGoldenAssistant] = useState<string>('');
  const [goldenPairs, setGoldenPairs] = useState<Array<{ user: string; assistant: string }>>([
    {
      user: 'How should we handle OpenRouter 429 limits?',
      assistant:
        'Detect HTTP 429 in POST /api/chat and surface a one-click fallback to an alternate :free open-weight model.',
    },
  ]);
  const [copiedJsonl, setCopiedJsonl] = useState<boolean>(false);

  const activeBranch =
    workspace.branches.find((b) => b.id === workspace.activeBranchId) || workspace.branches[0];

  const handleImportAgent = () => {
    const result = validateAgentConfig(agentJsonInput);
    if (!result.valid || !result.data) {
      setImportSuccess(null);
      setImportError(result.errors.join(' '));
      return;
    }
    const imported: AgentConfig = result.data;
    setImportError(null);
    setImportSuccess(`Instantiated agent "${imported.name}" (${imported.model}).`);
    onUpdateWorkspace((ws) => ({
      ...ws,
      activeAgent: imported,
      pinnedSystemPrompt: imported.systemPrompt,
      temperature: imported.temperature,
      groundingMode: imported.groundingMode,
      selectedModelId: imported.model,
    }));
  };

  const handleUploadAgentFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setAgentJsonInput(text);
  };

  const handleSaveSnapshot = (e: React.FormEvent) => {
    e.preventDefault();
    const label = snapshotLabel.trim() || `v${workspace.promptSnapshots.length + 1}.0 Snapshot`;
    onUpdateWorkspace((ws) => ({
      ...ws,
      promptSnapshots: [
        {
          id: `snap-${Date.now()}`,
          label,
          systemPrompt: ws.pinnedSystemPrompt,
          temperature: ws.temperature,
          createdAt: new Date().toISOString(),
        },
        ...ws.promptSnapshots,
      ],
    }));
    setSnapshotLabel('');
  };

  const handleIngestRag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragDocText.trim()) return;
    const newChunks = chunkDocument({
      workspaceId: workspace.id,
      sourceName: ragDocName.trim() || 'uploaded-doc.txt',
      rawText: ragDocText,
    });
    onUpdateWorkspace((ws) => ({
      ...ws,
      knowledgeChunks: [...ws.knowledgeChunks, ...newChunks],
    }));
    setRagDocText('');
  };

  const handleUploadRagFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRagDocName(file.name);
    setRagDocText(text);
  };

  const ragTestHits = useMemo(() => {
    if (!ragSearchQuery.trim()) return [];
    return retrieveRelevantChunks(ragSearchQuery, workspace.knowledgeChunks, 4);
  }, [ragSearchQuery, workspace.knowledgeChunks]);

  const handleRunEvals = () => {
    const results: EvalRunResult[] = evalCases.map((evalCase, idx) => {
      const hits = retrieveRelevantChunks(evalCase.prompt, workspace.knowledgeChunks, 2);
      const rawStrictReply =
        hits.length > 0
          ? `Grounded (${variantAModel}) [Chunk #${hits[0].chunkId || 1}]: ${hits[0].snippet}`
          : getSimulatedLLMReply({
              userMessage: evalCase.prompt,
              temperature: variantATemp,
              groundingMode: 'strict-grounded',
              contextCount: 2,
            }).reply;
      const gatedStrict = verifyGroundingConfidence(rawStrictReply, hits);
      const strictReply = gatedStrict.annotatedText;

      const creativeReply = getSimulatedLLMReply({
        userMessage: evalCase.prompt,
        temperature: variantBTemp,
        groundingMode: 'creative',
        contextCount: 2,
      }).reply;

      return {
        caseId: evalCase.id,
        prompt: evalCase.prompt,
        variantA: evaluateAgentResponse({
          evalCase,
          label: `${variantAModel.split('/')[1] || variantAModel} (T=${variantATemp.toFixed(1)})`,
          response: strictReply,
          latencyMs: 185 + idx * 35,
        }),
        variantB: evaluateAgentResponse({
          evalCase,
          label: `${variantBModel.split('/')[1] || variantBModel} (T=${variantBTemp.toFixed(1)})`,
          response: creativeReply,
          latencyMs: 240 + idx * 45,
        }),
      };
    });
    setEvalResults(results);
  };

  const jsonlOutput = useMemo(
    () =>
      exportToJsonl({
        systemPrompt: workspace.pinnedSystemPrompt,
        messages: activeBranch?.messages || [],
        goldenPairs,
      }),
    [workspace.pinnedSystemPrompt, activeBranch, goldenPairs]
  );

  const handleDownloadJsonl = () => {
    const blob = new Blob([jsonlOutput], { type: 'application/x-ndjson' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workspace.id}-lora-dataset.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-4 lg:p-6 pb-16 sm:pb-6 space-y-6">
      {/* Studio Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-base font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
            Agent & Model Sculpting Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Active Agent: {workspace.activeAgent.name} · {workspace.knowledgeChunks.length} RAG chunks
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Agent Studio Sections"
          className="flex flex-wrap items-center gap-1 p-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          {(
            [
              { id: 'schema', label: 'Schema & Persona' },
              { id: 'rag', label: 'Local RAG Base' },
              { id: 'evals', label: 'Eval Runner' },
              { id: 'lora', label: 'LoRA JSONL Export' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: External Agent Importer & Versioned Persona */}
      {tab === 'schema' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left: JSON Importer / Exporter */}
          <section className="xl:col-span-6 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Standardized JSON Agent Import / Export</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Paste or upload an external agent schema to instantiate and test immediately.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAgentJsonInput(SAMPLE_EXTERNAL_AGENT_JSON)}
                  className="rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Load External Sample
                </button>
                <label className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                  <Upload className="w-3 h-3" />
                  <span>Upload .json</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleUploadAgentFile}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <textarea
              rows={13}
              value={agentJsonInput}
              onChange={(e) => setAgentJsonInput(e.target.value)}
              aria-label="Agent JSON schema editor"
              spellCheck={false}
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />

            {importError && (
              <div className="rounded border border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 p-2.5 text-xs text-rose-700 dark:text-rose-300">
                {importError}
              </div>
            )}
            {importSuccess && (
              <div className="rounded border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                {importSuccess}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleImportAgent}
                className="rounded-md bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-xs font-medium"
              >
                Validate & Instantiate Agent
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([serializeAgentConfig(workspace.activeAgent)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${workspace.activeAgent.id}.agent.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Active Schema</span>
              </button>
            </div>
          </section>

          {/* Right: Persona & System Instruction Snapshots */}
          <section className="xl:col-span-6 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold">System Instruction & Persona Editor</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Behavioral sculpting via pinned instructions and versioned snapshots.
              </p>
            </div>

            <textarea
              rows={5}
              value={workspace.pinnedSystemPrompt}
              onChange={(e) =>
                onUpdateWorkspace((ws) => ({
                  ...ws,
                  pinnedSystemPrompt: e.target.value,
                  activeAgent: { ...ws.activeAgent, systemPrompt: e.target.value },
                }))
              }
              aria-label="System instruction editor"
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono leading-relaxed"
            />

            <form onSubmit={handleSaveSnapshot} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder="Snapshot tag (e.g., v1.2 Strict Citations)"
                aria-label="Prompt snapshot label"
                className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5" />
                <span>Save Snapshot</span>
              </button>
            </form>

            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Versioned Snapshots ({workspace.promptSnapshots.length})
              </div>
              <div className="max-h-52 overflow-y-auto space-y-2">
                {workspace.promptSnapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">{snap.label}</div>
                      <p className="text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5 font-mono">
                        {snap.systemPrompt}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateWorkspace((ws) => ({
                          ...ws,
                          pinnedSystemPrompt: snap.systemPrompt,
                          temperature: snap.temperature,
                        }))
                      }
                      className="rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-200 dark:hover:bg-slate-800 shrink-0"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Tab 2: Local RAG Knowledge Base */}
      {tab === 'rag' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <section className="xl:col-span-5 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Ingest Knowledge Document</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Chunks .txt, .md, or .json into overlapping snippets for {workspace.name}.
                </p>
              </div>
              <label className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
                <FileUp className="w-3.5 h-3.5" />
                <span>Upload File</span>
                <input
                  type="file"
                  accept=".txt,.md,.json,text/plain,text/markdown,application/json"
                  onChange={handleUploadRagFile}
                  className="sr-only"
                />
              </label>
            </div>

            <form onSubmit={handleIngestRag} className="space-y-3">
              <div>
                <label htmlFor="rag-doc-name" className="block text-xs font-medium mb-1">
                  Document Name
                </label>
                <input
                  id="rag-doc-name"
                  type="text"
                  value={ragDocName}
                  onChange={(e) => setRagDocName(e.target.value)}
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="rag-doc-text" className="block text-xs font-medium mb-1">
                  Content
                </label>
                <textarea
                  id="rag-doc-text"
                  rows={7}
                  value={ragDocText}
                  onChange={(e) => setRagDocText(e.target.value)}
                  placeholder="Paste architecture specs, product docs, or policy rules..."
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={!ragDocText.trim()}
                className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-medium"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Chunk & Index Document</span>
              </button>
            </form>
          </section>

          <section className="xl:col-span-7 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Indexed Chunks ({workspace.knowledgeChunks.length})
              </h3>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={ragSearchQuery}
                  onChange={(e) => setRagSearchQuery(e.target.value)}
                  placeholder="Test retrieval query..."
                  aria-label="Test RAG retrieval query"
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
            </div>

            {ragSearchQuery.trim() && (
              <div
                data-testid="rag-rrf-preview"
                className="rounded-md border border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                  <span>Hybrid BM25 + Semantic RRF Preview ({ragTestHits.length} hits)</span>
                  <span className="font-mono text-[11px] opacity-80">
                    1/(60+BM25) + 1/(60+Sem)
                  </span>
                </div>
                {ragTestHits.length === 0 ? (
                  <div className="text-xs text-slate-500">No chunks scored above relevance threshold.</div>
                ) : (
                  <div className="space-y-1.5">
                    {ragTestHits.map((hit) => (
                      <div
                        key={hit.id}
                        className="rounded border border-indigo-500/20 bg-white/80 dark:bg-slate-900/80 p-2 text-xs font-mono space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                            [Chunk #{hit.chunkId || hit.index}] {hit.title}
                          </span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                            RRF={(hit.rrfScore ?? hit.score).toFixed(4)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          BM25 Rank: #{hit.bm25Rank ?? '-'} (score={(hit.bm25Score ?? 0).toFixed(2)}) ·
                          Semantic Rank: #{hit.semanticRank ?? '-'} (cos={(hit.semanticScore ?? 0).toFixed(2)})
                        </div>
                        <div className="text-slate-700 dark:text-slate-300 font-sans">
                          {hit.snippet.slice(0, 160)}...
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="max-h-80 overflow-y-auto space-y-2">
              {workspace.knowledgeChunks.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                  No knowledge chunks in this workspace yet.
                </p>
              ) : (
                workspace.knowledgeChunks.map((chunk) => (
                  <div
                    key={chunk.id}
                    className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        <span className="font-mono text-indigo-600 dark:text-indigo-400">
                          [Chunk #{formatShortChunkId(chunk.id)}]
                        </span>{' '}
                        {chunk.sourceName}{' '}
                        <span className="font-mono tabular-nums text-slate-500">
                          · {chunk.tokensEstimated} tok
                        </span>
                      </div>
                      {chunk.sectionSummary && (
                        <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 mt-0.5 truncate">
                          Header: {chunk.sectionSummary}
                        </div>
                      )}
                      <p className="text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-wrap">
                        {chunk.content}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateWorkspace((ws) => ({
                          ...ws,
                          knowledgeChunks: ws.knowledgeChunks.filter((c) => c.id !== chunk.id),
                        }))
                      }
                      aria-label={`Delete chunk ${chunk.sourceName}`}
                      className="p-1.5 rounded text-slate-400 hover:text-rose-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Eval & Stress-Test Runner */}
      {tab === 'evals' && (
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 min-w-0 w-full">
              <div className="space-y-1.5 min-w-0">
                <label htmlFor="eval-model-a" className="block text-xs font-semibold">
                  Variant A (Strict Grounded)
                </label>
                <div className="flex gap-2 min-w-0">
                  <select
                    id="eval-model-a"
                    value={variantAModel}
                    onChange={(e) => setVariantAModel(e.target.value)}
                    className="flex-1 min-w-0 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  >
                    {OPENROUTER_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.1}
                    value={variantATemp}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setVariantATemp(Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : 0.1);
                    }}
                    aria-label="Variant A temperature"
                    className="w-16 shrink-0 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5 min-w-0">
                <label htmlFor="eval-model-b" className="block text-xs font-semibold">
                  Variant B (Creative Baseline)
                </label>
                <div className="flex gap-2 min-w-0">
                  <select
                    id="eval-model-b"
                    value={variantBModel}
                    onChange={(e) => setVariantBModel(e.target.value)}
                    className="flex-1 min-w-0 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  >
                    {OPENROUTER_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.1}
                    value={variantBTemp}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setVariantBTemp(Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : 0.85);
                    }}
                    aria-label="Variant B temperature"
                    className="w-16 shrink-0 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRunEvals}
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-xs font-medium whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Run Batch Evals ({evalCases.length})</span>
            </button>
          </div>

          {evalResults.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
              Click &ldquo;Run Batch Evals&rdquo; to benchmark Grounding, Keyword Accuracy, and Tone side by side.
            </p>
          ) : (
            <div className="space-y-4">
              {evalResults.map((res) => (
                <div
                  key={res.caseId}
                  className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-3"
                >
                  <div className="text-xs font-semibold">Prompt: {res.prompt}</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {[res.variantA, res.variantB].map((variant, i) => (
                      <div
                        key={i}
                        className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold">{variant.label}</span>
                          <span className="font-mono tabular-nums font-bold text-indigo-600 dark:text-indigo-400">
                            Score: {variant.overallScore}/100
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{variant.response}</p>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 flex flex-wrap gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                          <span>Grounding: {variant.groundingScore}%</span>
                          <span>Accuracy: {variant.keywordScore}%</span>
                          <span>Tone: {variant.toneScore}%</span>
                          <span>{variant.latencyMs}ms</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 4: Fine-Tuning / LoRA JSONL Exporter */}
      {tab === 'lora' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <section className="xl:col-span-5 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold">Add Golden Training Pair</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Curated pairs merge with workspace turns into OpenAI/TRL JSONL messages format.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="lora-user" className="block text-xs font-medium mb-1">
                  User Prompt
                </label>
                <textarea
                  id="lora-user"
                  rows={2}
                  value={goldenUser}
                  onChange={(e) => setGoldenUser(e.target.value)}
                  className="w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="lora-assistant" className="block text-xs font-medium mb-1">
                  Ideal Grounded Response
                </label>
                <textarea
                  id="lora-assistant"
                  rows={3}
                  value={goldenAssistant}
                  onChange={(e) => setGoldenAssistant(e.target.value)}
                  className="w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 text-xs"
                />
              </div>
              <button
                type="button"
                disabled={!goldenUser.trim() || !goldenAssistant.trim()}
                onClick={() => {
                  setGoldenPairs((prev) => [
                    ...prev,
                    { user: goldenUser.trim(), assistant: goldenAssistant.trim() },
                  ]);
                  setGoldenUser('');
                  setGoldenAssistant('');
                }}
                className="inline-flex items-center gap-1.5 rounded bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-3.5 py-1.5 text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Pair ({goldenPairs.length} curated)</span>
              </button>
            </div>
          </section>

          <section className="xl:col-span-7 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">LoRA JSONL Dataset Preview</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Compatible with OpenRouter, Hugging Face TRL, Together, and RunPod Axolotl.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(jsonlOutput);
                    setCopiedJsonl(true);
                    setTimeout(() => setCopiedJsonl(false), 1600);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium"
                >
                  {copiedJsonl ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedJsonl ? 'Copied' : 'Copy JSONL'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJsonl}
                  className="inline-flex items-center gap-1.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .jsonl</span>
                </button>
              </div>
            </div>

            <pre className="max-h-72 overflow-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-3 font-mono text-xs leading-relaxed">
              {jsonlOutput || '// Add conversation turns or golden pairs to generate JSONL.'}
            </pre>
          </section>
        </div>
      )}
    </div>
  );
}
