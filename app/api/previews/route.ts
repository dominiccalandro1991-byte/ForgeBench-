import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { validateSandboxFiles } from '@/lib/agent-schema';
import { saveSandboxPreview } from '@/lib/db';
import { getAuthenticatedUserFromRequest, verifySameOriginRequest } from '@/lib/server-auth';

const sandboxFileSchema = z.object({
  path: z.enum(['index.html', 'styles.css', 'app.js', 'data.json']),
  language: z.enum(['html', 'css', 'javascript', 'json']),
  content: z.string().max(150_000),
});

const createPreviewSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  workspaceId: z.string().max(80).optional(),
  files: z.array(sandboxFileSchema).min(1).max(6),
});

export async function POST(req: NextRequest) {
  if (!verifySameOriginRequest(req)) {
    return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = createPreviewSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid preview files payload.' },
      { status: 400 }
    );
  }

  const issues = validateSandboxFiles(parsed.data.files);
  if (issues.length > 0) {
    return NextResponse.json(
      { error: `Sandbox validation failed: ${issues[0].message}`, issues },
      { status: 400 }
    );
  }

  const user = await getAuthenticatedUserFromRequest(req);
  const record = await saveSandboxPreview({
    title: parsed.data.title || 'ForgeBench Sandbox Preview',
    files: parsed.data.files,
    workspaceId: parsed.data.workspaceId,
    createdBy: user?.id ?? null,
  });

  const baseAppUrl = (process.env.APP_URL?.trim() || req.nextUrl.origin || 'http://localhost:3000').replace(
    /\/+$/,
    ''
  );
  const path = `/preview/${record.id}`;
  const shareUrl = `${baseAppUrl}${path}`;

  return NextResponse.json({
    id: record.id,
    title: record.title,
    path,
    shareUrl,
    createdAt: record.createdAt,
  });
}
