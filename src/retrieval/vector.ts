import { db } from '../storage/db.js';
import { logger, requestContext } from '../observability/index.js';

export interface SearchResult {
  id: string;
  text: string;
  sourceType: string;
  sourceName: string;
  level: number;
  metadata: Record<string, unknown>;
  score: number;
}

export async function vectorSearch(
  queryEmbedding: number[],
  topK: number = 50
): Promise<SearchResult[]> {
  const requestId = requestContext.getId();

  logger.info({ requestId, topK }, 'Running vector search');

  const vectorStr = `[${queryEmbedding.join(',')}]`;

  // cosine similarity search across ALL nodes (all levels)
  // this is the collapsed tree retrieval — leaf + summary nodes searched together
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
      1 - (embedding <=> ${vectorStr}::vector) as score
    FROM nodes
    WHERE embedding IS NOT NULL
    ORDER BY embedding <=> ${vectorStr}::vector
    LIMIT ${topK}
  `;

  logger.info({ requestId, results: results.length }, 'Vector search complete');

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