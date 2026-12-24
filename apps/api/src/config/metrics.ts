import client from 'prom-client';
import type { Pool } from 'pg';

export const register = new client.Registry();

client.collectDefaultMetrics({
  register,
});

export const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [register],
});

export const httpRequestDurationSeconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

export const dbQueryDurationSeconds = new client.Histogram({
  name: 'db_query_duration_seconds',
  help: 'Database query duration in seconds',
  labelNames: ['operation'] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

let poolRef: Pool | null = null;

export function registerPoolMetrics(pool: Pool): void {
  poolRef = pool;
}

export const dbPoolTotalConnections = new client.Gauge({
  name: 'db_pool_connections_total',
  help: 'Total number of connections in the Postgres pool',
  registers: [register],
  collect() {
    this.set(poolRef?.totalCount ?? 0);
  },
});

export const dbPoolIdleConnections = new client.Gauge({
  name: 'db_pool_connections_idle',
  help: 'Number of idle connections in the Postgres pool',
  registers: [register],
  collect() {
    this.set(poolRef?.idleCount ?? 0);
  },
});

export const dbPoolWaitingConnections = new client.Gauge({
  name: 'db_pool_connections_waiting',
  help: 'Number of queued requests waiting for a Postgres connection',
  registers: [register],
  collect() {
    this.set(poolRef?.waitingCount ?? 0);
  },
});

export const cacheHitsTotal = new client.Counter({
  name: 'cache_hits_total',
  help: 'Total number of Redis cache hits',
  labelNames: ['resource'] as const,
  registers: [register],
});

export const cacheMissesTotal = new client.Counter({
  name: 'cache_misses_total',
  help: 'Total number of Redis cache misses',
  labelNames: ['resource'] as const,
  registers: [register],
});
