'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Code,
  Copy,
  Cpu,
  DollarSign,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sliders,
  X,
} from 'lucide-react';
import { routeModel } from '@/lib/router';
import { getRuleReply, getSimulatedLLMReply, sliceIntoTokens } from '@/lib/tokenizer';
import { GroundingMode, TelemetrySummary } from '@/lib/types';

interface LabTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  explanation?: string;
  hallucinationRisk?: 'low' | 'moderate' | 'high';
}

const RULE_CODE_SNIPPET = `// 1. Rule-Based Engine (Deterministic Pattern Matching)
// No neural weights, no context window, no invention risk.
function getRuleReply(userMessage: string): string {
  const text = userMessage.toLowerCase();

  // Only responds to patterns explicitly anticipated by the author
  if (/\\b(token|tokens)\\b/.test(text)) {
    return "Models split words into ~3-4 char subword tokens.";
  }
  if (/\\b(context|memory)\\b/.test(text)) {
    return "Every API call resends the full JSON messages array.";
  }

  // Unknown facts fail safely instead of fabricating answers
  return "No matching rule found. Stopping safely.";
}`;

const LLM_CODE_SNIPPET = `// 2. Language Model Engine (Stateless Context + Cost-Aware Router)
// Sends full conversation history + cf-aig-metadata to /api/chat
async function getLLMReply(
  messages: Array<{ role: string; content: string }>,
  temperature: number,
  groundingMode: 'strict-grounded' | 'creative'
) {
  const systemRule = groundingMode === 'strict-grounded'
    ? "Cite attached context or state clearly if unverified."
    : "Explore creative hypotheses openly.";

  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      routingMode: 'balanced',
      temperature,
      requestSource: 'learning-lab',
      messages: [{ role: 'system', content: systemRule }, ...messages],
    }),
  });
  return response.body; // Streams next-token predictions via SSE
}`;

