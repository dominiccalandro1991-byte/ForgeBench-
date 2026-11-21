'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Info, X } from 'lucide-react';
import { retrieveRelevantChunks } from '@/lib/rag';
import { routeModel } from '@/lib/router';
import { INITIAL_WORKSPACES } from '@/lib/seed-data';
import { calculateContextBudget } from '@/lib/tokenizer';
import { GroundingMode, ModuleId, ProxyMode, UserAccount, Workspace } from '@/lib/types';
import ContextInspectorDrawer from './ContextInspectorDrawer';
import Sidebar from './Sidebar';
import TopWorkspaceBar from './TopWorkspaceBar';
import WorkspaceSwitcherModal from './WorkspaceSwitcherModal';
import AgentStudio from './modules/AgentStudio';
import AppBuilderSandbox from './modules/AppBuilderSandbox';
import AuthBillingSecurity from './modules/AuthBillingSecurity';
import LearningLab from './modules/LearningLab';
import ProChatResearch from './modules/ProChatResearch';

interface ServerCapabilities {
  hasServerOpenRouterKey: boolean;
  hasStripeConfigured: boolean;
  hasDatabaseConfigured: boolean;
}

export default function WorkbenchApp() {
  const [activeModule, setActiveModule] = useState<ModuleId>('learning-lab');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const [workspaces, setWorkspaces] = useState<Workspace[]>(INITIAL_WORKSPACES);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(INITIAL_WORKSPACES[0].id);

  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(false);

  // Auth & Security State (Bearer token + optional BYOK kept strictly in React memory)
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [proxyMode, setProxyMode] = useState<ProxyMode>('backend-proxy');
  const [byokKey, setByokKey] = useState<string>('');
  const [capabilities, setCapabilities] = useState<ServerCapabilities>({
    hasServerOpenRouterKey: false,
    hasStripeConfigured: false,
    hasDatabaseConfigured: false,
  });
  const [statusNoticeDismissed, setStatusNoticeDismissed] = useState<boolean>(false);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0],
    [workspaces, activeWorkspaceId]
  );

  const activeBranch = useMemo(
    () =>
      activeWorkspace.branches.find((b) => b.id === activeWorkspace.activeBranchId) ||
      activeWorkspace.branches[0],
    [activeWorkspace]
  );

  const contextBudget = useMemo(
    () =>
      calculateContextBudget({
        systemPrompt: activeWorkspace.pinnedSystemPrompt,
        messages: activeBranch?.messages || [],
        activeChunks: activeWorkspace.knowledgeChunks,
        maxBudget: activeWorkspace.maxTokenBudget,
      }),
    [activeWorkspace, activeBranch]
  );

  const latestUserPrompt = useMemo(() => {
    const msgs = activeBranch?.messages || [];
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    return lastUser?.content || activeWorkspace.description;
  }, [activeBranch, activeWorkspace.description]);

  const latestRouterDecision = useMemo(() => {
    const msgs = activeBranch?.messages || [];
    const lastAssistantWithDecision = [...msgs]
      .reverse()
      .find((m) => m.role === 'assistant' && m.routerDecision);
    if (lastAssistantWithDecision?.routerDecision) {
      return lastAssistantWithDecision.routerDecision;
    }
    return routeModel(latestUserPrompt, msgs, {
      agentMode: activeModule === 'agent-studio',
      deepResearch: activeWorkspace.domain === 'Research',
      freeTierOnly: true,
    });
  }, [activeBranch, latestUserPrompt, activeModule, activeWorkspace.domain]);

  const latestRrfHits = useMemo(() => {
    const msgs = activeBranch?.messages || [];
    const lastCited = [...msgs]
      .reverse()
      .find((m) => m.role === 'assistant' && m.citations && m.citations.length > 0);
    if (lastCited?.citations) return lastCited.citations;
    return retrieveRelevantChunks(latestUserPrompt, activeWorkspace.knowledgeChunks, 3);
  }, [activeBranch, latestUserPrompt, activeWorkspace.knowledgeChunks]);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Inspect server-side capabilities safely without exposing secrets
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth/session', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.capabilities) {
          setCapabilities({
            hasServerOpenRouterKey: Boolean(data.capabilities.hasServerOpenRouterKey),
            hasStripeConfigured: Boolean(data.capabilities.hasStripeConfigured),
            hasDatabaseConfigured: Boolean(data.capabilities.hasDatabaseConfigured),
          });
        }
      })
      .catch(() => {
        // Fallback to deterministic demo/simulation status if session probe aborts
      });
    return () => controller.abort();
  }, []);

  // Global Cmd/Ctrl + K workspace switcher shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSwitcherOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const updateWorkspaceById = useCallback(
    (workspaceId: string, updater: (ws: Workspace) => Workspace) => {
      setWorkspaces((prev) => prev.map((ws) => (ws.id === workspaceId ? updater(ws) : ws)));
    },
    []
  );

  const updateActiveWorkspace = useCallback(
    (updater: (ws: Workspace) => Workspace) => {
      updateWorkspaceById(activeWorkspace.id, updater);
    },
    [activeWorkspace.id, updateWorkspaceById]
  );

  const handleResetWorkspace = () => {
    const branchId = `branch-main-${Date.now()}`;
    updateActiveWorkspace((ws) => ({
      ...ws,
      branches: [
        {
          id: branchId,
          name: 'Main',
          messages: [],
        },
      ],
      activeBranchId: branchId,
    }));
  };

  const handleCreateWorkspace = (name: string, domain: Workspace['domain']) => {
    const id = `ws-${Date.now()}`;
    const branchId = `branch-${Date.now()}`;
    const created: Workspace = {
      id,
      name,
      domain,
      description: `Isolated ${domain} workspace`,
      pinnedSystemPrompt:
        'You are a focused engineering assistant. Cite attached workspace context [Chunk #ID] and state clearly when information is missing.',
      groundingMode: 'strict-grounded',
      temperature: 0.2,
      selectedModelId: 'meta-llama/llama-3.3-70b-instruct:free',
      customModelId: '',
      autoCascadeRouting: true,
      maxTokenBudget: 8192,
      branches: [{ id: branchId, name: 'Main', messages: [] }],
      activeBranchId: branchId,
      knowledgeChunks: [],
      activeAgent: {
        schemaVersion: '1.0',
        id: `agent-${Date.now()}`,
        name: `${name} Agent`,
        role: `${domain} Specialist`,
        model: 'meta-llama/llama-3.3-70b-instruct:free',
        systemPrompt: 'Operate strictly within workspace context.',
        temperature: 0.2,
        groundingMode: 'strict-grounded',
        tools: ['rag_retrieve'],
        guardrails: ['State unverified gaps'],
      },
      promptSnapshots: [],
      tokensUsed: 0,
    };
    setWorkspaces((prev) => [...prev, created]);
    setActiveWorkspaceId(id);
  };

  const showSimulationBanner =
    !statusNoticeDismissed &&
    (!capabilities.hasServerOpenRouterKey ||
      !capabilities.hasStripeConfigured ||
      !capabilities.hasDatabaseConfigured);

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <Sidebar
        activeModule={activeModule}
        onSelectModule={setActiveModule}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        onSelectWorkspace={setActiveWorkspaceId}
        onOpenSwitcher={() => setSwitcherOpen(true)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        currentUser={currentUser}
      />

      <div className="flex-1 min-w-0 flex flex-col h-full">
        <TopWorkspaceBar
          activeModule={activeModule}
          workspace={activeWorkspace}
          budget={contextBudget}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onChangeGroundingMode={(mode: GroundingMode) =>
            updateActiveWorkspace((ws) => ({
              ...ws,
              groundingMode: mode,
              temperature: mode === 'strict-grounded' ? Math.min(ws.temperature, 0.25) : Math.max(ws.temperature, 0.7),
            }))
          }
          onOpenInspector={() => setInspectorOpen(true)}
          onResetWorkspace={handleResetWorkspace}
        />

        {showSimulationBanner && (
          <div
            role="status"
            className="shrink-0 border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Info className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate sm:whitespace-normal">
                <strong className="font-semibold text-slate-800 dark:text-slate-100">
                  Demo Simulation Mode:
                </strong>{' '}
                Running with deterministic fallbacks where optional server keys (
                {[
                  !capabilities.hasServerOpenRouterKey ? 'OPENROUTER_API_KEY' : null,
                  !capabilities.hasStripeConfigured ? 'STRIPE_SECRET_KEY' : null,
                  !capabilities.hasDatabaseConfigured ? 'DATABASE_URL' : null,
                ]
                  .filter(Boolean)
                  .join(', ')}
                ) are unset.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNoticeDismissed(true)}
              aria-label="Dismiss simulation mode notice"
              className="inline-flex items-center justify-center w-6 h-6 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 min-h-0 overflow-hidden">
          {activeModule === 'learning-lab' && <LearningLab />}
          {activeModule === 'pro-chat' && (
            <ProChatResearch
              workspace={activeWorkspace}
              sessionToken={sessionToken}
              byokKey={proxyMode === 'byok-memory' ? byokKey : ''}
              onUpdateWorkspace={updateActiveWorkspace}
              onUpdateWorkspaceById={updateWorkspaceById}
            />
          )}
          {activeModule === 'app-builder' && <AppBuilderSandbox />}
          {activeModule === 'agent-studio' && (
            <AgentStudio workspace={activeWorkspace} onUpdateWorkspace={updateActiveWorkspace} />
          )}
          {activeModule === 'access-billing' && (
            <AuthBillingSecurity
              currentUser={currentUser}
              sessionToken={sessionToken}
              proxyMode={proxyMode}
              byokKey={byokKey}
              activeWorkspace={activeWorkspace}
              onAuthSuccess={(user, token) => {
                setCurrentUser(user);
                setSessionToken(token);
              }}
              onSignOut={() => {
                setCurrentUser(null);
                setSessionToken(null);
                setByokKey('');
                setProxyMode('backend-proxy');
              }}
              onChangeProxyMode={setProxyMode}
              onChangeByokKey={setByokKey}
              onUpdateUser={setCurrentUser}
            />
          )}
        </main>
      </div>

      <ContextInspectorDrawer
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        workspace={activeWorkspace}
        budget={contextBudget}
        routerDecision={latestRouterDecision}
        latestRrfHits={latestRrfHits}
        onResetWorkspace={handleResetWorkspace}
        onChangeGroundingMode={(mode) =>
          updateActiveWorkspace((ws) => ({ ...ws, groundingMode: mode }))
        }
        onChangeTemperature={(temp) => {
          const safeTemp = Number.isFinite(temp) ? Math.max(0, Math.min(1, temp)) : 0.2;
          updateActiveWorkspace((ws) => ({ ...ws, temperature: safeTemp }));
        }}
      />

      <WorkspaceSwitcherModal
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspace.id}
        onSelectWorkspace={setActiveWorkspaceId}
        onCreateWorkspace={handleCreateWorkspace}
      />
    </div>
  );
}
