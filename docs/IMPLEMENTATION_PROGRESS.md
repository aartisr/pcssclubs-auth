# Implementation Progress

This is the running status for [docs/IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md). Update it at the end of every implementation slice with evidence, validation results, blockers, and the next ready slice.

## Status summary

- **Current slice:** Slice 7 — End-to-end verification and rollout; composition review S7-T07 complete
- **Overall status:** In progress
- **Production readiness:** Not production-ready; PostgreSQL integration, configured OIDC provider, independent relying-party validation, production performance baseline, and staging/rollback rehearsal remain.
- **Last updated:** 2026-12-17

## Baseline

- Repository starts as a TypeScript/Hono service with an in-memory `Store` implementation and no PostgreSQL adapter.
- The HTTP server currently constructs the memory store directly; `AUTH_STORAGE` is not yet used to select an adapter.
- `npm run typecheck` passed before implementation work.
- No test script or test suite was present at baseline.
- Existing plan describes the production model and acceptance criteria; the detailed slice sequence and traceability baseline are in Section 13 of `docs/IMPLEMENTATION_PLAN.md`.

## Slice tracker

| Slice | Status | Summary | Evidence |
|---|---|---|---|
| 0 — Baseline and developer workflow | Complete | Recorded baseline; added a focused test command and setup/migration guidance. | `npm run typecheck`, `npm run build`, and `npm test` pass. |
| 1 — Storage port and durable PostgreSQL adapter | Implementation complete; integration pending | Database-neutral port, PostgreSQL adapter, migrations, and startup schema checks. | Typecheck/build/tests pass; needs a real PostgreSQL migration/adapter run. |
| 2 — Secure authorization transaction and code exchange | Complete | Persisted single-use flows, encrypted upstream verifier, verified identity policy, S256 PKCE, atomic code binding. | End-to-end Hono route tests cover redirect/state/nonce/PKCE/replay. |
| 3 — Broker sessions and logout lifecycle | Complete | Opaque hashed central sessions, `__Host-` cookies on HTTPS, session reuse/revocation, allowlisted logout. | Route tests cover cookie flags, session reuse, denied redirect, and logout. |
| 4 — Client onboarding and secret lifecycle | Implementation complete; integration pending | PostgreSQL CLI provisioning, client disable/enable, overlapping secret rotation, audit events. | Memory-store contract tests pass; PostgreSQL execution awaits a database. |
| 5 — Standards-compliant OIDC tokens and discovery | Implementation complete; relying-party validation pending | RS256 ID/access tokens, JWKS, userinfo, stable key loading, and overlapping signing-key rotation. | Token signature/claims and old-key overlap tests pass; verify with an independent OIDC relying party before launch. |
| 6 — Operations, abuse controls, and deployment | Implementation complete; host runtime verified | Added shared PostgreSQL rate limits, privacy-safe request telemetry, health probes, bounded cleanup, graceful shutdown, a Node/container path, and optional Vercel wiring. | Node and container health/discovery smoke checks pass; Podman image build used corporate registry secrets; Vercel and PostgreSQL deployment checks remain. |
| 7 — End-to-end verification and rollout | In progress; S7-T01/S7-T07 complete, S7-T02/S7-T03 advanced locally | Shared adapter contracts, independent injectable service composition/lifecycle, explicit configuration loading, and a local authorization/token benchmark. | Latest `npm test`: 55 passed, 0 failed, 1 PostgreSQL contract skipped; benchmark: 100/100 successful at concurrency 4. PostgreSQL execution, production performance, provider, staging and rollback remain outstanding. |

## Decisions and constraints

- The first durable adapter is PostgreSQL; protocol and HTTP code remain behind the database-neutral `Store` contract.
- Database vendor remains configurable at the adapter boundary. The first implementation does not add a second database adapter prematurely.
- Database migrations are an explicit deployment step rather than an implicit schema mutation during normal server startup.
- The existing in-memory mode remains useful for local flow development but is not a production fallback.
- Hosting portability targets Node.js-compatible hosts: use the shared Hono Fetch application through the Node/container runtime; Vercel is an optional thin adapter. Edge runtimes without the current Node.js database/crypto APIs are not supported.
- Performance targets will be set only after repeatable measurements on representative deployment infrastructure.
- Production OIDC tokens use a stable RSA key; previous signing keys remain in JWKS during a controlled overlap window.
- Client secrets are random high-entropy values, stored only as SHA-256 hashes, and can overlap during planned rotation.
- Service composition uses explicit factory injection with the existing `Store`, `UpstreamOidc`, and `TokenService` ports. Host adapters own process caching, transport metadata, and scheduling; no DI framework or dynamic plugin registry is required.
- A service owns its initialized store, including an injected one; hosts drain requests before calling the service's idempotent `close()`. Configuration imports have no environment-loading side effects.

