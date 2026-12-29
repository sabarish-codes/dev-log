import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  PORT: z.coerce.number().min(1).max(65535).default(3000),

  DATABASE_URL: z.string().min(1),

  REDIS_URL: z.string().min(1),

  LOG_LEVEL: z
    .enum(['info', 'debug', 'trace', 'warn', 'error', 'fatal'])
    .default('info'),

  CORS_ORIGIN: z.url(),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().positive().default(7),

  DISABLE_RATE_LIMIT: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  CACHE_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  REDIS_OP_TIMEOUT_MS: z.coerce.number().int().positive().default(150),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(900_000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(15),
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  console.error('API Env Validation failed');
  console.log(z.prettifyError(result.error));
  process.exit(1);
}

export type Env = z.infer<typeof envSchema>;
export const env: Env = result.data;

console.log('API Env Validation success');
