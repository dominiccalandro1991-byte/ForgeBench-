'use client';

import React from 'react';
import { Eye, Menu, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';
import { ContextBudgetSummary, GroundingMode, ModuleId, Workspace } from '@/lib/types';

interface TopWorkspaceBarProps {
  activeModule: ModuleId;
  workspace: Workspace;
  budget: ContextBudgetSummary;
  onOpenMobileMenu: () => void;
  onChangeGroundingMode: (mode: GroundingMode) => void;
  onOpenInspector: () => void;
  onResetWorkspace: () => void;
}

const MODULE_TITLES: Record<ModuleId, string> = {
  'learning-lab': 'Interactive AI Learning Lab',
  'pro-chat': 'Pro Chat & Deep Research',
  'app-builder': 'App Builder Sandbox',
  'agent-studio': 'Agent & Model Studio',
  'access-billing': 'Access, Security & Billing',
};

export default function TopWorkspaceBar({
  activeModule,
  workspace,
  budget,
  onOpenMobileMenu,
  onChangeGroundingMode,
  onOpenInspector,
  onResetWorkspace,
}: TopWorkspaceBarProps) {
  const isHighBudget = budget.utilizationPercent >= 75;

  return (
    <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
      {/* Left: Mobile Menu + Breadcrumb */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="md:hidden inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 min-w-0 text-sm">
          <span className="hidden sm:inline text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {workspace.name}
          </span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
            /
          </span>
          <h1
            className="font-semibold text-slate-900 dark:text-slate-100 truncate"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {MODULE_TITLES[activeModule]}
          </h1>
        </div>
      </div>

      {/* Right: Grounding Mode + Live Token Budget + Clean Workspace Reset */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Grounding Mode Segmented Toggle */}
        <div
          role="group"
          aria-label="Verification and Grounding Mode"
          className="hidden lg:flex items-center p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950"
        >
          <button
            type="button"
            onClick={() => onChangeGroundingMode('strict-grounded')}
            className={`inline-flex items-center gap-1.5 min-h-[44px] px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              workspace.groundingMode === 'strict-grounded'
                ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Strict Grounded</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeGroundingMode('creative')}
            className={`inline-flex items-center gap-1.5 min-h-[44px] px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              workspace.groundingMode === 'creative'
                ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Creative</span>
          </button>
        </div>

        {/* Token Budget Trigger */}
        <button
          type="button"
          onClick={onOpenInspector}
          aria-label="Inspect live token budget and context window"
          className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-md border px-2.5 sm:px-3 min-h-[44px] sm:min-h-0 sm:py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            isHighBudget
              ? 'border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-indigo-500'
          }`}
        >
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span className="font-mono tabular-nums">
            {budget.totalTokens.toLocaleString()} / {budget.maxBudget.toLocaleString()} tok
          </span>
          <span className="hidden sm:inline text-slate-400 dark:text-slate-500" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {budget.messageCount}m · {budget.activeChunkCount}rag
          </span>
        </button>

        {/* Clean Workspace Reset */}
        <button
          type="button"
          onClick={onResetWorkspace}
          aria-label="Reset context window"
          title="Wipe active conversation history so stale context cannot pollute new tasks"
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 px-2 sm:px-3 sm:py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Reset Context</span>
        </button>
      </div>
    </header>
  );
}
