import { execSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2] || 'steady'; // smoke | stepped | stepped-high | steady
const dataset = process.env.DATASET || '100k';
const targetRps = process.env.TARGET_RPS || '1.4';
const maxVus = process.env.MAX_VUS || '100';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(
  'benchmarks/v2/results',
  `${dataset}-${mode}-${stamp}`,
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

let hasLocalK6 = false;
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
  cacheEnabled: process.env.CACHE_ENABLED !== 'false',
  targetRps: mode === 'steady' ? Number(targetRps) : null,
  maxVus: Number(maxVus),
  seed: 42,
  gitSha,
  scriptSha256,
  limits: benchEnv.trim().split(/\r?\n/),
  runner: hasLocalK6 ? 'local-k6' : 'docker-grafana-k6',
  startedAt: new Date().toISOString(),
};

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
  `Running k6 [${mode}] (${scriptFile}) for [${dataset}] -> ${outDir}`,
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
  meta.finishedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(outDir, 'meta.json'),
    JSON.stringify(meta, null, 2),
  );
  console.log(`Saved run metadata & outputs to ${outDir}`);
}
