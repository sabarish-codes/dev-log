# Performance Baseline (V1 Naive)

## 1. Goal & What Is Measured

Measure the baseline performance of **V1 (`v1-naive`)** under realistic mixed traffic before making any query, index, or architecture optimizations.

Measured metrics:

- End-to-end HTTP throughput (RPS), error rate, and latency (`P50`, `P95`, `P99` threshold) per endpoint via **k6**
- Postgres query execution plans, buffer hits, and timing via **`EXPLAIN (ANALYZE, BUFFERS)`**
- API & DB pool behavior via **Prometheus + Grafana**

## 2. Environment

| Component              | Configuration                                                                                                                                     |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Target Code**        | `v1-naive` (`NODE_ENV=production`, `LOG_LEVEL=info`, `DISABLE_RATE_LIMIT=true`)                                                                   |
| **API Container**      | `1.0` CPU, `512 MB` RAM (`docker-compose.bench.yml`)                                                                                              |
| **Postgres Container** | `postgres:17-alpine`, `1.0` CPU, `1024 MB` RAM                                                                                                    |
| **Redis Container**    | `redis:7-alpine`                                                                                                                                  |
| **Load Generator**     | `grafana/k6` (Docker) on `devlog-bench_default`                                                                                                   |
| **Dataset (100K)**     | 100,000 logs across 20 users (1 heavy user = 70% / ~70K rows, 19 small users = 30%), 5 projects/user, 50 skewed tags/user, dates across 2024–2026 |
| **Dataset (500K)**     | _Skipped for laptop safety_ — 100K benchmark already reached ~90% host memory                                                                     |

## 3. Method

- **Workload Mix:**
  - `70%` `GET /api/v1/logs` (`logs_search` — common/rare/multi-word/no-match terms, filters, `newest`/`oldest`, 85% page 1 / 10% page 50 / 5% page 500)
  - `20%` `GET /api/v1/logs/:id` (`logs_read_one`)
  - `8%` `POST /api/v1/logs` (`logs_create`)
  - `2%` `PATCH /api/v1/logs/:id` (`logs_update`)
- **Load Shape:**
  - **Smoke:** `2 req/s` constant for `15s` (max `5` VUs)
  - **Ramp:** `ramping-arrival-rate` starting at `2 req/s` → `5` → `10` → `20` → `35` → `50 req/s` (max `40` VUs)
  - **Steady:** `15s` warm-up ramp → `60s` steady at `TARGET_RPS=15` (max `40` VUs)
- **Safety Thresholds (`abortOnFail: true`):** `http_req_failed < 5%`, `http_req_duration p(99) < 3000ms`
- **Held Constant:** Fixed CPU/RAM limits in `benchmarks/baseline/bench.env`, deterministic seed (`42`), `ANALYZE` run before tests.

## 4. Results (100K Dataset)

### Smoke Test (`2 req/s`, Passed)

| Endpoint        | P50 (ms) | P95 (ms) | Error Rate | Achieved RPS |
| :-------------- | -------: | -------: | ---------: | -----------: |
| **Overall**     |    183.0 |  1,578.9 |      0.00% |         2.08 |
| `logs_search`   |    274.4 |  1,591.2 |          — |            — |
| `logs_read_one` |     38.6 |     82.1 |          — |            — |
| `logs_create`   |    207.4 |    369.5 |          — |            — |
| `logs_update`   |     60.8 |     76.5 |          — |            — |

### Ramp & 3 Steady-State Runs (`TARGET_RPS=15`, Aborted by `p(99) < 3000ms`)

| Run                       | Status         | Achieved RPS | Dropped Iters | Overall P50 (ms) | Overall P95 (ms) | `logs_search` P50 / P95 (ms) | Error Rate |
| :------------------------ | :------------- | -----------: | ------------: | ---------------: | ---------------: | ---------------------------: | ---------: |
| **Ramp** (`2 → 5+ req/s`) | Aborted @ ~29s |         2.23 |             7 |            319.6 |          2,314.9 |            1,242.8 / 2,902.7 |      0.00% |
| **Steady Run 1**          | Aborted @ ~18s |         3.71 |            23 |            298.2 |          2,621.3 |              378.9 / 2,897.7 |      0.00% |
| **Steady Run 2**          | Aborted @ ~18s |         2.48 |            24 |            368.2 |          4,324.9 |            2,164.7 / 5,599.5 |      0.00% |
| **Steady Run 3**          | Aborted @ ~16s |         1.43 |            13 |            675.7 |          2,823.0 |            1,647.0 / 2,733.1 |      0.00% |

_(Note: k6 `summary.json` exports `med` and `p(95)` by default; `p(99)` is evaluated by the threshold engine and breached `3000ms` in all 4 load runs.)_

## 5. Saturation Point