## Slice 1 work log

### Started

- Expanded the existing implementation plan with ordered slices, explicit exit gates, quality requirements, and requirement-to-evidence mapping.
- Confirmed the baseline typecheck succeeds.

### Implementation

- Split the storage domain contract, token utilities, and memory adapter into separate modules while retaining the existing storage barrel.
- Added PostgreSQL persistence for clients, users, authorization codes, and sessions, plus an ordered initial schema migration and repeat-safe, advisory-locked migration command.
- Wired validated memory/PostgreSQL selection, startup connectivity checks, pool configuration, production rejection of memory mode, and graceful storage shutdown.
- Kept a disabled user's status unchanged during identity upsert, and aligned expired-code handling between memory and PostgreSQL.
- Added memory-store tests for disabled-user preservation, single-use codes, and expired codes.
- Added PostgreSQL setup instructions without changing the existing environment example.

## Slice 2 — Secure authorization transaction and code exchange

### Implementation

- Extracted app composition from the server entry point and moved upstream OIDC calls behind a testable adapter; successful discovery is cached per process.
- Replaced process-local flow state with expiring single-use storage. The broker now generates independent upstream state, hashes state at rest, and encrypts the upstream PKCE verifier using the configured 32-byte session key.
- Required exact client/redirect matching, response type `code`, downstream `state`, `nonce`, S256 challenge, supported scopes, and bounded opaque values.
- Bound code consumption atomically to the expected client, exact redirect, PKCE challenge, expiry, and one-time use.
- Required verified email when domain allowlisting is configured and preserved disabled accounts during identity refresh.

## Slice 3 — Broker sessions and logout lifecycle

### Implementation

- Created opaque central sessions after upstream identity validation; only session hashes are stored.
- Added host-only `__Host-` cookies for HTTPS origins, HttpOnly/SameSite=Lax attributes, bounded lifetime, account switching revocation, and session reuse at `/authorize`.
- Added session revocation and exact client logout-URI validation.

## Slice 4 — Client onboarding and secret lifecycle

### Implementation

- Added PostgreSQL client provisioning, rotation, enable, and disable CLI commands. Generated client secrets are printed once and only hashes are persisted.
- Added overlapping client-secret rotation with an expiry window and immediate client disablement.
- Added transactional administrative audit records for create/rotate/enable/disable operations; audit metadata excludes secrets.

## Slice 5 — Standards-compliant tokens and discovery

### Implementation

- Replaced unsigned base64 JSON with RS256 ID and access JWTs; added issuer, audience, subject, expiry, issue time, nonce, and scope claims.
- Added discovery metadata, JWKS, and scope-filtered userinfo.
- Require stable RSA private keys for PostgreSQL/production mode; memory-only development can generate an ephemeral key.
- Support overlapping signing keys in `AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS`; tests verify old tokens while an overlap key is published and reject them after retirement.

## Slice 6 — Operations, abuse controls, and deployment

### Implementation

- Added request body bounds for token exchange, no-store headers on callback/token/userinfo responses, bounded PostgreSQL pool settings, schema readiness checks, and graceful shutdown.
- Added structured privacy-safe error logs using method, path, and error name only; query strings and request credentials are omitted.
- Started operational docs for client/signing-key rotation and operator attribution.
- Added fixed-window shared rate limiting for authorize, callback, token, userinfo, and logout routes; PostgreSQL counters are atomic and retain no raw client address.
- Added separate liveness/readiness health endpoints, a PostgreSQL health query, and periodic bounded cleanup for expired flow/code/session/rate-limit records.
- Added validated listen-port handling, graceful idle-connection drain, and a 10-second forced-close bound during shutdown.
- Added PostgreSQL connect/statement timeouts and database-clock-aligned fixed windows so multi-instance counters do not rely on synchronized application-host clocks.
- Added fixed-label request completion telemetry for sensitive operations with response status and duration, without query strings or user-supplied identifiers.
- Extended the operations runbook with provider-neutral migration/rollback and backup/restore procedures, rehearsal guidance, and baseline alert thresholds.
- Added Vercel's Hono entrypoint and a cached asynchronous service factory shared with the standalone Node server.
- Added a Vercel daily cron route for authenticated bounded cleanup and documented required production/preview environment configuration.
- Added a multi-stage Node 22 container build, an unprivileged runtime user, health-probe guidance, and corporate npm configuration/credentials mounted only as build secrets.
- Kept memory storage available for local development while retaining the production rejection; documented that interactive login still requires a reachable upstream provider.

