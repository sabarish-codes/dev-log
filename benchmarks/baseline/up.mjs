import { execSync } from 'node:child_process';

const composeCmd =
  'docker compose -p devlog-bench --env-file benchmarks/baseline/bench.env -f docker-compose.bench.yml';

console.log('Starting benchmark stack...');
execSync(`${composeCmd} up --build -d`, { stdio: 'inherit' });

console.log('Waiting for Postgres and applying migrations...');
for (let i = 0; i < 20; i += 1) {
  try {
    execSync('pnpm --filter api db:migrate', {
      stdio: 'inherit',
      env: {
        ...process.env,
        DATABASE_URL:
          'postgresql://postgres:postgres@127.0.0.1:5434/devlog_bench',
      },
    });
    console.log('Benchmark stack is up and migrated!');
    process.exit(0);
  } catch {
    await new Promise((r) => setTimeout(r, 2000));
  }
}

console.error('Failed to migrate benchmark database.');
process.exit(1);
