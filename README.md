# PCSS Clubs Auth

**One school sign-in. Separate, accountable club websites.**

PCSS Clubs Auth is the OpenID Connect (OIDC) broker for `pcssclubs.org` and approved club sites. It verifies identity with the upstream provider, then gives the requesting website a short-lived, one-time authorization code. That website exchanges the code, creates its own session, and decides what the person may do there. Cookies, editor permissions, and application data stay with each website.

Deploying the broker does not switch a website's login automatically. The portal and every club site need their own registered broker client, exact callback URL, server-side secret, and complete integration test.

## Start here

| Your goal | Go to |
|---|---|
| Connect `pcssclubs.org` or an individual club website | **[Website integration guide](docs/CONNECT_AN_APPLICATION.md)** |
| Request, approve, or claim a club's credentials | [Club-owner credentials](docs/CLUB_OWNER_CREDENTIALS.md) |
| Run the broker on your computer without a database | [Quick start](#quick-start) |
| Check a club client ID, secret, and callback, then try a simulated sign-in | [Club Login Lab](docs/CLUB_LOGIN_LAB.md) |
| Connect a development Neon database | [Neon local setup](docs/NEON_LOCAL_SETUP.md) |
| Configure Google, Neon, and Vercel for Production | [Vercel setup](docs/VERCEL_SETUP.md) |
| Determine whether a deployment is actually working | [Verify the production deployment](#verify-the-production-deployment) |
| Operate or troubleshoot a deployed broker | [Operations runbook](docs/OPERATIONS.md) |
| Understand architecture and extension contracts | [Technical documentation](docs/README.md) |

**Integration status:** The central portal's source supports broker mode, but its Production client registration and Vercel settings must be completed and tested. Each club application also needs its own registration and broker integration. The Club Login Lab tests the broker using its dedicated test client; it does not create a session in a club application.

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

Copy `.env.example` to `.env.local` in the repository root if `.env.local` does not already exist. Keep the file out of Git. Fill its blank secret fields and verify these values:

On Windows PowerShell, the first-time copy is `if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }`; then open it with `notepad .env.local`. On macOS or Linux, use `cp -n .env.example .env.local` and your editor. Do not overwrite a file that already holds local credentials.

```dotenv
NODE_ENV=development
AUTH_ORIGIN=http://localhost:4000
UPSTREAM_OIDC_ISSUER=https://accounts.google.com
UPSTREAM_OIDC_CLIENT_ID=YOUR_DEVELOPMENT_GOOGLE_WEB_CLIENT_ID
UPSTREAM_OIDC_CLIENT_SECRET=YOUR_DEVELOPMENT_GOOGLE_WEB_CLIENT_SECRET
AUTH_SESSION_SECRET=YOUR_GENERATED_32_BYTE_BASE64URL_SECRET
AUTH_STORAGE=memory
AUTH_COOKIE_NAME=pcss-auth-session
AUTH_ALLOWED_EMAIL_DOMAINS=pioneercss.org
```

Generate a valid session secret:

    node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"

Replace `AUTH_SESSION_SECRET` with the output. It must be exactly 32 random bytes encoded as base64url. Use a separate Google *Web application* client for the broker's development callback. Keep its secret in `.env.local`, not in a browser-exposed variable. Existing process environment variables take precedence over `.env.local`.

### 3. Register the broker with your OIDC provider

In the Google Web application client's **Authorized redirect URIs**, add this exact callback URL:

    http://localhost:4000/callback

This is Google's return address *to the broker*. A club application's callback is a separate URL registered *with the broker*. The issuer must expose standard OIDC discovery metadata; the broker uses it to find the authorization endpoint, token endpoint, and JWKS.

### 4. Start and verify the service

    npm run dev

The server listens on `http://localhost:4000` by default. To use another port, change `PORT` **and** `AUTH_ORIGIN` to the same port, and register the matching `/callback` URL with Google. For example, on macOS or Linux:

    PORT=4100 AUTH_ORIGIN=http://localhost:4100 npm run dev

In a second terminal, verify the service:

    curl http://localhost:4000/health
    curl http://localhost:4000/health/live
    curl http://localhost:4000/health/ready

On Windows PowerShell, use `curl.exe "http://localhost:4000/health/ready"` instead of the `curl` alias.

Expected response:

    {"ok":true,"service":"pcssclubs-auth"}

These responses prove that the broker process and its current store respond. They do not prove that the Google client ID, secret, or callback work. Open `http://localhost:4000/lab`, choose **Start simulated club login**, and complete Google sign-in for the next check. The lab uses its own development client; the [lab guide](docs/CLUB_LOGIN_LAB.md) explains how to check a specific club registration. In-memory mode is development-only; it resets whenever the process restarts and is rejected in production.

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

A downstream application must use `response_type=code`, the registered client ID, the exact redirect URI, a generated state, a generated nonce, a PKCE S256 code challenge, and scopes from `openid`, `profile`, and `email`. It must validate state, exchange the code once from its server, verify the ID token's signature and claims, and create its own local session. Follow the [application implementation contract](docs/CONNECT_AN_APPLICATION.md#application-implementation-contract).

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
| AUTH_LAB_CLIENT_SECRET | local fixture in development memory mode | Stable secret for the dedicated `auth-lab` client. When set on Vercel, the build creates or verifies that client for production simulation. |
| AUTH_CLIENT_ADMIN_KEY | disabled | Separate 32+ character key for guarded client creation, secret rotation, and club request review. Must differ from `AUTH_LAB_ACCESS_KEY`. |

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

Work through these checks in order. Each step proves more than the preceding one; stop at the first failure and use the troubleshooting table below. Run the commands from a network that can reach `auth.pcssclubs.org`. In Windows PowerShell, use `curl.exe` (not the `curl` alias) and paste the plain URL, without Markdown link syntax:

```powershell
curl.exe -i "https://auth.pcssclubs.org/health/live"
curl.exe -i "https://auth.pcssclubs.org/health/ready"
curl.exe -i "https://auth.pcssclubs.org/.well-known/openid-configuration"
curl.exe -i "https://auth.pcssclubs.org/.well-known/jwks.json"
```

| Check | Passing result | What it proves |
|---|---|---|
| `/health/live` | HTTP 200; `"ok":true` | The deployed function responds. |
| `/health/ready` | HTTP 200; `"ok":true` | The function can reach its configured store. A failed store check returns HTTP 503 and `"ok":false`. |
| OIDC discovery | HTTP 200; `issuer` is exactly `https://auth.pcssclubs.org`; `jwks_uri` points to this broker | The public OIDC metadata matches the intended production origin. |
| JWKS | HTTP 200; `keys` contains the expected public signing key | Clients can obtain the broker's public key. |
| Club Login Lab simulation, if enabled | Google returns to the broker and the lab reports a valid signed identity | The Google → broker → dedicated lab client path works. See [lab setup](docs/CLUB_LOGIN_LAB.md). |
| Actual portal or club login | User returns to that application's callback and has the expected local session and permissions | That application's full integration works. |

For the final check, start at each *integrated* application, authenticate with Google through the broker, return to its callback, and confirm that it creates a session for the expected user. Verify that a user without editor permission cannot edit. Check Vercel function logs during the flow for callback, token-exchange, database, or configuration errors. An application still configured for direct Google login does not exercise this broker.

If the custom domain is unreachable, check its DNS and Vercel domain assignment, then run the same endpoint checks against the deployment's `*.vercel.app` URL. A response there tests the deployment, but the custom domain and exact OIDC issuer still need their own checks before production login is considered verified. See [Vercel setup](docs/VERCEL_SETUP.md) for the full production checklist.

| Symptom | First place to check |
|---|---|
| `curl` in PowerShell asks for `Uri` or reports `Cannot find drive 'https'` | Run `curl.exe` with a quoted **plain URL** as shown above; do not paste `[text](url)` Markdown. |
| HTTP 403 with a corporate proxy or Zscaler page | The proxy blocked the request. Retry from an allowed network or inspect the Vercel deployment URL and logs. Do not treat the proxy page as a broker response. |
| `/health/live` fails or Vercel reports an invalid default export | Inspect deployment and function logs; confirm Vercel built this repo with `src/index.ts` as its Hono entrypoint. |
| `/health/live` passes but `/health/ready` returns 503 | Check the Production `AUTH_STORAGE`, `DATABASE_URL`, Neon branch, and database access; inspect the readiness error in Vercel logs. |
| Vercel build fails during migration or Neon verification | Check that `DATABASE_DIRECT_URL` is the direct URL and `DATABASE_URL` is the pooled URL for the same branch/database, then inspect the exact build error. |
| Google reports `redirect_uri_mismatch` | Add exactly `https://auth.pcssclubs.org/callback` to the **Production Google Web application client's** Authorized redirect URIs. |
| Lab unlock returns `{"error":"invalid_origin"}` | Confirm the browser is at `https://auth.pcssclubs.org/lab` and the response uses `Referrer-Policy: same-origin`. Older deployments with `no-referrer` can send `Origin: null` on the unlock form; deploy the current version. |
| Lab succeeds but a club login fails | Check that club's broker registration, exact callback URL, client secret, PKCE/token exchange, and local session handling. |

Never paste client secrets, database URLs, tokens, or session cookies into an issue or chat. Share HTTP status codes, non-secret response bodies, and redacted log errors when asking for help.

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

- [Connect the central portal or any club website](docs/CONNECT_AN_APPLICATION.md)
- [Local and Vercel configuration for the portal and Robotics clients](docs/VERCEL_SETUP.md)
- [Club Login Lab setup and walkthrough](docs/CLUB_LOGIN_LAB.md)
- [Implementation and launch documentation](docs/README.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)
- [Operations runbook](docs/OPERATIONS.md)
- [Performance baseline](docs/PERFORMANCE_BASELINE.md)

## Authorship and AI acknowledgment

The original idea for PCSS Clubs Auth, its direction and design, and the responsibility for using AI with care belong to **[Aarti S. Ravikumar](https://ai-aarti.com)**. AI tools assisted with development, testing, documentation, and refinement. Their assistance is acknowledged openly; the vision, decisions, and accountability remain the author's.
