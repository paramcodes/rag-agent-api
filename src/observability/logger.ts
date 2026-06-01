import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: 'info',
  transport: config.nodeEnv === 'development'
    ? { target: 'pino-pretty', options: { colorize: true } }
    : undefined,
  base: { service: 'atlas-api' },
});