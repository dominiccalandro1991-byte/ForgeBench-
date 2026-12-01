import { NextRequest, NextResponse } from 'next/server';
import { getSandboxPreview } from '@/lib/db';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const preview = await getSandboxPreview(id);
  if (!preview) {
    return NextResponse.json({ error: 'Preview snapshot not found.' }, { status: 404 });
  }
  return NextResponse.json(preview);
}
