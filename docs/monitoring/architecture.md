# Monitoring (Prometheus + Grafana)

## Architecture

- **Local (`docker-compose.yml`):** Runs `postgres`, `redis`, `prometheus`, and `grafana` in Docker; the API runs on the host (`localhost:3000`) and Prometheus scrapes `host.docker.internal:3000/metrics`.
- **Production (`docker-compose.prod.yml` + `monitoring/production/docker-compose.yml`):** `nginx`, `api`, `prometheus`, and `grafana` share the `devlog_net` Docker network. Only `nginx` (`80`/`443`) is public; `/metrics` returns `403` through Nginx and is scraped internally by Prometheus at `http://api:3000/metrics`.
- **Resource Limits:** API CPU and memory limits are defined in `x-api-resources` at the top of `docker-compose.prod.yml`.

## Start & View (Local)

```bash
docker compose up -d
pnpm --filter api dev
```

| Service        | URL                     | Notes                                                                     |
| :------------- | :---------------------- | :------------------------------------------------------------------------ |
| **Grafana**    | `http://localhost:3001` | Login `admin` / `admin` → **Dashboards → dev-log → dev-log API Overview** |
| **Prometheus** | `http://localhost:9090` | Check **Status → Targets** (`api` = `UP`)                                 |
| **API**        | `http://localhost:3000` | Exposes `/metrics` locally for Prometheus                                 |

## Dashboard Panels (`dev-log API Overview`)

Auto-provisioned on startup from `monitoring/grafana/provisioning/dashboards/api-overview.json`.

| Panel                                 | Metric(s)                                                                              | What It Means                                                                                                                        |
| :------------------------------------ | :------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **Requests per Second (RPS)**         | `http_requests_total`                                                                  | Request throughput grouped by HTTP method and route pattern (e.g. `/api/v1/logs/:id`).                                               |
| **HTTP Error Rate (%)**               | `http_requests_total{status=~"4..\|5.."}`                                              | Percentage of requests returning `4xx` (client errors) or `5xx` (server errors).                                                     |
| **Latency P50 / P95 / P99 per Route** | `http_request_duration_seconds_bucket`                                                 | Median (`P50`), 95th (`P95`), and 99th (`P99`) percentile API response times per route.                                              |
| **DB Query Time (P50 / P95)**         | `db_query_duration_seconds_bucket`                                                     | Median and 95th percentile Postgres query duration grouped by SQL operation (`select`, `insert`, `update`, `delete`, `transaction`). |
| **DB Pool In Use & Waiting**          | `db_pool_connections_total`, `db_pool_connections_idle`, `db_pool_connections_waiting` | Active connections (`total - idle`), idle connections, and requests queued waiting for a pool connection.                            |
