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

describe('Logs Retrieval: search, filter, sort, pagination', () => {
  async function seedRetrievalLogs(accessToken: string) {
    await createLogViaApi(app, accessToken, {
      title: 'Docker container port 5432 refused',
      type: 'error',
      errorMsg: 'ECONNREFUSED 127.0.0.1:5432',
      whatHappened: 'Postgres running on host',
      fixTakeaway: 'Use host.docker.internal',
      project: 'dev-log',
      tags: ['docker', 'postgres'],
      date: '2026-09-01',
    });

    await createLogViaApi(app, accessToken, {
      title: '100% CPU spike in worker_pool',
      type: 'bug',
      errorMsg: 'worker_pool timeout',
      whatHappened: 'Infinite retry loop',
      fixTakeaway: 'Add exponential backoff',
      project: 'auth-service',
      tags: ['redis', 'node'],
      date: '2026-10-15',
    });

    await createLogViaApi(app, accessToken, {
      title: 'CORS cookie blocked in staging',
      type: 'config',
      errorMsg: 'SameSite=Strict rejected',
      whatHappened: 'Cross-origin request dropped cookie',
      fixTakeaway: 'Set SameSite=Lax',
      project: 'dev-log',
      tags: ['auth', 'docker'],
      date: '2026-11-10',
    });
  }

  it('supports prefix match, multi-word AND, exact phrase, no match, symbols, and user isolation', async () => {
    const { accessToken } = await createAndLoginUser(app);
    const otherUser = await createAndLoginUser(app);
    await seedRetrievalLogs(accessToken);
    await createLogViaApi(app, otherUser.accessToken, {
      title: 'Authentication secret for other user',
    });

    // Prefix match ("auth" finds "authentication" or "auth")
    await createLogViaApi(app, accessToken, {
      title: 'Authentication token expired',
      fixTakeaway: 'Refresh JWT',
    });
    const prefixRes = await request(app)
      .get('/api/v1/logs?q=authent')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(prefixRes.status).toBe(200);
    expect(prefixRes.body.data).toHaveLength(1);
    expect(prefixRes.body.data[0].title).toContain('Authentication');

    // Multi-word AND across fields
    const multiRes = await request(app)
      .get('/api/v1/logs?q=docker+5432')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(multiRes.body.data).toHaveLength(1);

    // Exact phrase
    const phraseRes = await request(app)
      .get('/api/v1/logs')
      .query({ q: '"Docker container"' })
      .set('Authorization', `Bearer ${accessToken}`);
    expect(phraseRes.body.data).toHaveLength(1);

    const wrongOrderPhrase = await request(app)
      .get('/api/v1/logs')
      .query({ q: '"container Docker"' })
      .set('Authorization', `Bearer ${accessToken}`);
    expect(wrongOrderPhrase.body.data).toHaveLength(0);

    // No match
    const noMatchRes = await request(app)
      .get('/api/v1/logs?q=zzznomatch999')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(noMatchRes.body.data).toHaveLength(0);

    // Symbols never break the query (only symbols behaves like empty q)
    const symbolOnlyRes = await request(app)
      .get('/api/v1/logs')
      .query({ q: "!!&&||():*%'\\" })
      .set('Authorization', `Bearer ${accessToken}`);
    expect(symbolOnlyRes.status).toBe(200);
    expect(symbolOnlyRes.body.data).toHaveLength(4);
  });

  it('filters by type, project, tags, date range, and combines with search', async () => {
    const { accessToken } = await createAndLoginUser(app);
    await seedRetrievalLogs(accessToken);

    const byType = await request(app)
      .get('/api/v1/logs?type=config')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(byType.body.data).toHaveLength(1);

    const byProject = await request(app)
      .get('/api/v1/logs?project=dev-log')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(byProject.body.data).toHaveLength(2);

    const byTags = await request(app)
      .get('/api/v1/logs?tags=postgres,redis')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(byTags.body.data).toHaveLength(2);

    const byDate = await request(app)
      .get('/api/v1/logs?from=2026-10-01&to=2026-10-31')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(byDate.body.data).toHaveLength(1);
    expect(byDate.body.data[0].project).toBe('auth-service');

    const combined = await request(app)
      .get('/api/v1/logs?project=dev-log&tags=docker&q=cookie')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(combined.body.data).toHaveLength(1);
    expect(combined.body.data[0].type).toBe('config');
  });

  it('sorts newest and oldest and paginates including past-the-end pages', async () => {
    const { accessToken } = await createAndLoginUser(app);
    await seedRetrievalLogs(accessToken);

    const newest = await request(app)
      .get('/api/v1/logs?sort=newest&page=1&limit=2')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(newest.status).toBe(200);
    expect(newest.body.meta).toMatchObject({ total: 3, page: 1, limit: 2 });
    expect(newest.body.data).toHaveLength(2);
    expect(newest.body.data[0].date.slice(0, 10)).toBe('2026-11-10');

    const oldest = await request(app)
      .get('/api/v1/logs?sort=oldest&page=1&limit=2')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(oldest.body.data[0].date.slice(0, 10)).toBe('2026-09-01');

    const page2 = await request(app)
      .get('/api/v1/logs?sort=newest&page=2&limit=2')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(page2.body.data).toHaveLength(1);
    expect(page2.body.meta).toMatchObject({ total: 3, page: 2, limit: 2 });

    const pastEnd = await request(app)
      .get('/api/v1/logs?sort=newest&page=5&limit=2')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(pastEnd.status).toBe(200);
    expect(pastEnd.body.data).toEqual([]);
    expect(pastEnd.body.meta).toMatchObject({ total: 3, page: 5, limit: 2 });
  });

  it('supports keyset cursor pagination forward/back, filters, and rejects bad cursors with 400', async () => {
    const { accessToken } = await createAndLoginUser(app);
    await seedRetrievalLogs(accessToken);

    // Page 1 (limit=2, newest)
    const p1 = await request(app)
      .get('/api/v1/logs?sort=newest&limit=2')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(p1.status).toBe(200);
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.meta.prevCursor).toBeNull();
    expect(p1.body.meta.nextCursor).toEqual(expect.any(String));
    expect(p1.body.meta.totalCapped).toBe(false);

    // Forward to Page 2 using nextCursor
    const p2 = await request(app)
      .get(`/api/v1/logs?sort=newest&limit=2&cursor=${p1.body.meta.nextCursor}`)
      .set('Authorization', `Bearer ${accessToken}`);
    expect(p2.status).toBe(200);
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.meta.nextCursor).toBeNull();
    expect(p2.body.meta.prevCursor).toEqual(expect.any(String));

    // No duplicate or skipped rows across pages
    const allIds = [
      ...p1.body.data.map((r: { id: number }) => r.id),
      ...p2.body.data.map((r: { id: number }) => r.id),
    ];
    expect(new Set(allIds).size).toBe(3);

    // Backward to Page 1 using prevCursor
    const backToP1 = await request(app)
      .get(`/api/v1/logs?sort=newest&limit=2&cursor=${p2.body.meta.prevCursor}`)
      .set('Authorization', `Bearer ${accessToken}`);
    expect(backToP1.status).toBe(200);
    expect(backToP1.body.data.map((r: { id: number }) => r.id)).toEqual(
      p1.body.data.map((r: { id: number }) => r.id),
    );
    expect(backToP1.body.meta.prevCursor).toBeNull();

    // Bad cursor -> 400
    const badCursor = await request(app)
      .get('/api/v1/logs?cursor=not-a-valid-cursor')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(badCursor.status).toBe(400);

    // Cursor sort mismatch -> 400
    const mismatchCursor = await request(app)
      .get(`/api/v1/logs?sort=oldest&cursor=${p1.body.meta.nextCursor}`)
      .set('Authorization', `Bearer ${accessToken}`);
    expect(mismatchCursor.status).toBe(400);
  });
});
