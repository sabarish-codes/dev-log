import { Pool } from 'pg';
import { env } from './env.js';
import { dbQueryDurationSeconds, registerPoolMetrics } from './metrics.js';

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
});

registerPoolMetrics(pool);

function extractOperation(queryTextOrConfig: unknown): string {
  const text =
    typeof queryTextOrConfig === 'string'
      ? queryTextOrConfig
      : typeof queryTextOrConfig === 'object' &&
          queryTextOrConfig !== null &&
          'text' in queryTextOrConfig
        ? String((queryTextOrConfig as { text: unknown }).text)
        : '';

  const keyword = text.trimStart().split(/\s+/, 1)[0]?.toUpperCase();
  switch (keyword) {
    case 'SELECT':
      return 'select';
    case 'INSERT':
      return 'insert';
    case 'UPDATE':
      return 'update';
    case 'DELETE':
      return 'delete';
    case 'BEGIN':
    case 'COMMIT':
    case 'ROLLBACK':
      return 'transaction';
    default:
      return 'other';
  }
}

const originalPoolQuery = pool.query.bind(pool) as (
  ...args: unknown[]
) => Promise<unknown>;

pool.query = (async (...args: unknown[]) => {
  const operation = extractOperation(args[0]);
  const end = dbQueryDurationSeconds.startTimer({ operation });
  try {
    return await originalPoolQuery(...args);
  } finally {
    end();
  }
}) as typeof pool.query;

const originalPoolConnect = pool.connect.bind(pool) as (
  ...args: unknown[]
) => Promise<unknown>;

pool.connect = (async (...args: unknown[]) => {
  const client = (await originalPoolConnect(...args)) as {
    query: (...qArgs: unknown[]) => Promise<unknown>;
    __metricsWrapped?: boolean;
  };

  if (client && !client.__metricsWrapped) {
    client.__metricsWrapped = true;
    const originalClientQuery = client.query.bind(client);
    client.query = async (...qArgs: unknown[]) => {
      const operation = extractOperation(qArgs[0]);
      const end = dbQueryDurationSeconds.startTimer({ operation });
      try {
        return await originalClientQuery(...qArgs);
      } finally {
        end();
      }
    };
  }

  return client;
}) as typeof pool.connect;
