import { NextResponse } from 'next/server';
import { blockInProduction } from '@/src/lib/debugOnly';
import { getKeyInfo } from '@/src/lib/env';

export async function GET() {
  const blocked = blockInProduction();
  if (blocked) return blocked;

  const deepseekKey = process.env.DEEPSEEK_API_KEY;
  const newsApiKey = process.env.NEWS_API_KEY;
  
  return NextResponse.json({
    deepseek: getKeyInfo(deepseekKey),
    newsapi: getKeyInfo(newsApiKey)
  });
}
