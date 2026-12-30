# PCSS Clubs Central Authentication

For a first run, begin with the [repository README](../README.md#choose-your-path). For `pcssclubs.org` or an individual club website, follow the [website integration guide](CONNECT_AN_APPLICATION.md). This page explains the broker's design and extension contracts.

| Task | Guide |
| --- | --- |
| Connect a website and verify its own session | [Website integration](CONNECT_AN_APPLICATION.md) |
| Deploy the broker with Google, Neon, and Vercel | [Vercel setup](VERCEL_SETUP.md) |
| Request, approve, claim, or rotate club credentials | [Website integration](CONNECT_AN_APPLICATION.md#club-owner-review-and-recovery) |
| Check a registration or simulate a broker login | [Club Login Lab](CONNECT_AN_APPLICATION.md#club-login-lab) |
| Configure a development database | [Local Neon verification](VERCEL_SETUP.md#verify-neon-locally) |
| Run or troubleshoot production | [Operations](OPERATIONS.md) |

This project is a standalone authentication broker for the PCSS Clubs application family. It is intentionally independent from any individual club application and hosting provider.

## Design goals

- Delegate user authentication to the configured school OIDC provider (Google in the documented setup).
- Give each application a registered client and exact redirect URI allowlist.
- Keep authentication centralized while keeping editor authorization local to each club application.
- Use short-lived, one-time authorization codes instead of sharing browser cookies across subdomains.
- Keep protocol, storage, and HTTP behavior independent from deployment adapters.
- Run the same service as a Node process or container on Node-compatible hosting; use a thin platform adapter where a provider requires one.

## Components

The service includes a Hono HTTP layer, OIDC Authorization Code + PKCE flow, a storage interface, a development memory store, application metadata endpoints, and a typed environment contract.

The memory store is deliberately development-only. Production must use a durable adapter before launch. The adapter boundary is in [`src/storage/store.ts`](../src/storage/store.ts).

## Local start

```bash
npm ci
export NODE_ENV=development
export AUTH_STORAGE=memory
export AUTH_ORIGIN=http://localhost:4000
export AUTH_SESSION_SECRET="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")"
# Supply UPSTREAM_OIDC_ISSUER, UPSTREAM_OIDC_CLIENT_ID, and
# UPSTREAM_OIDC_CLIENT_SECRET through your approved secret manager.
npm run dev
```

Dependencies and the committed lockfile use the public npm registry. Local developers can opt into the ignored mirror configuration described [below](#npm-registry-for-local-development). The Node, Vercel, provisioning, and migration entrypoints explicitly load optional local environment files. Existing environment variables win over `.env.local`, which wins over `.env`. Importing configuration or the service factory does not load files or mutate the process environment.

For durable local development, set `AUTH_STORAGE=postgres`, `DATABASE_URL`, and `AUTH_SIGNING_PRIVATE_KEY` in `.env.local`, then apply the schema before starting the service. Configure the signing key as a PKCS#8 PEM RSA private key of at least 2048 bits; production deployments must use a stable key from a secret manager. Memory mode generates an ephemeral key for local flow development.

For Neon specifically, use a pooled runtime URL, a direct migration URL, and a separate direct test-branch URL as described in [local Neon verification](VERCEL_SETUP.md#verify-neon-locally).

```bash
npm run db:migrate
npm run dev
```

The migration command is safe to rerun. PostgreSQL mode verifies the database connection at startup and does not fall back to memory storage. Set `DATABASE_POOL_MAX` to tune the per-process pool (default: 10, maximum: 100). Keep `AUTH_STORAGE=memory` for local flow development only; it is rejected when `NODE_ENV=production`.

The default memory adapter includes local-only Robotics registrations for ports 3000 (`robotics` / `local-client-secret`) and 3010 (`robotics-3010` / `local-robotics-3010-secret`), plus the dedicated `auth-lab` client. PostgreSQL registrations must be provisioned separately; never reuse these fixtures in a deployed environment.

Provision PostgreSQL clients using exact callback/logout URLs. The generated secret is printed once and is not recoverable:

```bash
npm run client:provision -- --client-id robotics-prod --display-name "Robotics" \
  --redirect-uri https://pcssii.robotics.pcssclubs.org/api/auth/callback \
  --logout-uri https://pcssii.robotics.pcssclubs.org/
```

Rotate one client at a time; the previous secret remains valid for one hour by default (set `--overlap-seconds 0` for immediate rotation):

```bash
npm run client:rotate -- --client-id robotics-prod --overlap-seconds 3600
```

Disable or re-enable a registered client without deleting its registration:

```bash
npm run client:disable -- --client-id robotics-prod
npm run client:enable -- --client-id robotics-prod
```

The broker exposes OIDC discovery, a public JWKS, signed RS256 ID/access tokens, and a scope-filtered userinfo endpoint. Upstream ID-token signatures, issuer, audience, nonce, and callback state are validated against the discovered provider metadata and JWKS. HTTPS origins default to a host-only `__Host-` session cookie. Set `AUTH_SIGNING_PRIVATE_KEY` to a stable key for any durable deployment; previous keys can be kept temporarily in `AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS` as a JSON array during rotation. The generated development key is intentionally ephemeral and is never published as production configuration.

Set `AUTH_ADMIN_ACTOR` to the operator or deployment identity before client administration commands to make audit records attributable. The default is `deployment-cli`.

Health check:

```text
http://localhost:4000/health
```

Use `/health/live` for liveness and `/health/ready` for readiness. Readiness checks the configured storage adapter. Operational limits and cleanup behavior are documented in [OPERATIONS.md](./OPERATIONS.md).

### Tests and local performance diagnostics

Run the unit/integration suite and source/test typecheck with:

```bash
npm test
npm run typecheck
```

The shared storage contract always runs against `MemoryStore`. To run it against PostgreSQL, set `TEST_DATABASE_URL` to a disposable database; the contract creates a uniquely named temporary schema, applies the checked-in migrations, and drops that schema after the test. Do not point it at production:

```bash
TEST_DATABASE_URL="$AUTH_TEST_DATABASE_URL" npm test
```

Populate `AUTH_TEST_DATABASE_URL` through your local secret manager or approved environment injection; do not put database credentials directly in shell history.

Run a local end-to-end authorization/token benchmark with `npm run benchmark`. It uses memory storage and an in-process upstream-provider stub, so it is useful for repeatable code-path diagnostics but does not measure PostgreSQL, network latency, or production capacity. Tune `AUTH_BENCHMARK_ITERATIONS` (1–5000) and `AUTH_BENCHMARK_CONCURRENCY` (1–64) only when comparing like-for-like runs.

### npm registry for local development

The committed lockfile resolves packages from the public npm registry, and no project `.npmrc` is tracked. If your workstation needs the Optum mirror, copy `.npmrc.local.example` to the ignored `.npmrc`, configure credentials through your approved local npm setup, then run `npm config get registry` and `npm ci`. The template has no token. Vercel and the container build use public npm; do not add an Artifactory token, `NPM_RC`, or a private registry override to those builds.

After dependency changes, run `npm run check:dependency-sources` and inspect `package-lock.json` for private registry URLs before committing. Remove the ignored `.npmrc` to return to public npm locally. This setting affects dependency installation only; production storage still requires PostgreSQL.

## Hosting and runtime adapters

The broker core is the Hono Fetch application composed by `src/service.ts`. It owns OIDC, sessions, tokens, health, and storage behavior; it does not depend on a hosting provider. Deployment-specific request handling is kept at the edge:

| Runtime | Entry point | Client address | Cleanup |
|---|---|---|---|
| Node.js host or container | `src/node-server.ts` / `npm start` | TCP peer; configure proxy-level rate limits when behind an ingress | In-process bounded cleanup |
| Vercel Functions | `src/index.ts` | Vercel-managed client IP | Vercel Cron or an external scheduler |
| Other Node-compatible cloud | `npm start` or the container image; use a provider adapter only if required | Platform-provided trusted peer metadata or ingress-level rate limiting | In-process cleanup or authenticated external scheduler |

This keeps deployment choice out of protocol and storage code. Node-compatible hosts can run the standard Node server or container without a Vercel account, SDK, or configuration. The optional Vercel adapter is only for Vercel's request-IP and function integration. Runtimes without Node.js APIs are not supported by the current PostgreSQL/crypto stack.

### Embedding and extension contracts

[`createService`](../src/service.ts) is the explicit composition root. Each call creates an independent service without a process-wide singleton. It requires validated configuration and a trusted client-address resolver; optional `store`, `upstream`, and `tokens` adapters replace the built-in implementations without changing protocol routes. Use the source modules in a workspace or their compiled equivalents after building; this repository is not currently a published npm library.

For example, to embed the broker in a Node HTTP host:

```js
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { readConfig } from './dist/config.js';
import { createService } from './dist/service.js';

const service = await createService({
  config: readConfig(process.env),
  resolveClientAddress: context => {
    const address = getConnInfo(context).remote.address;
    if (!address) throw new Error('Client address is unavailable.');
    return address;
  }
});
const server = serve({ fetch: service.app.fetch, port: 4000 });
// During host shutdown, drain server requests before awaiting service.close().
```

Embedded hosts own their HTTP server, shutdown hooks, and cleanup scheduling. Use the standard Node entrypoint when those defaults are sufficient; it already handles draining, periodic bounded cleanup, and storage closure.

| Extension | Contract | Responsibilities |
|---|---|---|
| Persistence | [`Store`](../src/storage/store.ts) | Atomic one-time flow/code consumption, exact bindings, stable issuer/subject identities, expiry, snapshot records, shared rate limits, readiness, lifecycle, client administration |
| Identity provider | [`UpstreamOidc`](../src/oidc/upstream.ts) | Authorization initiation and verified identity completion, including signature, issuer, audience, state, nonce, and PKCE checks |
| Token implementation | [`TokenService`](../src/tokens/token-service.ts) | Signed token issuance, claims/expiry validation, access-token verification, JWKS and rotation consistent with discovery |
| Host integration | [`ClientAddressResolver`](../src/service.ts) and Hono Fetch | Trusted transport/platform metadata, never unvalidated forwarding headers |

The service initializes its store and owns closing it, including a supplied store. Do not share one store instance between independently owned services. Initialization failure closes the store; if cleanup also fails, both errors are retained in an `AggregateError`. Concurrent or repeated `service.close()` calls share one close attempt, including its failure. Stop accepting requests and drain in-flight work before closing.

Configuration is explicit: `readConfig(environment)` validates `NODE_ENV` along with the auth settings, and built-in storage/signing safeguards use that configuration rather than ambient process state. Treat configuration and adapters as application-owned startup dependencies, not request-controlled input. A custom store overrides the built-in `AUTH_STORAGE` selection; the embedding application must enforce its durability and operational requirements. Custom identity/token adapters are trusted code and must retain the security guarantees above. The default production memory prohibition and durable signing-key requirements remain in place.

This is a ports-and-adapters design with constructor/factory injection and explicit resource ownership, not a dynamic plugin registry or DI framework. The shared storage contract tests exercise both built-in adapters; extend that suite when adding another adapter. Snapshot semantics prevent callers from mutating memory-store state through returned records, matching database serialization behavior.

### Node.js host

Build and run with a Node.js 22+ runtime:

```bash
npm ci
npm run build
npm start
```

Set `PORT` if the host assigns a port dynamically. The server binds to `0.0.0.0`, handles `SIGTERM`/`SIGINT`, and exposes `/health/live` and `/health/ready` for platform probes.

### Container

The included [Dockerfile](../Dockerfile) builds a production image with development dependencies omitted and runs as the unprivileged `node` user:

```bash
docker build -t pcssclubs-auth .
docker run --rm -p 4000:4000 \
  -e NODE_ENV=production \
  -e PORT=4000 \
  -e AUTH_ORIGIN=https://auth.example.org \
  -e AUTH_STORAGE=postgres \
  -e DATABASE_URL \
  -e UPSTREAM_OIDC_ISSUER \
  -e UPSTREAM_OIDC_CLIENT_ID \
  -e UPSTREAM_OIDC_CLIENT_SECRET \
  -e AUTH_SESSION_SECRET \
  -e AUTH_SIGNING_PRIVATE_KEY \
  pcssclubs-auth
```

  The build installs dependencies from the public npm registry. `.npmrc` is excluded from the build context and is not copied into the image. Build once, then deploy the resulting image to any compatible container host.

  Supply application secrets through the hosting platform's secret manager rather than a checked-in file. The image includes migrations; run `node dist/storage/postgres/migrate.js` as a one-off release job before deploying an application version that requires a new migration. Configure the platform's readiness probe to `/health/ready` and liveness probe to `/health/live`.

For managed Node hosting without containers, use the same build and `npm start` commands. Provide the required environment variables, a durable PostgreSQL URL, and platform-specific health probes. Behind a reverse proxy, do not trust arbitrary forwarded headers; configure ingress-level client-IP/rate-limit handling.

### Vercel (optional adapter)

The optional Hono adapter is exported from [`src/index.ts`](../src/index.ts) ([Vercel's Hono guide](https://vercel.com/docs/frameworks/backend/hono)). Service construction is cached per warm function instance; PostgreSQL and the signing key remain external durable dependencies. This adapter does not replace or alter the Node/container entry point.

You can start development without PostgreSQL: use `AUTH_STORAGE=memory` with `NODE_ENV=development`, then run `npm run dev` or (when using Vercel locally) `vercel dev`. Memory storage is process-local and includes a non-production Robotics client fixture; never expose it as a deployed environment. Interactive sign-in still requires a reachable upstream OIDC provider; automated integration tests use an isolated test issuer.

A real Vercel deployment must set `AUTH_STORAGE=postgres` and use a durable PostgreSQL service, preferably its connection pooler. Start with `DATABASE_POOL_MAX=1` per function instance and adjust only after measuring database connection capacity and request latency.

Before deploying, configure Vercel environment variables for `AUTH_ORIGIN` (the stable public broker URL), `UPSTREAM_OIDC_ISSUER`, `UPSTREAM_OIDC_CLIENT_ID`, `UPSTREAM_OIDC_CLIENT_SECRET`, `AUTH_SESSION_SECRET`, `AUTH_STORAGE=postgres`, `DATABASE_URL`, and a stable `AUTH_SIGNING_PRIVATE_KEY`. Set `CRON_SECRET` to a random base64url secret of at least 32 characters so the scheduled cleanup endpoint can authenticate. Keep secret values in Vercel's encrypted environment-variable settings; never put them in source or `vercel.json`.

The checked-in [`vercel.json`](../vercel.json) Build Command applies migrations against `DATABASE_DIRECT_URL` and verifies the Neon schema before each deployment. Configure the pooled `DATABASE_URL` and matching direct `DATABASE_DIRECT_URL` in the correct Vercel environment before deploying. Inspect the build logs for migration and schema-verification success. Do not pull Production variables into a development `.env.local` or run local migration commands against Production accidentally. Follow the [Vercel setup runbook](VERCEL_SETUP.md) for the full sequence.

Use an isolated Preview database and provider credentials for preview deployments. Verify `/health/ready`, the OIDC discovery document, and a complete login/token flow before promoting to Production. Be aware that Vercel's first deployment may target Production; configure production variables and the production database deliberately before deploying. The Vercel Cron configuration runs bounded expired-record cleanup daily; if the selected Vercel plan does not support the configured schedule, use an external scheduler to call `GET /internal/cleanup` with `Authorization: Bearer $CRON_SECRET`.

Vercel replaces `x-real-ip` with its client IP value; the Vercel adapter uses that trusted platform header for rate limits. The Node adapter instead uses the TCP peer address. Do not copy arbitrary forwarding headers into either resolver.

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
