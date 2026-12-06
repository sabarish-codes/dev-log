import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const MODE = __ENV.MODE || 'steady'; // smoke | ramp | steady
const TARGET_RPS = Number(__ENV.TARGET_RPS || 15);
const MAX_VUS = Number(__ENV.MAX_VUS || 40);
const SUMMARY_PATH = __ENV.SUMMARY_PATH || 'summary.json';

const SEARCH_POOL = [
  // Common words
  'postgres',
  'docker',
  'timeout',
  'redis',
  'connection',
  // Rare words
  'clickhouse',
  'samesite',
  'oomkilled',
  'bigint',
  // Multi-word
  'docker postgres',
  'pool exhausted',
  // No-result word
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

  if (MODE === 'ramp') {
    return {
      ramp_to_saturation: {
        executor: 'ramping-arrival-rate',
        startRate: 2,
        timeUnit: '1s',
        preAllocatedVUs: 10,
        maxVUs: MAX_VUS,
        stages: [
          { target: 5, duration: '30s' },
          { target: 10, duration: '30s' },
          { target: 20, duration: '30s' },
          { target: 35, duration: '30s' },
          { target: 50, duration: '30s' },
        ],
      },
    };
  }

  // steady: 15s warm-up ramp, then 60s steady-state
  return {
    steady_state: {
      executor: 'ramping-arrival-rate',
      startRate: 2,
      timeUnit: '1s',
      preAllocatedVUs: 10,
      maxVUs: MAX_VUS,
      stages: [
        { target: TARGET_RPS, duration: '15s' },
        { target: TARGET_RPS, duration: '60s' },
      ],
    },
  };
}

export const options = {
  scenarios: buildScenarios(),
  thresholds: {
    http_req_failed: [
      {
        threshold: MODE === 'smoke' ? 'rate==0' : 'rate<0.05',
        abortOnFail: true,
        delayAbortEval: '10s',
      },
    ],
    http_req_duration: [
      {
        threshold: 'p(99)<3000',
        abortOnFail: true,
        delayAbortEval: '15s',
      },
    ],
    'http_req_duration{endpoint:logs_search}': ['p(95)<3000'],
    'http_req_duration{endpoint:logs_read_one}': ['p(95)<2000'],
    'http_req_duration{endpoint:logs_create}': ['p(95)<2000'],
    'http_req_duration{endpoint:logs_update}': ['p(95)<2000'],
  },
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
  for (const email of emails) {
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
      token,
      logIds: rows.map((r) => r.id),
    });
  }

  return { sessions };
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
    // 70% Search with filters + pagination
    const q = Math.random() < 0.8 ? pick(SEARCH_POOL) : '';
    const params = [`q=${encodeURIComponent(q)}`];

    if (Math.random() < 0.4) params.push(`type=${pick(TYPES)}`);
    if (Math.random() < 0.3) params.push(`project=${pick(PROJECTS)}`);
    if (Math.random() < 0.3) params.push(`tags=${pick(TAGS)}`);
    if (Math.random() < 0.2) params.push('from=2025-01-01&to=2026-12-01');
    params.push(Math.random() < 0.8 ? 'sort=newest' : 'sort=oldest');

    const pageRoll = Math.random();
    const page = pageRoll < 0.85 ? 1 : pageRoll < 0.95 ? 50 : 500;
    params.push(`page=${page}&limit=10`);

    const res = http.get(`${BASE_URL}/api/v1/logs?${params.join('&')}`, {
      headers: authHeaders,
      tags: { endpoint: 'logs_search' },
    });
    check(res, { 'search 200': (r) => r.status === 200 });
  } else if (roll < 0.9 && session.logIds.length > 0) {
    // 20% Read one
    const id = pick(session.logIds);
    const res = http.get(`${BASE_URL}/api/v1/logs/${id}`, {
      headers: authHeaders,
      tags: { endpoint: 'logs_read_one' },
    });
    check(res, { 'read one 200': (r) => r.status === 200 });
  } else if (roll < 0.98) {
    // 8% Create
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
    // 2% Update
    const id = pick(session.logIds);
    const payload = JSON.stringify({
      timespentMinutes: 25,
    });
    const res = http.patch(`${BASE_URL}/api/v1/logs/${id}`, payload, {
      headers: authHeaders,
      tags: { endpoint: 'logs_update' },
    });
    check(res, { 'update 200': (r) => r.status === 200 });
  }
}

export function handleSummary(data) {
  return {
    [SUMMARY_PATH]: JSON.stringify(data, null, 2),
  };
}
