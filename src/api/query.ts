import type { FastifyInstance } from 'fastify';
import { embedQuery } from '../embeddings/index.js';
import { vectorSearch } from '../retrieval/vector.js';
import { bm25Search } from '../retrieval/bm25.js';
import { reciprocalRankFusion } from '../fusion/rrf.js';
import { rerank } from '../reranker/jina.js';
import { generateAnswer } from '../agent/answer.js';
import { logger, requestContext } from '../observability/index.js';
import { metrics } from '../observability/index.js';

export async function queryRoutes(app: FastifyInstance) {

  // POST /query
  app.post('/query', async (request, reply) => {
    return requestContext.run(async () => {
      const requestId = requestContext.getId();
      const start = Date.now();

      try {
        const { query } = request.body as { query: string };

        if (!query?.trim()) {
          return reply.status(400).send({ error: 'query is required' });
        }

        const stopTimer = metrics.queryDuration.startTimer({ route: 'query' });
        metrics.queryTotal.inc({ status: 'started' });

        logger.info({ requestId, query }, 'Query received');

        // Step 1: Embed the query
        const queryEmbedding = await embedQuery(query);

        // Step 2: Run both retrievals in parallel
        const [vectorResults, bm25Results] = await Promise.all([
          vectorSearch(queryEmbedding, 50),
          bm25Search(query, 50),
        ]);

        logger.info({
          requestId,
          vectorHits: vectorResults.length,
          bm25Hits: bm25Results.length,
        }, 'Retrieval complete');

        // Step 3: RRF fusion
        const fused = reciprocalRankFusion(vectorResults, bm25Results);

        // Take top 20 into reranker
        const top20 = fused.slice(0, 20);

        // Step 4: Rerank
        const reranked = await rerank(query, top20, 5);

        // Step 5: Generate answer
        const result = await generateAnswer(query, reranked);

        const latency = Date.now() - start;

        logger.info({ requestId, latency }, 'Query complete');

        const duration = stopTimer();
        metrics.queryTotal.inc({ status: 'success' });
        metrics.httpRequests.inc({ method: 'POST', route: '/query', status: '200' });
        
        return reply.send({
          requestId,
          query,
          latency_ms: latency,
          ...result,
        });

      } catch (err: any) {
        metrics.httpErrors.inc({ route: '/query' });
        metrics.queryTotal.inc({ status: 'error' });
        logger.error({ requestId, err: err.message }, 'Query failed');
        return reply.status(500).send({ error: err.message });
      }
    });
  });
}