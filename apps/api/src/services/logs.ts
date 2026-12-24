import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../config/drizzle.js';
import { logs, logsTags, projects, tags } from '../db/schema.js';
import { AppError } from '../errors/AppError.js';
import { z } from 'zod';
import {
  buildCacheKey,
  getCachedJson,
  setCachedJson,
  bumpUserCacheVersion,
} from '../utils/cache.js';

export interface CreateLogInput {
  title: string;
  type: 'bug' | 'error' | 'config' | 'discovery';
  errorMsg?: string | null;
  whatHappened?: string | null;
  fixTakeaway: string;
  link?: string | null;
  date: string; // YYYY-MM-DD
  timespentMinutes: number;
  project?: string | null;
  tags?: string[];
}

export async function createLog(userId: number, input: CreateLogInput) {
  const created = await db.transaction(async (tx) => {
    // 1. Find-or-create Project (case-insensitive)
    let projectId: number | null = null;
    let projectName: string | null = null;

    if (input.project && input.project.trim()) {
      const cleanProject = input.project.trim();
      const [existingProject] = await tx
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(
          and(
            eq(projects.userId, userId),
            sql`lower(${projects.name}) = lower(${cleanProject})`,
          ),
        )
        .limit(1);

      if (existingProject) {
        projectId = existingProject.id;
        projectName = existingProject.name;
      } else {
        const [newProject] = await tx
          .insert(projects)
          .values({ userId, name: cleanProject })
          .returning({ id: projects.id, name: projects.name });
        projectId = newProject.id;
        projectName = newProject.name;
      }
    }

    // 2. Insert Log
    const [newLog] = await tx
      .insert(logs)
      .values({
        userId,
        projectId,
        title: input.title.trim(),
        type: input.type,
        errorMsg: input.errorMsg?.trim() || null,
        whatHappened: input.whatHappened?.trim() || null,
        fixTakeaway: input.fixTakeaway.trim(),
        link: input.link?.trim() || null,
        date: input.date,
        timespentMinutes: input.timespentMinutes,
      })
      .returning();

    // 3. Find-or-create Tags & attach to junction table
    const resultTags: string[] = [];
    if (input.tags && input.tags.length > 0) {
      // Deduplicate tags case-insensitively
      const uniqueTagNames = normalizeTagNames(input.tags);

      for (const tagName of uniqueTagNames) {
        const [existingTag] = await tx
          .select({ id: tags.id, name: tags.name })
          .from(tags)
          .where(
            and(
              eq(tags.userId, userId),
              sql`lower(${tags.name}) = lower(${tagName})`,
            ),
          )
          .limit(1);

        let tagId: number;
        let finalTagName: string;

        if (existingTag) {
          tagId = existingTag.id;
          finalTagName = existingTag.name;
        } else {
          const [newTag] = await tx
            .insert(tags)
            .values({ userId, name: tagName })
            .returning({ id: tags.id, name: tags.name });
          tagId = newTag.id;
          finalTagName = newTag.name;
        }

        // Link in junction table
        await tx.insert(logsTags).values({
          logId: newLog.id,
          tagId,
          userId,
        });

        resultTags.push(finalTagName);
      }
    }

    return {
      ...newLog,
      project: projectName,
      tags: resultTags,
    };
  });

  await bumpUserCacheVersion(userId);
  return created;
}

const COUNT_CAP = 10_000;

const cursorSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  id: z.number().int().positive(),
  sort: z.enum(['newest', 'oldest']),
  dir: z.enum(['next', 'prev']),
});

export type LogCursor = z.infer<typeof cursorSchema>;

export function encodeCursor(cursor: LogCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): LogCursor {
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    const result = cursorSchema.safeParse(parsed);
    if (!result.success) {
      throw new AppError('Invalid cursor', 400);
    }
    return result.data;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('Invalid cursor', 400);
  }
}

