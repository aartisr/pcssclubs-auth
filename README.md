# PCSS Clubs Auth

Central authentication broker for the PCSS Clubs application family.

PCSS Clubs Auth sits between club applications and the organization’s upstream OpenID Connect (OIDC) identity provider. It authenticates a user through OIDC, then gives the requesting application a short-lived, one-time authorization code. Each club application exchanges that code and creates its own local session and authorization model.

This keeps authentication centralized without sharing application cookies, editor permissions, or application databases across club sites.

## What this service does

- Delegates identity verification to an upstream OIDC provider.
- Supports Authorization Code + PKCE for downstream applications.
- Requires exact, registered redirect and logout URI matches.
- Issues short-lived, one-time authorization codes.
- Provides signed RS256 ID and access tokens plus a JWKS endpoint.
- Maintains local sessions and user identities.
- Applies endpoint-specific rate limits.
- Supports development in memory and durable operation with PostgreSQL.
- Runs as a standard Node.js server, container, or optional Vercel adapter.
- Provides a Club Login Lab at `/lab` for guarded client registration checks and a simulated club sign-in.

The service does not own club-specific editor permissions. Downstream applications remain responsible for local authorization decisions.

## Quick start

This is the fastest local path. It uses in-memory storage, so no database is required.

### 1. Prerequisites

- Node.js 22 or newer
- npm
- An upstream OIDC client, if you want to exercise a real browser login

Install dependencies:

    npm ci

Dependencies and the committed lockfile use the public npm registry. For local development behind Optum's Artifactory, copy `.npmrc.local.example` to the ignored `.npmrc` and use your approved local npm credentials. See [npm registry setup](docs/NPM_REGISTRIES.md). Vercel and container builds use the public registry.

### 2. Create local configuration

Create .env.local in the repository root:

    NODE_ENV=development
    AUTH_ORIGIN=http://localhost:4000
    UPSTREAM_OIDC_ISSUER=https://identity.example.edu
    UPSTREAM_OIDC_CLIENT_ID=your-local-broker-client-id
    UPSTREAM_OIDC_CLIENT_SECRET=your-local-broker-client-secret
    AUTH_SESSION_SECRET=replace-with-a-generated-secret
    AUTH_STORAGE=memory
    AUTH_COOKIE_NAME=pcss-auth-session
    # Optional: AUTH_ALLOWED_EMAIL_DOMAINS=example.edu,partner.example

Generate a valid session secret:

    node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"

Replace AUTH_SESSION_SECRET with the output. It must be exactly 32 random bytes encoded as base64url.

### 3. Register the broker with your OIDC provider

The upstream provider must allow this callback URL:

    http://localhost:4000/callback

The issuer must expose standard OIDC discovery metadata. The broker uses that metadata to find the authorization endpoint, token endpoint, and JWKS.

### 4. Start and verify the service

    npm run dev

The server listens on http://localhost:4000 by default. Override the port with PORT:

    PORT=4100 npm run dev

Verify the service:

    curl http://localhost:4000/health
    curl http://localhost:4000/health/live
    curl http://localhost:4000/health/ready

Expected response:

    {"ok":true,"service":"pcssclubs-auth"}

In-memory mode is development-only. It resets whenever the process restarts and must not be used in production.

## Understand the login flow

There are two separate OIDC relationships:

1. The broker authenticates against the upstream identity provider.
2. A club application authenticates against this broker.

The local flow is:

    Club application
      -> GET http://localhost:4000/authorize
      -> User authenticates at the upstream OIDC provider
      -> Provider redirects to http://localhost:4000/callback
      -> Broker redirects to the club application:
         http://localhost:3000/api/auth/callback?code=...&state=...

The upstream provider callback is /callback on the broker. The downstream application callback is registered on the broker’s client record. These are different URLs.

## Built-in local client

The memory store includes two development-only clients:

| Client ID | Client secret | Redirect URI | Logout URI |
|---|---|---|---|
| robotics | local-client-secret | http://localhost:3000/api/auth/callback | http://localhost:3000/ |
| robotics-3010 | local-robotics-3010-secret | http://localhost:3010/api/auth/callback | http://localhost:3010/ |

The Robotics app now defaults to port 3010 and uses the second client. Never reuse either fixture or secret outside local development.

A downstream application must use response_type=code, the registered client ID, the exact redirect URI, a generated state, a generated nonce, a PKCE S256 code challenge, and scopes from openid, profile, and email. It must validate state, exchange the code once, validate returned tokens, and create its own local session.

## Configuration reference

The service loads .env.local and then .env. Existing process environment variables take precedence. These files are loaded by the Node server, Vercel adapter, migration runner, and client administration commands.

### Required settings

| Variable | Description |
|---|---|
| AUTH_ORIGIN | Public broker origin. Local HTTP is allowed only for localhost and 127.0.0.1; other environments require HTTPS. |
| UPSTREAM_OIDC_ISSUER | Issuer URL for the upstream OIDC provider. |
| UPSTREAM_OIDC_CLIENT_ID | Client ID registered with the upstream provider. |
| UPSTREAM_OIDC_CLIENT_SECRET | Secret for the upstream OIDC client. |
| AUTH_SESSION_SECRET | Exactly 32 random bytes encoded as base64url. |

