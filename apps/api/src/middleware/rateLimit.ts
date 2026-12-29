import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

if (env.DISABLE_RATE_LIMIT) {
  logger.warn(
    '⚠️  DISABLE_RATE_LIMIT=true — Rate limiting is DISABLED! Never use this in production.',
  );
}

export const rateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.NODE_ENV === 'development' ? 1000 : env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) =>
    env.DISABLE_RATE_LIMIT || req.path === '/health' || req.path === '/check',
});

export const authRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.NODE_ENV === 'development' ? 100 : env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.DISABLE_RATE_LIMIT,
});