export interface GetLogsParams {
  q?: string;
  type?: 'bug' | 'error' | 'config' | 'discovery';
  project?: string;
  tags?: string[];
  from?: string;
  to?: string;
  sort?: 'newest' | 'oldest';
  cursor?: string;
  page?: number;
  limit?: number;
}

export function buildTsQuery(q?: string): string | null {
  if (!q || !q.trim()) return null;

  const parts: string[] = [];
  const tokenRegex = /"([^"]*)"|(\S+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(q)) !== null) {
    if (match[1] !== undefined) {
      // Quoted phrase: extract alphanumeric tokens and join with <->
      const phraseWords = match[1].match(/[\p{L}\p{N}]+/gu);
      if (phraseWords && phraseWords.length > 0) {
        parts.push(`(${phraseWords.join(' <-> ')})`);
      }
    } else if (match[2] !== undefined) {
      // Unquoted word: split on punctuation/symbols and make each a prefix term
      const words = match[2].match(/[\p{L}\p{N}]+/gu);
      if (words) {
        for (const w of words) {
          parts.push(`${w}:*`);
        }
      }
    }
  }

  return parts.length > 0 ? parts.join(' & ') : null;
}

export function normalizeTagNames(rawTags: string[]): string[] {
  return Array.from(
    new Map(
      rawTags
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => [t.toLowerCase(), t]),
    ).values(),
  );
}

type GetLogsResponse = {
  data: {
    id: number;
    userId: number;
    projectId: number | null;
    project: string | null;
    title: string;
    type: string;
    errorMsg: string | null;
    whatHappened: string | null;
    fixTakeaway: string;
    link: string | null;
    date: string;
    timespentMinutes: number | null;
    createdAt: Date;
    updatedAt: Date;
    tags: string[];
  }[];
  meta: {
    total: number;
    totalCapped: boolean;
    page: number;
    limit: number;
    nextCursor: string | null;
    prevCursor: string | null;
  };
};

