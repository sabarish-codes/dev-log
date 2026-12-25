import http from 'k6/http';
import { check } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const MODE = __ENV.MODE || 'steady'; // smoke | stepped | steady
const TARGET_RPS = Number(__ENV.TARGET_RPS || 2);
const MAX_VUS = Number(__ENV.MAX_VUS || 100);
const SUMMARY_PATH = __ENV.SUMMARY_PATH || 'summary.json';

const heavySearchDuration = new Trend('heavy_user_search_duration', true);

const SEARCH_POOL = [
  'postgres',
  'docker',
  'timeout',
  'redis',
  'connection',
  'clickhouse',
  'samesite',
  'oomkilled',
  'bigint',
  'docker postgres',
  'pool exhausted',
  'zzznomatch999',
];

const TYPES = ['bug', 'error', 'config', 'discovery'];
const PROJECTS = [
  'dev-log',
  'auth-service',
  'payment-gateway',
  'analytics-pipeline',
];
const TAGS = [
  'postgres',
  'docker',
  'node',
  'redis',
  'typescript',
  'clickhouse',
];

const STEP_RATES = [2, 4, 8, 16, 32];

function buildScenarios() {
  if (MODE === 'smoke') {
    return {
      smoke: {
        executor: 'constant-arrival-rate',
        rate: 2,
        timeUnit: '1s',
        duration: '15s',
        preAllocatedVUs: 2,
        maxVUs: 5,
      },
    };
  }

  if (MODE === 'stepped' || MODE === 'stepped-high') {
    const scenarios = {};
    STEP_RATES.forEach((rate, idx) => {
      scenarios[`step_${rate}_rps`] = {
        executor: 'constant-arrival-rate',
        rate,
        timeUnit: '1s',
        duration: '45s',
        startTime: `${idx * 50}s`, // 45s stage + 5s pause
        preAllocatedVUs: Math.min(MAX_VUS, Math.max(4, rate * 3)),
        maxVUs: MAX_VUS,
      };
    });
    return scenarios;
  }

  // steady: 15s warm-up (excluded) + 120s steady-state
  return {
    warmup: {
      executor: 'constant-arrival-rate',
      rate: Math.round(TARGET_RPS * 10),
      timeUnit: '10s',
      duration: '15s',
      startTime: '0s',
      preAllocatedVUs: Math.max(4, Math.ceil(TARGET_RPS * 3)),
      maxVUs: MAX_VUS,
    },
    steady: {
      executor: 'constant-arrival-rate',
      rate: Math.round(TARGET_RPS * 10),
      timeUnit: '10s',
      duration: '120s',
      startTime: '15s',
      preAllocatedVUs: Math.max(4, Math.ceil(TARGET_RPS * 3)),
      maxVUs: MAX_VUS,
    },
  };
}

function buildThresholds() {
  const thresholds = {
    http_req_failed: [
      {
        threshold: MODE === 'smoke' ? 'rate==0' : 'rate<0.05',
        abortOnFail: true,
        delayAbortEval: '10s',
      },
    ],
    // Report-only thresholds (no abortOnFail) so k6 exports per-endpoint p90/p95/p99
    http_req_duration: ['p(99)<60000'],
    'http_req_duration{endpoint:logs_search}': ['p(99)<60000'],
    'http_req_duration{endpoint:logs_read_one}': ['p(99)<60000'],
    'http_req_duration{endpoint:logs_create}': ['p(99)<60000'],
    'http_req_duration{endpoint:logs_update}': ['p(99)<60000'],
    heavy_user_search_duration: ['p(99)<60000'],
  };

  if (MODE === 'stepped' || MODE === 'stepped-high') {
    for (const rate of STEP_RATES) {
      const name = `step_${rate}_rps`;
      thresholds[`http_req_duration{scenario:${name}}`] = ['p(99)<60000'];
      thresholds[`http_reqs{scenario:${name}}`] = ['count>=0'];
      thresholds[`dropped_iterations{scenario:${name}}`] = ['count>=0'];
    }
  } else if (MODE === 'steady') {
    thresholds['http_req_duration{scenario:steady}'] = ['p(99)<60000'];
    thresholds['http_reqs{scenario:steady}'] = ['count>=0'];
    thresholds['dropped_iterations{scenario:steady}'] = ['count>=0'];
  }

  return thresholds;
}

export const options = {
  setupTimeout: '120s',
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  scenarios: buildScenarios(),
  thresholds: buildThresholds(),
};