- **Saturation Point at 100K rows:** **~2–4 RPS**
- At `2.08 req/s` (smoke), all requests succeed with `P95 = 1.58s`.
- As soon as arrival rate climbs past **~2.5–3.7 req/s**, Postgres query queues back up, `dropped_iterations` rises (`7–24`), `logs_search` P95 jumps to **2.7–5.6s**, and `P99` crosses **3.0s**.

## 6. Slowest Queries (`EXPLAIN (ANALYZE, BUFFERS)`)

All plans captured in `benchmarks/baseline/explains/100k-*.txt` for heavy user (`user_id = 1`, ~70K rows).

### 1. Multi-word Search (`q=docker postgres`) — **758.71 ms**

- **Why slow:** Leading-wildcard `ILIKE '%...%'` across 4 text columns cannot use a B-tree index, forcing a `Parallel Seq Scan` (`31,546` rows filtered per worker, `3,292` buffer hits) plus an in-memory sort.
- **Planned V2 Fix:** Postgres `tsvector` + GIN full-text index (or `pg_trgm` GIN index) for keyword/partial search.

### 2. Filter + Sort (`type`, `project`, `tags`, `date`, `newest`) — **80.51 ms**

- **Why slow:** Without a composite `(user_id, date DESC, id DESC)` index, Postgres runs a `Parallel Seq Scan` on `logs` (`29,525` rows filtered per worker), sorts in memory, and evaluates `Nested Loop Semi Join` for tags.
- **Planned V2 Fix:** Composite B-tree index `(user_id, date DESC, id DESC)` and `(user_id, type, date DESC)`.

### 3. Deep Pagination (`page=500`, `OFFSET 4990`) — **309.23 ms**

- **Why slow:** `OFFSET 4990` without an ordered index or keyset pagination forces Postgres to scan ~70K user rows, sort 5,000+ rows (`top-N heapsort` / `quicksort`, ~3.5 MB memory per worker), and discard 4,990 rows.
- **Planned V2 Fix:** Keyset/cursor pagination (`WHERE (date, id) < ($1, $2)`) backed by `(user_id, date DESC, id DESC)`.

### 4. Exact Count (`COUNT(*)` with `ILIKE`) — **170.49 ms**

- **Why slow:** Every paginated `GET /logs` executes a second full `Parallel Seq Scan` (`3,103` buffer hits) to compute exact `COUNT(*)`.
- **Planned V2 Fix:** Full-text GIN index + optional/cached count (or window `COUNT(*) OVER()` / estimated count).

## 7. Bottleneck Analysis

- **Verdict: DB-bound (Postgres CPU & Sequential Scans).**
- **Evidence:**
  - `logs_read_one` (primary-key lookup) stays fast (`P50 = 16.6–38.6 ms` during smoke/ramp) while `logs_search` (`P50 = 274–2,165 ms`, `P95 = 1.6–5.6 s`) dominates latency.
  - Every `GET /api/v1/logs` runs **two** sequential scans in `Promise.all` (`data` + `COUNT(*)`), totaling ~930 ms of DB work per search request on `user_id = 1`.
  - Under `1.0` CPU Postgres limit, >2–3 concurrent search requests saturate Postgres CPU before the API or connection pool saturates (`0%` HTTP errors; latency climbs purely from query queueing).

## 8. Limitations

- **Single laptop:** API, Postgres, Redis, Prometheus, Grafana, and k6 all shared one Windows/WSL2 host (90% RAM pressure prevented 500K testing).
- **Synthetic data:** Uniformly generated from a 60-word pool; real user logbooks may have different term selectivity.
- **Short windows:** Aborted steady runs ran ~16–18s due to `abortOnFail` protecting the laptop.

## 9. V2 Comparison (To Be Filled After Optimization)

| Metric (100K Dataset)            |   V1 Baseline (`v1-naive`) | V2 Optimized | Change |
| :------------------------------- | -------------------------: | -----------: | -----: |
| **Saturation Point (RPS)**       |                   ~2–4 RPS |        _TBD_ |  _TBD_ |
| **Overall P50 (ms)**             |           183.0 (at 2 RPS) |        _TBD_ |  _TBD_ |
| **Overall P95 (ms)**             |         1,578.9 (at 2 RPS) |        _TBD_ |  _TBD_ |
| **`logs_search` P50 / P95 (ms)** | 274.4 / 1,591.2 (at 2 RPS) |        _TBD_ |  _TBD_ |
| **`01-search` EXPLAIN (ms)**     |                     758.71 |        _TBD_ |  _TBD_ |
| **`03-deep-page` EXPLAIN (ms)**  |                     309.23 |        _TBD_ |  _TBD_ |
| **`04-count` EXPLAIN (ms)**      |                     170.49 |        _TBD_ |  _TBD_ |