export default function LearningLab() {
  const [labTab, setLabTab] = useState<'architecture' | 'telemetry'>('architecture');
  const [mode, setMode] = useState<'rule' | 'llm'>('llm');
  const [temperature, setTemperature] = useState<number>(0.8);
  const [groundingMode, setGroundingMode] = useState<GroundingMode>('creative');
  const [liveApiEnabled, setLiveApiEnabled] = useState<boolean>(false);
  const [input, setInput] = useState<string>('Who won the 2029 Lunar Marathon on Mars?');
  const [lastUserMessage, setLastUserMessage] = useState<string>(
    'Who won the 2029 Lunar Marathon on Mars?'
  );
  const [turns, setTurns] = useState<LabTurn[]>([
    {
      id: 'init-1',
      role: 'assistant',
      content:
        'Try sending the pre-filled Unknown Fact prompt below, then drag Temperature between 0.0 and 1.0 or switch between Rule-Based and Language Model modes to observe how hallucinations happen.',
      hallucinationRisk: 'low',
    },
  ]);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<'rule' | 'llm'>('llm');
  const [copiedJson, setCopiedJson] = useState<boolean>(false);

  // Telemetry & Value Report State
  const [telemetry, setTelemetry] = useState<TelemetrySummary | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState<boolean>(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  const isSendingRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const fetchTelemetry = useCallback(async (signal?: AbortSignal) => {
    setTelemetryLoading(true);
    setTelemetryError(null);
    try {
      const res = await fetch('/api/telemetry', { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as TelemetrySummary;
      setTelemetry(data);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setTelemetryError(err instanceof Error ? err.message : 'Failed to load telemetry.');
    } finally {
      setTelemetryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (labTab !== 'telemetry') return;
    const controller = new AbortController();
    fetch('/api/telemetry', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TelemetrySummary;
      })
      .then((data) => {
        setTelemetryError(null);
        setTelemetry(data);
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setTelemetryError(err instanceof Error ? err.message : 'Failed to load telemetry.');
      })
      .finally(() => {
        setTelemetryLoading(false);
      });
    return () => controller.abort();
  }, [labTab]);

  const tokenChunks = useMemo(() => sliceIntoTokens(lastUserMessage), [lastUserMessage]);

  const liveRouterDecision = useMemo(
    () =>
      routeModel(lastUserMessage, turns, {
        routingMode: 'balanced',
        freeTierOnly: true,
        deepResearch: groundingMode === 'strict-grounded' && turns.length > 3,
      }),
    [lastUserMessage, turns, groundingMode]
  );

  const jsonContextArray = useMemo(() => {
    const systemMsg = {
      role: 'system',
      content:
        groundingMode === 'strict-grounded'
          ? 'Answer strictly from verified context. If unknown, decline clearly.'
          : 'Respond helpfully and explore possibilities.',
    };
    const history = turns.map((t) => ({ role: t.role, content: t.content }));
    return [systemMsg, ...history];
  }, [groundingMode, turns]);

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text || isSendingRef.current) return;

    setFallbackNotice(null);
    const userTurn: LabTurn = { id: `u-${Date.now()}`, role: 'user', content: text };
    setLastUserMessage(text);
    setTurns((prev) => [...prev, userTurn]);
    if (!promptOverride) setInput('');

    if (mode === 'rule') {
      const result = getRuleReply(text);
      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: result.reply,
          explanation: `${result.matchedRule}: ${result.explanation}`,
          hallucinationRisk: result.hallucinationRisk,
        },
      ]);
      return;
    }

    if (liveApiEnabled) {
      isSendingRef.current = true;
      setIsSending(true);
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: liveRouterDecision.selectedModel.id,
            routingMode: 'balanced',
            requestSource: 'learning-lab',
            temperature,
            groundingMode,
            messages: [...jsonContextArray, { role: 'user', content: text }],
          }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let assembled = '';
        const assistantId = `a-${Date.now()}`;
        setTurns((prev) => [
          ...prev,
          { id: assistantId, role: 'assistant', content: '', hallucinationRisk: 'low' },
        ]);

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) return;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') return;
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed.choices?.[0]?.delta?.content || '';
            if (delta) {
              assembled += delta;
              setTurns((prev) =>
                prev.map((t) => (t.id === assistantId ? { ...t, content: assembled } : t))
              );
            }
          } catch {
            // ignore malformed SSE frames
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            sseBuffer += decoder.decode();
            if (sseBuffer.trim()) {
              for (const tailLine of sseBuffer.split(/\r?\n/)) {
                processLine(tailLine);
              }
            }
            break;
          }
          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split(/\r?\n/);
          sseBuffer = lines.pop() ?? '';
          for (const line of lines) {
            processLine(line);
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        setFallbackNotice(
          `Live /api/chat stream unavailable (${
            err instanceof Error ? err.message : 'network error'
          }) — fell back to deterministic simulation.`
        );
        const fallback = getSimulatedLLMReply({
          userMessage: text,
          temperature,
          groundingMode,
          contextCount: jsonContextArray.length + 1,
        });
        setTurns((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: fallback.reply,
            explanation: fallback.explanation,
            hallucinationRisk: fallback.hallucinationRisk,
          },
        ]);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        isSendingRef.current = false;
        setIsSending(false);
      }
      return;
    }

    const sim = getSimulatedLLMReply({
      userMessage: text,
      temperature,
      groundingMode,
      contextCount: jsonContextArray.length + 1,
    });
    setTurns((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: sim.reply,
        explanation: sim.explanation,
        hallucinationRisk: sim.hallucinationRisk,
      },
    ]);
  };

  const handleCopyJson = () => {
    navigator.clipboard.writeText(JSON.stringify(jsonContextArray, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1800);
  };

  const handleReset = () => {
    setTurns([
      {
        id: `reset-${Date.now()}`,
        role: 'assistant',
        content: 'Context array cleared. Send a prompt to inspect fresh tokenization and state.',
        hallucinationRisk: 'low',
      },
    ]);
  };

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-4 lg:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 space-y-6">
      {/* Top View Switcher: Architecture Lab vs Telemetry & Value Report */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div
          role="tablist"
          aria-label="Learning Lab Views"
          className="inline-flex items-center gap-1 p-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <button
            type="button"
            role="tab"
            aria-selected={labTab === 'architecture'}
            onClick={() => setLabTab('architecture')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-0 sm:py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              labTab === 'architecture'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Architecture Lab</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={labTab === 'telemetry'}
            onClick={() => setLabTab('telemetry')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-0 sm:py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              labTab === 'telemetry'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Telemetry &amp; Value Report</span>
          </button>
        </div>

        {labTab === 'telemetry' && (
          <button
            type="button"
            onClick={() => fetchTelemetry()}
            disabled={telemetryLoading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 min-h-[44px] sm:min-h-0 sm:py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${telemetryLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Telemetry</span>
          </button>
        )}
      </div>

      {labTab === 'telemetry' ? (
        <div className="space-y-6" data-testid="telemetry-value-report">
          {telemetryError && (
            <div
              role="alert"
              className="rounded-md border border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-700 dark:text-rose-300"
            >
              {telemetryError}
            </div>
          )}

          {telemetry?.isSyntheticDemo && (
            <div
              role="status"
              className="rounded-md border border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-950/30 px-3 py-2 text-xs text-indigo-800 dark:text-indigo-200"
            >
              Baseline synthetic demo telemetry is displayed until you execute a live or simulated{' '}
              <code className="font-mono">/api/chat</code> request.
            </div>
          )}

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Request Latency</span>
                <Activity className="w-3.5 h-3.5 text-indigo-500" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums">
                {telemetry ? `${telemetry.avgLatencyMs} ms` : '—'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                p95: {telemetry ? `${telemetry.p95LatencyMs} ms` : '—'} ·{' '}
                {telemetry ? `${telemetry.totalRequests} reqs` : ''}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Throughput</span>
                <Cpu className="w-3.5 h-3.5 text-indigo-500" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums">
                {telemetry ? `${telemetry.avgTokensPerSec.toFixed(1)} tok/s` : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Mean decode speed across routed runs
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Error / 429 Rate</span>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums">
                {telemetry ? `${telemetry.errorRatePercent.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Auto-cascade failover protects uptime
              </div>
            </div>

            <div className="rounded-lg border border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/25 p-4 space-y-1">
              <div className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between font-medium">
                <span>$ Saved vs. Frontier Baseline</span>
                <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                {telemetry ? `$${telemetry.totalSavedUsd.toFixed(4)}` : '—'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {telemetry
                  ? `${telemetry.savingsPercent.toFixed(1)}% saved vs $${telemetry.totalFrontierBaselineUsd.toFixed(4)} baseline`
                  : ''}
              </div>
            </div>
          </div>

          {/* Routing Mode Breakdown */}
          {telemetry && (
            <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <h2 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
                Operational Value by Routing Mode
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {telemetry.modeBreakdown.map((item) => (
                  <div
                    key={item.mode}
                    className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between font-semibold capitalize">
                      <span>{item.mode} Mode</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {item.requests} reqs
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                      <span className="text-slate-500">Avg Latency: {item.avgLatencyMs}ms</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        Saved ${item.savedUsd.toFixed(4)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Recent Gateway Requests: Desktop Table + Mobile Card Stack */}
          {telemetry && (
            <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
                  Recent Gateway Telemetry ({telemetry.recentEvents.length})
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {telemetry.isSyntheticDemo ? 'Synthetic Baseline' : 'Live Telemetry'}
                </span>
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 font-mono">
                    <tr>
                      <th className="px-4 py-2.5">Model</th>
                      <th className="px-4 py-2.5">Mode</th>
                      <th className="px-4 py-2.5 text-right">Latency</th>
                      <th className="px-4 py-2.5 text-right">Tok/s</th>
                      <th className="px-4 py-2.5 text-right">Thinking</th>
                      <th className="px-4 py-2.5 text-right">Saved USD</th>
                      <th className="px-4 py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                    {telemetry.recentEvents.map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">
                          {ev.modelId}
                        </td>
                        <td className="px-4 py-2.5 capitalize text-slate-500">{ev.routingMode}</td>
                        <td className="px-4 py-2.5 text-right">{ev.latencyMs} ms</td>
                        <td className="px-4 py-2.5 text-right">{ev.tokensPerSec.toFixed(1)}</td>
                        <td className="px-4 py-2.5 text-right">{ev.thinkingTokens}</td>
                        <td className="px-4 py-2.5 text-right text-emerald-600 dark:text-emerald-400">
                          +${ev.savedUsd.toFixed(4)}
                        </td>
                        <td className="px-4 py-2.5 text-right">{ev.statusCode}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Collapsible Cards (390px friendly) */}
              <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                {telemetry.recentEvents.map((ev) => (
                  <div key={ev.id} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {ev.modelId}
                      </span>
                      <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                        +${ev.savedUsd.toFixed(4)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-slate-500">
                      <span className="capitalize">{ev.routingMode}</span>
                      <span>{ev.latencyMs}ms</span>
                      <span>{ev.tokensPerSec.toFixed(1)} tok/s</span>
                      <span>{ev.thinkingTokens} think</span>
                      <span>HTTP {ev.statusCode}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <>
          {/* Control Strip */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
                Interactive Architecture Lab
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Compare deterministic keyword rules against stateless probabilistic LLM context arrays.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Dual Mode Toggle */}
              <div
                role="group"
                aria-label="Execution Engine Mode"
                className="flex flex-wrap sm:flex-nowrap items-center p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950"
              >
                <button
                  type="button"
                  onClick={() => setMode('rule')}
                  className={`min-h-[44px] sm:min-h-[34px] px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    mode === 'rule'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  1. Rule-Based (Keywords)
                </button>
                <button
                  type="button"
                  onClick={() => setMode('llm')}
                  className={`min-h-[44px] sm:min-h-[34px] px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    mode === 'llm'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  2. Language Model
                </button>
              </div>

              {mode === 'llm' && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={liveApiEnabled}
                    onChange={(e) => setLiveApiEnabled(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                  />
                  <span>Stream via /api/chat</span>
                </label>
              )}

              <button
                type="button"
                onClick={handleReset}
                className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Lab</span>
              </button>
            </div>
          </section>

          {fallbackNotice && (
            <div
              role="status"
              className="rounded-md border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200"
            >
              <span>{fallbackNotice}</span>
              <button
                type="button"
                onClick={() => setFallbackNotice(null)}
                aria-label="Dismiss fallback notice"
                className="min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[28px] inline-flex items-center justify-center p-1 rounded hover:bg-amber-200/50 dark:hover:bg-amber-900/50 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Main Split: Left Playground + Right Under-the-Hood Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <section className="xl:col-span-6 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Sliders className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>Temperature &amp; Hallucination Simulator</span>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold">
                    temp = {temperature.toFixed(2)}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <input
                    type="range"
                    aria-label="Temperature and hallucination simulator slider"
                    min={0}
                    max={1}
                    step={0.05}
                    value={temperature}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setTemperature(Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : 0.2);
                    }}
                    disabled={mode === 'rule'}
                    className="w-full min-w-0 min-h-[44px] sm:min-h-[24px] accent-indigo-600 disabled:opacity-40 cursor-pointer"
                  />
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      0.0 Deterministic
                    </span>
                    <span className="text-rose-600 dark:text-rose-400 text-right">
                      1.0 Creative Drift
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Policy:</span>
                    <button
                      type="button"
                      onClick={() => setGroundingMode('strict-grounded')}
                      className={`min-h-[44px] sm:min-h-[28px] px-2.5 py-1 rounded text-xs font-medium ${
                        groundingMode === 'strict-grounded'
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Strict Grounded
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroundingMode('creative')}
                      className={`min-h-[44px] sm:min-h-[28px] px-2.5 py-1 rounded text-xs font-medium ${
                        groundingMode === 'creative'
                          ? 'bg-amber-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Creative
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSend('Who won the 2029 Lunar Marathon on Mars?')}
                    className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-colors whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    <span>Run Unknown-Fact Trap</span>
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-3 max-h-[380px] overflow-y-auto">
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={`rounded-md border p-3 text-sm min-w-0 ${
                      turn.role === 'user'
                        ? 'border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-950/25 ml-2 sm:ml-6'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 mr-2 sm:mr-4'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                      <span>{turn.role === 'user' ? 'USER' : mode === 'rule' ? 'RULE BOT' : 'LLM'}</span>
                      {turn.hallucinationRisk === 'high' && (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                          <AlertTriangle className="w-3 h-3" />
                          High Hallucination Risk
                        </span>
                      )}
                    </div>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                      {turn.content}
                    </p>
                    {turn.explanation && (
                      <p className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 break-words">
                        Under the hood: {turn.explanation}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleSend('How do tokens work?')}
                    className="min-h-[44px] sm:min-h-[32px] text-xs rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  >
                    Ask about Tokens
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSend('Why does context rot happen?')}
                    className="min-h-[44px] sm:min-h-[32px] text-xs rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  >
                    Ask about Context Rot
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSend();
                  }}
                  className="flex gap-2 min-w-0"
                >
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Type a message to slice into tokens and inspect..."
                    aria-label="Learning Lab prompt input"
                    className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={isSending || !input.trim()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 min-h-[44px] text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isSending ? 'Running...' : 'Send'}</span>
                  </button>
                </form>
              </div>
            </section>

            {/* Right 6 Cols: Pareto Router + Live Token Slicer + Live JSON Context Array */}
            <section className="xl:col-span-6 min-w-0 space-y-6">
              <div
                data-testid="lab-router-decision"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Cpu className="w-4 h-4 text-indigo-500 shrink-0" />
                    <h3 className="text-sm font-semibold">Cost-Aware Quality Router</h3>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                    C(x) = {liveRouterDecision.complexityScore.toFixed(2)}
                  </span>
                </div>
                <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Selected Model:</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                      {liveRouterDecision.selectedModel.name} ({liveRouterDecision.selectedModel.id})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">
                      Engine: {liveRouterDecision.selectedModel.engine} · Savings:{' '}
                      {liveRouterPreviewSavings(liveRouterDecision)}
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                      U(m,x) = {liveRouterDecision.utilityScore.toFixed(3)}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-800 break-words">
                    <strong className="font-medium text-slate-800 dark:text-slate-100">Reason:</strong>{' '}
                    {liveRouterDecision.reason}
                  </p>
                </div>
              </div>

              {/* Real-time Token Slicer */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">Real-Time Token Slicer</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Visualizing ~3–4 character subword chunks for your latest prompt
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    {tokenChunks.length} tokens
                  </span>
                </div>

                <div
                  data-testid="token-slicer-chunks"
                  className="flex flex-wrap gap-1.5 p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                >
                  {tokenChunks.map((chunk) => (
                    <span
                      key={chunk.index}
                      title={`Token ID #${chunk.tokenId}`}
                      className={`inline-flex items-baseline gap-1 rounded px-1.5 py-0.5 border ${
                        chunk.index % 3 === 0
                          ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                          : chunk.index % 3 === 1
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <span>{chunk.text === ' ' ? '·' : chunk.text}</span>
                      <span className="text-[10px] opacity-60 tabular-nums">{chunk.tokenId}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Live JSON Context Array */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">Live JSON Context Array</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Stateless payload sent on every LLM turn ({jsonContextArray.length} entries)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    {copiedJson ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedJson ? 'Copied' : 'Copy JSON'}</span>
                  </button>
                </div>
                <pre className="max-h-60 overflow-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-3 text-xs font-mono leading-relaxed">
                  {JSON.stringify(jsonContextArray, null, 2)}
                </pre>
              </div>
            </section>
          </div>

          {/* Bottom: Commented Code Viewer */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Code className="w-4 h-4 text-indigo-500" />
                <span>Commented Implementation Comparison</span>
              </div>
              <div className="flex items-center gap-1 p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setCodeTab('rule')}
                  className={`min-h-[44px] sm:min-h-[30px] px-3 py-1 text-xs font-mono rounded ${
                    codeTab === 'rule'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  getRuleReply()
                </button>
                <button
                  type="button"
                  onClick={() => setCodeTab('llm')}
                  className={`min-h-[44px] sm:min-h-[30px] px-3 py-1 text-xs font-mono rounded ${
                    codeTab === 'llm'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  getLLMReply()
                </button>
              </div>
            </div>
            <pre className="p-4 overflow-x-auto bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed">
              {codeTab === 'rule' ? RULE_CODE_SNIPPET : LLM_CODE_SNIPPET}
            </pre>
          </section>
        </>
      )}
    </div>
  );
}

function liveRouterPreviewSavings(decision: ReturnType<typeof routeModel>): string {
  return `$${decision.costEstimate.savingsPer1kRunsUsd.toFixed(2)}/1k (${decision.costEstimate.savingsPercent.toFixed(1)}%)`;
}
