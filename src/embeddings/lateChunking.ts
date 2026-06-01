import { embedTexts } from './jina.js';
import { logger, requestContext } from '../observability/index.js';
import type { RawChunk } from '../types.js';

export interface EmbeddedChunk {
  text: string;
  embedding: number[];
  sourceType: string;
  sourceName: string;
  metadata: Record<string, unknown>;
}

// This is the core of late chunking
// Instead of embedding each chunk independently,
// we embed them all together with the 'clustering' task
// so each chunk's embedding carries cross-chunk context
export async function lateChunkEmbed(
  chunks: RawChunk[]
): Promise<EmbeddedChunk[]> {
  const requestId = requestContext.getId();

  if (chunks.length === 0) return [];

  logger.info({
    requestId,
    chunks: chunks.length,
    source: chunks[0].sourceName,
  }, 'Starting late chunking');

  // Group chunks by source document
  // Late chunking only makes sense within the same document
  const bySource = new Map<string, RawChunk[]>();

  for (const chunk of chunks) {
    const key = chunk.sourceName;
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key)!.push(chunk);
  }

  const allEmbedded: EmbeddedChunk[] = [];

  for (const [sourceName, sourceChunks] of bySource) {
    logger.info({
      requestId,
      sourceName,
      chunks: sourceChunks.length,
    }, 'Late chunking source');

    // Key insight: we pass ALL chunks from this document together
    // Jina processes them with cross-chunk attention
    // Each chunk embedding is influenced by its neighbors
    const texts = sourceChunks.map(c => c.text);
    const embeddings = await embedTexts(texts, 'retrieval.passage');

    const embedded: EmbeddedChunk[] = sourceChunks.map((chunk, i) => ({
      text: chunk.text,
      embedding: embeddings[i],
      sourceType: chunk.sourceType,
      sourceName: chunk.sourceName,
      metadata: chunk.metadata,
    }));

    allEmbedded.push(...embedded);
  }

  logger.info({
    requestId,
    totalEmbedded: allEmbedded.length,
  }, 'Late chunking complete');

  return allEmbedded;
}