### Runtime and storage settings

| Variable | Default | Description |
|---|---:|---|
| NODE_ENV | development | Use production for deployed environments. |
| AUTH_STORAGE | memory | memory for local development or postgres for durable storage. |
| DATABASE_URL | — | PostgreSQL URL; required when AUTH_STORAGE=postgres. |
| DATABASE_DIRECT_URL | — | Direct Neon URL for migrations; must target the same branch and database as the pooled runtime URL. |
| DATABASE_POOL_MAX | 10 | Maximum PostgreSQL connections per process, from 1 to 100. |
| PORT | 4000 | Node server port. |
| AUTH_SESSION_TTL_SECONDS | 28800 | Session lifetime, from 300 to 86,400 seconds. |
| AUTH_COOKIE_NAME | automatic | HTTPS defaults to __Host-pcss-auth-session; local HTTP defaults to pcss-auth-session. |
| AUTH_ALLOWED_EMAIL_DOMAINS | unrestricted | Comma-separated domains requiring a verified email address. |
| AUTH_LAB_ACCESS_KEY | disabled in production | A 32+ character operator key that enables the Club Login Lab in production. |
| AUTH_LAB_CLIENT_SECRET | local fixture in development memory mode | Secret of the dedicated `auth-lab` client used for the simulation. Required for production simulation. |

### Durable and scheduled-operation settings

| Variable | Description |
|---|---|
| AUTH_SIGNING_PRIVATE_KEY | Stable PKCS#8 PEM RSA private key of at least 2048 bits. Required for PostgreSQL and production. |
| AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS | Optional JSON array of previous PKCS#8 PEM keys during key rotation. |
| CRON_SECRET | At least 32 characters; authenticates scheduled cleanup calls. |
| AUTH_ADMIN_ACTOR | Operator identity recorded by client administration commands; defaults to deployment-cli. |

## PostgreSQL mode

Use PostgreSQL when state must survive restarts or be shared across multiple broker instances.

Example settings:

    NODE_ENV=development
    AUTH_ORIGIN=http://localhost:4000
    AUTH_STORAGE=postgres
    DATABASE_URL=postgres://user:password@localhost:5432/pcssclubs_auth
    DATABASE_POOL_MAX=10
    UPSTREAM_OIDC_ISSUER=https://identity.example.edu
    UPSTREAM_OIDC_CLIENT_ID=your-local-broker-client-id
    UPSTREAM_OIDC_CLIENT_SECRET=your-local-broker-client-secret
    AUTH_SESSION_SECRET=replace-with-a-generated-secret
    AUTH_SIGNING_PRIVATE_KEY=replace-with-a-pkcs8-rsa-private-key

Apply migrations before starting:

    npm run db:migrate
    npm run dev

Migrations are ordered, transactional, protected by a PostgreSQL advisory lock, and safe to rerun. PostgreSQL mode does not fall back to memory if the database is unavailable.

Provision a downstream client:

    npm run client:provision -- --client-id robotics --display-name "Robotics" --redirect-uri http://localhost:3000/api/auth/callback --logout-uri http://localhost:3000/

The generated client secret is printed once and cannot be recovered. Rotate, disable, or re-enable clients with:

    npm run client:rotate -- --client-id robotics --overlap-seconds 3600
    npm run client:disable -- --client-id robotics
    npm run client:enable -- --client-id robotics

Repeat --redirect-uri or --logout-uri to register multiple URIs. Registered URIs must use HTTPS, except localhost and 127.0.0.1 during development.

## Testing and diagnostics

    npm run typecheck
    npm test

The suite uses isolated in-memory stores and mocked OIDC providers. It does not require a real identity provider for normal automated testing.

To run the PostgreSQL storage contract against a disposable database:

    TEST_DATABASE_URL=postgres://user:password@localhost:5432/pcssclubs_test npm test

The contract test creates a unique temporary schema, applies migrations, and drops the schema afterward. Never point TEST_DATABASE_URL at production.

Run the local authorization/token benchmark:

    npm run benchmark

It uses memory storage and an in-process upstream stub; it does not measure PostgreSQL, network latency, or production capacity. Tune it with AUTH_BENCHMARK_ITERATIONS and AUTH_BENCHMARK_CONCURRENCY.

## HTTP endpoints

| Endpoint | Purpose |
|---|---|
| GET /health | Basic service health. |
| GET /health/live | Liveness probe; does not require PostgreSQL. |
| GET /health/ready | Readiness probe; verifies the configured store. |
| GET /lab | Club Login Lab. Production returns 404 unless enabled with an access key. |
| GET /.well-known/openid-configuration | Broker OIDC discovery metadata. |
| GET /.well-known/jwks.json | Public signing keys. |
| GET /authorize | Starts downstream authorization. |
| GET /callback | Receives the upstream OIDC callback. |
| POST /oauth/token | Exchanges a one-time authorization code for tokens. |
| GET /userinfo | Returns scope-filtered user information. |
| GET or POST /logout | Ends a broker session and validates the logout URI. |
| GET /internal/cleanup | Deletes expired records with the cron secret. |

