<div align="center">

# Developer Logbook

**Capture it once. Find it when you need it.**

A logbook for the bugs that cost you time, load-tested with **100,000 entries** and optimized with measurements.

[![CI](https://github.com/sabarish-codes/dev-log/actions/workflows/ci.yml/badge.svg)](https://github.com/sabarish-codes/dev-log/actions/workflows/ci.yml)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)
![k6](https://img.shields.io/badge/k6-7D64FF?style=flat-square&logo=k6&logoColor=white)

<!-- TODO after deploy: replace the two URLs below -->

[**Live demo**](https://YOUR-APP-URL) · [API docs](https://YOUR-API-URL/docs) · [Engineering story](#the-engineering-story) · [Decisions](#decisions-and-trade-offs) · [Docs](#docs)

<br>

<!-- TODO: add docs/images/demo.gif (a 20-second recording of search + filters) -->
<img src="docs/images/demo.gif" alt="Searching and filtering logs in Developer Logbook" width="820">

<br><br>

<table>
  <tr>
    <td align="center" width="260">
      <h3>759 → 48 ms</h3>
      one search query<br>
      <sub>100K logs</sub>
    </td>
    <td align="center" width="260">
      <h3>2 → 16 req/s</h3>
      traffic before it slows down<br>
      <sub>same 1-CPU database</sub>
    </td>
    <td align="center" width="260">
      <h3>54% → 7%</h3>
      database CPU<br>
      <sub>at the same traffic</sub>
    </td>
  </tr>
</table>

<sub>Measured with k6 on one laptop.</sub>

</div>

<br>

## The engineering story

| 1 · Build                                                                             | 2 · Break it                                                                                                | 3 · Fix it                                                               | 4 · Prove it                                                |
| :------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------- | :---------------------------------------------------------- |
| A full-stack app: auth, CRUD, search, filters, sort and pagination. Simple on purpose | Seeded **100K logs** and load-tested with k6. Every search ran **two full table scans** on a 1-CPU database | Full-text search, keyset pagination, composite indexes and a Redis cache | Same test, same hardware, `EXPLAIN` plans and saved results |

### Why it was slow

```mermaid
flowchart LR
    req["One search request"] --> q1["Query 1: the list<br/>scans about 70K rows"]
    req --> q2["Query 2: the count<br/>scans them all again"]
    q1 --> pg["Postgres<br/>limited to 1 CPU"]
    q2 --> pg
    pg --> queue["Above about 2 req/s<br/>requests line up"]
    queue --> slow["P95 = 3.8 s<br/>search P95 = 6.2 s"]
    api["API: about 8% CPU<br/>pool: almost no waiting"] -.->|"not the bottleneck"| pg

    classDef bad fill:#ffe3e3,stroke:#d63031,color:#3b0a0a
    classDef ok fill:#e0f7e5,stroke:#27a844,color:#0a3b17
    class q1,q2,pg,queue,slow bad
    class api ok
```

<div align="center">
<table>
  <tr>
    <td align="center">
      <img src="benchmarks/baseline/evidence/grafana-db-time.png" alt="Grafana: database query time during the V1 load test" width="420"><br>
      <sub>V1 under load: database query time dominates each request</sub>
    </td>
    <td align="center">
      <img src="benchmarks/baseline/evidence/grafana-pool-waiting.png" alt="Grafana: connection pool waiting during the V1 load test" width="420"><br>
      <sub>V1 under load: the connection pool is barely waiting</sub>
    </td>
  </tr>
</table>
</div>

### What I changed

```mermaid
flowchart LR
    s1["Search<br/>leading-wildcard ILIKE<br/>scans every row"] --> f1["Full-text search<br/>GIN index"] --> r1["Index lookup<br/>Bitmap Index Scan"]
    s2["Filter + sort<br/>scan, then sort"] --> f2["Composite indexes<br/>user, type, date, id"] --> r2["Index scan<br/>no sort step"]
    s3["Deep page<br/>OFFSET reads and drops<br/>4,990 rows"] --> f3["Keyset cursor<br/>on date and id"] --> r3["Starts where<br/>the last page ended"]
    s4["Count<br/>full scan on<br/>every search"] --> f4["Capped count<br/>at most 10,001 rows"] --> r4["Counts a small slice<br/>shown as 10,000+"]
    s5["Repeated reads<br/>hit the database again"] --> f5["Redis cache<br/>per-user versioned keys"] --> r5["0.16% hit rate in my test<br/>no measurable gain"]

    classDef slow fill:#ffe3e3,stroke:#d63031,color:#3b0a0a
    classDef fix fill:#e3edff,stroke:#2d5bd6,color:#0a1d4a
    classDef fast fill:#e0f7e5,stroke:#27a844,color:#0a3b17
    classDef note fill:#fff4d6,stroke:#d9a400,color:#4a3600
    class s1,s2,s3,s4,s5 slow
    class f1,f2,f3,f4,f5 fix
    class r1,r2,r3,r4 fast
    class r5 note
```

**The same queries, before and after** <sub>(`EXPLAIN ANALYZE`, a user with about 70K logs, bars scaled per query)</sub>

```text
Search "docker postgres"            V1  ████████████████████████████████████████  759 ms
                                    V2  ██▌                                        48 ms

Filter + sort                       V1  ████████████████████████████████████████   81 ms
                                    V2  ▌                                         1.4 ms

Page 500 (keyset, not OFFSET)       V1  ████████████████████████████████████████  309 ms
                                    V2  ▏                                         0.5 ms

Count with search                   V1  ████████████████████████████████████████  170 ms
                                    V2  ████                                       17 ms
```

**Under load: 1.4 requests per second, 3 runs of 120 s each**

|                              |       V1 |           V2 |
| :--------------------------- | -------: | -----------: |
| P95 latency, all requests    | 3,832 ms |   **121 ms** |
| P95 latency, search          | 6,165 ms |   **153 ms** |
| Postgres CPU                 |      54% |       **7%** |
| Traffic before it slows down |  2 req/s | **16 req/s** |

<sub>V2 is shown without the cache. With it on, the numbers are the same within the run-to-run spread (118 ms P95). P95 means 95% of requests were faster than this.</sub>

> **Honest note.** One laptop, 100K synthetic logs. Not measured: the write cost of the new indexes, what limits the system at 16 req/s, and 500K logs. Method and limits are in the [performance docs](docs/performance/).

---

## Decisions and trade-offs

| Decision                                                       | Why                                                                                                                                     | What it costs                                                                |
| :------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------- |
| **Composite foreign keys on `(id, user_id)`**                  | The database itself stops a log from pointing at another user's project or tag, so an API bug cannot break ownership                    | An extra unique index per table                                              |
| **Measure before optimizing**                                  | My first guess for the fix order was wrong. The data put search first, so I changed the plan                                            | A day spent on a baseline before any fix                                     |
| **Full-text search with the `simple` config and prefix terms** | Whole words, word starts and phrase search. It keeps error codes like `econnrefused` intact, where the `english` config would stem them | Matching in the middle of a word is gone                                     |
| **Keyset pagination**                                          | Page 500 costs the same as page 1                                                                                                       | No jumping to arbitrary pages                                                |
| **Keep the Redis cache on, behind a flag**                     | A 150 ms timeout falls back to Postgres if Redis is slow or down, so it cannot break reads, and the flag turns it off                   | It gave no measurable gain on my test workload, and it uses Upstash commands |
| **A log that is not yours returns 404**                        | It does not reveal which ids belong to other users                                                                                      | None worth noting                                                            |

**Trade-offs I accepted**

- Search matches from the start of a word. `auth` finds `authentication`, but `base` no longer finds `database`
- Paging is Previous and Next, and counts above 10,000 show `10,000+`
- About 23 MB of new indexes at 100K logs, plus extra work on every write
- No typo tolerance. Exact words, word starts and phrases only

---

## What it does

| Capture                                               | Retrieve                                    | Account                                                |
| :---------------------------------------------------- | :------------------------------------------ | :----------------------------------------------------- |
| Four log types: `bug`, `error`, `config`, `discovery` | Search across title, error, context and fix | JWT authentication                                     |
| Error, what happened, the fix, link, date, time spent | Filter by type, project, tags and dates     | One-click demo account                                 |
| Projects and tags created as you log                  | Sort, paginate, and keep it all in the URL  | Each log belongs to one user, enforced by the database |

Search: `docker timeout` finds both words · `auth` finds word starts · `"connection pool"` finds the exact phrase.

## Architecture

```mermaid
flowchart LR
    user(["User"]) --> cdn["React app<br/>CDN"]
    cdn -->|"HTTPS · JWT"| nginx
    subgraph ec2["AWS EC2 · Docker"]
        nginx["Nginx<br/>TLS"] --> api["Express API<br/>private"]
    end
    api --> pg[("PostgreSQL<br/>AWS RDS")]
    api -.->|"cache"| redis[("Redis<br/>Upstash")]
```

Five tables, with composite foreign keys so a log can never point at another user's project or tag. The data model is in [`docs/idea-to-code`](docs/idea-to-code/).

## Stack

![React](https://img.shields.io/badge/React_19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind_v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![TanStack Query](https://img.shields.io/badge/TanStack_Query-FF4154?style=flat-square&logo=reactquery&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js_24-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=flat-square&logo=express&logoColor=white)
![Drizzle](https://img.shields.io/badge/Drizzle_ORM-C5F74F?style=flat-square&logo=drizzle&logoColor=black)
![Zod](https://img.shields.io/badge/Zod-3E67B1?style=flat-square&logo=zod&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)
![Nginx](https://img.shields.io/badge/Nginx-009639?style=flat-square&logo=nginx&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)
![Jest](https://img.shields.io/badge/Jest-C21325?style=flat-square&logo=jest&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white)
![k6](https://img.shields.io/badge/k6-7D64FF?style=flat-square&logo=k6&logoColor=white)
![Prometheus](https://img.shields.io/badge/Prometheus-E6522C?style=flat-square&logo=prometheus&logoColor=white)
![Grafana](https://img.shields.io/badge/Grafana-F46800?style=flat-square&logo=grafana&logoColor=white)

Tests run on every pull request in GitHub Actions: lint, typecheck, unit and integration tests against a real database, and the build.

## Docs

- [Requirements, data model and API design](docs/idea-to-code/)
- [Performance write-ups: baseline, V2 and the comparison](docs/performance/)
- [Benchmark scripts and how to rerun them](benchmarks/baseline/README.md)

<details>
<summary><b>How it was measured</b></summary>

<br>

|              |                                                                                                                               |
| :----------- | :---------------------------------------------------------------------------------------------------------------------------- |
| **Data**     | 100,000 logs, 20 users (one heavy user with about 70% of the rows), 5 projects and 50 skewed tags per user, fixed random seed |
| **Hardware** | Intel Core i3-1005G1 (4 threads), 7.8 GB RAM, Docker Desktop on Windows with WSL2                                             |
| **Limits**   | API: 1 CPU and 512 MB. Postgres: 1 CPU and 1 GB. Same for every run                                                           |
| **Workload** | 70% list and search, 20% read one log, 8% create, 2% update                                                                   |
| **Load**     | A stepped ladder to find the breaking point, then steady runs at 1.4 req/s (15 s warm-up, 120 s measured, 3 runs)             |
| **Evidence** | k6 summaries, `docker stats`, Grafana screenshots and `EXPLAIN` plans, each saved with its settings and git commit            |

**Limits of these numbers**

- One laptop ran the API, database, Redis, Prometheus, Grafana and k6 together
- The data is synthetic, from a 60-word vocabulary
- Only 100K logs were tested. 500K did not fit in the laptop's memory
- The V1 script was frozen, so V2 ran the identical test

</details>

<details>
<summary><b>Deployment</b></summary>

<br>

<!-- TODO after deploy: confirm each line is true -->

- Frontend: static build on a CDN
- Server: one AWS EC2 instance. Nginx handles HTTPS, and the API runs in Docker, reachable only through Nginx
- Database: AWS RDS for PostgreSQL. Cache: Redis on Upstash
- Images: built by GitHub Actions on a version tag and stored in GitHub Container Registry
- Migrations: applied by a small runner shipped inside the API image

</details>

<details>
<summary><b>Run it locally</b></summary>

<br>

<!-- TODO: verify these commands against the package.json scripts -->

```bash
git clone https://github.com/sabarish-codes/dev-log.git
cd dev-log

cp .env.example .env
cp apps/api/.env.example apps/api/.env

docker compose up -d                 # Postgres and Redis
pnpm install
pnpm --filter api db:migrate
pnpm --filter api db:seed            # a dev user and sample logs
pnpm dev                             # web and api
```

</details>

<br>

<div align="center">

</div>
