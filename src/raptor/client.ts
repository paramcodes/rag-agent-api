import { config } from '../config.js';
import { logger, requestContext } from '../observability/index.js';
import { embedTexts } from '../embeddings/jina.js';
import type { EmbeddedChunk } from '../embeddings/index.js';

export interface TreeNode {
  id: string;
  text: string;
  embedding: number[];
  level: number;
  clusterId: string | null;
  sourceType: string;
  sourceName: string;
  metadata: Record<string, unknown>;
}

interface RaptorResponse {
  source_name: string;
  total_nodes: number;
  levels: number;
  nodes: {
    id: string;
    text: string;
    embedding: number[];
    level: number;
    cluster_id: string | null;
    source_type: string;
    source_name: string;
    metadata: Record<string, unknown>;
  }[];
}

export async function buildRaptorTree(
  chunks: EmbeddedChunk[],
  sourceName: string
): Promise<TreeNode[]> {
  const requestId = requestContext.getId();

  logger.info({ requestId, sourceName, chunks: chunks.length }, 'Building RAPTOR tree');

  // Send to Python RAPTOR service
  const response = await fetch(`${config.raptor.url}/build-tree`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chunks: chunks.map(c => ({
        text: c.text,
        embedding: c.embedding,
        sourceType: c.sourceType,
        sourceName: c.sourceName,
        metadata: c.metadata,
      })),
      source_name: sourceName,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`RAPTOR service error: ${response.status} — ${err}`);
  }

  const data = await response.json() as RaptorResponse;

  logger.info({
    requestId,
    sourceName,
    totalNodes: data.total_nodes,
    levels: data.levels,
  }, 'RAPTOR tree built — re-embedding summaries with Jina');

  // Re-embed summary nodes (level > 0) with Jina properly
  // The Python service used mean pool — we want real Jina embeddings
  const summaryNodes = data.nodes.filter(n => n.level > 0);
  const leafNodes = data.nodes.filter(n => n.level === 0);

  let properlyEmbeddedSummaries: TreeNode[] = [];

  if (summaryNodes.length > 0) {
    const summaryTexts = summaryNodes.map(n => n.text);
    const summaryEmbeddings = await embedTexts(summaryTexts, 'retrieval.passage');

    properlyEmbeddedSummaries = summaryNodes.map((node, i) => ({
      id: node.id,
      text: node.text,
      embedding: summaryEmbeddings[i],   // ← proper Jina embedding
      level: node.level,
      clusterId: node.cluster_id,
      sourceType: node.source_type,
      sourceName: node.source_name,
      metadata: node.metadata,
    }));
  }

  // Leaf nodes already have Jina embeddings from late chunking
  const leafTreeNodes: TreeNode[] = leafNodes.map(node => ({
    id: node.id,
    text: node.text,
    embedding: node.embedding,
    level: node.level,
    clusterId: node.cluster_id,
    sourceType: node.source_type,
    sourceName: node.source_name,
    metadata: node.metadata,
  }));

  const allNodes = [...leafTreeNodes, ...properlyEmbeddedSummaries];

  logger.info({
    requestId,
    sourceName,
    totalNodes: allNodes.length,
    leafNodes: leafTreeNodes.length,
    summaryNodes: properlyEmbeddedSummaries.length,
  }, 'RAPTOR tree complete');

  return allNodes;
}