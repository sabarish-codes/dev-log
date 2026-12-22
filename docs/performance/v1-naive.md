# Performance Baseline (V1 Naive)

> **Frozen Baseline:** `k6` script (`benchmarks/baseline/load.js`) SHA-256:
> `de825c8bc0dff904f7203c99267f6fb7d78ea9befccaeefdc8cf9955cd36ecbc`

## 1. Goal & What Is Measured

Measure the baseline performance of **V1 (`v1-naive`)** under realistic mixed traffic so V2 optimizations can be compared fairly at the exact same steady rate and saturation definition.

## 2. Environment & Host Specs

| Component              | Configuration / Spec                                                                                                                            |
| :--------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Host CPU**           | Intel(R) Core(TM) i3-1005G1 CPU @ 1.20GHz (4 logical cores)                                                                                     |
| **Host RAM**           | 7.77 GB                                                                                                                                         |
| **WSL2 Limits**        | Default (no custom `~/.wslconfig`)                                                                                                              |
| **Versions**           | Docker `29.4.3`, Node `v24.21.0`, Postgres `17-alpine`, Redis `7-alpine`, k6 `grafana/k6` (Docker)                                              |
| **Target Code**        | `v1-naive` (`NODE_ENV=production`, `LOG_LEVEL=info`, `DISABLE_RATE_LIMIT=true`)                                                                 |
| **API Container**      | `1.0` CPU, `512 MB` RAM (`benchmarks/baseline/bench.env`)                                                                                       |
| **Postgres Container** | `1.0` CPU, `1024 MB` RAM (`benchmarks/baseline/bench.env`)                                                                                      |
| **Dataset (100K)**     | 100,000 logs, seed `42`, 20 users (1 heavy user = 70% / ~70K rows, 19 small users = 30%), 5 projects/user, 50 skewed tags/user, dates 2024–2026 |
| **Dataset (500K)**     | **Not run** — 100K seeding and Docker stack already pushed host RAM to ~90%; skipped per laptop safety rules                                    |

## 3. Method & User Mix

- **User Mix:** Matches data share — **70%** `bench-heavy@devlog.io` (~70K rows), **30%** `bench-user-1..4@devlog.io` (~1.5K rows each). Heavy-user search is tracked separately via `heavy_user_search_duration`.
- **Workload Mix:** `70%` `GET /api/v1/logs` (`logs_search`: 85% page 1, 10% page 50, 5% page 500), `20%` `GET /api/v1/logs/:id` (`logs_read_one`), `8%` `POST /api/v1/logs` (`logs_create`), `2%` `PATCH /api/v1/logs/:id` (`logs_update`).
- **Thresholds:** `abortOnFail: true` only on `http_req_failed < 5%` (`maxVUs = 40`). Latency thresholds only report.
- **Stepped Saturation:** 5 `constant-arrival-rate` stages (`1, 2, 3, 4, 6 RPS`), `45s` each with `5s` pause between stages.
- **Steady Runs:** `15s` warm-up (excluded) + `120s` steady at **`1.4 RPS`** (~70% of `2 RPS` saturation), repeated **3 times** with zero aborts.

## 4. Stepped Saturation Results (100K)

- **Run:** `100k-stepped-2026-12-06T14-31-55-229Z` | `maxVUs=40`, `seed=42`, `API 1C/512M`, `PG 1C/1G`
- **Saturation Definition:** First stage where overall `P95 > 2,000 ms` or `dropped_iterations > 0`.

| Stage                         | Target RPS | Achieved RPS | Dropped |  P50 (ms) |    P95 (ms) |     P99 (ms) |
| :---------------------------- | ---------: | -----------: | ------: | --------: | ----------: | -----------: |
| `step_1_rps`                  |          1 |         1.02 |       0 |      54.2 |     1,613.2 |      2,222.1 |
| **`step_2_rps` (Saturation)** |      **2** |     **1.89** |   **5** | **800.3** | **7,706.2** | **10,501.9** |
| `step_3_rps`                  |          3 |         2.38 |      29 |  11,109.8 |    30,065.9 |     33,832.2 |
| `step_4_rps`                  |          4 |         2.53 |      61 |  12,908.8 |    31,123.0 |     35,828.9 |
| `step_6_rps`                  |          6 |         1.93 |     184 |  21,212.5 |    39,172.7 |     41,444.3 |

**Saturation Point:** **`2 RPS`** (steady target set to `0.70 × 2 = 1.4 RPS`).

## 5. Steady-State Results (`1.4 RPS`, 3 Full 120s Runs)

**Per-Run Config (all 3 runs):** `targetRps=1.4`, `maxVUs=40`, `seed=42`, `API 1.0C/512M`, `PG 1.0C/1024M`, `gitSha=3594a831cacf3ab7b0a8b4c60a0a80bd9db1addf`

| Run Folder                             | Timestamp (UTC)        | Achieved RPS | Dropped | Error Rate | Overall P50 / P95 / P99 (ms) |
| :------------------------------------- | :--------------------- | -----------: | ------: | ---------: | ---------------------------: |
| `100k-steady-2026-12-06T14-41-39-554Z` | `2026-12-06T14:41:39Z` |         1.39 |       2 |      0.00% |    395.9 / 4,224.3 / 7,489.5 |
| `100k-steady-2026-12-06T14-44-09-273Z` | `2026-12-06T14:44:09Z` |         1.39 |       1 |      0.00% |    174.9 / 3,640.8 / 6,316.8 |
| `100k-steady-2026-12-06T14-46-40-123Z` | `2026-12-06T14:46:40Z` |         1.40 |       1 |      0.00% |    206.9 / 3,631.1 / 7,705.4 |

