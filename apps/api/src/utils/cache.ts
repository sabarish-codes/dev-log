import { env } from '../config/env.js';
import { cacheHitsTotal, cacheMissesTotal } from '../config/metrics.js';
import { redis } from '../config/redis.js';

export const CACHE_TTL_SECONDS = env.CACHE_TTL_SECONDS;
const REDIS_TIMEOUT_MS = env.REDIS_OP_TIMEOUT_MS;

export type CacheResource = 'logs' | 'stats' | 'projects' | 'tags';

function withTimeout<T>(
  promise: Promise<T>,
  ms = REDIS_TIMEOUT_MS,
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Redis cache timeout')), ms),
    ),
  ]);
}

export function normalizeCacheParams(params: Record<string, unknown>): string {
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => {
      if (Array.isArray(v)) {
        const sorted = v
          .map((item) => String(item).trim().toLowerCase())
          .filter(Boolean)
          .sort();
        return [k, sorted.join(',')] as const;
      }
      return [k, String(v).trim()] as const;
    })
    .filter(([, v]) => v !== '')
    .sort(([a], [b]) => a.localeCompare(b));

  return new URLSearchParams(entries as [string, string][]).toString();
}

export async function getUserCacheVersion(userId: number): Promise<string> {
  if (!env.CACHE_ENABLED || !redis.isReady) return '0';
  try {
    const val = await withTimeout(redis.get(`cache:v:${userId}`));
    return val ?? '0';
  } catch {
    return '0';
  }
}

export async function bumpUserCacheVersion(userId: number): Promise<void> {
  if (!env.CACHE_ENABLED || !redis.isReady) return;
  try {
    await withTimeout(redis.incr(`cache:v:${userId}`));
  } catch {
    // Fallback silently if Redis is down/slow
  }
}

export async function buildCacheKey(
  userId: number,
  resource: CacheResource,
  params: Record<string, unknown> = {},
): Promise<string> {
  const version = await getUserCacheVersion(userId);
  const normalized = normalizeCacheParams(params);
  return `cache:u:${userId}:v:${version}:${resource}:${normalized}`;
}

export async function getCachedJson<T>(
  key: string,
  resource: CacheResource,
): Promise<T | null> {
  if (!env.CACHE_ENABLED || !redis.isReady) return null;
  try {
    const raw = await withTimeout(redis.get(key));
    if (!raw) {
      cacheMissesTotal.inc({ resource });
      return null;
    }
    cacheHitsTotal.inc({ resource });
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function setCachedJson(
  key: string,
  value: unknown,
): Promise<void> {
  if (!env.CACHE_ENABLED || !redis.isReady) return;
  try {
    await withTimeout(
      redis.set(key, JSON.stringify(value), { EX: CACHE_TTL_SECONDS }),
    );
  } catch {
    // Fallback silently if Redis is down/slow
  }
}
