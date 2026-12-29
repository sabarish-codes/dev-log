import fs from 'node:fs';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { pool } from '../config/db.js';
import { logger } from '../config/logger.js';

function resolveMigrationsFolder(): string {
  const local = path.resolve(import.meta.dirname, 'migrations');
  if (fs.existsSync(local)) return local;
  return path.resolve(import.meta.dirname, '../../../src/db/migrations');
}

async function migrateDb() {
  const migrationsFolder = resolveMigrationsFolder();
  logger.info({ migrationsFolder }, 'Applying database migrations...');
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder });
  logger.info('All migrations applied successfully');
}

migrateDb()
  .catch((err: Error) => {
    logger.error({ err }, 'Database migration failed');
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
