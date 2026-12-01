import request from 'supertest';
import { createApp } from '../../src/app.js';
import { cleanTestDb, setupTestDb, teardownTestDb } from '../helpers/db.js';
import { createAndLoginUser } from '../helpers/auth.js';
import { createLogViaApi } from '../helpers/factories.js';

const app = createApp();

beforeAll(async () => {
  await setupTestDb();
});

beforeEach(async () => {
  await cleanTestDb();
});

afterAll(async () => {
  await teardownTestDb();
});

describe('GET /metrics', () => {
  it('records HTTP route pattern and DB metrics without raw IDs or query strings', async () => {
    const { accessToken } = await createAndLoginUser(app);
    const log = await createLogViaApi(app, accessToken);

    await request(app)
      .get(`/api/v1/logs/${log.id}?foo=bar`)
      .set('Authorization', `Bearer ${accessToken}`);

    const metricsRes = await request(app).get('/metrics');
    expect(metricsRes.status).toBe(200);

    const body = metricsRes.text;
    expect(body).toContain(
      'http_requests_total{method="GET",route="/api/v1/logs/:id",status="200"}',
    );
    expect(body).toContain('http_request_duration_seconds_bucket{');
    expect(body).toContain('db_query_duration_seconds_bucket{');
    expect(body).toContain('db_pool_connections_total');
    expect(body).not.toContain(`/api/v1/logs/${log.id}`);
    expect(body).not.toContain('foo=bar');
  });
});
