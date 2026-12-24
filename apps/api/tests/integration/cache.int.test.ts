import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { redis } from '../../src/config/redis.js';
import { cleanTestDb, setupTestDb, teardownTestDb } from '../helpers/db.js';
import { createAndLoginUser } from '../helpers/auth.js';
import { createLogViaApi } from '../helpers/factories.js';

const app = createApp();

beforeAll(async () => {
  await setupTestDb();
});

beforeEach(async () => {
  await cleanTestDb();
  env.CACHE_ENABLED = true;
});

afterAll(async () => {
  await teardownTestDb();
});

describe('Redis Cache Integration', () => {
  it('isolates cache per user and returns identical results with cache on vs off', async () => {
    const userA = await createAndLoginUser(app);
    const userB = await createAndLoginUser(app);

    await createLogViaApi(app, userA.accessToken, { title: 'User A log' });
    await createLogViaApi(app, userB.accessToken, { title: 'User B log' });

    const a1 = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${userA.accessToken}`);
    const b1 = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${userB.accessToken}`);

    expect(a1.body.data).toHaveLength(1);
    expect(a1.body.data[0].title).toBe('User A log');
    expect(b1.body.data[0].title).toBe('User B log');

    // Second hit (from cache) and CACHE_ENABLED=false must match identically
    const aCached = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${userA.accessToken}`);
    env.CACHE_ENABLED = false;
    const aUncached = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${userA.accessToken}`);

    expect(aCached.body).toEqual(a1.body);
    expect(aUncached.body).toEqual(a1.body);
  });

  it('invalidates user cache on create, update, and delete', async () => {
    const { accessToken } = await createAndLoginUser(app);
    const log = await createLogViaApi(app, accessToken, { title: 'Initial' });

    // Prime caches
    const list1 = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(list1.body.data).toHaveLength(1);

    // Create -> invalidates
    await createLogViaApi(app, accessToken, { title: 'Second' });
    const list2 = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(list2.body.data).toHaveLength(2);

    // Update -> invalidates
    await request(app)
      .patch(`/api/v1/logs/${log.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'Updated Initial' });
    const list3 = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(
      list3.body.data.some(
        (l: { title: string }) => l.title === 'Updated Initial',
      ),
    ).toBe(true);

    // Delete -> invalidates
    await request(app)
      .delete(`/api/v1/logs/${log.id}`)
      .set('Authorization', `Bearer ${accessToken}`);
    const list4 = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(list4.body.data).toHaveLength(1);
  });

  it('falls back to Postgres without error when Redis is disconnected', async () => {
    const { accessToken } = await createAndLoginUser(app);
    await createLogViaApi(app, accessToken, { title: 'Fallback log' });

    await redis.quit();
    const res = await request(app)
      .get('/api/v1/logs')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);

    await redis.connect();
  });
});
