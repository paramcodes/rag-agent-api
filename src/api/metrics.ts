import type { FastifyInstance } from 'fastify';
import { registry } from '../observability/index.js';

export async function metricsRoutes(app: FastifyInstance) {
  app.get('/metrics', async (_request, reply) => {
    return reply
      .header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(registry.export());
  });
}