import fs from 'node:fs';
import { Pool } from 'pg';
import argon2 from 'argon2';

const DEFAULT_COUNT = 100_000;
const BATCH_SIZE = 2_000;
const MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB safety floor

// Parse --count=100000 or --count 100000
function parseCount(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--count' && args[i + 1]) {
      return Number(args[i + 1]);
    }
    if (args[i].startsWith('--count=')) {
      return Number(args[i].split('=')[1]);
    }
  }
  return DEFAULT_COUNT;
}

// Deterministic PRNG (Mulberry32)
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LOG_TYPES = ['bug', 'error', 'config', 'discovery'] as const;
const PROJECT_NAMES = [
  'dev-log',
  'auth-service',
  'payment-gateway',
  'analytics-pipeline',
  'infra-ops',
];

const TAG_POOL = [
  // Hot tags (top 5)
  'postgres',
  'docker',
  'node',
  'typescript',
  'redis',
  // Medium / rare tags (45 more)
  'express',
  'drizzle',
  'nginx',
  'prometheus',
  'grafana',
  'react',
  'vite',
  'tailwind',
  'jwt',
  'argon2',
  'cors',
  'ssl',
  'dns',
  'linux',
  'wsl2',
  'pnpm',
  'turbo',
  'jest',
  'vitest',
  'k6',
  'stripe',
  'webhook',
  'kafka',
  'clickhouse',
  'oauth',
  'cookies',
  'caching',
  'pool',
  'deadlock',
  'timeout',
  'memory',
  'cpu',
  'oom',
  'latency',
  'index',
  'vacuum',
  'sql',
  'migration',
  'ci',
  'github-actions',
  'eslint',
  'zod',
  'validation',
  'security',
  'networking',
];

const WORD_POOL = [
  'postgres',
  'docker',
  'container',
  'timeout',
  'econnrefused',
  'redis',
  'connection',
  'pool',
  'exhausted',
  'migration',
  'drizzle',
  'query',
  'latency',
  'spike',
  'memory',
  'oomkilled',
  'nginx',
  'upstream',
  '502',
  'cors',
  'cookie',
  'samesite',
  'jwt',
  'expired',
  'refresh',
  'token',
  'rotation',
  'race',
  'condition',
  'deadlock',
  'lock',
  'index',
  'seqscan',
  'buffer',
  'cache',
  'miss',
  'stripe',
  'webhook',
  'signature',
  'mismatch',
  'kafka',
  'rebalance',
  'lag',
  'worker_pool',
  '100%',
  'cpu',
  'throttle',
  'tls',
  'handshake',
  'certificate',
  'env',
  'validation',
  'zod',
  'bigint',
  'serialize',
  'esm',
  'module',
  'vitest',
  'threads',
  'backoff',
];

function checkFreeDiskSpace() {
  const stats = fs.statfsSync('.');
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const freeGb = (freeBytes / 1024 ** 3).toFixed(2);
  if (freeBytes < MIN_FREE_BYTES) {
    throw new Error(
      `Insufficient disk space (${freeGb} GB free). Need at least 2.00 GB.`,
    );
  }
  console.log(`Disk space check OK: ${freeGb} GB free`);
}

function pickWords(rng: () => number, count: number): string {
  const words: string[] = [];
  for (let i = 0; i < count; i += 1) {
    words.push(WORD_POOL[Math.floor(rng() * WORD_POOL.length)]);
  }
  return words.join(' ');
}

