import { eq, sql } from 'drizzle-orm';
import { db } from '../config/drizzle.js';
import { logs } from '../db/schema.js';
import { buildCacheKey, getCachedJson, setCachedJson } from '../utils/cache.js';

export async function getUserStats(userId: number) {
  const cacheKey = await buildCacheKey(userId, 'stats');
  const cached = await getCachedJson<{
    totalLogs: number;
    totalTimespentMinutes: number;
  }>(cacheKey, 'stats');
  if (cached) return cached;

  const [result] = await db
    .select({
      totalLogs: sql<number>`count(${logs.id})::int`,
      totalTimespentMinutes: sql<number>`coalesce(sum(${logs.timespentMinutes}), 0)::int`,
    })
    .from(logs)
    .where(eq(logs.userId, userId));

  const stats = {
    totalLogs: result?.totalLogs ?? 0,
    totalTimespentMinutes: result?.totalTimespentMinutes ?? 0,
  };
  await setCachedJson(cacheKey, stats);
  return stats;
}
