/**
 * NewsAPI connectivity check for /api/debug/news. The debate's own news fetch is in
 * backend/main.py.
 */

const NEWS_API_BASE = 'https://newsapi.org/v2';

/**
 * Test NewsAPI connectivity with minimal query
 */
export async function testNewsApiConnection(): Promise<{
  canReach: boolean;
  statusCode?: number;
  articleCount?: number;
  error?: string;
}> {
  const apiKey = process.env.NEWS_API_KEY;
  
  if (!apiKey || apiKey.length < 20) {
    return {
      canReach: false,
      error: 'NEWS_API_KEY not configured or invalid'
    };
  }
  
  try {
    const params = new URLSearchParams({
      q: 'AAPL',
      pageSize: '1',
      language: 'en',
      apiKey: apiKey
    });
    
    const response = await fetch(`${NEWS_API_BASE}/everything?${params.toString()}`, {
      headers: {
        'User-Agent': 'RocketShip/1.0'
      }
    });
    
    if (!response.ok) {
      return {
        canReach: false,
        statusCode: response.status,
        error: `HTTP ${response.status}`
      };
    }
    
    const data = await response.json();
    
    return {
      canReach: data.status === 'ok',
      statusCode: response.status,
      articleCount: data.totalResults || 0
    };
    
  } catch (error) {
    return {
      canReach: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}
