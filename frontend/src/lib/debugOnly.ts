import { NextResponse } from 'next/server';

/**
 * The /api/debug routes spend the server's DeepSeek and NewsAPI keys, or describe
 * them, for any caller. They are for local development: 404 when deployed.
 */
export function blockInProduction(): NextResponse | null {
  if (process.env.NODE_ENV !== 'production') return null;
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
