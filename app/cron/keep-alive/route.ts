import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

// Vercel Cron calls this once a day (vercel.json). A free Supabase project is
// paused after about a week without requests, which takes the whole site down
// (school holidays, for example); one tiny read a day keeps it awake.
// Outside /api on purpose: proxy.ts keeps /api for signed-in teachers.
// When CRON_SECRET is set on Vercel, Vercel sends it and only that call is accepted.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const { error } = await createAdminClient().from('school_years').select('id').limit(1);
  return NextResponse.json(
    { ok: !error, at: new Date().toISOString() },
    { status: error ? 503 : 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