export function setup() {
  const emails = [
    'bench-heavy@devlog.io',
    'bench-user-1@devlog.io',
    'bench-user-2@devlog.io',
    'bench-user-3@devlog.io',
    'bench-user-4@devlog.io',
  ];

  const sessions = [];
  for (let i = 0; i < emails.length; i += 1) {
    const email = emails[i];
    const loginRes = http.post(
      `${BASE_URL}/api/v1/auth/login`,
      JSON.stringify({ email, password: 'Password123!' }),
      { headers: { 'Content-Type': 'application/json' } },
    );
    if (loginRes.status !== 200) {
      throw new Error(
        `Login failed for ${email}: ${loginRes.status} ${loginRes.body}`,
      );
    }

    const token = loginRes.json('data.accessToken');
    const logsRes = http.get(`${BASE_URL}/api/v1/logs?limit=50`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const rows = logsRes.json('data') || [];
    sessions.push({
      email,
      isHeavy: i === 0,
      token,
      logIds: rows.map((r) => r.id),
    });
  }

  let deepCursor50 = null;
  let deepCursor500 = null;
  let walkCursor = null;
  for (let p = 1; p <= 500; p += 1) {
    const url = walkCursor
      ? `${BASE_URL}/api/v1/logs?limit=10&sort=newest&cursor=${walkCursor}`
      : `${BASE_URL}/api/v1/logs?limit=10&sort=newest`;
    const r = http.get(url, {
      headers: { Authorization: `Bearer ${sessions[0].token}` },
    });
    walkCursor = r.json('meta.nextCursor');
    if (p === 49) deepCursor50 = walkCursor;
    if (p === 499) deepCursor500 = walkCursor;
    if (!walkCursor) break;
  }

  return { sessions, deepCursor50, deepCursor500 };
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickSession(sessions) {
  // 70% heavy user, 30% small users
  if (Math.random() < 0.7) {
    return sessions[0];
  }
  return sessions[1 + Math.floor(Math.random() * (sessions.length - 1))];
}

export default function (data) {
  const session = pickSession(data.sessions);
  const authHeaders = {
    Authorization: `Bearer ${session.token}`,
    'Content-Type': 'application/json',
  };

  const roll = Math.random();

  if (roll < 0.7) {
    const q = Math.random() < 0.8 ? pick(SEARCH_POOL) : '';
    const params = [`q=${encodeURIComponent(q)}`];

    if (Math.random() < 0.4) params.push(`type=${pick(TYPES)}`);
    if (Math.random() < 0.3) params.push(`project=${pick(PROJECTS)}`);
    if (Math.random() < 0.3) params.push(`tags=${pick(TAGS)}`);
    if (Math.random() < 0.2) params.push('from=2025-01-01&to=2026-12-01');

    const pageRoll = Math.random();
    if (pageRoll >= 0.95 && data.deepCursor500) {
      params.push('sort=newest');
      params.push(`cursor=${data.deepCursor500}&limit=10`);
    } else if (pageRoll >= 0.85 && data.deepCursor50) {
      params.push('sort=newest');
      params.push(`cursor=${data.deepCursor50}&limit=10`);
    } else {
      params.push(Math.random() < 0.8 ? 'sort=newest' : 'sort=oldest');
      params.push('limit=10');
    }

    const res = http.get(`${BASE_URL}/api/v1/logs?${params.join('&')}`, {
      headers: authHeaders,
      tags: { endpoint: 'logs_search' },
    });
    if (session.isHeavy) {
      heavySearchDuration.add(res.timings.duration);
    }
    check(res, { 'search 200': (r) => r.status === 200 });
  } else if (roll < 0.9 && session.logIds.length > 0) {
    const id = pick(session.logIds);
    const res = http.get(`${BASE_URL}/api/v1/logs/${id}`, {
      headers: authHeaders,
      tags: { endpoint: 'logs_read_one' },
    });
    check(res, { 'read one 200': (r) => r.status === 200 });
  } else if (roll < 0.98) {
    const payload = JSON.stringify({
      title: `Bench load entry ${Date.now()}`,
      type: pick(TYPES),
      errorMsg: 'ERR_BENCH_TEST',
      whatHappened: 'Generated during baseline load test',
      fixTakeaway: 'Recorded for baseline throughput measurement',
      date: '2026-11-15',
      timespentMinutes: 15,
      project: pick(PROJECTS),
      tags: [pick(TAGS), pick(TAGS)],
    });
    const res = http.post(`${BASE_URL}/api/v1/logs`, payload, {
      headers: authHeaders,
      tags: { endpoint: 'logs_create' },
    });
    check(res, { 'create 201': (r) => r.status === 201 });
  } else if (session.logIds.length > 0) {
    const id = pick(session.logIds);
    const res = http.patch(
      `${BASE_URL}/api/v1/logs/${id}`,
      JSON.stringify({ timespentMinutes: 25 }),
      {
        headers: authHeaders,
        tags: { endpoint: 'logs_update' },
      },
    );
    check(res, { 'update 200': (r) => r.status === 200 });
  }
}

export function handleSummary(data) {
  return {
    [SUMMARY_PATH]: JSON.stringify(data, null, 2),
  };
}
