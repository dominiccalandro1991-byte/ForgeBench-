'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Eye,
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
import {
  CfAigMetadata,
  ChatBranch,
  ChatMessage,
  CitationSource,
  RouterDecision,
  RoutingMode,
  UserAccount,
  Workspace,
} from '@/lib/types';

interface ProChatResearchProps {
  workspace: Workspace;
  currentUser: UserAccount | null;
  sessionToken: string | null;
  byokKey: string;
  onUpdateWorkspace: (updater: (ws: Workspace) => Workspace) => void;
  onUpdateWorkspaceById: (workspaceId: string, updater: (ws: Workspace) => Workspace) => void;
  onRefreshSession?: () => void;
  onNavigateToBilling?: () => void;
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
          className="min-h-[44px] min-w-[44px] sm:min-h-[24px] sm:min-w-0 inline-flex items-center justify-center gap-1 text-slate-300 hover:text-white px-2"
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
  currentUser,
  sessionToken,
  byokKey,
  onUpdateWorkspace,
  onUpdateWorkspaceById,
  onRefreshSession,
  onNavigateToBilling,
}: ProChatResearchProps) {
  const [input, setInput] = useState('');
  const [deepResearch, setDeepResearch] = useState(false);
  const [observeOnly, setObserveOnly] = useState(false);
  const [showEstimator, setShowEstimator] = useState(true);
  const [showSystemEditor, setShowSystemEditor] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [simulate429, setSimulate429] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [researchSteps, setResearchSteps] = useState<string[]>([]);
  const [observeReport, setObserveReport] = useState<{
    model: string;
    decision: RouterDecision;
    cfMetadata?: CfAigMetadata;
  } | null>(null);
  const [rateLimitBanner, setRateLimitBanner] = useState<{
    message: string;
    suggestedModelId: string;
    suggestedModelName: string;
    autoRecovered?: boolean;
  } | null>(null);
  const [errorBanner, setErrorBanner] = useState<{ message: string; isSpendCap?: boolean } | null>(
    null
  );

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const branchSeqRef = useRef<number>(1);
  const sessionIdRef = useRef<string>('sess-workbench');
  const isStreamingRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamIdRef = useRef<number>(0);

  const activeBranch: ChatBranch =
    workspace.branches.find((b) => b.id === workspace.activeBranchId) || workspace.branches[0];

  const autoCascade = workspace.autoCascadeRouting ?? true;
  const routingMode: RoutingMode = workspace.routingMode || 'balanced';
  const freeTierOnly = (currentUser?.role || 'Free') === 'Free';

  // Live Cost-Aware Quality Router preview based on draft prompt
  const liveRouterPreview: RouterDecision = useMemo(() => {
    const fallbackPrompt =
      input.trim() ||
      [...activeBranch.messages].reverse().find((m) => m.role === 'user')?.content ||
      workspace.description;
    return routeModel(fallbackPrompt, activeBranch.messages, {
      routingMode,
      observeOnly,
      deepResearch,
      freeTierOnly,
    });
  }, [input, activeBranch.messages, workspace.description, deepResearch, routingMode, observeOnly, freeTierOnly]);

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

  useEffect(() => {
    if (sessionIdRef.current === 'sess-workbench') {
      sessionIdRef.current = `sess-${Date.now().toString(36)}`;
    }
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

  const handleObserveDryRun = async (promptOverride?: string) => {
    const prompt = (promptOverride ?? input).trim() || liveRouterPreview.selectedModel.specialty;
    setErrorBanner(null);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: autoCascade ? 'auto' : effectiveModelId,
          autoRoute: autoCascade,
          routingMode,
          observeOnly: true,
          deepResearch,
          workspaceId: workspace.id,
          sessionId: sessionIdRef.current,
          requestSource: 'pro-chat',
          messages: [
            ...activeBranch.messages.map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setErrorBanner({ message: err.message || err.error || 'Observe check failed.' });
        return;
      }
      const data = await res.json();
      setObserveReport({
        model: data.model,
        decision: data.routerDecision,
        cfMetadata: data.cfAigMetadata,
      });
    } catch (err) {
      setErrorBanner({ message: err instanceof Error ? err.message : 'Observe request failed.' });
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const prompt = input.trim();
    if (!prompt || isStreamingRef.current) return;

    if (observeOnly) {
      await handleObserveDryRun(prompt);
      return;
    }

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
      routingMode,
      deepResearch,
      freeTierOnly,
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
      const maxAttempts = 3;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        res = await fetch('/api/chat', {
          method: 'POST',
          signal: controller.signal,
          headers,
          body: JSON.stringify({
            model: chosenModelId,
            autoRoute: false,
            routingMode,
            observeOnly: false,
            deepResearch,
            excludeModelIds: excludedModels,
            temperature: workspace.temperature,
            groundingMode: workspace.groundingMode,
            workspaceId: targetWorkspaceId,
            sessionId: sessionIdRef.current,
            requestSource: 'pro-chat',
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
            routingMode,
            deepResearch,
            freeTierOnly,
            excludeModelIds: excludedModels,
          });
          const prevModel = chosenModelId;
          currentDecision = failoverDecision;
          chosenModelId = failoverDecision.selectedModel.id;

          setRateLimitBanner({
            message: `HTTP 429 on ${prevModel} — automatically failed over to ${failoverDecision.selectedModel.name} (${failoverDecision.selectedModel.engine}, U=${failoverDecision.utilityScore.toFixed(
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

      if (res.status === 402) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        setErrorBanner({
          message: errData.message || 'Spend cap or monthly token quota reached.',
          isSpendCap: true,
        });
        return;
      }

      if (!res.ok || !res.body) {
        const errData = (await res.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        setErrorBanner({
          message:
            errData.message ||
            errData.error ||
            `Gateway returned HTTP ${res.status}. Switch models or retry in preview mode.`,
        });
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
          // ignore malformed SSE chunk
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

        if (workspace.groundingMode === 'strict-grounded' || deepResearch) {
          const gate = verifyGroundingConfidence(assembled, citations);
          applyAssistantText(gate.annotatedText || assembled, gate);
        } else {
          applyAssistantText(assembled);
        }

        onRefreshSession?.();
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setErrorBanner({
        message: err instanceof Error ? err.message : 'Streaming request failed.',
      });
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

  const est = liveRouterPreview.costEstimate;

  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-slate-950">
      {/* Top Gateway, Routing Mode & Branch Controls */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 sm:px-4 py-2 sm:py-3 space-y-2.5">
        {/* Compact Mobile Summary Bar (< sm) */}
        <div className="flex sm:hidden items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2 text-xs font-mono truncate">
            <span className="rounded bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 px-1.5 py-0.5 font-semibold uppercase text-[10px]">
              {routingMode}
            </span>
            <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
              {autoCascade ? liveRouterPreview.selectedModel.name : effectiveModelId}
            </span>
            <span className="text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
              {est.savingsPercent.toFixed(0)}% saved
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileControlsOpen((v) => !v)}
            aria-expanded={mobileControlsOpen}
            className="min-h-[44px] inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0"
          >
            <span>{mobileControlsOpen ? 'Hide' : 'Router'}</span>
            {mobileControlsOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <div className={`${mobileControlsOpen ? 'block' : 'hidden sm:block'} space-y-2.5`}>
          <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Routing Mode Segmented Control + Model Picker */}
          <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
            <div
              role="group"
              aria-label="Cost-Aware Routing Mode"
              className="inline-flex items-center p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950"
            >
              {(['cost', 'balanced', 'quality'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() =>
                    onUpdateWorkspace((ws) => ({
                      ...ws,
                      routingMode: m,
                      autoCascadeRouting: true,
                    }))
                  }
                  aria-pressed={routingMode === m}
                  className={`min-h-[44px] sm:min-h-[30px] px-2.5 py-1.5 text-xs font-medium rounded capitalize transition-colors whitespace-nowrap ${
                    routingMode === m
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                onUpdateWorkspace((ws) => ({
                  ...ws,
                  autoCascadeRouting: !(ws.autoCascadeRouting ?? true),
                }))
              }
              aria-pressed={autoCascade}
              className={`min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                autoCascade
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Auto-Route: {autoCascade ? 'ON' : 'OFF'}</span>
            </button>

            <select
              id="openrouter-model-select"
              aria-label="Gateway Model"
              value={workspace.selectedModelId}
              onChange={(e) =>
                onUpdateWorkspace((ws) => ({
                  ...ws,
                  selectedModelId: e.target.value,
                  customModelId: '',
                  autoCascadeRouting: false,
                }))
              }
              className="w-full sm:w-auto min-w-0 max-w-full min-h-[44px] sm:min-h-[32px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {OPENROUTER_MODELS.map((m) => (
                <option key={m.id} value={m.id} disabled={freeTierOnly && !m.isFree}>
                  {m.name} ({m.tierLabel}){freeTierOnly && !m.isFree ? ' — Pro+' : ''}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={workspace.customModelId}
              onChange={(e) =>
                onUpdateWorkspace((ws) => ({ ...ws, customModelId: e.target.value }))
              }
              placeholder="Or custom model ID..."
              aria-label="Custom OpenRouter model ID"
              className="w-full sm:w-44 min-w-0 min-h-[44px] sm:min-h-[32px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono placeholder:text-slate-400"
            />
          </div>

          {/* Toggles: Observe Mode, Cost Estimator, Deep Research, Pinned System, 429 Test */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !observeOnly;
                setObserveOnly(next);
                if (next) handleObserveDryRun();
              }}
              aria-pressed={observeOnly}
              className={`min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                observeOnly
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Observe Mode</span>
            </button>

            <button
              type="button"
              onClick={() => setShowEstimator((v) => !v)}
              aria-pressed={showEstimator}
              className={`min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showEstimator
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Cost Estimator</span>
            </button>

            <button
              type="button"
              onClick={() => setDeepResearch((v) => !v)}
              aria-pressed={deepResearch}
              className={`min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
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
              className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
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

        {/* Live Cost-Aware Quality Router + Thinking-Token Cost-per-1k-Runs Estimator */}
        <div
          data-testid="prochat-router-strip"
          className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 space-y-2 text-[11px] font-mono"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                Router [{routingMode}]:{' '}
                {autoCascade ? liveRouterPreview.selectedModel.name : effectiveModelId}
              </span>
              <span className="text-slate-500">·</span>
              <span className="tabular-nums text-slate-700 dark:text-slate-300">
                C(x)={liveRouterPreview.complexityScore.toFixed(2)}
              </span>
              <span className="text-slate-500">·</span>
              <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                U={liveRouterPreview.utilityScore.toFixed(3)}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-600 dark:text-slate-400">
                Engine: {liveRouterPreview.selectedModel.engine}
              </span>
            </div>
            <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
              Fallback: {liveRouterPreview.fallbackChain.slice(0, 3).join(' → ')}
            </span>
          </div>

          {showEstimator && (
            <div
              data-testid="thinking-cost-estimator"
              className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]"
            >
              <div className="min-w-0">
                <span className="text-slate-500 block">Thinking + Out Tokens</span>
                <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                  {est.thinkingTokens.toLocaleString()} think + {est.outputTokens.toLocaleString()} out
                </span>
              </div>
              <div className="min-w-0">
                <span className="text-slate-500 block">Routed / 1k Runs</span>
                <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                  ${est.costPer1kRunsUsd.toFixed(2)}
                </span>
              </div>
              <div className="min-w-0">
                <span className="text-slate-500 block">Frontier / 1k Runs</span>
                <span className="font-semibold tabular-nums text-slate-500 line-through">
                  ${est.frontierCostPer1kRunsUsd.toFixed(2)}
                </span>
              </div>
              <div className="min-w-0">
                <span className="text-slate-500 block">Savings / 1k Runs</span>
                <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  ${est.savingsPer1kRunsUsd.toFixed(2)} ({est.savingsPercent.toFixed(1)}%)
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Observe Mode Dry-Run Inspection Panel */}
        {observeOnly && (
          <div
            data-testid="observe-mode-panel"
            className="rounded-md border border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" />
                <span>Observe Mode Dry-Run (0 tokens spent · gh aw routing status style)</span>
              </div>
              <button
                type="button"
                onClick={() => handleObserveDryRun()}
                className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 text-[11px] font-medium"
              >
                Run Server Dry-Run Probe
              </button>
            </div>
            <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-words">
              {(observeReport?.decision || liveRouterPreview).reason}
            </div>
            {observeReport?.cfMetadata && (
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 break-all">
                cf-aig-metadata: {JSON.stringify(observeReport.cfMetadata)}
              </div>
            )}
          </div>
        )}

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
              className={`min-h-[44px] sm:min-h-[28px] px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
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
            className="min-h-[44px] sm:min-h-[28px] inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3 h-3" />
            <span>New Branch</span>
          </button>
        </div>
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
                className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 font-medium whitespace-nowrap"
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
              className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded border border-amber-500/40 px-2.5 py-1.5 font-medium"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="mx-4 mt-4 rounded-md border border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300"
        >
          <span>{errorBanner.message}</span>
          {errorBanner.isSpendCap && onNavigateToBilling && (
            <button
              type="button"
              onClick={onNavigateToBilling}
              className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 font-medium whitespace-nowrap"
            >
              Upgrade Plan
            </button>
          )}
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
          <div className="max-w-xl mx-auto my-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
            <h3 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
              Clean Workspace Thread ({workspace.name})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cost-Aware Routing ({routingMode}), Hybrid BM25+Semantic RRF retrieval, and the
              Grounding Confidence Gate prevent context rot and unverified claims.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInput('Summarize the attached workspace architecture and rate-limit policy.')}
                className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded-md border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Query Workspace Docs
              </button>
              <button
                type="button"
                onClick={() => setInput('What is our internal codename for the 2029 lunar datacenter?')}
                className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded-md border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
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
                        C(x)={msg.routerDecision.complexityScore.toFixed(2)} ({msg.routerDecision.routingMode})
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
                  className="min-h-[44px] sm:min-h-[24px] px-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 shrink-0"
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
                        <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 font-mono text-xs break-words">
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
        className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-4"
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
              placeholder={
                observeOnly
                  ? `Dry-run Observe Mode (${routingMode}) — inspect route without spending tokens...`
                  : `Message ${effectiveModelId} (Cmd/Ctrl + Enter to send)...`
              }
              aria-label="Pro Chat message input"
              className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
            <button
              type="submit"
              disabled={isStreaming || !input.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 min-h-[44px] text-xs font-medium whitespace-nowrap shrink-0"
            >
              {observeOnly ? <Eye className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
              <span>{observeOnly ? 'Dry-Run' : isStreaming ? 'Streaming...' : 'Send'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
