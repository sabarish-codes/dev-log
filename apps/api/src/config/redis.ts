import { createClient } from 'redis';
import { env } from './env.js';
import { logger } from './logger.js';

const useTls = env.REDIS_URL.startsWith('rediss://');

export const redis = createClient({
  url: env.REDIS_URL,
  socket: useTls
    ? { tls: true, connectTimeout: 5000 }
    : { connectTimeout: 5000 },
});

redis.on('error', (error) => {
  logger.error({ err: error }, 'Redis client error');
});

redis.on('connect', () => {
  logger.info('Redis connecting...');
});

redis.on('ready', () => {
  logger.info('Redis ready');
});

redis.on('reconnecting', () => {
  logger.warn('Redis reconnecting');
});

redis.on('end', () => {
  logger.info('Redis connection closed');
});
