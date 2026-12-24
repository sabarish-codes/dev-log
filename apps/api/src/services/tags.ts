import { asc, eq } from 'drizzle-orm';
import { db } from '../config/drizzle.js';
import { tags } from '../db/schema.js';
import { buildCacheKey, getCachedJson, setCachedJson } from '../utils/cache.js';

export async function getUserTags(userId: number) {
  const cacheKey = await buildCacheKey(userId, 'tags');
  const cached = await getCachedJson<
    { id: number; name: string; createdAt: Date }[]
  >(cacheKey, 'tags');
  if (cached) return cached;

  const rows = await db
    .select({
      id: tags.id,
      name: tags.name,
      createdAt: tags.createdAt,
    })
    .from(tags)
    .where(eq(tags.userId, userId))
    .orderBy(asc(tags.name));

  await setCachedJson(cacheKey, rows);
  return rows;
}
