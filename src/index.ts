import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { config } from './config.js';
import { logger, requestContext } from './observability/index.js';
import { ingestRoutes } from './api/ingest.js';
import { queryRoutes } from './api/query.js';
import { metricsRoutes } from './api/metrics.js';

const app = Fastify({ logger: false }); // we use pino directly

// register routes
await app.register(cors, { origin: '*' });
await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } }); // 50mb
await app.register(ingestRoutes);
await app.register(queryRoutes);
await app.register(metricsRoutes);

// Attach request_id to every request
app.addHook('onRequest', async (request, _reply) => {
  requestContext.run(() => {
    logger.info({
      requestId: requestContext.getId(),
      method: request.method,
      url: request.url,
    }, 'Request received');
  });
});

// Health check
app.get('/health', async () => {
  return { status: 'ok', service: 'atlas-api', timestamp: new Date().toISOString() };
});

// Start
try {
  await app.listen({ port: config.port, host: '0.0.0.0' });
  logger.info({ port: config.port }, 'Atlas API running');
} catch (err) {
  logger.error(err, 'Failed to start server');
  process.exit(1);
}