export async function getLogs(
  userId: number,
  params: GetLogsParams,
): Promise<GetLogsResponse> {
  const cacheKey = await buildCacheKey(userId, 'logs', {
    q: buildTsQuery(params.q) ?? undefined,
    type: params.type,
    project: params.project?.trim().toLowerCase(),
    tags: params.tags,
    from: params.from,
    to: params.to,
    sort: params.sort === 'oldest' ? 'oldest' : 'newest',
    cursor: params.cursor,
    page: params.cursor ? undefined : Math.max(1, params.page || 1),
    limit: Math.min(50, Math.max(1, params.limit || 10)),
  });
  const cached = await getCachedJson<Awaited<ReturnType<typeof getLogs>>>(
    cacheKey,
    'logs',
  );
  if (cached) return cached;

  const conditions = [eq(logs.userId, userId)];
  // 1. Search (q): full-text search via search_vec GIN index
  const tsQuery = buildTsQuery(params.q);
  if (tsQuery) {
    conditions.push(
      sql`"logs"."search_vec" @@ to_tsquery('simple', ${tsQuery})`,
    );
  }
  // 2. Filters
  if (params.type) {
    conditions.push(eq(logs.type, params.type));
  }
  if (params.project && params.project.trim()) {
    const cleanProject = params.project.trim();
    conditions.push(
      sql`exists (
        select 1 from ${projects}
        where ${projects.id} = ${logs.projectId}
          and lower(${projects.name}) = lower(${cleanProject})
      )`,
    );
  }
  if (params.tags && params.tags.length > 0) {
    const lowerTags = params.tags
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (lowerTags.length > 0) {
      conditions.push(
        sql`exists (
          select 1 from ${logsTags}
          inner join ${tags} on ${logsTags.tagId} = ${tags.id}
          where ${logsTags.logId} = ${logs.id}
            and lower(${tags.name}) in (${sql.join(
              lowerTags.map((t) => sql`${t}`),
              sql`, `,
            )})
        )`,
      );
    }
  }
  if (params.from) {
    conditions.push(gte(logs.date, params.from));
  }
  if (params.to) {
    conditions.push(lte(logs.date, params.to));
  }
  const sort: 'newest' | 'oldest' =
    params.sort === 'oldest' ? 'oldest' : 'newest';
  const isOldest = sort === 'oldest';
  const limit = Math.min(50, Math.max(1, params.limit || 10));
  const page = Math.max(1, params.page || 1);

  const countWhereClause = and(...conditions);

  let decodedCursor: LogCursor | null = null;
  if (params.cursor) {
    decodedCursor = decodeCursor(params.cursor);
    if (decodedCursor.sort !== sort) {
      throw new AppError('Cursor sort does not match query sort', 400);
    }
  }

  const isPrev = decodedCursor?.dir === 'prev';
  if (decodedCursor) {
    // Going forward on newest OR backward on oldest uses <; opposite uses >
    const useLessThan = (!isOldest && !isPrev) || (isOldest && isPrev);

    if (useLessThan) {
      conditions.push(
        sql`(${logs.date} <= ${decodedCursor.date} and (${logs.date} < ${decodedCursor.date} or (${logs.date} = ${decodedCursor.date} and ${logs.id} < ${decodedCursor.id})))`,
      );
    } else {
      conditions.push(
        sql`(${logs.date} >= ${decodedCursor.date} and (${logs.date} > ${decodedCursor.date} or (${logs.date} = ${decodedCursor.date} and ${logs.id} > ${decodedCursor.id})))`,
      );
    }
  }

  const listWhereClause = and(...conditions);

  // Reverse ORDER BY when fetching previous page, then reverse rows back
  const useAscOrder = (isOldest && !isPrev) || (!isOldest && isPrev);
  const orderBy = useAscOrder
    ? [asc(logs.date), asc(logs.id)]
    : [desc(logs.date), desc(logs.id)];

  const listQuery = db
    .select({
      id: logs.id,
      userId: logs.userId,
      projectId: logs.projectId,
      project: projects.name,
      title: logs.title,
      type: logs.type,
      errorMsg: logs.errorMsg,
      whatHappened: logs.whatHappened,
      fixTakeaway: logs.fixTakeaway,
      link: logs.link,
      date: logs.date,
      timespentMinutes: logs.timespentMinutes,
      createdAt: logs.createdAt,
      updatedAt: logs.updatedAt,
    })
    .from(logs)
    .leftJoin(projects, eq(logs.projectId, projects.id))
    .where(listWhereClause)
    .orderBy(...orderBy);

  const countSubquery = db
    .select({ one: sql<number>`1` })
    .from(logs)
    .where(countWhereClause)
    .limit(COUNT_CAP + 1)
    .as('capped_logs');

  const [[countResult], fetchedRows] = await Promise.all([
    db.select({ total: sql<number>`count(*)::int` }).from(countSubquery),
    decodedCursor
      ? listQuery.limit(limit + 1)
      : listQuery.limit(limit).offset((page - 1) * limit),
  ]);

  const rawTotal = countResult?.total ?? 0;
  const totalCapped = rawTotal > COUNT_CAP;
  const total = totalCapped ? COUNT_CAP : rawTotal;

  let rows = fetchedRows;
  let hasNext = false;
  let hasPrev = false;

  if (decodedCursor) {
    const hasMoreInDir = fetchedRows.length > limit;
    rows = hasMoreInDir ? fetchedRows.slice(0, limit) : fetchedRows;
    if (isPrev) {
      rows = [...rows].reverse();
      hasPrev = hasMoreInDir;
      hasNext = rows.length > 0;
    } else {
      hasNext = hasMoreInDir;
      hasPrev = rows.length > 0;
    }
  } else {
    hasNext = page * limit < rawTotal;
    hasPrev = page > 1 && rows.length > 0;
  }

  const nextCursor =
    hasNext && rows.length > 0
      ? encodeCursor({
          date: String(rows[rows.length - 1].date).slice(0, 10),
          id: rows[rows.length - 1].id,
          sort,
          dir: 'next',
        })
      : null;

  const prevCursor =
    hasPrev && rows.length > 0
      ? encodeCursor({
          date: String(rows[0].date).slice(0, 10),
          id: rows[0].id,
          sort,
          dir: 'prev',
        })
      : null;

  if (rows.length === 0) {
    const emptyResponse = {
      data: [],
      meta: { total, totalCapped, page, limit, nextCursor, prevCursor },
    };
    await setCachedJson(cacheKey, emptyResponse);
    return emptyResponse;
  }

  // 5. Batch-fetch tags for the page in 1 single query
  const logIds = rows.map((r) => r.id);
  const tagRows = await db
    .select({
      logId: logsTags.logId,
      tagName: tags.name,
    })
    .from(logsTags)
    .innerJoin(tags, eq(logsTags.tagId, tags.id))
    .where(inArray(logsTags.logId, logIds));

  const tagsByLogId = new Map<number, string[]>();
  for (const tr of tagRows) {
    const list = tagsByLogId.get(tr.logId) || [];
    list.push(tr.tagName);
    tagsByLogId.set(tr.logId, list);
  }

  const logsWithTags = rows.map((r) => ({
    ...r,
    tags: tagsByLogId.get(r.id) || [],
  }));

  const response = {
    data: logsWithTags,
    meta: { total, totalCapped, page, limit, nextCursor, prevCursor },
  };
  await setCachedJson(cacheKey, response);
  return response;
}