## Commands

    npm ci                 Install lockfile-pinned dependencies
    npm run dev            Start the development server with file watching
    npm run build          Compile TypeScript to dist/
    npm start              Run the compiled Node server
    npm run typecheck      Typecheck source and tests
    npm test               Run tests
    npm run benchmark      Run local authorization/token diagnostics
    npm run db:migrate     Apply PostgreSQL migrations

## Deployment

For a Node host or container:

    npm ci
    npm run build
    npm start

The server binds to 0.0.0.0, handles SIGINT and SIGTERM, performs bounded cleanup periodically, and exposes /health/live and /health/ready for platform probes.

The Docker image runs as the unprivileged node user and installs dependencies from public npm:

    docker build -t pcssclubs-auth .

The optional Vercel adapter is exported from src/index.ts. Production Vercel deployments must use PostgreSQL, a stable signing key, encrypted environment variables, and a scheduled authenticated call to /internal/cleanup. Use separate databases and provider credentials for Preview and Production.

### Verify the production deployment

Run these checks from a network that can reach `auth.pcssclubs.org`. In Windows PowerShell, use `curl.exe` (not the `curl` alias) and paste the plain URL, without Markdown link syntax:

```powershell
curl.exe -i "https://auth.pcssclubs.org/health/live"
curl.exe -i "https://auth.pcssclubs.org/health/ready"
curl.exe -i "https://auth.pcssclubs.org/.well-known/openid-configuration"
curl.exe -i "https://auth.pcssclubs.org/.well-known/jwks.json"
```

All four should return HTTP 200. Both health responses should contain `"ok":true`. `/health/live` shows that the function responds; `/health/ready` also checks the configured store and returns HTTP 503 with `"ok":false` when that check fails. The discovery document's `issuer` must be exactly `https://auth.pcssclubs.org`, and its `jwks_uri` must point to the broker's JWKS endpoint. JWKS should contain the broker's public signing key. A proxy or corporate security page is not a broker response; check the response headers and body if a request is blocked.

These URL checks do not prove that sign-in works. Complete a real login through a registered club application: start at the club site, authenticate with Google through the broker, return to the club callback, and confirm that the club creates a session for the expected user. Repeat for each integrated club application, including the central portal when its broker integration is ready. Check the Vercel deployment and function logs during the flow for callback, token-exchange, database, or configuration errors. Never paste client secrets, database URLs, tokens, or session cookies into an issue or chat.

If the custom domain is unreachable, check its DNS and Vercel domain assignment, then run the same endpoint checks against the deployment's `*.vercel.app` URL. A response there tests the deployment, but the custom domain and exact OIDC issuer still need their own checks before production login is considered verified. See [Vercel setup](docs/VERCEL_SETUP.md) for the full production checklist.

## Security and operations

- Never commit .env.local, database credentials, client secrets, signing keys, or OIDC secrets.
- Use a secret manager for production secrets.
- Keep AUTH_SIGNING_PRIVATE_KEY stable across restarts.
- During signing-key rotation, retain previous keys until their tokens have expired and relying parties have refreshed JWKS data.
- Register exact redirect and logout URIs; do not use wildcards.
- Do not trust arbitrary X-Forwarded-For headers. Configure trusted proxy behavior and ingress-level rate limiting explicitly.
- Use /health/live for liveness and /health/ready for readiness.
- Treat the in-memory store and local-client-secret fixture as local-development-only.
- Take a provider-managed backup before applying production migrations.

See [docs/OPERATIONS.md](docs/OPERATIONS.md) for cleanup behavior, rate limits, migration procedures, recovery, monitoring, and incident response.

## Project structure

    src/
    ├── broker-app.ts              Hono routes and protocol behavior
    ├── config.ts                  Environment validation
    ├── node-server.ts             Standard Node.js entrypoint
    ├── service.ts                 Composition root and lifecycle ownership
    ├── index.ts                   Optional Vercel adapter
    ├── oidc/upstream.ts           Upstream OIDC discovery and login
    ├── tokens/token-service.ts    Signed token and JWKS handling
    ├── storage/                   Store contract and adapters
    └── clients/provision.ts       PostgreSQL client administration CLI

    migrations/                    PostgreSQL schema migrations
    tests/                         Unit, integration, and contract tests
    docs/                          Launch plan and operations runbook

## Further reading

- [Local and Vercel configuration for the portal and Robotics clients](docs/VERCEL_SETUP.md)
- [Club Login Lab setup and walkthrough](docs/CLUB_LOGIN_LAB.md)
- [Implementation and launch documentation](docs/README.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)
- [Operations runbook](docs/OPERATIONS.md)
- [Performance baseline](docs/PERFORMANCE_BASELINE.md)
