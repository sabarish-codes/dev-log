import { asc, eq } from 'drizzle-orm';
import { db } from '../config/drizzle.js';
import { projects } from '../db/schema.js';
import { buildCacheKey, getCachedJson, setCachedJson } from '../utils/cache.js';

export async function getUserProjects(userId: number) {
  const cacheKey = await buildCacheKey(userId, 'projects');
  const cached = await getCachedJson<
    { id: number; name: string; createdAt: Date }[]
  >(cacheKey, 'projects');
  if (cached) return cached;

  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      createdAt: projects.createdAt,
    })
    .from(projects)
    .where(eq(projects.userId, userId))
    .orderBy(asc(projects.name));

  await setCachedJson(cacheKey, rows);
  return rows;
}
