import { logger, requestContext } from '../observability/index.js';
import type { SearchResult } from '../retrieval/vector.js';

// k=60 is the standard constant from the original RRF paper
// it prevents top-ranked docs from dominating too much
const K = 60;

export function reciprocalRankFusion(
  ...resultLists: SearchResult[][]
): SearchResult[] {
  const requestId = requestContext.getId();

  logger.info({
    requestId,
    lists: resultLists.length,
    sizes: resultLists.map(l => l.length),
  }, 'Running RRF fusion');

  // Map from doc id → accumulated RRF score
  const scores = new Map<string, number>();

  // Map from doc id → the actual result object (for reconstruction)
  const docMap = new Map<string, SearchResult>();

  for (const resultList of resultLists) {
    for (let rank = 0; rank < resultList.length; rank++) {
      const doc = resultList[rank];

      // RRF formula: 1 / (k + rank + 1)
      // rank is 0-indexed so we add 1
      const rrfScore = 1 / (K + rank + 1);

      scores.set(doc.id, (scores.get(doc.id) ?? 0) + rrfScore);
      docMap.set(doc.id, doc);
    }
  }

  // Sort by accumulated RRF score descending
  const fused = Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id, score]) => ({
      ...docMap.get(id)!,
      score,   // replace original score with RRF score
    }));

  logger.info({ requestId, fused: fused.length }, 'RRF fusion complete');

  return fused;
}