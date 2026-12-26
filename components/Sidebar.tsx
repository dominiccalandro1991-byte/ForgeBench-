'use client';

import React from 'react';
import {
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  Code2,
  FolderKanban,
  MessageSquareText,
  Moon,
  ShieldCheck,
  Sun,
  UserCircle2,
  X,
} from 'lucide-react';
import { ModuleId, UserAccount, Workspace } from '@/lib/types';

interface SidebarProps {
  activeModule: ModuleId;
  onSelectModule: (mod: ModuleId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  onSelectWorkspace: (id: string) => void;
  onOpenSwitcher: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  currentUser: UserAccount | null;
}

const NAV_ITEMS: Array<{ id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'learning-lab', label: 'Learning Lab', icon: BookOpen },
  { id: 'pro-chat', label: 'Pro Chat & Research', icon: MessageSquareText },
  { id: 'app-builder', label: 'App Builder', icon: Code2 },
  { id: 'agent-studio', label: 'Agent Studio', icon: Bot },
  { id: 'access-billing', label: 'Access & Billing', icon: ShieldCheck },
];

export default function Sidebar({
  activeModule,
  onSelectModule,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onOpenSwitcher,
  theme,
  onToggleTheme,
  currentUser,
}: SidebarProps) {
  const sidebarContent = (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 select-none">
      {/* Brand Row */}
      <div className={`flex h-14 items-center border-b border-slate-200 dark:border-slate-800 shrink-0 ${collapsed ? 'justify-center px-2' : 'justify-between px-4'}`}>
        {!collapsed && (
          <span
            className="text-base font-bold tracking-tight whitespace-nowrap"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            ForgeBench
          </span>
        )}
        <div className={`flex items-center gap-1 ${collapsed ? '' : 'ml-auto'}`}>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden md:inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Workspace Quick Selector */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800">
        {!collapsed ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
              <span>Isolated Workspace</span>
              <button
                type="button"
                onClick={onOpenSwitcher}
                className="min-h-[44px] sm:min-h-0 inline-flex items-center font-mono text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
              >
                Switch (⌘K)
              </button>
            </div>
            <label className="sr-only" htmlFor="sidebar-workspace-select">
              Active Workspace
            </label>
            <select
              id="sidebar-workspace-select"
              value={activeWorkspace.id}
              onChange={(e) => onSelectWorkspace(e.target.value)}
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.domain} — {ws.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenSwitcher}
            aria-label="Open workspace switcher"
            title={`Workspace: ${activeWorkspace.name}`}
            className="w-full flex items-center justify-center min-h-[44px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-indigo-500 transition-colors"
          >
            <FolderKanban className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 5 Core Modules */}
      <nav aria-label="Workbench Modules" className="flex-1 overflow-y-auto p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectModule(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              title={collapsed ? item.label : undefined}
              className={`w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              } ${collapsed ? 'justify-center px-0' : ''}`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Bottom Controls: Theme & User */}
      <div className="p-3 pb-[calc(1rem+env(safe-area-inset-bottom))] md:pb-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className={`w-full flex items-center gap-2.5 min-h-[44px] rounded-md px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
          {!collapsed && <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>}
        </button>

        <button
          type="button"
          onClick={() => {
            onSelectModule('access-billing');
            onCloseMobile();
          }}
          aria-label="Open account and billing settings"
          className={`w-full flex items-center gap-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-left hover:border-slate-300 dark:hover:border-slate-700 transition-colors ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <UserCircle2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium truncate">
                {currentUser ? currentUser.name : 'Guest Session'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {currentUser ? `${currentUser.role} Tier` : 'Free Open-Weight'}
              </div>
            </div>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Rail */}
      <aside
        className={`hidden md:block shrink-0 transition-[width] duration-200 ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-68 max-w-[85vw] h-full">{sidebarContent}</aside>
        </div>
      )}
    </>
  );
}
