import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

const dataset = process.env.DATASET || '100k';
const dbUrl = process.env.BENCH_DB_URL;

if (!dbUrl || !dbUrl.includes('devlog_bench')) {
  throw new Error(`Refusing to run EXPLAIN on non-benchmark DB: ${dbUrl}`);
}

const pool = new Pool({ connectionString: dbUrl });

interface ExplainCase {
  name: string;
  reason: string;
  sql: string;
  params: unknown[];
}

async function main() {
  const userRes = await pool.query<{ id: number }>(
    `SELECT id FROM users WHERE email = 'bench-heavy@devlog.io' LIMIT 1`,
  );
  if (userRes.rows.length === 0) {
    throw new Error(
      'bench-heavy@devlog.io not found. Run pnpm bench:seed first.',
    );
  }
  const heavyUserId = userRes.rows[0].id;

  const cases: ExplainCase[] = [
    {
      name: '01-search',
      reason:
        'Full-text search using stored tsvector search_vec and GIN index (replaces ILIKE seq scan).',
      sql: `
        SELECT l.id, l.user_id, l.project_id, p.name AS project, l.title, l.type,
               l.error_msg, l.what_happened, l.fix_takeaway, l.link, l.date,
               l.timespent_minutes, l.created_at, l.updated_at
        FROM logs l
        LEFT JOIN projects p ON l.project_id = p.id
        WHERE l.user_id = $1
          AND l.search_vec @@ to_tsquery('simple', $2)
        ORDER BY l.date DESC, l.id DESC
        LIMIT 10 OFFSET 0
      `,
      params: [heavyUserId, 'docker:* & postgres:*'],
    },
    {
      name: '02-filter-sort',
      reason:
        'Without a composite (user_id, date DESC, id DESC) or GIN tag/project index, Postgres scans all user rows, evaluates correlated EXISTS subqueries, and sorts before LIMIT 10.',
      sql: `
        SELECT l.id, l.user_id, l.project_id, p.name AS project, l.title, l.type,
               l.error_msg, l.what_happened, l.fix_takeaway, l.link, l.date,
               l.timespent_minutes, l.created_at, l.updated_at
        FROM logs l
        LEFT JOIN projects p ON l.project_id = p.id
        WHERE l.user_id = $1
          AND l.type = 'error'
          AND EXISTS (
            SELECT 1 FROM projects pr
            WHERE pr.id = l.project_id AND lower(pr.name) = lower('dev-log')
          )
          AND EXISTS (
            SELECT 1 FROM logs_tags lt
            INNER JOIN tags t ON lt.tag_id = t.id
            WHERE lt.log_id = l.id AND lower(t.name) IN ('postgres')
          )
          AND l.date >= '2025-01-01'
          AND l.date <= '2026-12-01'
        ORDER BY l.date DESC, l.id DESC
        LIMIT 10 OFFSET 0
      `,
      params: [heavyUserId],
    },
    {
      name: '03-deep-page',
      reason:
        'Large OFFSET 4990 without a (user_id, date DESC, id DESC) index or keyset pagination forces Postgres to fetch, sort, and discard 4,990 rows per request.',
      sql: `
        SELECT l.id, l.user_id, l.project_id, p.name AS project, l.title, l.type,
               l.error_msg, l.what_happened, l.fix_takeaway, l.link, l.date,
               l.timespent_minutes, l.created_at, l.updated_at
        FROM logs l
        LEFT JOIN projects p ON l.project_id = p.id
            WHERE l.user_id = $1
          AND l.date <= '2025-06-01'
          AND (l.date < '2025-06-01' OR (l.date = '2025-06-01' AND l.id < 50000))
        ORDER BY l.date DESC, l.id DESC
        LIMIT 10
      `,
      params: [heavyUserId],
    },
    {
      name: '04-count',
      reason:
        'Exact COUNT(*) using search_vec GIN index instead of ILIKE seq scan.',
      sql: `
        SELECT count(*)::int AS total FROM (
          SELECT 1 FROM logs l
          WHERE l.user_id = $1
            AND l.search_vec @@ to_tsquery('simple', $2)
            AND l.type = 'error'
          LIMIT 10001
          ) AS capped_logs
      `,
      params: [heavyUserId, 'postgres:*'],
    },
    {
      name: '05-exact-phrase',
      reason:
        'Exact phrase query ("docker container") uses search_vec GIN index with <-> proximity operator.',
      sql: `
        SELECT l.id, l.user_id, l.project_id, p.name AS project, l.title, l.type,
               l.error_msg, l.what_happened, l.fix_takeaway, l.link, l.date,
               l.timespent_minutes, l.created_at, l.updated_at
        FROM logs l
        LEFT JOIN projects p ON l.project_id = p.id
        WHERE l.user_id = $1
          AND l.search_vec @@ to_tsquery('simple', $2)
        ORDER BY l.date DESC, l.id DESC
        LIMIT 10
      `,
      params: [heavyUserId, '(docker <-> container)'],
    },
  ];

  const outDir = path.resolve(
    process.env.EXPLAIN_OUT_DIR || '../../benchmarks/baseline/explains',
  );
  fs.mkdirSync(outDir, { recursive: true });

  for (const c of cases) {
    const res = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS) ${c.sql}`,
      c.params,
    );
    const planText = res.rows.map((r) => r['QUERY PLAN']).join('\n');
    const content = [
      `# ${c.name} (${dataset})`,
      `# Why slow: ${c.reason}`,
      '',
      planText,
      '',
    ].join('\n');

    const filePath = path.join(outDir, `${dataset}-${c.name}.txt`);
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`Saved ${filePath}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
