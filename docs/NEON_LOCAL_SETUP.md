# Verify Neon PostgreSQL locally before Production

This runbook connects the broker on your computer to a **development** Neon branch, runs its real migrations, and exercises the shared PostgreSQL storage contract on a separate disposable test branch. It does not require the Neon serverless driver; this repository uses Node's `pg` package.

## 1. Prepare isolated Neon branches

In the [Neon Console](https://console.neon.tech/), select the broker project. Create or select a development branch for the local broker and a separate test branch for the storage contract. Keep both isolated from Production and free of production user data. A test branch can start empty; the contract creates and drops its own temporary schema.

In the **Connect** dialog, select the development branch, database, and role:

1. Turn **Connection pooling on** and copy the URL for `DATABASE_URL`. The hostname includes `-pooler`.
2. Turn **Connection pooling off** and copy the URL for `DATABASE_DIRECT_URL`. It must identify the same branch and database; the hostname lacks `-pooler`.
3. Select the separate test branch with pooling off and copy its direct URL for `TEST_DATABASE_URL`.

Use the Console's copy button so the password is included. URLs generally end with `sslmode=require`; keep Neon's supplied TLS parameters. Do not paste URLs or passwords into chat, tickets, Git, or terminal command arguments. Neon recommends pooled connections for app traffic and direct connections for migrations and session-specific administration. [Neon connection pooling](https://neon.com/docs/connect/connection-pooling)

## 2. Fill the ignored local environment file

The existing `.env.local` is ignored by Git, has file mode `0600`, and contains a generated **local-only** stable RSA signing key. It also has commented connection slots. Edit those slots to active lines using your copied Neon URLs:

```dotenv
AUTH_STORAGE=postgres
DATABASE_URL=postgresql://YOUR_POOLED_DEVELOPMENT_URL
DATABASE_DIRECT_URL=postgresql://YOUR_DIRECT_DEVELOPMENT_URL
DATABASE_POOL_MAX=1
TEST_DATABASE_URL=postgresql://YOUR_DIRECT_TEST_BRANCH_URL
```

Replace each entire placeholder with its actual URL; the example above is explanatory and must not be pasted verbatim. Preserve the existing Google client settings and `AUTH_SESSION_SECRET`. Keep `AUTH_ORIGIN=http://localhost:4000` for local development. The test URL must name the separate disposable test branch. Never use a production URL as `TEST_DATABASE_URL`.

The migration command checks that the two development URLs name the same Neon endpoint and database. It rejects a `-pooler` URL for migrations. The broker uses only the pooled `DATABASE_URL` at runtime.

## 3. Migrate and verify

From this repository root:

```sh
npm ci
npm run neon:check-connection
npm run db:migrate
npm run neon:verify
node --env-file=.env.local --import tsx --test tests/storage-contract.test.ts
```

`neon:check-connection` checks both URLs, verified TLS, and the database name without changing the database. Run migrations only after it succeeds. The Node `pg` connections explicitly use `sslmode=verify-full`; a successful connection validates the proxy's certificate and hostname. `db:migrate` applies the five ordered migrations through the **direct** URL. Run it a second time to verify it reports them as already applied. `neon:verify` repeats the connection checks, then verifies the broker's required migrations, nine tables, and readiness query. Neither check prints connection strings or passwords. The storage contract creates a uniquely named schema in the **test branch**, exercises client credentials, flows, one-time codes, users, sessions, rate limits, and cleanup, then drops that schema. It should report no skipped PostgreSQL test.

Start the local broker with `npm run dev`. In another terminal, check `curl -fsS http://localhost:4000/health/ready`. A successful response confirms the running process can use the migrated Neon branch. The Club Login Lab at `http://localhost:4000/lab` can then test the broker's Google path; production club registrations do not appear automatically in a fresh development database.

## 4. Carry the verified pattern to Production

Create a separate Neon Production branch or project with independent credentials. Set the pooled Production URL as Vercel's `DATABASE_URL`, and use the matching direct URL as `DATABASE_DIRECT_URL` for the migration build. Set `AUTH_STORAGE=postgres`, `DATABASE_POOL_MAX=1`, a separate stable signing key and session secret, the Production Google client credentials, and the other variables in [Vercel setup](VERCEL_SETUP.md). The checked-in Vercel Build Command applies migrations before each deployment; verify its migration logs and `/health/ready` on `https://auth.pcssclubs.org`.

Do not copy development branch data, local test secrets, or the local signing key into Production. Keep `TEST_DATABASE_URL` out of Vercel Production. Changing Vercel environment variables requires a new deployment to take effect.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `DATABASE_DIRECT_URL` required | You used a pooled Neon URL for migrations; copy the direct URL from **Connect** with pooling off. |
| URLs target different branch/database | Select the same branch and database in both development Connect dialogs. |
| Authentication or connection timeout | Confirm the copied role/password, Neon branch state, network access, and TLS parameters. |
| TCP connects but PostgreSQL SSL negotiation times out | Check whether a VPN, firewall, or network proxy permits outbound PostgreSQL protocol on port 5432. Retry from a permitted network before running migrations. |
| Schema is not migrated | Run `npm run db:migrate` against the development direct URL, then rerun `npm run neon:verify`. |
| PostgreSQL contract skipped | `TEST_DATABASE_URL` was not loaded. Put the direct test URL in `.env.local` and use the `node --env-file=.env.local` command above. |
| Contract cannot create schema | Give the test-branch role `CREATE` permission on the test database; do not increase privileges on Production to fix a local test. |
