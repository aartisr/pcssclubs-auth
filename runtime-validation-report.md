# Runtime Validation Report

**Generated:** 2026-12-17
**Target:** `/Users/rraviku2/kailasa/pcssclubs-auth`

## Summary

| Step | Status | Exit Code | Details |
|---|---|---:|---|
| Node startup | PASS | 0 | `src/node-server.ts` started with development memory storage; liveness, readiness, and discovery returned 200. |
| Production build | PASS | 0 | `npm run build` completed. |
| Type checking | PASS | 0 | `npm run typecheck` covers application source and test files. |
| Regression tests | PASS | 0 | `npm test`: 44 passed, 0 failed, 1 skipped; PostgreSQL contract skipped because `TEST_DATABASE_URL` is not configured. |
| Memory storage contract | PASS | 0 | Shared contract covers client lifecycle, users, flows, atomic code redemption, sessions, and rate-limit buckets. |
| PostgreSQL storage contract | UNVERIFIED | n/a | Contract is implemented with an isolated schema and migrations, but no disposable PostgreSQL URL was available. |
| Local auth benchmark | PASS | 0 | 100/100 flows at concurrency 4; 940.38 flows/second; p50 3.65 ms, p95 6.98 ms, p99 10.91 ms on the memory-backed local app. |
| Container build | PASS | 0 | Podman built the Node 22 image using corporate npm credentials passed as build secrets. |
| Container smoke test | PASS | 0 | Readiness and discovery returned 200; runtime user is `node`; npm config files are absent from the image. |
| PostgreSQL integration | UNVERIFIED | n/a | No PostgreSQL endpoint or cached PostgreSQL image was available. |
| External provider / relying party | UNVERIFIED | n/a | No configured corporate provider, independent relying party, or staging credentials were available. |

**Overall:** NEEDS_SIGNOFF — local auth behavior and Node/container runtime checks pass, but production persistence, provider interoperability, performance, and staging rollout remain unverified.

## Testing Strategy

- **Application type:** API-only OAuth/OIDC service; browser E2E is not applicable.
- **Canonical test command:** `npm test` using Node's test runner and `tsx`; `npm run typecheck` also covers the performance harness.
- **Core journeys exercised:** authorize → upstream callback → downstream code → token exchange; userinfo scopes; session reuse/logout; provider denial and policy rejection; client-secret disablement/expiry; cleanup authentication.
- **Security cases exercised:** state, nonce, issuer, audience, JWKS signature, PKCE, redirect/client binding, duplicate/unsupported parameters, replay, malformed/tampered tokens, disabled/unverified users, oversized request bodies, and secret/config validation.
- **Provider test approach:** an isolated in-process issuer signs ID tokens and serves discovery, JWKS, and token responses through the `openid-client` custom-fetch seam. This validates the production OIDC client and broker flow without using external services.
- **Storage tiers:** the shared contract runs against memory. Setting `TEST_DATABASE_URL` runs it against PostgreSQL in a temporary schema containing the checked-in migrations; the schema is dropped afterward. This path remains unverified until run with a disposable PostgreSQL instance.
- **Performance tier:** `npm run benchmark` exercises full broker authorize/callback/token exchange with real signing, memory storage, and a provider stub. It reports percentiles and failures; PostgreSQL and pool saturation are not modeled.
- **Runtime tiers:** the standard Node server and multi-stage container were smoke-tested independently of Vercel. Vercel remains covered by an entrypoint test, not a live deployment.

## Environment and Verdict

```text
environment:
  docker: UNAVAILABLE — Docker CLI/daemon unavailable; Podman engine is available and was used
  node: AVAILABLE — v20.15.1 on the host; container uses Node 22
  playwright: NOT APPLICABLE — API-only service, no rendered HTML
  infra-tier: FALLBACK(memory for automated tests) — no PostgreSQL endpoint or cached PostgreSQL image
  browser-tier: SKIPPED — no browser UI
startup: PASS — `node dist/node-server.js`; `/health/live`, `/health/ready`, and discovery returned 200
integration: PASS — exit_code: 0; passed: 44, failed: 0, skipped: 1; memory store + isolated signed issuer; PostgreSQL contract skipped because TEST_DATABASE_URL is unset
e2e: PARTIAL — exit_code: 0; full broker flow and local benchmark pass with a synthetic issuer; external provider and independent relying party unverified
overall: NEEDS_SIGNOFF — production dependencies and rollout evidence remain outstanding
```

The local Node process was started from `/tmp` with explicit non-production memory settings to avoid loading repository environment files. The container was also started with memory storage for its smoke test; production mode still rejects memory storage.

## Test Evidence

- [tests/auth-flow.test.ts](./tests/auth-flow.test.ts): authorization validation, callback policy, token exchange, sessions/logout, userinfo, limits, and cleanup.
- [tests/config-storage.test.ts](./tests/config-storage.test.ts): configuration, storage-mode, hashing, and PKCE validation.
- [tests/storage.test.ts](./tests/storage.test.ts): memory-store one-time use, expiry, encryption, sessions, rotation, rate limits, and bounded cleanup.
- [tests/storage-contract.test.ts](./tests/storage-contract.test.ts): shared adapter behavior, concurrent redemption and session revocation; PostgreSQL test creates a temporary schema only when `TEST_DATABASE_URL` is configured.
- [tests/token-service.test.ts](./tests/token-service.test.ts): signing-key overlap, token types/claims, malformed/tampered tokens, and invalid key configuration.
- [tests/upstream-oidc.test.ts](./tests/upstream-oidc.test.ts): full OIDC adapter flow, discovery caching, and rejection of wrong state, nonce, signature, audience, issuer, and metadata issuer.
- [tests/vercel.test.ts](./tests/vercel.test.ts): optional Vercel entrypoint behavior.
- [Dockerfile](./Dockerfile): multi-stage production image built with Podman using corporate npm registry secret mounts.
- [scripts/benchmark-auth.ts](./scripts/benchmark-auth.ts): repeatable local authorization/callback/token-exchange diagnostic.
- [docs/PERFORMANCE_BASELINE.md](./docs/PERFORMANCE_BASELINE.md): measured local result and limitations.

## Issues Found and Fixed

| Issue | Resolution |
|---|---|
| Upstream ID-token signatures were not being checked by default by the configured OIDC client. | Enabled non-repudiation/signature checks and added a wrong-JWKS-signature regression test. |
| Malformed bearer tokens could cause a server error while decoding their protected header. | Invalid JWT parsing now returns an invalid-token result; userinfo rejects it with 401. |
| Oversized token requests were handled as generic server errors and lacked no-store headers. | Added an explicit 413 response with no-store headers and a regression test. |
| Encrypted-value tamper test changed an unused base64url padding bit and was nondeterministic. | Changed it to flip an authenticated tag byte. |

## Remaining Gaps

- Apply all migrations and run storage/admin contract tests, including concurrent redemption and rate-limit behavior, against disposable PostgreSQL.
- Validate the configured corporate OIDC provider and broker tokens using an independent relying party.
- Run performance baselines, staging acceptance, backup/restore, and rollback rehearsal on the selected production host.
- If Vercel is selected, verify the live function, trusted client-IP handling, Cron schedule, and secret configuration in Preview. Other hosts require their own platform-specific ingress/scheduler checks.
