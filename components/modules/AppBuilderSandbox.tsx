'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  History,
  Play,
  RotateCcw,
  Terminal,
  Wand2,
} from 'lucide-react';
import { validateSandboxFiles } from '@/lib/agent-schema';
import { compileSandboxedSrcDoc } from '@/lib/sandbox';
import { INITIAL_APP_VERSIONS, INITIAL_SANDBOX_FILES } from '@/lib/seed-data';
import { AppFile, AppVersion } from '@/lib/types';

interface AppBuilderSandboxProps {
  workspaceId?: string;
  sessionToken?: string | null;
}

interface ConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error';
  message: string;
  time: string;
}

interface PublishedPreviewState {
  id: string;
  title: string;
  path: string;
  shareUrl: string;
  createdAt: string;
}

function buildPresetFiles(prompt: string): AppFile[] {
  const lower = prompt.toLowerCase();

  if (lower.includes('markdown') || lower.includes('note')) {
    return [
      {
        path: 'index.html',
        language: 'html',
        content: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Markdown Scratchpad</title><link rel="stylesheet" href="styles.css" /></head>
<body>
  <div class="grid">
    <textarea id="editor"># ForgeBench Scratchpad\n\n- Zero-dependency preview\n- Safe isolated sandbox</textarea>
    <div id="preview"></div>
  </div>
  <script src="app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        language: 'css',
        content: `body{margin:0;background:#0b0f17;color:#e2e8f0;font-family:system-ui,sans-serif;padding:16px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;height:calc(100vh - 32px)}
textarea,#preview{border:1px solid #1e293b;border-radius:8px;padding:14px;background:#111827;color:#f8fafc;font-size:13px}
textarea{font-family:ui-monospace,monospace;resize:none}`,
      },
      {
        path: 'app.js',
        language: 'javascript',
        content: `const ed = document.getElementById('editor');
const prev = document.getElementById('preview');
function esc(str){
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function sync(){
  const html = esc(ed.value)
    .replace(/^# (.+)$/gm, '<h2>$1</h2>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/\\n/g, '<br/>');
  prev.innerHTML = html;
  console.log('Rendered ' + ed.value.length + ' chars');
}
ed.addEventListener('input', sync);
sync();`,
      },
    ];
  }

  if (lower.includes('latency') || lower.includes('monitor') || lower.includes('benchmark')) {
    return [
      {
        path: 'index.html',
        language: 'html',
        content: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Model Latency Probe</title><link rel="stylesheet" href="styles.css" /></head>
<body>
  <main class="wrap">
    <h2>Open-Weight Endpoint Latency Comparison</h2>
    <button id="runBtn">Run Simulated Probe</button>
    <div id="bars" class="bars"></div>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        language: 'css',
        content: `body{margin:0;padding:24px;background:#0b0f17;color:#e2e8f0;font-family:system-ui,sans-serif}
.wrap{max-width:560px;margin:0 auto;border:1px solid #1e293b;border-radius:8px;padding:20px;background:#111827}
button{background:#4f46e5;color:#fff;border:0;border-radius:6px;padding:8px 14px;cursor:pointer;font-weight:600}
.bars{margin-top:16px;display:grid;gap:10px}
.item{display:grid;gap:4px;font-size:12px}
.track{height:8px;background:#1e293b;border-radius:4px;overflow:hidden}
.fill{height:100%;background:#10b981}`,
      },
      {
        path: 'app.js',
        language: 'javascript',
        content: `const btn = document.getElementById('runBtn');
const bars = document.getElementById('bars');
function sample(){
  const models = [
    { name: 'Gemini 4 Hydrogen', ms: 165 + Math.round(Math.random()*65) },
    { name: 'Llama 3.3 70B', ms: 260 + Math.round(Math.random()*95) },
    { name: 'DeepSeek R1', ms: 540 + Math.round(Math.random()*140) }
  ];
  bars.innerHTML = models.map(m => \`<div class="item"><div>\${m.name}: \${m.ms} ms</div><div class="track"><div class="fill" style="width:\${Math.min(100, m.ms/8)}%"></div></div></div>\`).join('');
  console.log('Probe completed for ' + models.length + ' routed endpoints');
}
btn.addEventListener('click', sample);
sample();`,
      },
    ];
  }

  return INITIAL_SANDBOX_FILES.map((file) => {
    if (file.path === 'index.html') {
      return {
        ...file,
        content: file.content.replace(
          '<h1>Open-Weight Token Cost Estimator</h1>',
          `<h1>${prompt.slice(0, 48).replace(/[<>]/g, '')}</h1>`
        ),
      };
    }
    return file;
  });
}