### Validation

- `npm run typecheck` — passed.
- `npm run build` — passed.
- At the end of Slice 1, `npm test` passed (3 tests).
- PostgreSQL integration/migration execution — not run: local `psql` and `pg_isready` tools are unavailable, and no disposable database endpoint was configured.
- Before the current operations slice, 11 tests passed, including mocked-provider authorization, signed token verification, session/logout, code replay, and client-secret overlap.
- `npm audit --omit=dev` — clean after updating `@hono/node-server` to 2.1.11 and Zod to 4.6.7. The advisory tool’s final scan reported no known CVEs.
- Final clean install: `npm ci` — passed; zero reported vulnerabilities.
- Final verification: `npm run typecheck`, `npm run build`, and `npm test` — passed; all 11 tests passed.
- `npm audit --omit=dev` — clean; `npm ls` confirms `@hono/node-server@2.1.11` and `zod@4.6.7`.
- Final Slice 6 validation: `npm run typecheck`, `npm run build`, and `npm test` pass; 14 tests pass. `npm audit --omit=dev` reports zero vulnerabilities.
- Vercel wiring validation: `npm ci`, typecheck, build, and JSON config validation passed; all 16 tests passed, including a Vercel-entrypoint request using its client-IP adapter. `npm audit --omit=dev` reported zero vulnerabilities.
- Before the composition review, regression suite: `npm test` — exit 0; 44 passed, 0 failed, 1 skipped (the opt-in PostgreSQL contract because `TEST_DATABASE_URL` is not configured). `npm run build` and `npm run typecheck` — passed; typecheck includes source, tests, and the benchmark.
- Regression coverage includes successful upstream and broker token flows, provider signature/state/nonce/issuer/audience failures, authorization parameter ambiguity, PKCE, client-secret expiry/disablement, session/logout, disabled and unverified users, userinfo scopes, body limits, health, cleanup authentication, token-key rotation, and memory-store concurrency/replay.
- Added one shared storage contract for client rotation/disablement, stable user identity and disabled status, flow expiry/single-use, authorization-code binding and concurrent redemption, session revocation/expiry, and isolated rate-limit buckets. It runs against memory by default; with `TEST_DATABASE_URL`, it applies all checked-in migrations in a uniquely named disposable schema and runs the same assertions against PostgreSQL before dropping the schema.
- Local performance diagnostic ([docs/PERFORMANCE_BASELINE.md](./PERFORMANCE_BASELINE.md)): `npm run benchmark` completed 100/100 authorization → callback → token-exchange transactions at concurrency 4 on Node v20.15.1; throughput 940.38 transactions/second; p50 3.65 ms, p95 6.98 ms, p99 10.91 ms. This was rerun without another build running concurrently. It uses `MemoryStore` and an in-process provider stub; it is not a PostgreSQL or production capacity result.
- Runtime checks: standalone Node and the production container returned 200 for readiness and OIDC discovery. Podman built the image using corporate npm registry credentials through BuildKit secrets; install audit reported zero vulnerabilities. Verified the image runs as `node` and contains no npm config files.
- Environment gaps: Docker and `psql` are unavailable; Podman is available. `TEST_DATABASE_URL` and `DATABASE_URL` are unset, and no local PostgreSQL image is cached. The PostgreSQL contract therefore skipped; no live PostgreSQL migration/adapter or pool-saturation run occurred. No corporate identity provider, independent relying party, or staging credentials were configured.

### Blockers / follow-up

