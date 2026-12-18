# Central Authentication Implementation Plan

## 1. Target topology

```text
Corporate OIDC provider
        |
        v
auth.pcssclubs.org
        |
        +--> pcssii.robotics.pcssclubs.org
        +--> music.pcssclubs.org
        +--> future club applications
```

`auth.pcssclubs.org` authenticates identities and issues short-lived authorization codes. Each application exchanges the code server-to-server and creates its own host-only session cookie. No application receives another application's cookie.

## 2. Why this is a separate project

The broker has a different security boundary, release lifecycle, secret set, operational profile, and failure mode from the club sites. A club site must not be able to change the identity provider configuration or impersonate another registered application. A separate repository and deployment makes those boundaries clear and independently maintainable.

Recommended repository:

```text
/Users/rraviku2/kailasa/pcssclubs-auth
```

Recommended production origin:

```text
https://auth.pcssclubs.org
```

## 3. Chosen technology

- TypeScript with strict type checking
- Hono for a small Web-standard HTTP layer
- `openid-client` for upstream OIDC discovery and Authorization Code + PKCE
- PostgreSQL adapter for durable production state
- Encrypted or opaque server-side sessions
- Node 22+ for local development

Hono keeps the service portable across Node, Vercel, Azure, and container runtimes. The application does not depend on a large framework or browser-specific runtime.

## 4. Production work required before launch

The scaffold is intentionally safe to extend but must not be treated as production-ready until these items are completed:

1. Implement the PostgreSQL `Store` adapter.
2. Add migrations for applications, users, authorization codes, and sessions.
3. Replace the development client seed with an administrative registration workflow or deployment-time provisioning.
4. Add a real central session cookie and session lookup after upstream login.
5. Add strict client authentication with hashed secrets and optional private-key JWT.
6. Add PKCE verification at the broker token endpoint for every downstream client.
7. Return standards-compliant signed ID tokens using a managed signing key and JWKS endpoint.
8. Add rate limiting to `/authorize`, `/callback`, `/oauth/token`, and `/logout`.
9. Add structured audit events without logging tokens, authorization codes, or secrets.
10. Add integration tests against a disposable OIDC test provider.

## 5. Database model

### applications

```text
id
client_id unique
client_secret_hash
display_name
redirect_uris jsonb
logout_uris jsonb
enabled
created_at
updated_at
```

### users

```text
id
issuer
subject
email
email_verified
display_name
disabled
created_at
last_login_at
unique(issuer, subject)
```

The stable key is `(issuer, subject)`, not email. Email can change; the OIDC subject is the identity key.

### authorization_codes

```text
code_hash primary key
client_id
user_id
redirect_uri
code_challenge
expires_at
used_at
created_at
```

Codes must be single-use, short-lived, and stored only as hashes.

### sessions

```text
session_hash primary key
user_id
expires_at
revoked_at
created_at
last_seen_at
```

Opaque session tokens make revocation straightforward and avoid putting sensitive claims in browser-readable JWTs.

## 6. Application-specific permissions

Authentication is central. Authorization remains local.

For Robotics:

```text
robotics_editor_permissions
----------------------------
subject
email
role: viewer | editor | admin
enabled
created_at
updated_at
```

The Robotics application checks its own permission store before serving Puck editor data or accepting a publish request. The central broker does not grant Robotics editing merely because a user is authenticated.

This preserves each club's freedom to choose its own editors and prevents permission leakage between clubs.

## 7. End-to-end flow

1. Robotics generates state, nonce, PKCE verifier, and return path.
2. Robotics redirects to `/authorize` on the broker.
3. Broker validates `client_id` and exact `redirect_uri`.
4. Broker redirects to the upstream OIDC provider.
5. Provider returns to broker `/callback`.
6. Broker validates state, nonce, issuer, signature, subject, and email policy.
7. Broker stores or updates the user.
8. Broker creates a one-time code bound to client, redirect URI, and PKCE challenge.
9. Broker redirects to the registered Robotics callback.
10. Robotics exchanges the code over TLS.
11. Robotics validates the returned identity and local editor permission.
12. Robotics creates its own `__Host-` session cookie.

