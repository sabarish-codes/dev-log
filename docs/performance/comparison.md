# V1 vs V2 Performance Comparison (100K Dataset)

> **Fixed Conditions:** `100,000` logs (seed `42`), API `1.0` CPU / `512M`, Postgres `1.0` CPU / `1024M`, steady rate `1.4 RPS` (3 × 120s runs).  
> _Note: V2 steady & stepped-high ran with Redis cache ON (`CACHE_ENABLED=true`); DB-level improvements without cache are shown in EXPLAIN._

## End-to-End Load Test Comparison

| Metric                                       |       V1 (`baseline-frozen`) |                  V2 (Cache ON) | Improvement                      |
| :------------------------------------------- | ---------------------------: | -----------------------------: | :------------------------------- |
| **Saturation Point**                         |                      `2 RPS` | **`16 RPS`** (clean @ `8 RPS`) | **8× higher**                    |
| **Overall P50 / P95 / P99 (ms)**             |    259.2 / 3,832.1 / 7,170.6 |       **21.2 / 118.1 / 373.6** | **12.2× / 32.4× / 19.2× faster** |
| **`logs_search` P50 / P95 / P99 (ms)**       |   762.8 / 6,165.0 / 10,010.5 |       **28.6 / 184.6 / 404.5** | **26.7× / 33.4× / 24.7× faster** |
| **`heavy_user_search` P50 / P95 / P99 (ms)** | 1,550.4 / 7,310.2 / 10,733.1 |       **36.3 / 265.6 / 422.3** | **42.7× / 27.5× / 25.4× faster** |
| **`logs_read_one` P50 / P95 / P99 (ms)**     |         19.4 / 385.0 / 714.3 |          **6.3 / 11.2 / 22.4** | **3.1× / 34.4× / 31.9× faster**  |
| **`logs_create` P50 / P95 / P99 (ms)**       |       38.6 / 746.7 / 1,775.1 |         **18.4 / 30.6 / 32.7** | **2.1× / 24.4× / 54.3× faster**  |
| **`logs_update` P50 / P95 / P99 (ms)**       |        132.4 / 429.1 / 451.0 |         **15.5 / 19.9 / 20.4** | **8.5× / 21.6× / 22.1× faster**  |
| **Postgres Avg CPU @ 1.4 RPS**               |        53.77% (peak 109.05%) |                      **6.96%** | **7.7× lower**                   |

## `EXPLAIN (ANALYZE, BUFFERS)` Comparison (No Cache, Heavy User ~70K Rows)

| Query                                           | V1 (`baseline-frozen`) |   V2 (Final) | Speedup   |
| :---------------------------------------------- | ---------------------: | -----------: | :-------- |
| **`01-search`** (`docker postgres`)             |              758.71 ms | **47.54 ms** | **16.0×** |
| **`02-filter-sort`** (`type+project+tags+date`) |               80.51 ms |  **1.42 ms** | **56.7×** |
| **`03-deep-page`** (page 500 / keyset)          |              309.23 ms |  **0.49 ms** | **631×**  |
| **`04-count`** (`COUNT(*)` with search)         |              170.49 ms | **16.92 ms** | **10.1×** |
| **`05-exact-phrase`** (`"docker container"`)    |            _N/A in V1_ | **25.47 ms** | —         |