export default function AppBuilderSandbox({
  workspaceId,
  sessionToken,
}: AppBuilderSandboxProps) {
  const [versions, setVersions] = useState<AppVersion[]>(INITIAL_APP_VERSIONS);
  const [files, setFiles] = useState<AppFile[]>(INITIAL_SANDBOX_FILES);
  const [activeFilePath, setActiveFilePath] = useState<string>('index.html');
  const [prompt, setPrompt] = useState<string>('');
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generationStatus, setGenerationStatus] = useState<{
    mode: string;
    model: string;
    isFallback: boolean;
    message: string;
  } | null>(null);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState<number>(1);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishedPreview, setPublishedPreview] = useState<PublishedPreviewState | null>(null);
  const [copiedShareUrl, setCopiedShareUrl] = useState<boolean>(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const generateAbortRef = useRef<AbortController | null>(null);

  const staticIssues = useMemo(() => validateSandboxFiles(files), [files]);

  const activeFile = files.find((f) => f.path === activeFilePath) || files[0];

  const srcDoc = useMemo(
    () => compileSandboxedSrcDoc(files, { includeConsoleBridge: true }),
    [files]
  );

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      if (!event.data || event.data.__forgeSandbox !== true) return;
      const entry: ConsoleEntry = {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        level: event.data.level === 'error' ? 'error' : event.data.level === 'warn' ? 'warn' : 'log',
        message: String(event.data.message || ''),
        time: new Date().toLocaleTimeString(),
      };
      setConsoleLogs((prev) => [...prev.slice(-24), entry]);
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  useEffect(() => {
    return () => {
      generateAbortRef.current?.abort();
    };
  }, []);

  const handleGenerate = async (promptText?: string, useLocalPreset = false) => {
    const query = (promptText ?? prompt).trim();
    if (!query) return;

    if (useLocalPreset) {
      const nextFiles = buildPresetFiles(query);
      const nextVersion: AppVersion = {
        id: `ver-${Date.now()}`,
        label: `v${versions.length + 1} · ${query.slice(0, 24)}`,
        prompt: query,
        createdAt: new Date().toISOString(),
        files: nextFiles,
      };
      setFiles(nextFiles);
      setVersions((prev) => [nextVersion, ...prev]);
      setPreviewNonce((n) => n + 1);
      setGenerationError(null);
      setGenerationStatus({
        mode: 'local-preset',
        model: 'built-in-template',
        isFallback: true,
        message: 'Loaded built-in demo preset template.',
      });
      setPublishError(null);
      return;
    }

    if (isGenerating) {
      generateAbortRef.current?.abort();
      setIsGenerating(false);
      return;
    }

    generateAbortRef.current?.abort();
    const controller = new AbortController();
    generateAbortRef.current = controller;

    setIsGenerating(true);
    setGenerationError(null);
    setPublishError(null);

    try {
      const res = await fetch('/api/generate-app', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: query,
          workspaceId,
          currentFiles: files,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        notice?: string;
        summary?: string;
        mode?: string;
        model?: string;
        isFallback?: boolean;
        files?: AppFile[];
      };

      if (!res.ok || !Array.isArray(data.files) || data.files.length === 0) {
        setGenerationError(data.message || data.error || `Generation failed (HTTP ${res.status}).`);
        return;
      }

      const nextVersion: AppVersion = {
        id: `ver-${Date.now()}`,
        label: `v${versions.length + 1} · ${query.slice(0, 24)}`,
        prompt: query,
        createdAt: new Date().toISOString(),
        files: data.files,
      };

      setFiles(data.files);
      setVersions((prev) => [nextVersion, ...prev]);
      setPreviewNonce((n) => n + 1);
      setPrompt('');
      setGenerationStatus({
        mode: data.mode || 'unknown',
        model: data.model || 'unknown',
        isFallback: Boolean(data.isFallback),
        message:
          data.notice ||
          data.summary ||
          `Generated via ${data.model || 'live LLM'}.`,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setGenerationError(err instanceof Error ? err.message : 'Network error calling /api/generate-app.');
    } finally {
      if (generateAbortRef.current === controller) {
        generateAbortRef.current = null;
      }
      setIsGenerating(false);
    }
  };

  const handleRollback = (version: AppVersion) => {
    setFiles(version.files);
    setPreviewNonce((n) => n + 1);
  };

  const handleUpdateFileContent = (newContent: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFile.path ? { ...f, content: newContent } : f))
    );
  };

  const handlePublishPreview = async () => {
    if (isPublishing) return;
    setIsPublishing(true);
    setPublishError(null);
    setCopiedShareUrl(false);

    try {
      const titleMatch = files
        .find((f) => f.path === 'index.html')
        ?.content.match(/<title>([^<]{1,80})<\/title>/i);
      const title = titleMatch?.[1]?.trim() || versions[0]?.label || 'ForgeBench Sandbox Preview';

      const res = await fetch('/api/previews', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          title,
          workspaceId,
          files,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPublishError(data.error || 'Failed to publish preview snapshot.');
        return;
      }
      setPublishedPreview({
        id: data.id,
        title: data.title,
        path: data.path,
        shareUrl: data.shareUrl,
        createdAt: data.createdAt,
      });
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Network error publishing preview.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleExportZip = async () => {
    const zip = new JSZip();
    for (const file of files) {
      zip.file(file.path, file.content);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'forgebench-sandbox-project.zip';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify({ files, versions }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'forgebench-sandbox-project.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const runtimeErrors = consoleLogs.filter((l) => l.level === 'error');

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:pb-0">
      {/* Top Sandbox Guardrail & Export Bar */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleGenerate('Build a live Markdown Scratchpad editor', true)}
            className="min-h-[44px] sm:min-h-[34px] rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Template: Markdown Pad
          </button>
          <button
            type="button"
            onClick={() => handleGenerate('Build an Open-Weight Endpoint Latency Monitor', true)}
            className="min-h-[44px] sm:min-h-[34px] rounded border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Template: Latency Probe
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Version History Rollback */}
          <div className="flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-slate-500" />
            <label htmlFor="sandbox-version-select" className="sr-only">
              Rollback to version
            </label>
            <select
              id="sandbox-version-select"
              onChange={(e) => {
                const found = versions.find((v) => v.id === e.target.value);
                if (found) handleRollback(found);
              }}
              className="min-h-[44px] sm:min-h-[34px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setPreviewNonce((n) => n + 1)}
            className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Play className="w-3.5 h-3.5 text-emerald-500" />
            <span>Re-run Preview</span>
          </button>

          <button
            type="button"
            onClick={handlePublishPreview}
            disabled={isPublishing || staticIssues.length > 0}
            className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-medium whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{isPublishing ? 'Publishing...' : 'Publish Preview Link'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportZip}
            className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-xs font-medium whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .zip</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {/* Generation Mode / Fallback / Error Banners */}
      {generationError && (
        <div
          role="alert"
          className="mx-3 sm:mx-4 mt-3 rounded-md border border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 px-4 py-2 text-xs text-rose-700 dark:text-rose-200"
        >
          {generationError}
        </div>
      )}

      {generationStatus && (
        <div
          data-testid="generation-mode-banner"
          className={`mx-3 sm:mx-4 mt-3 rounded-md border px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
            generationStatus.isFallback
              ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
              : 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
          }`}
        >
          <span className="font-medium">
            {generationStatus.isFallback && !generationStatus.message.startsWith('Demo Preset Fallback')
              ? `Demo Preset Fallback: ${generationStatus.message}`
              : !generationStatus.isFallback
              ? `Live LLM (${generationStatus.model}): ${generationStatus.message}`
              : generationStatus.message}
          </span>
          <span className="font-mono text-[11px] opacity-80">{generationStatus.mode}</span>
        </div>
      )}

      {/* Shareable Preview Link Banner */}
      {publishError && (
        <div
          role="alert"
          className="mx-3 sm:mx-4 mt-3 rounded-md border border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 px-4 py-2 text-xs text-rose-700 dark:text-rose-200"
        >
          {publishError}
        </div>
      )}

      {publishedPreview && (
        <div
          data-testid="published-preview-banner"
          className="mx-3 sm:mx-4 mt-3 rounded-md border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-emerald-700 dark:text-emerald-300">
              Isolated Preview Published ({publishedPreview.id})
            </div>
            <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
              {publishedPreview.shareUrl}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(publishedPreview.shareUrl);
                setCopiedShareUrl(true);
                setTimeout(() => setCopiedShareUrl(false), 1800);
              }}
              className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-white dark:bg-slate-900 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"
            >
              {copiedShareUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedShareUrl ? 'Copied Link' : 'Copy Share URL'}</span>
            </button>
            <a
              href={publishedPreview.path}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1 text-xs font-medium whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Preview</span>
            </a>
          </div>
        </div>
      )}

      {/* Automatic Syntax / Runtime Guardrail Banner */}
      {(staticIssues.length > 0 || runtimeErrors.length > 0) && (
        <div
          role="alert"
          className="mx-3 sm:mx-4 mt-3 rounded-md border border-rose-500/50 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>
              Guardrail detected {staticIssues.length + runtimeErrors.length} issue(s):{' '}
              {staticIssues[0]?.message || runtimeErrors[runtimeErrors.length - 1]?.message}
            </span>
          </div>
          {versions.length > 1 && (
            <button
              type="button"
              onClick={() => handleRollback(versions[1])}
              className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1 rounded bg-rose-600 text-white px-2.5 py-1 font-medium whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Rollback</span>
            </button>
          )}
        </div>
      )}

      {/* Split-Pane Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 p-3 sm:p-4">
        {/* Left Pane: Prompt + File Tree + Code Editor */}
        <section className="lg:col-span-6 min-w-0 flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-h-[420px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleGenerate();
            }}
            className="p-3 border-b border-slate-200 dark:border-slate-800 flex gap-2 min-w-0"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe an app update (e.g., Build a latency monitor)..."
              aria-label="App Builder generation prompt"
              className="flex-1 min-w-0 min-h-[44px] sm:min-h-[36px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={!prompt.trim() && !isGenerating}
              className={`min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-md disabled:opacity-50 text-white px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                isGenerating ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{isGenerating ? 'Cancel' : 'Generate'}</span>
            </button>
          </form>

          <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
            {/* File Tree */}
            <div className="sm:w-44 border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2 flex sm:flex-col gap-1 overflow-x-auto">
              {files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setActiveFilePath(f.path)}
                  className={`min-h-[44px] sm:min-h-[34px] flex items-center gap-2 rounded px-2.5 py-1.5 text-xs font-mono text-left whitespace-nowrap ${
                    f.path === activeFile.path
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{f.path}</span>
                </button>
              ))}
            </div>

            {/* Code Editor */}
            <div className="flex-1 min-h-0 flex flex-col">
              <textarea
                aria-label={`Code editor for ${activeFile.path}`}
                value={activeFile.content}
                onChange={(e) => handleUpdateFileContent(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full bg-slate-950 text-slate-100 p-3 font-mono text-xs leading-relaxed focus:outline-none resize-none"
              />
            </div>
          </div>
        </section>

        {/* Right Pane: Live Preview Iframe + Console Output */}
        <section className="lg:col-span-6 min-w-0 flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-h-[420px]">
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold">Sandboxed Live Preview</span>
            <span className="font-mono text-[11px] text-slate-500">sandbox=&quot;allow-scripts&quot;</span>
          </div>

          <iframe
            ref={iframeRef}
            key={previewNonce}
            title="App Builder Live Preview"
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className="flex-1 w-full bg-slate-950 min-h-[260px]"
          />

          <div className="h-36 border-t border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 flex flex-col">
            <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                <span>Console Output ({consoleLogs.length})</span>
              </span>
              <button
                type="button"
                onClick={() => setConsoleLogs([])}
                className="min-h-[44px] min-w-[44px] sm:min-h-[28px] sm:min-w-0 inline-flex items-center justify-center hover:text-white px-2 py-1"
              >
                Clear
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1 font-mono text-xs">
              {consoleLogs.length === 0 ? (
                <div className="text-slate-500">Console ready. Output from preview appears here.</div>
              ) : (
                consoleLogs.map((log) => (
                  <div
                    key={log.id}
                    className={
                      log.level === 'error'
                        ? 'text-rose-400'
                        : log.level === 'warn'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }
                  >
                    [{log.time}] {log.message}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