## 8. Security requirements

- HTTPS everywhere outside localhost.
- Exact redirect URI matching; no wildcard redirects.
- Authorization Code + PKCE only.
- State and nonce required and single-use.
- Short code lifetime, preferably 60 seconds.
- No access tokens in URLs or logs.
- HttpOnly, Secure, SameSite cookies.
- Host-only cookies for every application.
- Stable OIDC `(issuer, subject)` identity key.
- Email allowlists require `email_verified=true`.
- Separate client secrets for development, staging, and production.
- Secrets stored in the deployment secret manager.
- Logout revokes local and central sessions.
- Audit permission changes and administrative actions.
- Rate-limit authentication endpoints.

## 9. DNS and provider configuration

Create:

```text
auth.pcssclubs.org
pcssii.robotics.pcssclubs.org
```

Register the broker callback with the upstream provider:

```text
https://auth.pcssclubs.org/callback
```

Register Robotics with the broker:

```text
Client ID: robotics
Redirect URI: https://pcssii.robotics.pcssclubs.org/api/auth/callback
Post-logout URI: https://pcssii.robotics.pcssclubs.org/
```

## 10. Deployment sequence

### Development

1. Run the broker on port 4000.
2. Run Robotics on port 3000.
3. Use a local OIDC test provider or a development tenant.
4. Use `AUTH_STORAGE=memory` only for flow development.

### Staging

1. Deploy the broker to `auth-staging.pcssclubs.org`.
2. Use a staging database.
3. Use separate upstream OIDC credentials.
4. Register only staging redirect URIs.
5. Exercise login, logout, account switching, revoked sessions, and denied editor access.

### Production

1. Deploy the broker to `auth.pcssclubs.org`.
2. Use managed PostgreSQL.
3. Run migrations before enabling traffic.
4. Provision client registrations.
5. Configure Robotics to trust the production broker issuer.
6. Verify exact callback and logout URLs.
7. Monitor authentication failure rates and code-reuse attempts.

## 11. Migration strategy for Robotics

1. Keep the current Robotics OIDC integration available behind a feature flag.
2. Register Robotics as a broker client.
3. Change `OIDC_ISSUER` to `https://auth.pcssclubs.org` in staging.
4. Keep Robotics's local editor allowlist unchanged.
5. Test anonymous Team access, member access, editor access, save denial, logout, and account switching.
6. Switch production after the staging acceptance checklist passes.
7. Remove the old direct-provider configuration only after rollback is no longer needed.

## 12. Acceptance checklist

- Anonymous users cannot see or load Team content.
- Authenticated non-editors can view Team but cannot open Puck editing.
- Configured editors can edit and publish only the applications they are assigned to.
- Removing an editor takes effect without rebuilding the frontend when database-backed permissions are enabled.
- A Robotics editor cannot edit another club's content.
- Authorization codes cannot be replayed.
- Wrong redirect URIs are rejected.
- Logout clears local and central sessions.
- Disabled users are rejected even if their upstream identity session remains active.
- No secrets, codes, or tokens appear in logs.

## 13. Detailed implementation roadmap

### 13.1 Delivery principles and measurable quality gates

The implementation is divided into independently reviewable slices. Each slice must leave the service buildable, preserve the existing public endpoint contract unless a documented security correction requires a change, and update [docs/IMPLEMENTATION_PROGRESS.md](./IMPLEMENTATION_PROGRESS.md).

