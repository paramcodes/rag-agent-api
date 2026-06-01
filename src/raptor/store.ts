import { db } from '../storage/db.js';
import { logger, requestContext } from '../observability/index.js';
import type { TreeNode } from './client.js';

export async function storeTree(nodes: TreeNode[]): Promise<void> {
  const requestId = requestContext.getId();

  logger.info({ requestId, nodes: nodes.length }, 'Storing RAPTOR tree to pgvector');

  // Store in batches of 50 to avoid overwhelming the DB
  const BATCH_SIZE = 50;

  for (let i = 0; i < nodes.length; i += BATCH_SIZE) {
    const batch = nodes.slice(i, i + BATCH_SIZE);

    // Prisma doesn't support vector type natively
    // so we use raw SQL for the insert
    for (const node of batch) {
      await db.$executeRaw`
        INSERT INTO nodes (id, text, embedding, level, "clusterId", "sourceType", "sourceName", metadata)
        VALUES (
          ${node.id}::uuid,
          ${node.text},
          ${`[${node.embedding.join(',')}]`}::vector(1024),
          ${node.level},
          ${node.clusterId},
          ${node.sourceType},
          ${node.sourceName},
          ${JSON.stringify(node.metadata)}::jsonb
        )
        ON CONFLICT (id) DO NOTHING
      `;
    }

    logger.info({ requestId, stored: Math.min(i + BATCH_SIZE, nodes.length) }, 'Batch stored');
  }

  logger.info({ requestId, total: nodes.length }, 'Tree storage complete');
}

export async function getSourceNodes(sourceName: string): Promise<{ id: string; level: number }[]> {
  return db.node.findMany({
    where: { sourceName },
    select: { id: true, level: true },
  });
}

export async function deleteSource(sourceName: string): Promise<void> {
  await db.node.deleteMany({ where: { sourceName } });
}