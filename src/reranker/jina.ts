import { config } from '../config.js';
import { logger, requestContext } from '../observability/index.js';
import type { SearchResult } from '../retrieval/vector.js';

interface JinaRerankResponse {
  results: {
    index: number;
    relevance_score: number;
    document: { text: string };
  }[];
}

export async function rerank(
  query: string,
  candidates: SearchResult[],
  topN: number = 5
): Promise<SearchResult[]> {
  const requestId = requestContext.getId();

  if (candidates.length === 0) return [];

  logger.info({
    requestId,
    candidates: candidates.length,
    topN,
  }, 'Running Jina reranker');

  const response = await fetch(`${config.jina.baseUrl}/rerank`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${config.jina.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'jina-reranker-v2-base-multilingual',
      query,
      documents: candidates.map(c => c.text),
      top_n: topN,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    // Reranker failure is non-fatal — fall back to RRF order
    logger.warn({ requestId, err }, 'Reranker failed, falling back to RRF order');
    return candidates.slice(0, topN);
  }

  const data = await response.json() as JinaRerankResponse;

  const reranked = data.results.map(r => ({
    ...candidates[r.index],
    score: r.relevance_score,
  }));

  logger.info({ requestId, reranked: reranked.length }, 'Reranking complete');

  return reranked;
}