- **Independent:** The broker owns its configuration, persistence, release lifecycle, and secrets. Club applications depend only on its documented OIDC endpoints and never share broker cookies.
- **Database agnostic:** Domain and HTTP code depend on the `Store` port, not on SQL or a driver. The first durable adapter is PostgreSQL; every adapter must pass the same storage contract tests. Provider-specific SQL stays inside the PostgreSQL adapter and migrations.
- **Plug and play:** A clean checkout has a documented install, configuration, migration, start, health-check, and shutdown path. Memory storage is explicitly development-only; durable mode fails fast if the database is missing or unavailable.
- **Reusable and componentized:** Configuration, storage, OIDC flow handling, token issuance, client provisioning, and HTTP route composition have explicit module boundaries. Avoid importing server globals from domain/storage modules.
- **Extensible:** New storage implementations and registered clients can be added without editing protocol logic. New routes use shared validation, response, and audit helpers.
- **Performance:** Do not optimize speculatively. Use indexed lookups and atomic single-use code consumption. Add a repeatable load/latency baseline before setting deployment-specific throughput targets; record p50/p95/p99, error rate, and database pool saturation.
- **Security and reliability:** No production launch until all critical security gates in Section 13.4 pass. Fail visibly on missing configuration, migration failure, and storage outage. Never log credentials, cookies, tokens, authorization codes, or raw callback query strings.

### 13.2 Target module layout

```text
src/
  config/                 validated environment and deployment configuration
  http/                   app composition, shared middleware, route modules
  oidc/                   upstream discovery, authorization flow, claims validation
  clients/                client registration and redirect/logout policy
  tokens/                 authorization codes, ID tokens, signing keys
  sessions/               broker session lifecycle and cookie policy
  storage/
    store.ts              database-neutral storage port and domain types
    memory-store.ts       local-development adapter
    postgres/             PostgreSQL adapter and migration runner
  observability/          structured logs, metrics, and audit events
migrations/               ordered, versioned schema migrations
tests/
  unit/                   protocol, validation, and adapter contract tests
  integration/             PostgreSQL and OIDC-provider integration tests
```

Create these boundaries incrementally as slices need them; do not move files or create empty abstractions solely to match this diagram. External packages are confined to adapters/composition where practical. The existing small scaffold may retain its current file layout until the first relevant slice changes it.

### 13.3 Ordered delivery slices

#### Slice 0 — Baseline and developer workflow

**Outcome:** Reproducible local setup, explicit supported runtime, focused test commands, and documented configuration without leaking deployment secrets.

**Tasks**

- [ ] S0-T01 Record current endpoint behavior, environment contract, and build/typecheck baseline before changing runtime behavior.
- [ ] S0-T02 Add focused unit-test and storage-contract-test commands using the project’s supported Node runtime.
- [ ] S0-T03 Document clean-checkout setup, required secret generation, memory-mode limitations, and how to run each validation command.

**Exit gate:** Clean install, typecheck, build, and unit tests succeed; local setup steps are executable from the documented instructions.

#### Slice 1 — Storage port and durable PostgreSQL adapter (initial delivery slice)

**Outcome:** The HTTP service selects its storage adapter from validated configuration; PostgreSQL persists applications, users, authorization flows/codes, sessions, client-secret history, and administrative audit events.

**Tasks**

- [ ] S1-T01 Isolate storage domain types and the `Store` contract from concrete adapter implementations.
- [ ] S1-T02 Preserve and test a memory adapter for local development; keep its local-only client fixture out of production persistence.
- [ ] S1-T03 Implement PostgreSQL CRUD operations with parameterized SQL, explicit row mapping, connection pooling, and fail-fast startup/clean shutdown.
- [ ] S1-T04 Add an ordered initial migration for applications, users, authorization codes, sessions, uniqueness constraints, foreign keys, and lookup/expiry indexes.
- [ ] S1-T05 Add a repeat-safe migration command with migration history and an advisory lock so concurrent deploys cannot apply the same migration simultaneously.
- [ ] S1-T06 Wire `AUTH_STORAGE=memory|postgres` to adapter creation and document migrate/start/health-check steps.
- [ ] S1-T07 Verify the adapter contract and database migration against a real PostgreSQL service before declaring production persistence complete.

