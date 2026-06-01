import { config } from '../config.js';
import { logger, requestContext } from '../observability/index.js';

export type JinaTask =
  | 'retrieval.passage'   // for embedding document chunks
  | 'retrieval.query'     // for embedding user queries
  | 'clustering'          // for RAPTOR clustering step

interface JinaEmbeddingResponse {
  data: { index: number; embedding: number[] }[];
  usage: { total_tokens: number };
}

// Embed a batch of texts
// task changes the LoRA adapter Jina uses internally
export async function embedTexts(
  texts: string[],
  task: JinaTask = 'retrieval.passage'
): Promise<number[][]> {
  const requestId = requestContext.getId();

  if (texts.length === 0) return [];

  // Jina has a max batch size of 128
  // If we have more, we split into batches
  const BATCH_SIZE = 128;
  const batches: string[][] = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    batches.push(texts.slice(i, i + BATCH_SIZE));
  }

  logger.info({
    requestId,
    task,
    totalTexts: texts.length,
    batches: batches.length,
  }, 'Starting Jina embeddings');

  const allEmbeddings: number[][] = [];

  for (const batch of batches) {
    const response = await fetch(`${config.jina.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.jina.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'jina-embeddings-v3',
        task,
        input: batch,
        dimensions: 1024,       // full dimensions for best quality
        normalized: true,       // unit vectors — needed for cosine similarity
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Jina API error: ${response.status} — ${err}`);
    }

    const data = await response.json() as JinaEmbeddingResponse;

    // Sort by index to preserve order (API doesn't guarantee order)
    const sorted = data.data
      .sort((a, b) => a.index - b.index)
      .map(d => d.embedding);

    allEmbeddings.push(...sorted);

    logger.info({
      requestId,
      batchSize: batch.length,
      tokensUsed: data.usage.total_tokens,
    }, 'Jina batch complete');
  }

  return allEmbeddings;
}

// Embed a single query (different task = different LoRA adapter)
export async function embedQuery(query: string): Promise<number[]> {
  const results = await embedTexts([query], 'retrieval.query');
  return results[0];
}