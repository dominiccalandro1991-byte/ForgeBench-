import { NextResponse } from 'next/server';
import { getTelemetrySummary } from '@/lib/db';

export async function GET() {
  const summary = await getTelemetrySummary();
  return NextResponse.json(summary, {
    headers: {
      'Cache-Control': 'no-store, private',
      Vary: 'Cookie',
    },
  });
}