**Exit gate:** Both adapters satisfy the same port; the service refuses to start in PostgreSQL mode if it cannot connect; migration is repeat-safe; no PostgreSQL types escape the adapter; code consumption is atomic and single-use.

#### Slice 2 — Secure authorization transaction and code exchange

**Outcome:** Each browser authorization transaction is independently bound to client, redirect URI, state, upstream nonce, and downstream PKCE challenge.

**Tasks**

- [ ] S2-T01 Replace process-local flow state with expiring, single-use state storage that works across instances.
- [ ] S2-T02 Validate state, nonce, issuer, signature, subject, and verified-email policy; reject disabled accounts without re-enabling them during upsert.
- [ ] S2-T03 Validate downstream S256 PKCE input at `/authorize`, persist the challenge with the code, and verify the submitted verifier during exchange.
- [ ] S2-T04 Make code consumption and client/redirect binding a single atomic storage operation; reject expiry and replay under concurrency.
- [ ] S2-T05 Require exact redirect URI matching and return protocol-appropriate errors without redirecting untrusted input.
- [ ] S2-T06 Add regression tests for missing/mismatched/replayed state, nonce, code, client, redirect URI, and PKCE values.

**Exit gate:** All authorization artifacts are short-lived, bound to the initiating client, single-use, and tested for replay/concurrent exchange.

#### Slice 3 — Broker sessions and logout lifecycle

**Outcome:** A real central session survives requests, is stored hashed server-side, and can be revoked; each downstream app still creates its own host-only cookie.

**Tasks**

- [ ] S3-T01 Create a central session after validated upstream login and store only a hash of the opaque browser token.
- [ ] S3-T02 Add session lookup, expiry, revocation, and disabled-user checks through the storage port.
- [ ] S3-T03 Set and clear a correctly scoped HttpOnly, Secure (outside localhost), SameSite cookie with bounded lifetime.
- [ ] S3-T04 Implement logout URI allowlisting and central session revocation; do not accept arbitrary return URLs.
- [ ] S3-T05 Test session fixation resistance, cookie flags, expiry, revocation, account switching, and logout replay.

**Exit gate:** Revocation takes effect on the next broker request and browser cookies contain no identity claims or reusable bearer credentials.

#### Slice 4 — Client onboarding and secret lifecycle

**Outcome:** Client registrations can be provisioned safely without editing protocol handlers or shipping a development secret in production.

**Tasks**

- [ ] S4-T01 Define validated client registration input, exact redirect/logout URI rules, enable/disable operations, and uniqueness constraints.
- [ ] S4-T02 Implement a deployment-time provisioning command or authenticated administrative workflow; choose the smallest maintainable option that fits the hosting model.
- [ ] S4-T03 Store only secret hashes; support controlled secret rotation and distinguish development fixtures from production clients.
- [ ] S4-T04 Record auditable registration, disablement, and rotation events without recording raw secrets.
- [ ] S4-T05 Test duplicate clients, invalid URI schemes, disabled clients, and overlapping secret rotation.

**Exit gate:** Production startup has no implicit client or shared default secret; only explicitly provisioned enabled clients can authorize.

#### Slice 5 — Standards-compliant OIDC tokens and discovery

**Outcome:** Downstream applications receive verifiable, standards-conformant ID tokens and can discover the broker’s signing keys.

**Tasks**

- [ ] S5-T01 Define issuer, audience, subject, issued-at, expiry, nonce, and claim mapping for signed ID tokens.
- [ ] S5-T02 Add stable signing-key loading, overlapping-key rotation, and a JWKS endpoint; never use an ephemeral production key.
- [ ] S5-T03 Complete discovery metadata and implement only endpoints/claims supported by the actual service.
- [ ] S5-T04 Keep access-token issuance and userinfo behavior consistent with documented scope; reject unsupported grants explicitly.
- [ ] S5-T05 Verify tokens with an independent OIDC client and add key-rotation/unknown-key/invalid-audience tests.

