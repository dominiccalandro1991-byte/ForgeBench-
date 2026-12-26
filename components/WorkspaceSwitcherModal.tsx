'use client';

import React, { useState } from 'react';
import { FolderPlus, Search, X } from 'lucide-react';
import { Workspace } from '@/lib/types';

interface WorkspaceSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (name: string, domain: Workspace['domain']) => void;
}

export default function WorkspaceSwitcherModal({
  open,
  onClose,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
}: WorkspaceSwitcherModalProps) {
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState<Workspace['domain']>('Custom');
  const [formError, setFormError] = useState('');

  if (!open) return null;

  const filtered = workspaces.filter(
    (w) =>
      w.name.toLowerCase().includes(search.toLowerCase()) ||
      w.domain.toLowerCase().includes(search.toLowerCase())
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setFormError('Enter a workspace name before creating.');
      return;
    }
    setFormError('');
    onCreateWorkspace(newName.trim(), newDomain);
    setNewName('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Workspace Switcher"
        className="relative z-10 w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xl overflow-hidden"
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter isolated project workspaces..."
            aria-label="Filter workspaces"
            autoFocus
            className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close workspace switcher"
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.map((ws) => {
            const isSelected = ws.id === activeWorkspaceId;
            const msgCount = ws.branches.reduce((sum, b) => sum + b.messages.length, 0);
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => {
                  onSelectWorkspace(ws.id);
                  onClose();
                }}
                className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                  isSelected
                    ? 'bg-indigo-50 dark:bg-indigo-950/40'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{ws.name}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {ws.domain} · {msgCount} messages · {ws.knowledgeChunks.length} RAG chunks
                  </div>
                </div>
                {isSelected && (
                  <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400 shrink-0">
                    Active
                  </span>
                )}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No workspaces match &ldquo;{search}&rdquo;.
            </div>
          )}
        </div>

        <form
          onSubmit={handleCreate}
          className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5"
        >
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <FolderPlus className="w-3.5 h-3.5 text-indigo-500" />
            <span>Create Isolated Workspace</span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g., Rust Microservice Audit"
              aria-label="New workspace name"
              className="flex-1 min-h-[44px] sm:min-h-0 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-base sm:text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <select
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value as Workspace['domain'])}
              aria-label="New workspace domain"
              className="min-h-[44px] sm:min-h-0 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-base sm:text-xs"
            >
              <option value="Coding">Coding</option>
              <option value="Research">Research</option>
              <option value="Business">Business</option>
              <option value="Custom">Custom</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center min-h-[44px] sm:min-h-0 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
            >
              Create
            </button>
          </div>
          {formError && <p className="text-xs text-rose-500">{formError}</p>}
        </form>
      </div>
    </div>
  );
}
