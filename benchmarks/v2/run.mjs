import { execSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2] || 'steady'; // smoke | stepped | stepped-high | steady
const dataset = process.env.DATASET || '100k';
const targetRps = process.env.TARGET_RPS || '1.4';
const maxVus = process.env.MAX_VUS || '40';
const cacheEnabled = process.env.CACHE_ENABLED !== 'false';
const cacheTag = cacheEnabled ? 'cache-on' : 'cache-off';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(
  'benchmarks/v2/results',
  `${dataset}-${mode}-${cacheTag}-${stamp}`,
);
fs.mkdirSync(outDir, { recursive: true });

const scriptFile = mode === 'stepped-high' ? 'stepped-high.js' : 'load.js';
const scriptPath = path.resolve('benchmarks/v2', scriptFile);
const scriptSha256 = crypto
  .createHash('sha256')
  .update(fs.readFileSync(scriptPath))
  .digest('hex');

const gitSha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
const benchEnv = fs.readFileSync('benchmarks/baseline/bench.env', 'utf8');

let hasLocalK6;
try {
  execSync('k6 version', { stdio: 'ignore' });
  hasLocalK6 = true;
} catch {
  hasLocalK6 = false;
}

const meta = {
  mode,
  dataset,
  scriptFile,
  cacheEnabled,
  cacheTag,
  targetRps: mode === 'steady' ? Number(targetRps) : null,
  maxVus: Number(maxVus),
  seed: 42,
  gitSha,
  scriptSha256,
  limits: benchEnv.trim().split(/\r?\n/),
  runner: hasLocalK6 ? 'local-k6' : 'docker-grafana-k6',
  startedAt: new Date().toISOString(),
};

// Recreate API container with exact CACHE_ENABLED and reset metrics + Redis
console.log(`Recreating api container with CACHE_ENABLED=${cacheEnabled}...`);
execSync(
  'docker compose -p devlog-bench --env-file benchmarks/baseline/bench.env -f docker-compose.bench.yml up -d --no-deps --force-recreate api',
  {
    stdio: 'inherit',
    env: { ...process.env, CACHE_ENABLED: String(cacheEnabled) },
  },
);

try {
  execSync('docker exec devlog-bench-redis-1 redis-cli FLUSHDB', {
    stdio: 'ignore',
  });
} catch {
  // ignore if redis flush unavailable
}

for (let i = 0; i < 30; i += 1) {
  try {
    const res = await fetch('http://127.0.0.1:3000/check');
    if (res.ok) break;
  } catch {
    // wait for api startup
  }
  await new Promise((r) => setTimeout(r, 1000));
}

async function captureCacheMetrics() {
  try {
    const res = await fetch('http://127.0.0.1:3000/metrics');
    if (!res.ok) return null;
    const text = await res.text();
    const lines = text
      .split(/\r?\n/)
      .filter(
        (l) =>
          l.startsWith('cache_hits_total') ||
          l.startsWith('cache_misses_total'),
      );

    fs.writeFileSync(
      path.join(outDir, 'cache-metrics.txt'),
      `${lines.join('\n')}\n`,
    );

    const byResource = {};
    let totalHits = 0;
    let totalMisses = 0;

    for (const line of lines) {
      const m = line.match(
        /^(cache_hits_total|cache_misses_total)\{resource="([^"]+)"\}\s+(\d+(?:\.\d+)?)/,
      );
      if (!m) continue;
      const [, metric, resource, valStr] = m;
      const val = Number(valStr);
      byResource[resource] ??= { hits: 0, misses: 0 };
      if (metric === 'cache_hits_total') {
        byResource[resource].hits = val;
        totalHits += val;
      } else {
        byResource[resource].misses = val;
        totalMisses += val;
      }
    }

    const total = totalHits + totalMisses;
    const hitRatePct =
      total > 0 ? Number(((totalHits / total) * 100).toFixed(2)) : 0;
    const summary = {
      cacheEnabled,
      totalHits,
      totalMisses,
      hitRatePct,
      byResource,
    };
    fs.writeFileSync(
      path.join(outDir, 'cache-metrics.json'),
      JSON.stringify(summary, null, 2),
    );
    return summary;
  } catch {
    return null;
  }
}

let statsTimer = null;
if (mode === 'steady') {
  const statsFile = path.join(outDir, 'docker-stats.csv');
  fs.writeFileSync(statsFile, 'timestamp,name,cpu_perc,mem_usage,mem_perc\n');
  statsTimer = setInterval(() => {
    try {
      const out = execSync(
        'docker stats --no-stream --format "{{.Name}},{{.CPUPerc}},{{.MemUsage}},{{.MemPerc}}" devlog-bench-api-1 devlog-bench-postgres-1',
        { encoding: 'utf8' },
      );
      const ts = new Date().toISOString();
      const lines = out
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => `${ts},${l}`);
      if (lines.length > 0) {
        fs.appendFileSync(statsFile, `${lines.join('\n')}\n`);
      }
    } catch {
      // ignore transient stats error
    }
  }, 2000);
}

function runAsync(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

console.log(
  `Running k6 [${mode}] (${scriptFile}, ${cacheTag}) for [${dataset}] -> ${outDir}`,
);

try {
  if (hasLocalK6) {
    await runAsync(
      'k6',
      [
        'run',
        '--out',
        `json=${path.join(outDir, 'raw.json')}`,
        `benchmarks/v2/${scriptFile}`,
      ],
      {
        ...process.env,
        BASE_URL: 'http://127.0.0.1:3000',
        MODE: mode,
        TARGET_RPS: targetRps,
        MAX_VUS: maxVus,
        SUMMARY_PATH: path.join(outDir, 'summary.json'),
      },
    );
  } else {
    const scriptsDir = path.resolve('benchmarks/v2');
    await runAsync(
      'docker',
      [
        'run',
        '--rm',
        '--network',
        'devlog-bench_default',
        '-v',
        `${scriptsDir}:/scripts`,
        '-v',
        `${outDir}:/results`,
        '-e',
        'BASE_URL=http://api:3000',
        '-e',
        `MODE=${mode}`,
        '-e',
        `TARGET_RPS=${targetRps}`,
        '-e',
        `MAX_VUS=${maxVus}`,
        '-e',
        'SUMMARY_PATH=/results/summary.json',
        'grafana/k6',
        'run',
        '--out',
        'json=/results/raw.json',
        `/scripts/${scriptFile}`,
      ],
      process.env,
    );
  }
  meta.status = 'passed';
} catch (err) {
  meta.status = 'failed';
  meta.error = err instanceof Error ? err.message : String(err);
  process.exitCode = 1;
} finally {
  if (statsTimer) clearInterval(statsTimer);
  meta.cacheMetrics = await captureCacheMetrics();
  meta.finishedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(outDir, 'meta.json'),
    JSON.stringify(meta, null, 2),
  );
  console.log(`Saved run metadata & outputs to ${outDir}`);
}