**Exit gate:** A conforming relying party validates token signature, issuer, audience, expiry, and nonce using published JWKS.

#### Slice 6 — Operations, abuse controls, and deployment

**Outcome:** The broker is deployable across Node-compatible hosts with bounded resource use, actionable telemetry, rate limits, and documented recovery; platform-specific behavior remains in thin optional adapters.

**Tasks**

- [x] S6-T01 Add structured request/error logging with explicit secret, token, cookie, code, and query-string redaction.
- [x] S6-T02 Add privacy-safe audit events and request counters/latency for authorization, callback, token exchange, denial, and logout.
- [x] S6-T03 Rate-limit sensitive endpoints using a shared/distributed mechanism appropriate to multi-instance deployment.
- [x] S6-T04 Configure timeouts, pool limits, graceful shutdown, readiness versus liveness health, and bounded cleanup of expired records.
- [x] S6-T05 Provide a standard Node/container deployment path, isolate optional Vercel request-IP/Cron wiring, and keep secrets externalized.
- [x] S6-T06 Extend the operations runbook with migration/rollback, backup/restore, key/secret rotation, outage response, and alert thresholds.

**Exit gate:** Multi-instance deployment has shared durable state and rate limits; operators can detect failures without sensitive data in telemetry.

#### Slice 7 — End-to-end verification and rollout

**Outcome:** The broker is verified with a disposable/test OIDC provider and the Robotics client can migrate safely with rollback.

**Tasks**

- [x] S7-T01 Add end-to-end upstream-login-to-downstream-exchange tests using an isolated signed test issuer and the production OIDC client.
- [ ] S7-T02 Run shared storage contract tests against memory and PostgreSQL; include concurrent code redemption and session revocation.
- [ ] S7-T03 Add performance tests with representative authorization and token-exchange traffic; capture p50/p95/p99, error rate, and pool saturation.
- [ ] S7-T04 Exercise staging acceptance for anonymous access, member/editor separation, account switching, logout, disabled accounts, and wrong redirects.
- [ ] S7-T05 Follow the Robotics feature-flag migration and rollback sequence in Section 11; do not remove the direct provider until rollback expires.
- [ ] S7-T06 Complete the acceptance checklist and document any deployment-specific limits before production approval.
- [x] S7-T07 Review composition and adapter substitutability: expose injectable independent service instances, explicit environment loading, deterministic storage ownership/closure, and concurrent identity/snapshot regression tests. Traces REQ-001, REQ-002, REQ-011; this local completion does not close the PostgreSQL or staging gates.

**Exit gate:** All critical security tests pass, performance has a measured baseline, staging acceptance is signed off, and rollback is rehearsed.

### 13.4 Cross-slice security and quality gates

These are release-blocking regardless of slice:

1. `npm ci`, typecheck, build, unit tests, storage contract tests, and applicable integration tests pass.
2. No secrets/codes/tokens are emitted in logs, errors, traces, or URLs beyond the required short-lived authorization code redirect.
3. Authorization codes, sessions, and flow state are hashed at rest where they are opaque bearer values; single-use operations are atomic.
4. Exact redirect matching, verified-email policy, stable `(issuer, subject)` identity, disabled-account behavior, and application-local editor authorization are covered by tests.
5. Database outages and invalid configuration fail visibly; no production path silently falls back to in-memory state.
6. Every migration is ordered, repeat-safe, reviewed for locking/rollback impact, and verified on a disposable PostgreSQL instance.
7. Performance claims are reported with environment, dataset, concurrency, and percentile measurements; no unmeasured "high performance" guarantee is made.

### 13.4.1 Testing strategy