### Mean & Spread (Min–Max) Per Endpoint Across 3 Runs

| Endpoint                     |       P50 Mean (Range) ms |       P90 Mean (Range) ms |       P95 Mean (Range) ms |         P99 Mean (Range) ms |
| :--------------------------- | ------------------------: | ------------------------: | ------------------------: | --------------------------: |
| **Overall (`steady`)**       |       259.2 (174.9–395.9) | 2,797.3 (2,506.7–3,043.9) | 3,832.1 (3,631.1–4,224.3) |   7,170.6 (6,316.8–7,705.4) |
| `logs_search` (all users)    |       762.8 (501.9–983.6) | 4,216.6 (3,098.8–5,397.4) | 6,165.0 (5,180.4–7,531.4) | 10,010.5 (7,567.1–13,928.7) |
| `heavy_user_search_duration` | 1,550.4 (1,373.5–1,793.2) | 5,366.9 (3,854.4–6,899.6) | 7,310.2 (6,261.5–8,852.9) | 10,733.1 (8,178.9–14,395.3) |
| `logs_read_one`              |          19.4 (15.9–26.3) |       262.1 (114.9–493.7) |       385.0 (181.6–740.8) |       714.3 (203.3–1,432.8) |
| `logs_create`                |          38.6 (28.4–52.3) |     612.4 (284.3–1,164.7) |     746.7 (316.3–1,527.4) |     1,775.1 (334.6–4,581.1) |
| `logs_update`                |        132.4 (86.9–162.3) |       401.7 (227.1–496.3) |       429.1 (235.2–539.9) |         451.0 (241.7–574.7) |

## 6. Slowest Queries (`EXPLAIN (ANALYZE, BUFFERS)`)

Plans saved in `benchmarks/baseline/explains/100k-*.txt` (heavy user `user_id = 1`, ~70K rows):

1. **`01-search` (`q=docker postgres`) — 758.71 ms:** Leading-wildcard `ILIKE '%...%'` across 4 columns forces `Parallel Seq Scan` (`31,546` rows filtered/worker, `3,292` buffer hits) + sort. _V2 fix:_ `tsvector` + GIN index.
2. **`02-filter-sort` (`type`, `project`, `tags`, `date`, `newest`) — 80.51 ms:** Missing composite `(user_id, date DESC, id DESC)` index forces `Parallel Seq Scan` + sort + `Nested Loop Semi Join`. _V2 fix:_ composite B-tree index.
3. **`03-deep-page` (`OFFSET 4990`) — 309.23 ms:** Scans and sorts 5,000+ rows just to discard 4,990. _V2 fix:_ keyset/cursor pagination + `(user_id, date DESC, id DESC)`.
4. **`04-count` (`COUNT(*)` with `ILIKE`) — 170.49 ms:** Second full `Parallel Seq Scan` (`3,103` buffer hits) on every paginated search. _V2 fix:_ GIN index + cached/avoided exact count.

## 7. Bottleneck Analysis

- **Verdict: DB-bound (Postgres CPU & Sequential Scans).**
- **Docker Stats Evidence** (`benchmarks/baseline/results/100k-steady-2026-12-06T14-56-47-291Z/docker-stats.csv`, 70 samples @ 2s):
  - `devlog-bench-postgres-1`: **avg CPU 53.77%**, peak **109.05%** (hitting 1.0 CPU cap), max RAM `116.8 MiB / 1 GiB` (14.68%).
  - `devlog-bench-api-1`: **avg CPU 7.73%**, peak 105.99%, max RAM `53.5 MiB / 512 MiB` (23.03%).
- **Grafana Evidence:**
  - DB query time (`benchmarks/baseline/evidence/grafana-db-time.png`) dominates total request time; heavy-user search alone averages `P50 = 1.55s` / `P95 = 7.31s`.
  - Pool waiting (`benchmarks/baseline/evidence/grafana-pool-waiting.png`) stays near zero at `1.4 RPS`, confirming the bottleneck is Postgres query execution, not Node CPU or pool exhaustion.

## 8. Limitations

- Single 4-core / 7.77 GB laptop shared by Docker (API, Postgres, Redis, Prometheus, Grafana, k6); 500K dataset not run due to ~90% host RAM usage.
- Synthetic data from a 60-word pool.

## 9. V2 Comparison (100K Dataset, Steady Rate = `1.4 RPS`)

| Metric                                       | V1 Baseline (`baseline-frozen`) | V2 Optimized | Change |
| :------------------------------------------- | ------------------------------: | -----------: | -----: |
| **Saturation Point (RPS)**                   |                           2 RPS |        _TBD_ |  _TBD_ |
| **Overall P50 / P95 / P99 (ms)**             |       259.2 / 3,832.1 / 7,170.6 |        _TBD_ |  _TBD_ |
| **`logs_search` P50 / P95 / P99 (ms)**       |      762.8 / 6,165.0 / 10,010.5 |        _TBD_ |  _TBD_ |
| **`heavy_user_search` P50 / P95 / P99 (ms)** |    1,550.4 / 7,310.2 / 10,733.1 |        _TBD_ |  _TBD_ |
| **`01-search` EXPLAIN (ms)**                 |                          758.71 |        _TBD_ |  _TBD_ |
| **`03-deep-page` EXPLAIN (ms)**              |                          309.23 |        _TBD_ |  _TBD_ |
| **`04-count` EXPLAIN (ms)**                  |                          170.49 |        _TBD_ |  _TBD_ |
