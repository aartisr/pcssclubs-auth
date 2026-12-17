# Local Performance Diagnostic

- **Date:** 2026-12-17
- **Command:** `npm run benchmark`
- **Runtime:** macOS, Node.js v20.15.1
- **Workload:** 100 measured authorization → callback → token-exchange flows; concurrency 4; in-process upstream-provider stub; `MemoryStore`; RS256 broker token signing.

| Metric | Result |
|---|---:|
| Successful flows | 100 / 100 |
| Failed flows | 0 |
| Duration | 106.34 ms |
| Throughput | 940.38 flows/second |
| p50 latency | 3.65 ms |
| p95 latency | 6.98 ms |
| p99 latency | 10.91 ms |
| Database pool saturation | Not applicable; memory storage |

This is a local diagnostic for the application code path, not a production-capacity claim. It excludes upstream network latency and PostgreSQL query/pool behavior. Run equivalent measurements against the selected database and deployment environment, with representative concurrency and monitoring, before setting service-level performance targets.
