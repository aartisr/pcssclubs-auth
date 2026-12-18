# Local Performance Diagnostic

- **Date:** 2026-12-17
- **Command:** `npm run benchmark`
- **Runtime:** macOS, Node.js v20.15.1
- **Workload:** 100 measured authorization → callback → token-exchange flows; concurrency 4; in-process upstream-provider stub; `MemoryStore`; RS256 broker token signing.

| Metric | Result |
|---|---:|
| Successful flows | 100 / 100 |
| Failed flows | 0 |
| Duration | 105.88 ms |
| Throughput | 944.49 flows/second |
| p50 latency | 3.76 ms |
| p95 latency | 7.05 ms |
| p99 latency | 11.61 ms |
| Database pool saturation | Not applicable; memory storage |

This is a local diagnostic for the application code path, not a production-capacity claim. It excludes upstream network latency and PostgreSQL query/pool behavior. Run equivalent measurements against the selected database and deployment environment, with representative concurrency and monitoring, before setting service-level performance targets.

Rerun after the composition/snapshot review, without a concurrent build. The prior run recorded 940.38 flows/second and p50/p95/p99 of 3.65/6.98/10.91 ms; these short local runs do not establish a statistically significant performance change.
