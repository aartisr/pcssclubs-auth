# Configure PCSS Clubs Auth locally and on Vercel

This runbook is for the broker in this repository. The intended production issuer is **`https://auth.pcssclubs.org`**. Its two intended relying applications are the portal at `https://pcssclubs.org` and the Robotics site at `https://pcssii.robotics.pcssclubs.org`. The broker runs on port 4000 locally. These hosts were selected for this deployment; DNS, Google callback registration, PostgreSQL, Vercel project settings, and relying-app code must still be verified before production sign-in works.

## The path to a working login

1. **Local broker:** Configure the development Google Web client and run the broker; use `/lab` for a real provider sign-in through the Lab's test client ([section A](#a-local-broker-setup)).
2. **Production dependencies:** Prepare a separate Production Google Web client, a dedicated Neon Production branch, and stable secrets ([section B](#b-prepare-production-dependencies)).
3. **Vercel deployment:** Set the Production environment variables, domain, and build settings; confirm migrations and readiness ([section C](#c-configure-the-vercel-project)).
4. **Application integration:** Provision distinct portal and Robotics clients, then configure each application to use the broker ([connect an application](CONNECT_AN_APPLICATION.md) and [section D](#d-register-portal-and-robotics-as-broker-clients)).
5. **Proof:** Check the public endpoints, lab flow, and a real sign-in in each integrated application ([section E](#e-production-verification)).

The broker can pass its health checks while Google sign-in or a club application still fails. Treat each step above as a separate checkpoint. Keep Production credentials and Neon URLs in Vercel's encrypted environment settings; `.env.prod` is an ignored local preparation file and is **not** read by Vercel automatically.

## Architecture and exact callback URLs

| Relationship | Local callback | Production callback |
| --- | --- | --- |
| Google Workspace → broker | `http://localhost:4000/callback` | `https://auth.pcssclubs.org/callback` |
| Broker → portal | `http://localhost:3000/api/auth/callback` at the portal's default port | `https://pcssclubs.org/api/auth/callback` |
| Broker → Robotics | `http://localhost:3010/api/auth/callback` at Robotics' default port | `https://pcssii.robotics.pcssclubs.org/api/auth/callback` |

Google is the broker's **upstream** provider. The portal and Robotics are **downstream** broker clients. Register the first row in the Google Cloud web client's Authorized redirect URIs. Register the second and third rows as broker client redirect URIs. URLs must match exactly, including scheme, host, port, and path. Use different Google web clients and broker secrets for development, Preview, and Production when possible.

The central portal's source supports broker mode, but its Production client registration and deployed settings must still be verified. Robotics needs its own registered client and broker configuration. Completing the broker deployment alone does not switch either website's login. Follow [Connect an application](CONNECT_AN_APPLICATION.md) for the operator and club-owner paths.

## A. Local broker setup

1. Use Node.js 22+, then install dependencies. The committed lockfile is public; local developers may optionally use the ignored Optum mirror described in the [technical guide](README.md#npm-registry-for-local-development):

   ```sh
   cd /path/to/pcssclubs-auth
   node --version
   npm ci
   ```

2. Create an ignored `.env.local` from `.env.example` if one does not already exist. Do not overwrite an existing secret file. Set:

   ```dotenv
   NODE_ENV=development
   AUTH_ORIGIN=http://localhost:4000
   UPSTREAM_OIDC_ISSUER=https://accounts.google.com
   UPSTREAM_OIDC_CLIENT_ID=YOUR_LOCAL_GOOGLE_WEB_CLIENT_ID
   UPSTREAM_OIDC_CLIENT_SECRET=YOUR_LOCAL_GOOGLE_WEB_CLIENT_SECRET
   AUTH_SESSION_SECRET=YOUR_UNIQUE_32_BYTE_BASE64URL_VALUE
   AUTH_STORAGE=memory
   AUTH_COOKIE_NAME=pcss-auth-session
   AUTH_ALLOWED_EMAIL_DOMAINS=pioneercss.org
   ```

   Generate the session secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Existing shell variables take precedence over `.env.local`. Avoid carrying production variables into a local shell accidentally. Keep the values private. A successful health check does not establish that the Google credentials or registered callback work; use the [Club Login Lab](CONNECT_AN_APPLICATION.md#club-login-lab) for a browser sign-in check.

3. In Google Cloud, open the web client represented by `UPSTREAM_OIDC_CLIENT_ID`. Confirm that its Authorized redirect URIs include `http://localhost:4000/callback`. If the existing web client only has the portal's `/api/auth/callback`, add the broker callback or create a separate development web client. Copy its ID and secret into the broker's `.env.local` through your normal secret management path. Do not put either value in a `VITE_` variable or Git.

4. Start the broker and inspect non-secret endpoints:

   ```sh
   npm run dev
   curl -fsS http://localhost:4000/health/ready
   curl -fsS http://localhost:4000/.well-known/openid-configuration
   curl -fsS http://localhost:4000/.well-known/jwks.json
   ```

   Discovery should name `http://localhost:4000` as issuer and advertise `/authorize`, `/oauth/token`, `/userinfo`, and JWKS. Health checks verify the process and configured store; they do not prove that Google sign-in or either app's broker integration works.

5. The memory store includes **development-only** clients `robotics` on port 3000, `robotics-3010` on port 3010, and `auth-lab` on the broker origin. The Robotics app currently defaults to port 3010 and uses the second client. There is no dedicated portal fixture; a portal-only local smoke test at port 3000 can use the `robotics` fixture because its callback matches. These records reset on restart and must never be used in Preview or Production. The portal and Robotics source both support broker mode, but each deployed site still needs its own registered client, server-side settings, and full browser test. The Lab checks the broker path, not either site's session.

6. Run the repository checks:

   ```sh
   npm run typecheck
   npm run build
   npm test
   ```

   If `npm test` cannot create the `tsx` IPC socket in a restricted shell, try `node --import tsx --test tests/*.test.ts` instead. These automated tests exercise isolated, mocked identity flows; the browser login described in step 2 is still required to validate the actual Google client.

### Verify Neon locally

Use a development Neon branch for the broker and a **separate disposable test branch** for the PostgreSQL storage contract. In Neon's Connect dialog, copy a **pooled** URL for `DATABASE_URL` (hostname contains `-pooler`) and a **direct** URL for `DATABASE_DIRECT_URL` from the same development branch, database, and role. Copy a direct test-branch URL for `TEST_DATABASE_URL`. [Neon's connection guide](https://neon.com/docs/connect/connection-pooling) explains the two connection types. Do not use Production URLs for local tests.

Create an ignored `.env.local` from `.env.example` if needed. Keep existing credentials, restrict the file to your account, and set `AUTH_STORAGE=postgres`, the three URLs, `DATABASE_POOL_MAX=1`, a generated local `AUTH_SESSION_SECRET`, and a stable local `AUTH_SIGNING_PRIVATE_KEY` (PKCS#8 PEM RSA, 2048+ bits). Keep `AUTH_ORIGIN=http://localhost:4000` and your development Google settings. Do not paste URL placeholders literally or commit secrets.

From the repository root, run these in order:

```sh
npm ci
npm run neon:check-connection
npm run db:migrate
npm run neon:verify
node --env-file=.env.local --import tsx --test tests/storage-contract.test.ts
```

The connection check makes no schema changes. Migrations use the direct URL, and the verifier checks the matching pooled/direct connections, six migrations, ten tables, and readiness. The storage contract creates and drops a temporary schema on the **test** branch; it should report no skipped PostgreSQL test. Then start `npm run dev` and check `/health/ready`. If connection or TLS negotiation times out, check the role/password, branch, and outbound PostgreSQL access on port 5432 before running migrations. If the contract cannot create its schema, grant `CREATE` on the disposable test database rather than Production.

## B. Prepare production dependencies

### Google Workspace web client

Confirm the exact web client that Production will use and register **`https://auth.pcssclubs.org/callback`**. Use `https://accounts.google.com` as `UPSTREAM_OIDC_ISSUER` for Google. Keep the production client ID and secret server side. Check its school Workspace audience, branding, and allowed users with the school administrator. The existing client may be for the portal rather than the broker; do not assume that the broker callback is already registered.

### PostgreSQL

`AUTH_STORAGE=memory` is deliberately rejected when `NODE_ENV=production`. On Vercel, broker flows, one-time authorization codes, sessions, client registrations, and rate limits must survive requests landing on different function instances. Function-local memory cannot provide that guarantee. Do not set `NODE_ENV=development` on a deployed environment to bypass the guard. Use a separate PostgreSQL database for Preview and Production deployments that will exercise sign-in.

Provision a dedicated PostgreSQL database for the broker, with backups and a tested restore path. Vercel no longer provisions new first-party Vercel Postgres databases; its Marketplace offers providers such as Neon, Supabase, and Aurora. Choose a provider and create **separate Production and Preview databases**. The application uses `pg`. For Neon, use the pooled URL as runtime `DATABASE_URL` and the direct URL of the same branch/database as `DATABASE_DIRECT_URL` for migrations. Set `DATABASE_POOL_MAX=1` initially per function instance and increase only after measuring provider connection limits and latency. Set the chosen Production URL as `DATABASE_URL` in Vercel's **Production** environment, and a distinct Preview URL in Preview. Do not point local tests or Preview at Production. [Verify Neon locally](#verify-neon-locally) before configuring Vercel.

The checked-in `vercel.json` Build Command checks dependency sources, runs `npm run db:migrate`, verifies Neon connections and schema, then creates or verifies the dedicated `auth-lab` client when `AUTH_LAB_CLIENT_SECRET` is set. It compiles the migration runner and applies all six schema migrations **during every Vercel build, before deployment**. The migrations use a PostgreSQL transaction and advisory lock and skip versions already recorded in `schema_migrations`. The post-migration verifier checks direct and pooled TLS connections, the database identity, all required migration versions, and readiness. A missing URL, unreachable database, failed migration, or missing schema fails the build. A conflicting existing Lab client or secret also fails the build for operator review. Configure the correct database variables **before the first deployment**. For Production, first take a provider-managed consistent backup and verify the restore procedure. Migration history is append-only; do not edit an applied migration file. The migration command reads `DATABASE_DIRECT_URL` when available and validates it against `DATABASE_URL`; it refuses a pooled Neon URL for migrations. This Vercel Build Command targets Neon specifically; for another PostgreSQL provider, replace the Neon verifier. If pulling Vercel variables, use a temporary ignored file and inspect which environment was pulled before running migrations; do not overwrite this checkout's development `.env.local` with Production secrets by accident.

### Signing and cron secrets

Generate a stable PKCS#8 RSA private key of at least 2048 bits and store it in Vercel as `AUTH_SIGNING_PRIVATE_KEY`. For example, generate a 3072-bit key outside the Git checkout with `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out /secure/path/pcss-auth-signing.pem` and transfer its PEM content through a secret manager. Do not regenerate it on every deployment. Generate separate 32-byte base64url values for `AUTH_SESSION_SECRET` and `CRON_SECRET`. Do not paste secrets into issues, logs, or this runbook. Use different values for Preview and Production. The broker's HTTPS cookie name defaults to `__Host-pcss-auth-session`; omit `AUTH_COOKIE_NAME` in Production rather than copying the local HTTP value.

## C. Configure the Vercel project

1. Install and authenticate the official Vercel CLI, or use the Vercel dashboard. Link **this** repository to a dedicated project. Set its root directory to this repo's root, framework to Hono, and Node runtime to 22.x. The checked-in `src/index.ts` is the **only** Vercel Hono entrypoint and default-exports the Hono app. Its factory lives in `src/broker-app.ts` so Vercel does not select that file as an entrypoint. `vercel.json` declares Hono, the migration Build Command, and a daily cleanup route. The Node server in `src/node-server.ts` is for `npm run dev` or non-Vercel hosting.
   Use Vercel's default npm install command and leave the dashboard Build Command override off so `vercel.json` controls it. The tracked package files reference only `registry.npmjs.org`. Do not configure an Artifactory `NPM_RC`, `NPM_CONFIG_REGISTRY`, or custom install command in the Vercel project.
2. Add `auth.pcssclubs.org` as the Production domain for the broker project. Point the DNS records where Vercel instructs; confirm its certificate is valid and that the domain resolves to **this project**, not to the portal or Robotics project. Keep `AUTH_ORIGIN` exactly `https://auth.pcssclubs.org` without a trailing path.
3. Set the following environment variables in the Vercel **Production** environment. Mark credentials and keys as sensitive/encrypted in the dashboard. Do not enter placeholder values.

   If you use an ignored local `.env.prod` to prepare separate Production Google/Neon credentials and generated secrets, run `npm run config:verify-prod` before copying values into Vercel. The validator checks shape, matching pooled/direct Neon endpoints, signing key, and separation from `.env.local` without printing secrets. Vercel does **not** load `.env.prod` automatically; enter its values in the dashboard's Production environment, and redeploy after changes. Do not commit, upload, or paste the file itself. Generate a separate stable `AUTH_LAB_CLIENT_SECRET` before deployment if you want the build to create the dedicated lab client; if that client was already provisioned manually, use its existing issued secret instead.

   | Variable | Production value |
   | --- | --- |
   | `NODE_ENV` | `production` (normally set by Vercel; verify) |
   | `AUTH_ORIGIN` | `https://auth.pcssclubs.org` |
   | `UPSTREAM_OIDC_ISSUER` | `https://accounts.google.com` |
   | `UPSTREAM_OIDC_CLIENT_ID` | Production Google broker web client ID |
   | `UPSTREAM_OIDC_CLIENT_SECRET` | Matching Google client secret |
   | `AUTH_SESSION_SECRET` | Fresh 32-byte base64url secret |
   | `AUTH_STORAGE` | `postgres` |
   | `DATABASE_URL` | Production PostgreSQL connection URL |
   | `DATABASE_DIRECT_URL` | Direct URL of the same Neon branch/database for migration jobs; keep it sensitive |
   | `DATABASE_POOL_MAX` | `1` to start |
   | `AUTH_SIGNING_PRIVATE_KEY` | Stable PKCS#8 RSA private key PEM |
   | `CRON_SECRET` | Fresh random value of at least 32 characters |
   | `AUTH_ALLOWED_EMAIL_DOMAINS` | `pioneercss.org` if verified school email is required |
   | `AUTH_LAB_ACCESS_KEY` | Optional 32+ character operator key that enables the Club Login Lab in production |
   | `AUTH_LAB_CLIENT_SECRET` | Stable, separate random secret for the dedicated `auth-lab` client; the Vercel build creates or verifies its database registration |
   | `AUTH_CLIENT_ADMIN_KEY` | Optional separate 32+ character key that enables client creation, review, and secret rotation in the Lab for verified school administrators; never reuse the Lab access key |

   Omit `AUTH_COOKIE_NAME` unless there is a specific reason to override the secure default. If set on HTTPS, it must start with `__Host-`. `AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS` is only for a controlled signing-key rotation and should normally be absent. Set `AUTH_ADMIN_ACTOR` for migration/client administration jobs where an audit identity is needed; it is not required by the request runtime.

   The optional [Club Login Lab](#club-login-lab-setup) stays hidden until `AUTH_LAB_ACCESS_KEY` is configured. For full simulation, set `AUTH_LAB_CLIENT_SECRET` and redeploy; the build creates or verifies its dedicated `auth-lab` client. Do not reuse a portal or Robotics client secret. Its client administration forms additionally require `AUTH_CLIENT_ADMIN_KEY` and a redeploy.

   The [club-owner credential workflow](CONNECT_AN_APPLICATION.md#club-owner-review-and-recovery) adds a request table in migration `006_client_requests`. Reviewers use both a verified school session and `AUTH_CLIENT_ADMIN_KEY`. The owner page needs `AUTH_ALLOWED_EMAIL_DOMAINS=pioneercss.org` and a working portal sign-in through this broker.

4. Configure Preview separately: a Preview broker origin that exactly matches a stable Preview host, its own Google web client/callback, Preview PostgreSQL, session secret, signing key, and cron secret. Arbitrary Vercel preview URLs cannot all share one exact OIDC callback. Leave interactive Preview login disabled until a stable Preview domain and client registration exist. Vercel's checked-in `crons` entry runs for Production; test cleanup manually in Preview if needed.
5. Build and deploy a Preview, inspect build logs for `Applied database migration 001_initial` through `006_client_requests` (or `already applied` on a repeat build) and `Broker schema: all required migrations and ten tables are present`, then deploy Production with its separate database. When `AUTH_LAB_CLIENT_SECRET` is set, the build should also report `Lab client setup created` or `Lab client setup verified`. Confirm `/health/ready` returns 200 after each deployment. A missing/invalid setting or unavailable database fails the build or readiness rather than silently falling back to memory. Vercel Cron calls `/internal/cleanup` daily at `03:17 UTC` with `Authorization: Bearer $CRON_SECRET`; ensure the Production secret is present and check the scheduled invocation. Cron Jobs remain supported, though Vercel labels them a legacy feature for new scheduled work.

   To inspect the actual Neon schema in the matching branch's SQL Editor, run:

   ```sql
   SELECT version FROM schema_migrations ORDER BY version;
   SELECT tablename FROM pg_tables
   WHERE schemaname = 'public'
     AND tablename IN ('applications', 'users', 'authorization_codes', 'sessions',
       'authorization_flows', 'client_secrets', 'audit_events', 'rate_limit_windows',
       'schema_migrations', 'client_registration_requests')
   ORDER BY tablename;
   ```

   Expect six migration versions and ten tables. Do not test the Preview deployment against the Production Neon branch.

These instructions describe the required project settings; verify the actual Vercel project, domain, variables, and deployment logs in your own environment. Do not infer that a successful local build means the deployed configuration is correct.

## D. Register portal and Robotics as broker clients

After PostgreSQL migrations, register each client against the **same environment's** broker database. The CLI prints each generated client secret once; store it in the respective application's server-side deployment secrets. Use a distinct client ID per app and environment.

The documented Production client ID for the portal rollout is `portal-prod`. Create or confirm it through the guarded Lab administrator flow in the [website integration guide](CONNECT_AN_APPLICATION.md#connect-the-central-portal), or use the CLI alternative there when direct database access is appropriate. Register Robotics separately only after its broker integration and exact callback have been confirmed. For example:

```sh
npm run client:provision -- --client-id robotics-prod --display-name "PCSS II Robotics" \
  --redirect-uri https://pcssii.robotics.pcssclubs.org/api/auth/callback \
  --logout-uri https://pcssii.robotics.pcssclubs.org/
```

These commands require `AUTH_STORAGE=postgres` and the Production `DATABASE_URL` in the process environment. Never use the local `local-client-secret` fixture in the database or deployments. For local persistent integration, create a **separate local database**, apply migrations, and provision local portal/Robotics callbacks using their actual ports. Their current local defaults are portal 3000 and Robotics 3010, so they can run together with separate registered clients.

The central portal's source supports `OIDC_IDENTITY_SOURCE=broker`; its Production environment still needs the broker-issued `portal-prod` secret and the portal settings in [Connect an application](CONNECT_AN_APPLICATION.md#connect-the-central-portal). Robotics also supports broker mode in source; verify its client registration, deployed settings, and browser flow separately. Preserve each application's school-member and editor checks when switching to broker-issued identity. Test login, token validation, logout, and denied-account flows in each app before retiring its direct-Google settings.

### Club Login Lab setup

The Lab is hidden on Production and Preview hosts unless `AUTH_LAB_ACCESS_KEY` is configured with at least 32 random characters. Set a distinct, stable `AUTH_LAB_CLIENT_SECRET` (16+ characters) and redeploy. The Vercel build creates or verifies `auth-lab` with callback `${AUTH_ORIGIN}/lab/callback` and logout URL `${AUTH_ORIGIN}/lab`; an existing conflicting registration fails the build. The upstream Google callback remains `${AUTH_ORIGIN}/callback`.

Open `/lab` on the broker, unlock it, and use **Sign in with school Google** to run the Lab's own OIDC simulation. Set another distinct 32+ character `AUTH_CLIENT_ADMIN_KEY` and redeploy to enable the guarded client creation and rotation forms. Those forms also require a verified school session and show only the newly issued secret. The Lab's registration check and simulation do not create a portal or club session; test each website separately. See [Club Login Lab](CONNECT_AN_APPLICATION.md#club-login-lab) for its two checks.

## E. Production verification

After deployment and DNS propagation, run:

```sh
curl -fsS https://auth.pcssclubs.org/health/live
curl -fsS https://auth.pcssclubs.org/health/ready
curl -fsS https://auth.pcssclubs.org/.well-known/openid-configuration
curl -fsS https://auth.pcssclubs.org/.well-known/jwks.json
```

Check that discovery's `issuer` is exactly `https://auth.pcssclubs.org`, JWKS contains the expected public key, and `/health/ready` is successful with PostgreSQL. Call `/internal/cleanup` without a bearer token and expect `401`; check an authenticated scheduled call and its logs. Test an actual broker login and one-time code exchange through each adapted client. Confirm a non-editor may authenticate without getting edit access, and a session on one club app does not automatically expose the other's local data. Record the deployment, migration version, client IDs (never secrets), key ID, and rollback procedure in the operations log.

See [Operations](OPERATIONS.md) for backup, migration, rotation, monitoring, and incident procedures. Vercel references: [Hono deployment](https://vercel.com/docs/frameworks/backend/hono), [Postgres Marketplace](https://vercel.com/docs/postgres), [Vercel CLI](https://vercel.com/docs/cli), and [Cron configuration](https://vercel.com/docs/project-configuration/vercel-json#crons).

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