- Run all migrations and the shared adapter/admin contract against a disposable PostgreSQL instance before claiming durable persistence is integration-verified.
- Validate the discovery/token/userinfo flow with an independent relying party and the configured corporate OIDC provider; the local signed test issuer is not a substitute.
- Run migration 005 and the rate-limit/cleanup/readiness adapter behavior against real PostgreSQL before claiming distributed enforcement verified.
- Run `TEST_DATABASE_URL=<disposable PostgreSQL URL> npm test`; the isolated-schema adapter contract and migrations are implemented but not yet executed in this environment.
- Repeat the benchmark against a PostgreSQL-backed service and representative deployment before treating its local memory figures as a performance baseline.
- Apply migrations and validate the chosen host's trusted client-IP handling, scheduler, and external OIDC provider in staging before promotion. Vercel Preview/Cron validation is needed only if Vercel is selected.
- Tune alert thresholds, rehearse provider-specific recovery, and capture performance baselines before production.

### Slice 7 acceptance handoff

- **Locally verified:** replay/wrong-binding/PKCE rejection, disabled-user rejection, logout/session revocation, provider signature/issuer/audience/nonce checks, and token issuance through the isolated test issuer.
- **Not covered by this broker repository:** Robotics Team view/edit separation and application-local editor authorization. Those checks must run in the Robotics app; the broker must not become the source of club editor permissions.
- **Blocked on staging access:** corporate-provider interoperability, account switching in Robotics, deployment ingress/client-IP behavior, external scheduler credentials, backup/restore, and rollback rehearsal.
- **Not approved for production:** the PostgreSQL contract and pool-aware performance run are still open, as are the staging and Robotics migration gates above.

## Composition and adapter substitutability review — S7-T07

### Findings and implementation

- The service factory was private and process-cached, binding all callers to the first configuration and address resolver. Exported `createService({ config, resolveClientAddress, store?, upstream?, tokens? })`; each call now has independent composition, with optional adapters using the existing typed ports. Vercel alone retains per-warm-instance caching and retries failed initialization; Node creates one explicit instance.
- Configuration imports previously loaded files and storage/token safeguards consulted ambient `NODE_ENV`. Moved file loading to explicit runtime/CLI entrypoint calls and included `NODE_ENV` in validated configuration. Importing the core no longer changes the environment.
- Added service-owned, once-only storage closure, including concurrent callers and rejected closure attempts. Initialization failures still release storage; initialization and cleanup failures are both preserved.
- Memory identity upsert previously yielded between lookup and insertion, allowing concurrent calls to create different IDs for one identity. Added an issuer/subject index and a synchronous lookup/write section; lookup is now direct rather than a full user scan.
- Memory records previously retained/exposed mutable arrays and objects, unlike PostgreSQL serialization. Snapshot writes/reads now protect client allowlists/secrets, users, flows, codes, and sessions. Documented atomicity and snapshot requirements on the storage port and in the extension guide.
- Kept endpoint behavior and existing built-in defaults; did not add dependencies, a DI container, a plugin registry, or speculative route/file rearrangements. Updated clean-checkout instructions to use approved environment injection without requiring a copied template.

### Verification

- New tests were run before implementation: the factory export was unavailable, concurrent identity upserts produced eight different IDs, and client/code snapshot assertions failed. The corresponding tests pass after the fixes.
- `npm test`: **55 passed, 0 failed, 1 skipped**. The skip remains the PostgreSQL contract without `TEST_DATABASE_URL`.
- `npm run typecheck` and `npm run build`: passed.
- New coverage: independent instances, complete flow with injected adapters, initialization/cleanup failure preservation, repeated/concurrent closure, explicit production safeguards, side-effect-free config imports, environment-file precedence, Vercel initialization retry/concurrent requests, concurrent identity upserts, and mutable-record isolation.
- Compiled Node runtime smoke from a temporary working directory: `/health`, `/health/live`, `/health/ready`, discovery, and JWKS returned 200 with expected response shapes; `SIGTERM` drained and exited 0. The helper process was stopped.
- Uncontended local benchmark rerun: **100/100** flows, concurrency **4**, **944.49 flows/s**, p50 **3.76 ms**, p95 **7.05 ms**, p99 **11.61 ms**. Memory/stub diagnostic only; not a statistically established performance improvement or production capacity claim.
- Existing container evidence predates this review; the current source was built and Node-smoke-tested, not rebuilt into a new container. PostgreSQL, corporate-provider, independent-client, and staging/rollback gates remain unchanged.
