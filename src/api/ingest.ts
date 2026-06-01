import type { FastifyInstance } from 'fastify';
import { ingestPDF } from '../ingestion/pdf.js';
import { ingestURL } from '../ingestion/url.js';
import { ingestImage } from '../ingestion/image.js';
import { ingestCodeFile } from '../ingestion/code.js';
import { logger, requestContext } from '../observability/index.js';
import { lateChunkEmbed } from '../embeddings/index.js';
import { buildRaptorTree } from '../raptor/client.js';
import { storeTree } from '../raptor/store.js';
import { metrics } from '../observability/index.js';

export async function ingestRoutes(app: FastifyInstance) {

  // POST /ingest/pdf  — multipart file upload
  app.post('/ingest/pdf', async (request, reply) => {
    return requestContext.run(async () => {
      const requestId = requestContext.getId();
      try {
        const data = await request.file();
        if (!data) return reply.status(400).send({ error: 'No file uploaded' });

        const buffer = Buffer.from(await data.toBuffer());
        const result = await ingestPDF(buffer, data.filename);

        return reply.send({ requestId, ...result });
      } catch (err: any) {
        logger.error({ requestId, err: err.message }, 'PDF ingestion failed');
        return reply.status(500).send({ error: err.message });
      }
    });
  });

  // POST /ingest/url  — JSON body { url }
  app.post('/ingest/url', async (request, reply) => {
    return requestContext.run(async () => {
      const requestId = requestContext.getId();
      try {
        const { url } = request.body as { url: string };
        if (!url) return reply.status(400).send({ error: 'url is required' });

        const result = await ingestURL(url);
        return reply.send({ requestId, ...result });
      } catch (err: any) {
        logger.error({ requestId, err: err.message }, 'URL ingestion failed');
        return reply.status(500).send({ error: err.message });
      }
    });
  });

  // POST /ingest/image — multipart file upload
  app.post('/ingest/image', async (request, reply) => {
    return requestContext.run(async () => {
      const requestId = requestContext.getId();
      try {
        const data = await request.file();
        if (!data) return reply.status(400).send({ error: 'No file uploaded' });

        const buffer = Buffer.from(await data.toBuffer());
        const result = await ingestImage(buffer, data.filename, data.mimetype);

        return reply.send({ requestId, ...result });
      } catch (err: any) {
        logger.error({ requestId, err: err.message }, 'Image ingestion failed');
        return reply.status(500).send({ error: err.message });
      }
    });
  });

  // POST /ingest/code — JSON body { content, filepath }
  app.post('/ingest/code', async (request, reply) => {
    return requestContext.run(async () => {
      const requestId = requestContext.getId();
      try {
        const { content, filepath } = request.body as { content: string; filepath: string };
        if (!content || !filepath) {
          return reply.status(400).send({ error: 'content and filepath are required' });
        }

        const result = await ingestCodeFile(content, filepath);
        return reply.send({ requestId, ...result });
      } catch (err: any) {
        logger.error({ requestId, err: err.message }, 'Code ingestion failed');
        return reply.status(500).send({ error: err.message });
      }
    });
  });
  // Temporary test route — delete after confirming embeddings work
  app.post('/test/embed', async (request, reply) => {
    return requestContext.run(async () => {
      const { texts } = request.body as { texts: string[] };
      const { embedTexts } = await import('../embeddings/jina.js');
      const embeddings = await embedTexts(texts, 'retrieval.passage');
      return reply.send({
        count: embeddings.length,
        dimensions: embeddings[0].length,
        sample: embeddings[0].slice(0, 5), // first 5 numbers
      });
    });
  });

  // POST /ingest/full — complete pipeline: file → chunks → embed → RAPTOR → store
  app.post('/ingest/full', async (request, reply) => {
    return requestContext.run(async () => {
      const requestId = requestContext.getId();

      try {
        const data = await request.file();
        if (!data) return reply.status(400).send({ error: 'No file uploaded' });

        const stopTimer = metrics.ingestDuration.startTimer({ type: 'full' });
        metrics.ingestTotal.inc({ type: 'full', status: 'started' });

        const buffer = Buffer.from(await data.toBuffer());
        const filename = data.filename;
        const mimetype = data.mimetype;

        logger.info({ requestId, filename, mimetype }, 'Full pipeline started');

        // Step 1: Ingest → RawChunks
        let ingestResult;
        if (mimetype === 'application/pdf') {
          ingestResult = await ingestPDF(buffer, filename);
        } else if (mimetype.startsWith('image/')) {
          ingestResult = await ingestImage(buffer, filename, mimetype);
        } else {
          return reply.status(400).send({ error: 'Unsupported file type' });
        }

        // Step 2: Late Chunking → EmbeddedChunks
        const embeddedChunks = await lateChunkEmbed(ingestResult.chunks);

        // Step 3: RAPTOR → Tree nodes
        const treeNodes = await buildRaptorTree(embeddedChunks, filename);

        // Step 4: Store in pgvector
        await storeTree(treeNodes);

        stopTimer();
        metrics.ingestTotal.inc({ type: 'full', status: 'success' });
        metrics.treeNodes.inc({ source: filename }, treeNodes.length);

        return reply.send({
          requestId,
          sourceName: filename,
          rawChunks: ingestResult.totalChunks,
          treeNodes: treeNodes.length,
          levels: Math.max(...treeNodes.map(n => n.level)) + 1,
          status: 'indexed',
        });

      } catch (err: any) {
        logger.error({ requestId, err: err.message }, 'Full pipeline failed');
        return reply.status(500).send({ error: err.message });
      }
    });
  });
}
