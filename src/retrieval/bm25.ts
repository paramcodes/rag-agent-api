import { db } from '../storage/db.js';
import { logger, requestContext } from '../observability/index.js';
import type { SearchResult } from './vector.js';

export async function bm25Search(
  query: string,
  topK: number = 50
): Promise<SearchResult[]> {
  const requestId = requestContext.getId();

  logger.info({ requestId, query, topK }, 'Running BM25 search');

  // PostgreSQL full text search with ts_rank_cd
  // Only search leaf nodes (level 0) — summaries are synthetic, keywords are in leaves
  const results = await db.$queryRaw<{
    id: string;
    text: string;
    source_type: string;
    source_name: string;
    level: number;
    metadata: Record<string, unknown>;
    score: number;
  }[]>`
    SELECT
      id::text,
      text,
      "sourceType" as source_type,
      "sourceName" as source_name,
      level,
      metadata,
      ts_rank_cd(
        to_tsvector('english', text),
        plainto_tsquery('english', ${query})
      ) as score
    FROM nodes
    WHERE
      level = 0
      AND to_tsvector('english', text) @@ plainto_tsquery('english', ${query})
    ORDER BY score DESC
    LIMIT ${topK}
  `;

  logger.info({ requestId, results: results.length }, 'BM25 search complete');

  return results.map(r => ({
    id: r.id,
    text: r.text,
    sourceType: r.source_type,
    sourceName: r.source_name,
    level: r.level,
    metadata: r.metadata,
    score: r.score,
  }));
}