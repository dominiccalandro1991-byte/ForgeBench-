import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { getSandboxPreview } from '@/lib/db';
import { compileSandboxedSrcDoc } from '@/lib/sandbox';

export const dynamic = 'force-dynamic';

export default async function SharedPreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const preview = await getSandboxPreview(id);

  if (!preview) {
    return (
      <main className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-lg border border-slate-800 bg-slate-900 p-6 space-y-4 text-center">
          <h1 className="text-lg font-semibold">Sandbox Preview Not Found</h1>
          <p className="text-xs text-slate-400">
            This preview snapshot may have expired or does not exist. Publish a fresh preview from
            ForgeBench App Builder.
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-xs font-medium min-h-[44px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Return to ForgeBench</span>
          </Link>
        </div>
      </main>
    );
  }

  const srcDoc = compileSandboxedSrcDoc(preview.files, { includeConsoleBridge: false });

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <header className="shrink-0 border-b border-slate-800 bg-slate-900 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap min-h-[44px] sm:min-h-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>ForgeBench</span>
          </Link>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold truncate">{preview.title}</h1>
            <div className="text-[11px] font-mono text-slate-400 truncate">
              Snapshot {preview.id} · {new Date(preview.createdAt).toLocaleString()}
            </div>
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-400">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>Isolated sandbox=&quot;allow-scripts&quot;</span>
        </div>
      </header>

      <main className="flex-1 min-h-0 bg-slate-950">
        <iframe
          title={`Published Preview: ${preview.title}`}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          className="w-full h-full border-0 bg-slate-950"
        />
      </main>
    </div>
  );
}
