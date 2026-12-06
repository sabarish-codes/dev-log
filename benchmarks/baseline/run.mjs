import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2] || 'steady'; // smoke | ramp | steady
const dataset = process.env.DATASET || '100k';
const targetRps = process.env.TARGET_RPS || '15';
const maxVus = process.env.MAX_VUS || '40';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(
  'benchmarks/baseline/results',
  `${dataset}-${mode}-${stamp}`,
);
fs.mkdirSync(outDir, { recursive: true });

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
  targetRps: Number(targetRps),
  maxVus: Number(maxVus),
  runner: hasLocalK6 ? 'local-k6' : 'docker-grafana-k6',
  startedAt: new Date().toISOString(),
};

console.log(`Running k6 [${mode}] for dataset [${dataset}] -> ${outDir}`);

try {
  if (hasLocalK6) {
    execSync(
      `k6 run --out json="${path.join(outDir, 'raw.json')}" benchmarks/baseline/load.js`,
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          BASE_URL: 'http://127.0.0.1:3000',
          MODE: mode,
          TARGET_RPS: targetRps,
          MAX_VUS: maxVus,
          SUMMARY_PATH: path.join(outDir, 'summary.json'),
        },
      },
    );
  } else {
    const scriptsDir = path.resolve('benchmarks/baseline');
    execSync(
      `docker run --rm --network devlog-bench_default -v "${scriptsDir}:/scripts" -v "${outDir}:/results" -e BASE_URL=http://api:3000 -e MODE=${mode} -e TARGET_RPS=${targetRps} -e MAX_VUS=${maxVus} -e SUMMARY_PATH=/results/summary.json grafana/k6 run --out json=/results/raw.json /scripts/load.js`,
      { stdio: 'inherit' },
    );
  }
  meta.status = 'passed';
} catch (err) {
  meta.status = 'failed';
  meta.error = err instanceof Error ? err.message : String(err);
  process.exitCode = 1;
} finally {
  meta.finishedAt = new Date().toISOString();
  fs.writeFileSync(
    path.join(outDir, 'meta.json'),
    JSON.stringify(meta, null, 2),
  );
  console.log(`Saved run metadata & outputs to ${outDir}`);
}