- **Application type:** API-only OIDC/OAuth service; no browser-rendered UI, so browser E2E is not applicable.
- **Canonical test command:** `npm test` (Node's test runner with `tsx`). `npm run typecheck` checks source and tests; `npm run build` compiles the production source.
- **Core flow:** exercise the actual Hono app and `openid-client` with an isolated test issuer that signs ID tokens and serves discovery/JWKS/token responses. Cover successful login and downstream exchange, plus state, nonce, issuer, audience, signature, PKCE, client, redirect, expiry, and replay failures.
- **Storage tiers:** `npm test` runs the shared `Store` contract against memory. Setting `TEST_DATABASE_URL` runs the same contract against `PostgresStore` in a temporary schema, applies the repository migrations there, and drops that schema afterward. Only point it at a disposable test database; it never uses `DATABASE_URL`. Memory tests do not count as PostgreSQL verification.
- **Performance tier:** `npm run benchmark` exercises authorize → callback → token exchange with real broker signing and a bounded in-process provider stub. It reports throughput, errors, and p50/p95/p99 latency. Its memory-only result is diagnostic; production capacity claims require PostgreSQL, a real deployment profile, and pool-saturation measurements.
- **Runtime tiers:** smoke-test the Node server and production container using health and discovery endpoints. Vercel remains one optional adapter; other Node-compatible hosts use the standard Node/container entry point and their own trusted client-IP and scheduler configuration.
- **Composition tier:** exercise independent service instances, replace storage/upstream/token adapters through the public factory, verify initialization/cleanup error preservation and idempotent close, and prove importing configuration does not load environment files. Storage contracts also cover concurrent identity upserts and caller-mutation isolation.
- **External acceptance:** validate the configured identity provider and broker tokens with an independent relying party in staging. Local test-issuer tests do not substitute for either external check.
- **Test data:** generate isolated users/flows per test, use non-production client fixtures, avoid shared persistent state, and assert rejected requests do not create sessions or consume valid codes.

### 13.5 Requirement mapping

Requirement IDs below are the traceability baseline distilled from the existing design and acceptance criteria; they do not replace a separately approved product specification.

| REQ ID | Requirement | Plan slices | Completion evidence |
|---|---|---|---|
| REQ-001 | Keep the authentication broker independently deployable and separate from club applications. | S0, S6, S7 | Injectable service factory, runtime/configuration docs, deployment artifacts, migration rollout. |
| REQ-002 | Support reusable database-neutral storage with memory development mode and durable PostgreSQL production mode. | S0, S1, S7 | `Store` port, injectable adapters, migrations, atomic identity/snapshot contracts and integration tests. |
| REQ-003 | Authenticate through upstream OIDC and validate the resulting identity and policy. | S2, S7 | OIDC flow modules and provider integration tests. |
| REQ-004 | Issue only short-lived, single-use codes bound to a registered client and exact redirect. | S1, S2, S7 | Atomic code store/exchange implementation and replay tests. |
| REQ-005 | Require downstream PKCE and preserve state/nonce transaction integrity. | S2, S7 | Persisted flow state and negative/concurrent tests. |
| REQ-006 | Keep application-specific editor authorization and browser sessions local to each club application. | S3, S7 | Broker/app contract and Robotics staging acceptance. |
| REQ-007 | Provide revocable broker sessions, safe cookies, and allowlisted logout. | S1, S3, S7 | Session store/routes and cookie/logout tests. |
| REQ-008 | Provision clients and rotate secrets without production defaults or plaintext secret storage. | S1, S4, S6 | Provisioning command/workflow, hashed secrets, audit evidence. |
| REQ-009 | Provide standards-compliant discovery, signed ID tokens, and verifiable keys. | S5, S7 | Discovery/JWKS endpoints and independent-client validation. |
| REQ-010 | Operate with privacy-safe observability, abuse controls, and an evidence-based performance baseline. | S6, S7 | Redaction tests, rate limits, dashboards/runbook, benchmark results. |
| REQ-011 | Be reproducible to install, configure, migrate, run, health-check, and shut down. | S0, S1, S6, S7 | Explicit environment loading, service lifecycle tests, clean-checkout procedures and smoke checks. |
