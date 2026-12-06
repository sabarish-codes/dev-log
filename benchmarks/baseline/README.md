# V1 Baseline Load Test (`v1-naive`)

Reproducible local load-test harness for measuring V1 (`main` tagged `v1-naive`).

## Laptop Safety Checklist

Before running any benchmark:

- [ ] **Plugged in** to AC power (avoid CPU throttling on battery).
- [ ] **Close heavy apps** (browsers with many tabs, IDEs/builds not in use).
- [ ] **Docker Desktop / WSL2 limits** configured in `.wslconfig` so Docker cannot starve Windows RAM.
- [ ] **Localhost only:** all benchmark ports bind to `127.0.0.1` (`3000`, `5434`, `9091`, `3002`).
- [ ] **Resource caps:** API (`1.0` CPU / `512M`) and Postgres (`1.0` CPU / `1024M`) are set in `benchmarks/baseline/bench.env` — lower them if host memory exceeds ~80%.
- [ ] **Seed 100K first** before attempting larger datasets; stop immediately if host RAM approaches 90%.

### Emergency Stop / Cleanup

- Press **`Ctrl + C`** to abort k6 immediately (k6 also auto-aborts via `abortOnFail` if `rate >= 5%` or `p(99) >= 3000ms`).
- Run **`pnpm bench:down`** to remove all benchmark containers and volumes (`bench_postgres_data`, `bench_prometheus_data`, `bench_grafana_data`).

## How to Reproduce from a Clean Machine

1. **Start benchmark stack** (API production image, Postgres 17, Redis, Prometheus, Grafana) and apply migrations:
   ```bash
   pnpm bench:up
   ```
2. **Seed deterministic dataset** (checks for ≥ 2 GB free disk space, inserts in batches of 2,000, runs `ANALYZE`):
   ```bash
   pnpm bench:seed -- --count=100000
   ```
3. **Run EXPLAIN (ANALYZE, BUFFERS)** on the 4 slowest V1 queries:
   ```bash
   pnpm bench:explain
   ```
4. **Run k6 smoke test** (verifies all endpoints return 200/201):
   ```bash
   pnpm bench:smoke
   ```
5. **Run k6 ramp test** (finds saturation point):
   ```bash
   # PowerShell
   $env:DATASET="100k"; pnpm bench:run ramp
   ```
6. **Run 3 steady-state runs:**
   ```powershell
   $env:DATASET="100k"; $env:TARGET_RPS="15"; pnpm bench:run steady
   ```
7. **Inspect live metrics** during runs:
   - Grafana: `http://localhost:3002` (`admin` / `admin` → **dev-log API Overview**)
   - Prometheus: `http://localhost:9091`
8. **Tear down** containers & volumes when done:
   ```bash
   pnpm bench:down
   ```
