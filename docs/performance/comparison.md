# V1 vs V2 Performance Comparison (100K Dataset)

> **Fixed Conditions:** `100,000` logs (seed `42`), API `1.0` CPU / `512M`, Postgres `1.0` CPU / `1024M`, steady rate `1.4 RPS` (`15s` warm-up excluded + `120s` steady).  
> _Note: Earlier V2 headline numbers were **cache ON** (`CACHE_ENABLED=true`). Because V1 was already queueing at `1.4 RPS`, end-to-end latency multipliers depend on the arrival rate — **`EXPLAIN (ANALYZE, BUFFERS)` times are the cleanest apples-to-apples database comparison**._

## End-to-End Load Test Comparison (`1.4 RPS` Steady + Stepped Saturation)

| Metric                                       |       V1 (`baseline-frozen`) |                           V2 (Cache OFF, 3-run mean) |                           V2 (Cache ON, 3-run mean) |
| :------------------------------------------- | ---------------------------: | ---------------------------------------------------: | --------------------------------------------------: |
| **Saturation Point**                         |                      `2 RPS` | **`16 RPS`** (clean @ `8 RPS`, `107` dropped @ `16`) | **`16 RPS`** (clean @ `8 RPS`, `17` dropped @ `16`) |
| **Overall P50 / P95 / P99 (ms)**             |    259.2 / 3,832.1 / 7,170.6 |                             **20.2 / 121.0 / 316.2** |               **21.2 / 118.1 / 373.6** _(cache ON)_ |
| **`logs_search` P50 / P95 / P99 (ms)**       |   762.8 / 6,165.0 / 10,010.5 |                             **24.3 / 153.3 / 360.8** |               **28.6 / 184.6 / 404.5** _(cache ON)_ |
| **`heavy_user_search` P50 / P95 / P99 (ms)** | 1,550.4 / 7,310.2 / 10,733.1 |                             **30.4 / 233.9 / 408.7** |               **36.3 / 265.6 / 422.3** _(cache ON)_ |
| **Postgres Avg CPU @ `1.4 RPS`**             |        53.77% (peak 109.05%) |                            **7.23%** (`6.32%–8.17%`) |                           **6.96%** (`6.32%–7.89%`) |
| **Cache Hit Rate (pool = 12 terms)**         |                          N/A |                                    **0% (disabled)** | **0.16%** (`1` hit / `637` misses in dedicated run) |

### DB Work vs Redis Cache Contribution

- **Database optimizations (V1 → V2 Cache OFF)** delivered virtually **all** of the steady-state improvement: overall P95 dropped **3,832.1 → 121.0 ms** (`31.7×`), `logs_search` P95 dropped **6,165.0 → 153.3 ms** (`40.2×`), Postgres CPU dropped **53.77% → 7.23%** (`7.4×`), and saturation rose **2 → 16 RPS** (`8×`).
- **Redis cache (V2 Cache OFF → V2 Cache ON)** added negligible steady-state difference at `1.4 RPS` (`20.2 → 21.2 ms` P50, `121.0 → 118.1 ms` P95; dedicated cache-ON run `19.2 / 119.0 / 225.1 ms` with `0.16%` hit rate) because the workload mixes 12 search terms across random filters and performs 10% writes (bumping the heavy user's `cache:v:1` key every ~10s).

## `EXPLAIN (ANALYZE, BUFFERS)` Comparison (No Cache, Heavy User ~70K Rows)

| Query                                           | V1 (`baseline-frozen`) |   V2 (Final) | Speedup   |
| :---------------------------------------------- | ---------------------: | -----------: | :-------- |
| **`01-search`** (`docker postgres`)             |              758.71 ms | **47.54 ms** | **16.0×** |
| **`02-filter-sort`** (`type+project+tags+date`) |               80.51 ms |  **1.42 ms** | **56.7×** |
| **`03-deep-page`** (page 500 / keyset)          |              309.23 ms |  **0.49 ms** | **631×**  |
| **`04-count`** (`COUNT(*)` with search)         |              170.49 ms | **16.92 ms** | **10.1×** |
| **`05-exact-phrase`** (`"docker container"`)    |            _N/A in V1_ | **25.47 ms** | —         |

## Caveats & Open Gaps

- End-to-end multipliers at `1.4 RPS` reflect V1 already queueing; `EXPLAIN` timings isolate pure query improvement.
- **Write cost was not isolated** in a write-only benchmark (GIN + composite index maintenance was only observed inside the mixed `1.4 RPS` workload).
- **The bottleneck at `16 RPS` was not identified** (no `docker-stats` or Grafana capture was run at `16 RPS` saturation).
