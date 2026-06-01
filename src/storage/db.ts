import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { logger } from '../observability/index.js';

export const db = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL ?? 'postgresql://atlas:atlas@localhost:5432/atlas',
  }),
  log: [
    { level: 'error', emit: 'event' },
  ],
});

db.$on('error', (e) => {
  logger.error({ err: e.message }, 'Prisma error');
});