export async function getLogById(userId: number, logId: number) {
  const [log] = await db
    .select({
      id: logs.id,
      userId: logs.userId,
      projectId: logs.projectId,
      project: projects.name,
      title: logs.title,
      type: logs.type,
      errorMsg: logs.errorMsg,
      whatHappened: logs.whatHappened,
      fixTakeaway: logs.fixTakeaway,
      link: logs.link,
      date: logs.date,
      timespentMinutes: logs.timespentMinutes,
      createdAt: logs.createdAt,
      updatedAt: logs.updatedAt,
      tags: sql<string[]>`coalesce(
        json_agg(distinct ${tags.name}) filter (where ${tags.name} is not null),
        '[]'::json
      )`,
    })
    .from(logs)
    .leftJoin(projects, eq(logs.projectId, projects.id))
    .leftJoin(logsTags, eq(logs.id, logsTags.logId))
    .leftJoin(tags, eq(logsTags.tagId, tags.id))
    .where(and(eq(logs.id, logId), eq(logs.userId, userId)))
    .groupBy(logs.id, projects.name)
    .limit(1);
  if (!log) {
    throw new AppError('Log not found', 404);
  }
  return log;
}

export interface UpdateLogInput {
  title?: string;
  type?: 'bug' | 'error' | 'config' | 'discovery';
  errorMsg?: string | null;
  whatHappened?: string | null;
  fixTakeaway?: string;
  link?: string | null;
  date?: string;
  timespentMinutes?: number;
  project?: string | null;
  tags?: string[];
}
export async function updateLog(
  userId: number,
  logId: number,
  input: UpdateLogInput,
) {
  const updated = await db.transaction(async (tx) => {
    // 1. Check ownership
    const [existing] = await tx
      .select({ id: logs.id, projectId: logs.projectId })
      .from(logs)
      .where(and(eq(logs.id, logId), eq(logs.userId, userId)))
      .limit(1);
    if (!existing) {
      throw new AppError('Log not found', 404);
    }
    // 2. Handle Project update
    let projectId = existing.projectId;
    let projectName: string | null = null;
    if (input.project !== undefined) {
      if (input.project && input.project.trim()) {
        const cleanProject = input.project.trim();
        const [p] = await tx
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(
            and(
              eq(projects.userId, userId),
              sql`lower(${projects.name}) = lower(${cleanProject})`,
            ),
          )
          .limit(1);
        if (p) {
          projectId = p.id;
          projectName = p.name;
        } else {
          const [newP] = await tx
            .insert(projects)
            .values({ userId, name: cleanProject })
            .returning({ id: projects.id, name: projects.name });
          projectId = newP.id;
          projectName = newP.name;
        }
      } else {
        projectId = null;
        projectName = null;
      }
    } else if (projectId) {
      const [p] = await tx
        .select({ name: projects.name })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      projectName = p?.name ?? null;
    }
    // 3. Update Log fields
    const updateFields: Record<string, unknown> = {};
    if (input.title !== undefined) updateFields.title = input.title.trim();
    if (input.type !== undefined) updateFields.type = input.type;
    if (input.errorMsg !== undefined)
      updateFields.errorMsg = input.errorMsg?.trim() || null;
    if (input.whatHappened !== undefined)
      updateFields.whatHappened = input.whatHappened?.trim() || null;
    if (input.fixTakeaway !== undefined)
      updateFields.fixTakeaway = input.fixTakeaway.trim();
    if (input.link !== undefined)
      updateFields.link = input.link?.trim() || null;
    if (input.date !== undefined) updateFields.date = input.date;
    if (input.timespentMinutes !== undefined)
      updateFields.timespentMinutes = input.timespentMinutes;
    if (input.project !== undefined) updateFields.projectId = projectId;
    let updatedLog;
    if (Object.keys(updateFields).length > 0) {
      const [res] = await tx
        .update(logs)
        .set(updateFields)
        .where(and(eq(logs.id, logId), eq(logs.userId, userId)))
        .returning();
      updatedLog = res;
    } else {
      const [res] = await tx
        .select()
        .from(logs)
        .where(and(eq(logs.id, logId), eq(logs.userId, userId)))
        .limit(1);
      updatedLog = res;
    }
    // 4. Replace Tags in the same transaction
    let resultTags: string[] = [];
    if (input.tags !== undefined) {
      await tx
        .delete(logsTags)
        .where(and(eq(logsTags.logId, logId), eq(logsTags.userId, userId)));
      const uniqueTagNames = normalizeTagNames(input.tags);
      for (const tagName of uniqueTagNames) {
        const [existingTag] = await tx
          .select({ id: tags.id, name: tags.name })
          .from(tags)
          .where(
            and(
              eq(tags.userId, userId),
              sql`lower(${tags.name}) = lower(${tagName})`,
            ),
          )
          .limit(1);
        let tagId: number;
        let finalTagName: string;
        if (existingTag) {
          tagId = existingTag.id;
          finalTagName = existingTag.name;
        } else {
          const [newTag] = await tx
            .insert(tags)
            .values({ userId, name: tagName })
            .returning({ id: tags.id, name: tags.name });
          tagId = newTag.id;
          finalTagName = newTag.name;
        }
        await tx.insert(logsTags).values({ logId, tagId, userId });
        resultTags.push(finalTagName);
      }
    } else {
      const existingTags = await tx
        .select({ name: tags.name })
        .from(logsTags)
        .innerJoin(tags, eq(logsTags.tagId, tags.id))
        .where(eq(logsTags.logId, logId));
      resultTags = existingTags.map((t) => t.name);
    }
    return {
      ...updatedLog,
      project: projectName,
      tags: resultTags,
    };
  });
  await bumpUserCacheVersion(userId);
  return updated;
}

export async function deleteLog(userId: number, logId: number) {
  const [deleted] = await db
    .delete(logs)
    .where(and(eq(logs.id, logId), eq(logs.userId, userId)))
    .returning({ id: logs.id });
  if (!deleted) {
    throw new AppError('Log not found', 404);
  }
  await bumpUserCacheVersion(userId);
  return deleted;
}