function randomDate(rng: () => number): string {
  // ~3 years: 2024-01-01 to 2026-12-01 (1065 days)
  const start = Date.UTC(2024, 0, 1);
  const offsetDays = Math.floor(rng() * 1065);
  return new Date(start + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

async function main() {
  const totalLogs = parseCount();
  if (!Number.isInteger(totalLogs) || totalLogs <= 0) {
    throw new Error(`Invalid --count: ${totalLogs}`);
  }

  const dbUrl = process.env.BENCH_DB_URL;
  if (!dbUrl || !dbUrl.includes('devlog_bench')) {
    throw new Error(`Refusing to seed non-benchmark DB: ${dbUrl}`);
  }

  checkFreeDiskSpace();

  const pool = new Pool({ connectionString: dbUrl });
  const rng = createRng(42);
  const startedAt = Date.now();

  try {
    console.log(
      `Cleaning benchmark DB and seeding ${totalLogs.toLocaleString()} logs...`,
    );
    await pool.query(
      'TRUNCATE TABLE logs_tags, logs, tags, projects, users RESTART IDENTITY CASCADE',
    );

    const passwordHash = await argon2.hash('Password123!');

    // 1. Create 20 users (user 0 = heavy user, users 1..19 = small users)
    const userEmails = [
      'bench-heavy@devlog.io',
      ...Array.from({ length: 19 }, (_, i) => `bench-user-${i + 1}@devlog.io`),
    ];
    const userRes = await pool.query<{ id: number }>(
      `INSERT INTO users (username, email, password_hash)
       SELECT u, e, $1
       FROM unnest($2::text[], $3::text[]) AS t(u, e)
       RETURNING id`,
      [
        passwordHash,
        userEmails.map((_, i) => (i === 0 ? 'bench_heavy' : `bench_user_${i}`)),
        userEmails,
      ],
    );
    const userIds = userRes.rows.map((r) => r.id);

    // 2. Create 5 projects per user and 50 tags per user
    const projectsByUser = new Map<number, number[]>();
    const tagsByUser = new Map<number, number[]>();

    for (const userId of userIds) {
      const pRes = await pool.query<{ id: number }>(
        `INSERT INTO projects (user_id, name)
         SELECT $1, name FROM unnest($2::text[]) AS name
         RETURNING id`,
        [userId, PROJECT_NAMES],
      );
      projectsByUser.set(
        userId,
        pRes.rows.map((r) => r.id),
      );

      const tRes = await pool.query<{ id: number }>(
        `INSERT INTO tags (user_id, name)
         SELECT $1, name FROM unnest($2::text[]) AS name
         RETURNING id`,
        [userId, TAG_POOL],
      );
      tagsByUser.set(
        userId,
        tRes.rows.map((r) => r.id),
      );
    }

    // 3. Stream logs + logs_tags in batches of BATCH_SIZE
    let inserted = 0;
    while (inserted < totalLogs) {
      const batchCount = Math.min(BATCH_SIZE, totalLogs - inserted);

      const bUserIds: number[] = [];
      const bProjectIds: (number | null)[] = [];
      const bTitles: string[] = [];
      const bTypes: string[] = [];
      const bErrorMsgs: (string | null)[] = [];
      const bWhatHappened: (string | null)[] = [];
      const bFixTakeaway: string[] = [];
      const bDates: string[] = [];
      const bTimespent: number[] = [];
      const batchTagChoices: number[][] = [];

      for (let i = 0; i < batchCount; i += 1) {
        // 70% heavy user, 30% spread across small users
        const userId =
          rng() < 0.7
            ? userIds[0]
            : userIds[1 + Math.floor(rng() * (userIds.length - 1))];

        const uProjects = projectsByUser.get(userId)!;
        const projectId =
          rng() < 0.9 ? uProjects[Math.floor(rng() * uProjects.length)] : null;

        const type = LOG_TYPES[Math.floor(rng() * LOG_TYPES.length)];
        const title = `${pickWords(rng, 4)} #${inserted + i + 1}`;
        const errorMsg =
          type === 'discovery' ? null : `ERR_${pickWords(rng, 3)}`;
        const whatHappened = rng() < 0.8 ? pickWords(rng, 8) : null;
        const fixTakeaway = pickWords(rng, 7);
        const date = randomDate(rng);
        const timespent = 5 + Math.floor(rng() * 180);

        bUserIds.push(userId);
        bProjectIds.push(projectId);
        bTitles.push(title);
        bTypes.push(type);
        bErrorMsgs.push(errorMsg);
        bWhatHappened.push(whatHappened);
        bFixTakeaway.push(fixTakeaway);
        bDates.push(date);
        bTimespent.push(timespent);

        // 1 to 3 skewed tags per log (power-law bias toward index 0..4)
        const uTags = tagsByUser.get(userId)!;
        const tagCount = 1 + Math.floor(rng() * 3);
        const chosen = new Set<number>();
        for (let t = 0; t < tagCount; t += 1) {
          const idx = Math.floor(Math.pow(rng(), 2.5) * uTags.length);
          chosen.add(uTags[idx]);
        }
        batchTagChoices.push(Array.from(chosen));
      }

      const logRes = await pool.query<{ id: number; user_id: number }>(
        `INSERT INTO logs (
           user_id, project_id, title, type, error_msg,
           what_happened, fix_takeaway, date, timespent_minutes
         )
         SELECT * FROM unnest(
           $1::bigint[], $2::bigint[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::text[], $8::date[], $9::int[]
         )
         RETURNING id, user_id`,
        [
          bUserIds,
          bProjectIds,
          bTitles,
          bTypes,
          bErrorMsgs,
          bWhatHappened,
          bFixTakeaway,
          bDates,
          bTimespent,
        ],
      );

      // Build junction rows for this batch only
      const ltLogIds: number[] = [];
      const ltTagIds: number[] = [];
      const ltUserIds: number[] = [];
      for (let i = 0; i < logRes.rows.length; i += 1) {
        const row = logRes.rows[i];
        for (const tagId of batchTagChoices[i]) {
          ltLogIds.push(row.id);
          ltTagIds.push(tagId);
          ltUserIds.push(row.user_id);
        }
      }

      if (ltLogIds.length > 0) {
        await pool.query(
          `INSERT INTO logs_tags (log_id, tag_id, user_id)
           SELECT * FROM unnest($1::bigint[], $2::bigint[], $3::bigint[])`,
          [ltLogIds, ltTagIds, ltUserIds],
        );
      }

      inserted += batchCount;
      if (inserted % 10_000 === 0 || inserted === totalLogs) {
        console.log(
          `Progress: ${inserted.toLocaleString()} / ${totalLogs.toLocaleString()} logs`,
        );
      }
    }

    console.log('Running ANALYZE...');
    await pool.query(
      'ANALYZE users; ANALYZE projects; ANALYZE tags; ANALYZE logs; ANALYZE logs_tags;',
    );

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(
      `Seeded ${totalLogs.toLocaleString()} logs + ANALYZE in ${elapsedSec}s.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
