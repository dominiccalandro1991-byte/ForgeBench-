'use client';

import React from 'react';
import { Cpu, Database, Layers, RotateCcw, ShieldCheck, X } from 'lucide-react';
import {
  CitationSource,
  ContextBudgetSummary,
  GroundingMode,
  RouterDecision,
  Workspace,
} from '@/lib/types';

interface ContextInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  budget: ContextBudgetSummary;
  routerDecision: RouterDecision;
  latestRrfHits: CitationSource[];
  onResetWorkspace: () => void;
  onChangeGroundingMode: (mode: GroundingMode) => void;
  onChangeTemperature: (temp: number) => void;
}

export default function ContextInspectorDrawer({
  open,
  onClose,
  workspace,
  budget,
  routerDecision,
  latestRrfHits,
  onResetWorkspace,
  onChangeGroundingMode,
  onChangeTemperature,
}: ContextInspectorDrawerProps) {
  if (!open) return null;

  const activeBranch =
    workspace.branches.find((b) => b.id === workspace.activeBranchId) || workspace.branches[0];
  const rrfById = new Map(latestRrfHits.map((h) => [h.id, h]));

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        aria-label="Live Token Budget and Context Inspector"
        className="relative z-10 w-full max-w-md bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col h-full text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-base font-semibold truncate" style={{ fontFamily: 'var(--font-display)' }}>
              Under-the-Hood Context Inspector
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {workspace.name} · Branch: {activeBranch?.name || 'Main'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close context inspector"
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Pareto-Optimal Cascade Router Live Decision */}
          <section className="space-y-2.5" data-testid="inspector-router-decision">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span className="inline-flex items-center gap-2">
                <Cpu className="w-4 h-4 text-indigo-500" />
                <span>Pareto Cascade Router</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                C(x) = {routerDecision.complexityScore.toFixed(2)}
              </span>
            </div>

            <div className="rounded-md border border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-950/30 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Selected Model</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {routerDecision.selectedModel.name}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-slate-500 dark:text-slate-400">
                  Tier: {routerDecision.escalated ? 'Reasoning Escalation (>=0.35)' : 'Fast Open-Weight (<0.35)'}
                </span>
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  U = {routerDecision.utilityScore.toFixed(3)}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed pt-1 border-t border-indigo-500/20 break-words">
                {routerDecision.reason}
              </p>
            </div>
          </section>

          {/* Utilization Meter */}
          <section className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Active Window Utilization
              </span>
              <span className="font-mono tabular-nums font-semibold">
                {budget.totalTokens.toLocaleString()} / {budget.maxBudget.toLocaleString()} (
                {budget.utilizationPercent}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  budget.utilizationPercent >= 80
                    ? 'bg-rose-500'
                    : budget.utilizationPercent >= 50
                    ? 'bg-amber-500'
                    : 'bg-indigo-600'
                }`}
                style={{ width: `${Math.min(100, budget.utilizationPercent)}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-500 dark:text-slate-400">System</div>
                <div className="font-mono tabular-nums font-semibold mt-0.5">
                  {budget.systemTokens} tok
                </div>
              </div>
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-500 dark:text-slate-400">RAG Chunks</div>
                <div className="font-mono tabular-nums font-semibold mt-0.5">
                  {budget.ragTokens} tok
                </div>
              </div>
              <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-500 dark:text-slate-400">History ({budget.messageCount})</div>
                <div className="font-mono tabular-nums font-semibold mt-0.5">
                  {budget.historyTokens} tok
                </div>
              </div>
            </div>
          </section>

          {/* Grounding & Temperature Controls */}
          <section className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Verification & Sampling Policy</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChangeGroundingMode('strict-grounded')}
                className={`rounded-md border px-3 py-2 text-xs font-medium text-left transition-colors ${
                  workspace.groundingMode === 'strict-grounded'
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Strict Grounded
                <span className="block text-[11px] font-normal opacity-80">
                  Confidence gate + citations
                </span>
              </button>
              <button
                type="button"
                onClick={() => onChangeGroundingMode('creative')}
                className={`rounded-md border px-3 py-2 text-xs font-medium text-left transition-colors ${
                  workspace.groundingMode === 'creative'
                    ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Creative Exploration
                <span className="block text-[11px] font-normal opacity-80">
                  Flexible synthesis
                </span>
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="inspector-temp-slider" className="text-slate-600 dark:text-slate-300">
                  Sampling Temperature
                </label>
                <span className="font-mono tabular-nums font-semibold">
                  {workspace.temperature.toFixed(2)}
                </span>
              </div>
              <input
                id="inspector-temp-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={workspace.temperature}
                onChange={(e) => onChangeTemperature(Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </div>
          </section>

          {/* Pinned System Instruction */}
          <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Layers className="w-4 h-4 text-indigo-500" />
              <span>Pinned System Prompt</span>
            </div>
            <pre className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono whitespace-pre-wrap text-slate-700 dark:text-slate-300">
              {workspace.pinnedSystemPrompt || 'No system prompt pinned.'}
            </pre>
          </section>

          {/* Active Knowledge Blocks + Winning RRF Scores */}
          <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span className="inline-flex items-center gap-2">
                <Database className="w-4 h-4 text-indigo-500" />
                <span>Hybrid RRF Knowledge Chunks ({workspace.knowledgeChunks.length})</span>
              </span>
            </div>
            {workspace.knowledgeChunks.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No knowledge chunks attached to this workspace yet. Add documents in Agent Studio.
              </p>
            ) : (
              <ul className="space-y-2">
                {workspace.knowledgeChunks.map((chunk) => {
                  const rrfHit = rrfById.get(chunk.id);
                  return (
                    <li
                      key={chunk.id}
                      className={`rounded-md border p-2.5 text-xs ${
                        rrfHit
                          ? 'border-emerald-500/60 bg-emerald-50/50 dark:bg-emerald-950/25'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium text-slate-800 dark:text-slate-200">
                        <span className="truncate">{chunk.sourceName}</span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                          {chunk.tokensEstimated} tok
                        </span>
                      </div>
                      {rrfHit && (
                        <div className="mt-1 flex flex-wrap gap-2 text-[11px] font-mono text-emerald-700 dark:text-emerald-300 font-semibold">
                          <span>[Chunk #{rrfHit.chunkId || rrfHit.index}]</span>
                          <span>RRF={(rrfHit.rrfScore ?? rrfHit.score).toFixed(4)}</span>
                          <span>BM25=#{rrfHit.bm25Rank ?? '-'}</span>
                          <span>Sem=#{rrfHit.semanticRank ?? '-'}</span>
                        </div>
                      )}
                      <p className="text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                        {chunk.content}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onResetWorkspace();
              onClose();
            }}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 rounded-md bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Clean Workspace Reset</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded-md border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}
