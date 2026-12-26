import { NextRequest, NextResponse } from 'next/server';

const ARCHIVE_FILENAME = 'FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md';
const SIDECAR_FILENAME = 'FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md.sha256';
const FETCH_TIMEOUT_MS = 8_000;

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function GET(req: NextRequest) {
  const format = req.nextUrl.searchParams.get('format');
  const wantSidecar = format === 'sha256';
  const targetName = wantSidecar ? SIDECAR_FILENAME : ARCHIVE_FILENAME;
  const assetUrl = new URL(`/${targetName}`, req.nextUrl.origin);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const assetRes = await fetch(assetUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: wantSidecar ? 'text/plain' : 'text/markdown, text/plain' },
    });

    if (assetRes.status === 404) {
      return NextResponse.json({ error: 'Archive file not found.' }, { status: 404 });
    }
    if (!assetRes.ok) {
      return NextResponse.redirect(assetUrl, 307);
    }

    const buffer = await assetRes.arrayBuffer();
    const digest = await sha256Hex(buffer);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': wantSidecar
          ? 'text/plain; charset=utf-8'
          : 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${targetName}"`,
        'X-Content-SHA256': digest,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.redirect(assetUrl, 307);
  } finally {
    clearTimeout(timeout);
  }
}
