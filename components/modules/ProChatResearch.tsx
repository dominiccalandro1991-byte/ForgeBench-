'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  GitBranch,
  Layers,
  Microscope,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { OPENROUTER_MODELS } from '@/lib/models';
import {
  buildDeepResearchPlan,
  retrieveRelevantChunks,
  verifyGroundingConfidence,
} from '@/lib/rag';
import { routeModel } from '@/lib/router';
import { estimateTokens, sanitizeMarkdownUrl } from '@/lib/tokenizer';
import { ChatBranch, ChatMessage, CitationSource, RouterDecision, Workspace } from '@/lib/types';

interface ProChatResearchProps {
  workspace: Workspace;
  sessionToken: string | null;
  byokKey: string;
  onUpdateWorkspace: (updater: (ws: Workspace) => Workspace) => void;
  onUpdateWorkspaceById: (workspaceId: string, updater: (ws: Workspace) => Workspace) => void;
}

function CodeBlockWithCopy({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const text = String(children).replace(/\n$/, '');

  return (
    <div className="relative my-2 rounded-md border border-slate-700 bg-slate-950 text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 bg-slate-900 text-[11px] font-mono text-slate-400">
        <span>code</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
          className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono leading-relaxed">{text}</pre>
    </div>
  );
}

export default function ProChatResearch({
  workspace,
  sessionToken,
  byokKey,
  onUpdateWorkspace,
  onUpdateWorkspaceById,
}: ProChatResearchProps) {
  const [input, setInput] = useState('');
  const [deepResearch, setDeepResearch] = useState(false);
  const [showSystemEditor, setShowSystemEditor] = useState(false);
  const [simulate429, setSimulate429] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [researchSteps, setResearchSteps] = useState<string[]>([]);
  const [rateLimitBanner, setRateLimitBanner] = useState<{
    message: string;
    suggestedModelId: string;
    suggestedModelName: string;
    autoRecovered?: boolean;
  } | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const branchSeqRef = useRef<number>(1);
  const isStreamingRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamIdRef = useRef<number>(0);

  const activeBranch: ChatBranch =
    workspace.branches.find((b) => b.id === workspace.activeBranchId) || workspace.branches[0];

  const autoCascade = workspace.autoCascadeRouting ?? true;

  // Live Pareto Cascade Router preview based on current draft or latest user message
  const liveRouterPreview: RouterDecision = useMemo(() => {
    const fallbackPrompt =
      input.trim() ||
      [...activeBranch.messages].reverse().find((m) => m.role === 'user')?.content ||
      workspace.description;
    return routeModel(fallbackPrompt, activeBranch.messages, {
      deepResearch,
      freeTierOnly: true,
    });
  }, [input, activeBranch.messages, workspace.description, deepResearch]);

  const effectiveModelId =
    workspace.customModelId.trim() ||
    (autoCascade ? liveRouterPreview.selectedModel.id : workspace.selectedModelId);

  const activeRagPreview = useMemo(() => {
    if (!input.trim()) return [];
    return retrieveRelevantChunks(input, workspace.knowledgeChunks, 3);
  }, [input, workspace.knowledgeChunks]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeBranch.messages.length]);

  // Cancel any in-flight stream cleanly on workspace change, branch switch, or tab unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      isStreamingRef.current = false;
      setIsStreaming(false);
    };
  }, [workspace.id, activeBranch.id]);

  const handleForkFromMessage = (messageIndex: number) => {
    const sliced = activeBranch.messages.slice(0, messageIndex + 1);
    const branchNum = workspace.branches.length;
    branchSeqRef.current += 1;
    const newBranch: ChatBranch = {
      id: `branch-${workspace.id}-${branchNum}-${branchSeqRef.current}`,
      name: `Branch ${branchNum}`,
      parentMessageId: activeBranch.messages[messageIndex]?.id,
      messages: sliced,
    };
    onUpdateWorkspace((ws) => ({
      ...ws,
      branches: [...ws.branches, newBranch],
      activeBranchId: newBranch.id,
    }));
  };

  const handleCreateEmptyBranch = () => {
    const branchNum = workspace.branches.length;
    branchSeqRef.current += 1;
    const newBranch: ChatBranch = {
      id: `branch-${workspace.id}-${branchNum}-${branchSeqRef.current}`,
      name: `Branch ${branchNum}`,
      messages: [],
    };
    onUpdateWorkspace((ws) => ({
      ...ws,
      branches: [...ws.branches, newBranch],
      activeBranchId: newBranch.id,
    }));
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const prompt = input.trim();
    if (!prompt || isStreamingRef.current) return;

    const targetWorkspaceId = workspace.id;
    const targetBranchId = activeBranch.id;
    const streamId = ++activeStreamIdRef.current;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    isStreamingRef.current = true;

    setErrorBanner(null);
    setRateLimitBanner(null);
    setResearchSteps([]);

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: prompt,
      createdAt: new Date().toISOString(),
      tokensEstimated: estimateTokens(prompt),
    };

    const updatedHistory = [...activeBranch.messages, userMsg];
    onUpdateWorkspaceById(targetWorkspaceId, (ws) => ({
      ...ws,
      branches: ws.branches.map((b) =>
        b.id === targetBranchId ? { ...b, messages: updatedHistory } : b
      ),
    }));
    setInput('');
    setIsStreaming(true);

    // Gather Hybrid BM25 + Semantic RRF citations & optionally run 3-step Deep Research workflow
    let citations: CitationSource[] = [];
    let unverifiedGaps: string[] = [];

    if (deepResearch) {
      setResearchSteps(['1. Planning targeted sub-queries...']);
      const plan = buildDeepResearchPlan(prompt, workspace.knowledgeChunks);
      citations = plan.sources;
      unverifiedGaps = plan.unverifiedGaps;
      setResearchSteps([
        `1. Planned ${plan.queries.length} queries: ${plan.queries.join(' | ')}`,
        `2. Hybrid BM25+Semantic RRF gathered ${citations.length} grounded chunk(s)`,
        '3. Running Grounding Confidence Gate & inline [Chunk #ID] synthesis...',
      ]);
    } else {
      citations = retrieveRelevantChunks(prompt, workspace.knowledgeChunks, 3);
    }

    const ragContextBlock =
      citations.length > 0
        ? citations
            .map(
              (c) =>
                `[Chunk #${c.chunkId || c.index}] (${c.title} · RRF=${(c.rrfScore ?? c.score).toFixed(
                  4
                )}): ${c.snippet}`
            )
            .join('\n')
        : '';

    const systemMessageContent = [
      workspace.pinnedSystemPrompt,
      workspace.groundingMode === 'strict-grounded'
        ? 'STRICT GROUNDING POLICY: Cite attached sources using [Chunk #ID]. Any claim lacking support in attached sources must be flagged as [Unverified — not in attached sources].'
        : 'CREATIVE MODE: Explore ideas freely while noting speculative claims.',
      ragContextBlock ? `ATTACHED WORKSPACE CONTEXT:\n${ragContextBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    let currentDecision = routeModel(prompt, updatedHistory, {
      deepResearch,
      freeTierOnly: true,
    });
    let chosenModelId = workspace.customModelId.trim()
      ? workspace.customModelId.trim()
      : autoCascade
      ? currentDecision.selectedModel.id
      : workspace.selectedModelId;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      if (byokKey.trim()) headers['X-BYOK-OpenRouter-Key'] = byokKey.trim();

      const excludedModels: string[] = [];
      let res: Response | null = null;
      let maxAttempts = 3;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        res = await fetch('/api/chat', {
          method: 'POST',
          signal: controller.signal,
          headers,
          body: JSON.stringify({
            model: chosenModelId,
            autoRoute: false,
            deepResearch,
            excludeModelIds: excludedModels,
            temperature: workspace.temperature,
            groundingMode: workspace.groundingMode,
            workspaceId: targetWorkspaceId,
            simulateRateLimit: attempt === 0 ? simulate429 : false,
            ragContextSummary: ragContextBlock,
            citations,
            messages: [
              { role: 'system', content: systemMessageContent },
              ...updatedHistory.map((m) => ({ role: m.role, content: m.content })),
            ],
          }),
        });

        if (controller.signal.aborted) return;

        if (res.status === 429) {
          excludedModels.push(chosenModelId);
          const failoverDecision = routeModel(prompt, updatedHistory, {
            deepResearch,
            freeTierOnly: true,
            excludeModelIds: excludedModels,
          });
          const prevModel = chosenModelId;
          currentDecision = failoverDecision;
          chosenModelId = failoverDecision.selectedModel.id;

          setRateLimitBanner({
            message: `HTTP 429 on ${prevModel} — automatically failed over to next highest Pareto-U model: ${failoverDecision.selectedModel.name} (U=${failoverDecision.utilityScore.toFixed(
              3
            )}).`,
            suggestedModelId: failoverDecision.selectedModel.id,
            suggestedModelName: failoverDecision.selectedModel.name,
            autoRecovered: true,
          });

          if (attempt < maxAttempts - 1) {
            continue;
          }
        }
        break;
      }

      if (!res) return;

      if (res.status === 429) {
        const errData = (await res.json().catch(() => ({}))) as {
          message?: string;
          suggestedFallbackModel?: string;
          suggestedFallbackName?: string;
        };
        setRateLimitBanner({
          message:
            errData.message ||
            `Rate limit reached across cascade candidates. Switch models or try again.`,
          suggestedModelId: errData.suggestedFallbackModel || chosenModelId,
          suggestedModelName: errData.suggestedFallbackName || currentDecision.selectedModel.name,
          autoRecovered: false,
        });
        return;
      }

      if (!res.ok || !res.body) {
        const errData = (await res.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        setErrorBanner(
          errData.message ||
            errData.error ||
            `Gateway returned HTTP ${res.status}. Switch models or retry in preview mode.`
        );
        return;
      }

      const assistantId = `msg-${Date.now()}-a`;
      const initialAssistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
        modelId: chosenModelId,
        groundingMode: workspace.groundingMode,
        citations,
        unverifiedGaps,
        routerDecision: currentDecision,
      };

      onUpdateWorkspaceById(targetWorkspaceId, (ws) => ({
        ...ws,
        selectedModelId: autoCascade ? chosenModelId : ws.selectedModelId,
        branches: ws.branches.map((b) =>
          b.id === targetBranchId ? { ...b, messages: [...updatedHistory, initialAssistant] } : b
        ),
      }));

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let assembled = '';

      const applyAssistantText = (text: string, gate?: ChatMessage['groundingGate']) => {
        if (controller.signal.aborted) return;
        onUpdateWorkspaceById(targetWorkspaceId, (ws) => ({
          ...ws,
          branches: ws.branches.map((b) =>
            b.id === targetBranchId
              ? {
                  ...b,
                  messages: b.messages.map((m) =>
                    m.id === assistantId
                      ? {
                          ...m,
                          content: text,
                          tokensEstimated: estimateTokens(text),
                          ...(gate ? { groundingGate: gate } : {}),
                        }
                      : m
                  ),
                }
              : b
          ),
        }));
      };

      const processSseLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed.choices?.[0]?.delta?.content || '';
          if (delta) {
            assembled += delta;
            applyAssistantText(assembled);
          }
        } catch {
          // ignore malformed SSE chunk cleanly without locking UI
        }
      };

      while (true) {
        if (controller.signal.aborted) {
          await reader.cancel().catch(() => undefined);
          break;
        }
        const { done, value } = await reader.read();
        if (done) {
          sseBuffer += decoder.decode();
          if (sseBuffer.trim()) {
            for (const tailLine of sseBuffer.split(/\r?\n/)) {
              processSseLine(tailLine);
            }
          }
          break;
        }
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = lines.pop() ?? '';
        for (const line of lines) {
          processSseLine(line);
        }
      }

      if (!controller.signal.aborted) {
        if (deepResearch && unverifiedGaps.length > 0 && !assembled.includes('Unverified')) {
          assembled += `\n\n**Unverified Gaps**\n${unverifiedGaps.map((g) => `- ${g}`).join('\n')}`;
        }

        // Run Grounding Confidence Gate in Strict Grounded or Deep Research mode
        if (workspace.groundingMode === 'strict-grounded' || deepResearch) {
          const gate = verifyGroundingConfidence(assembled, citations);
          applyAssistantText(gate.annotatedText || assembled, gate);
        } else {
          applyAssistantText(assembled);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setErrorBanner(err instanceof Error ? err.message : 'Streaming request failed.');
    } finally {
      if (activeStreamIdRef.current === streamId) {
        isStreamingRef.current = false;
        setIsStreaming(false);
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    }
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950">
      {/* Top Gateway & Branch Controls */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 sm:px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* OpenRouter Model Selector + Pareto Cascade Toggle */}
          <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
            <button
              type="button"
              onClick={() =>
                onUpdateWorkspace((ws) => ({
                  ...ws,
                  autoCascadeRouting: !(ws.autoCascadeRouting ?? true),
                }))
              }
              aria-pressed={autoCascade}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                autoCascade
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Pareto Auto-Route: {autoCascade ? 'ON' : 'OFF'}</span>
            </button>

            <select
              id="openrouter-model-select"
              aria-label="OpenRouter Gateway Model"
              value={workspace.selectedModelId}
              onChange={(e) =>
                onUpdateWorkspace((ws) => ({
                  ...ws,
                  selectedModelId: e.target.value,
                  customModelId: '',
                  autoCascadeRouting: false,
                }))
              }
              className="w-full sm:w-auto min-w-0 max-w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {OPENROUTER_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.tierLabel})
                </option>
              ))}
            </select>

            <input
              type="text"
              value={workspace.customModelId}
              onChange={(e) =>
                onUpdateWorkspace((ws) => ({ ...ws, customModelId: e.target.value }))
              }
              placeholder="Or custom OpenRouter model ID..."
              aria-label="Custom OpenRouter model ID"
              className="w-full sm:w-52 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono placeholder:text-slate-400"
            />
          </div>

          {/* Toggles: Deep Research, Pinned System Prompt, Rate-Limit Test */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDeepResearch((v) => !v)}
              aria-pressed={deepResearch}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                deepResearch
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Microscope className="w-3.5 h-3.5" />
              <span>Deep Research</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSystemEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Pinned System</span>
            </button>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer pl-1">
              <input
                type="checkbox"
                checked={simulate429}
                onChange={(e) => setSimulate429(e.target.checked)}
                className="accent-amber-600"
              />
              <span>Test 429 Failover</span>
            </label>
          </div>
        </div>

        {/* Live Pareto Router Decision Strip */}
        <div
          data-testid="prochat-router-strip"
          className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-semibold text-indigo-600 dark:text-indigo-400">
              Router: {autoCascade ? liveRouterPreview.selectedModel.name : effectiveModelId}
            </span>
            <span className="text-slate-500">·</span>
            <span className="tabular-nums text-slate-700 dark:text-slate-300">
              C(x)={liveRouterPreview.complexityScore.toFixed(2)}
            </span>
            <span className="text-slate-500">·</span>
            <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
              U={liveRouterPreview.utilityScore.toFixed(3)}
            </span>
          </div>
          <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
            {liveRouterPreview.escalated ? 'Escalated Reasoning (>=0.35)' : 'Fast Free Open-Weight (<0.35)'}
          </span>
        </div>

        {/* Pinned System Instruction Drawer */}
        {showSystemEditor && (
          <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="pinned-system-textarea" className="font-semibold">
                Pinned System Instruction ({workspace.name})
              </label>
              <span className="font-mono tabular-nums text-slate-500">
                {estimateTokens(workspace.pinnedSystemPrompt)} tokens
              </span>
            </div>
            <textarea
              id="pinned-system-textarea"
              rows={2}
              value={workspace.pinnedSystemPrompt}
              onChange={(e) =>
                onUpdateWorkspace((ws) => ({ ...ws, pinnedSystemPrompt: e.target.value }))
              }
              className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-xs font-mono"
            />
          </div>
        )}

        {/* Branch Switcher Strip */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 shrink-0">
            <GitBranch className="w-3.5 h-3.5" />
            <span>Branches:</span>
          </span>
          {workspace.branches.map((branch) => (
            <button
              key={branch.id}
              type="button"
              onClick={() =>
                onUpdateWorkspace((ws) => ({ ...ws, activeBranchId: branch.id }))
              }
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                branch.id === activeBranch.id
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {branch.name} ({branch.messages.length})
            </button>
          ))}
          <button
            type="button"
            onClick={handleCreateEmptyBranch}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3 h-3" />
            <span>New Branch</span>
          </button>
        </div>
      </div>

      {/* Rate-Limit 429 Auto-Cascade Failover Banner */}
      {rateLimitBanner && (
        <div
          role="alert"
          className="mx-4 mt-4 rounded-md border border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 p-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="break-words">{rateLimitBanner.message}</span>
          </div>
          <div className="flex items-center gap-2">
            {!rateLimitBanner.autoRecovered && (
              <button
                type="button"
                onClick={() => {
                  setSimulate429(false);
                  onUpdateWorkspace((ws) => ({
                    ...ws,
                    selectedModelId: rateLimitBanner.suggestedModelId,
                    customModelId: '',
                  }));
                  setRateLimitBanner(null);
                }}
                className="rounded bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 font-medium whitespace-nowrap"
              >
                Switch to {rateLimitBanner.suggestedModelName}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSimulate429(false);
                setRateLimitBanner(null);
              }}
              className="rounded border border-amber-500/40 px-2.5 py-1.5 font-medium"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="mx-4 mt-4 rounded-md border border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300"
        >
          {errorBanner}
        </div>
      )}

      {/* Deep Research Progress Trace */}
      {researchSteps.length > 0 && (
        <div className="mx-4 mt-4 rounded-md border border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-950/30 p-3 space-y-1">
          <div className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Deep Research Pipeline (Hybrid BM25+Semantic RRF)</span>
          </div>
          {researchSteps.map((step, i) => (
            <div key={i} className="text-xs font-mono text-slate-700 dark:text-slate-300 break-words">
              {step}
            </div>
          ))}
        </div>
      )}

      {/* Message Feed */}
      <div className="flex-1 overflow-y-auto p-4 lg:p-6 space-y-4">
        {activeBranch.messages.length === 0 ? (
          <div className="max-w-xl mx-auto my-12 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
            <h3 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
              Clean Workspace Thread ({workspace.name})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              This workspace uses Pareto Cascade Routing, Hybrid BM25+Semantic RRF retrieval, and
              the Grounding Confidence Gate to prevent context rot and unverified hallucinations.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInput('Summarize the attached workspace architecture and rate-limit policy.')}
                className="rounded-md border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Query Workspace Docs
              </button>
              <button
                type="button"
                onClick={() => setInput('What is our internal codename for the 2029 lunar datacenter?')}
                className="rounded-md border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Test Grounded Abstention
              </button>
            </div>
          </div>
        ) : (
          activeBranch.messages.map((msg, idx) => (
            <article
              key={msg.id}
              className={`max-w-4xl mx-auto rounded-lg border p-3 sm:p-4 space-y-2.5 min-w-0 overflow-hidden ${
                msg.role === 'user'
                  ? 'border-indigo-500/30 bg-white dark:bg-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2 font-mono min-w-0">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 break-all">
                    {msg.role === 'user' ? 'You' : msg.modelId || effectiveModelId}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{msg.tokensEstimated || estimateTokens(msg.content)} tok</span>
                  {msg.groundingMode && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{msg.groundingMode}</span>
                    </>
                  )}
                  {msg.routerDecision && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-indigo-600 dark:text-indigo-400">
                        C(x)={msg.routerDecision.complexityScore.toFixed(2)}
                      </span>
                    </>
                  )}
                  {msg.groundingGate && (
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        msg.groundingGate.confidenceScore >= 0.75
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      Grounding {Math.round(msg.groundingGate.confidenceScore * 100)}% (
                      {msg.groundingGate.supportedCount}/{msg.groundingGate.totalClaims})
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleForkFromMessage(idx)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 shrink-0"
                >
                  <GitBranch className="w-3 h-3" />
                  <span>Fork from here</span>
                </button>
              </div>

              <div className="prose prose-sm dark:prose-invert max-w-none min-w-0 break-words text-slate-800 dark:text-slate-200 leading-relaxed">
                <Markdown
                  urlTransform={sanitizeMarkdownUrl}
                  components={{
                    a({ href, children }) {
                      const safeHref = sanitizeMarkdownUrl(href || '');
                      if (!safeHref) {
                        return <span className="underline text-slate-400">{children}</span>;
                      }
                      return (
                        <a href={safeHref} target="_blank" rel="noopener noreferrer">
                          {children}
                        </a>
                      );
                    },
                    pre({ children }) {
                      return <>{children}</>;
                    },
                    code({ className, children }) {
                      const isBlock = Boolean(className) || String(children).includes('\n');
                      if (isBlock) {
                        return <CodeBlockWithCopy>{children}</CodeBlockWithCopy>;
                      }
                      return (
                        <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 font-mono text-xs break-all">
                          {children}
                        </code>
                      );
                    },
                  }}
                >
                  {msg.content || (isStreaming ? 'Streaming...' : '')}
                </Markdown>
              </div>

              {msg.citations && msg.citations.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Hybrid RRF Citations ({msg.citations.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {msg.citations.map((cit) => (
                      <div
                        key={cit.id}
                        className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2 text-xs space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1 font-mono font-medium text-indigo-600 dark:text-indigo-400">
                          <span>
                            [Chunk #{cit.chunkId || cit.index}] {cit.title}
                          </span>
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                            RRF={(cit.rrfScore ?? cit.score).toFixed(4)}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          BM25 Rank: #{cit.bm25Rank ?? '-'} · Semantic Rank: #{cit.semanticRank ?? '-'}
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 line-clamp-2">
                          {cit.snippet}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </article>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSend}
        className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 pb-16 sm:pb-4"
      >
        <div className="max-w-4xl mx-auto space-y-2 min-w-0">
          {activeRagPreview.length > 0 && (
            <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 break-words">
              Hybrid RRF matched {activeRagPreview.length} chunk(s):{' '}
              {activeRagPreview
                .map((c) => `[Chunk #${c.chunkId || c.index}] (RRF=${(c.rrfScore ?? c.score).toFixed(4)})`)
                .join(' · ')}
            </div>
          )}
          <div className="flex gap-2 items-end min-w-0">
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={`Message ${effectiveModelId} (Cmd/Ctrl + Enter to send)...`}
              aria-label="Pro Chat message input"
              className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
            <button
              type="submit"
              disabled={isStreaming || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-3.5 sm:px-4 py-2.5 text-xs font-medium whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isStreaming ? 'Streaming...' : 'Send'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
