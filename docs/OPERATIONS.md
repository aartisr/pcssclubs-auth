# Operations Runbook

## Secrets

Store these only in the deployment secret manager:

- `UPSTREAM_OIDC_CLIENT_SECRET`
- `AUTH_SESSION_SECRET`
- `AUTH_SIGNING_PRIVATE_KEY`
- production database credentials
- registered application client secrets

Set `AUTH_ADMIN_ACTOR` for provisioning/rotation/disable commands so the database audit trail identifies the operator or automation identity. Audit metadata must never contain a client secret or token.

Rotate one client at a time. Support two active secrets during rotation if the deployment platform requires zero-downtime rotation.

Use the client provisioning commands to disable a compromised client immediately, rotate its secret with an overlap window, update the relying application, and then allow the previous secret to expire.

For signing-key rotation, put the new key in `AUTH_SIGNING_PRIVATE_KEY` and the prior PEM keys in `AUTH_SIGNING_PREVIOUS_PRIVATE_KEYS` as a JSON string array. Deploy with both keys available, wait at least the maximum token lifetime and relying-party JWKS cache interval, then remove the prior key. Keep the active key stable across restarts and never remove a key while its tokens may still be accepted.

## Health, cleanup, and rate limits

- `GET /health/live` reports that the process is alive; it does not depend on PostgreSQL.
- `GET /health/ready` returns success only when the configured store is reachable. Keep it as the deployment readiness probe.
- The service periodically deletes expired flows, codes, sessions, and rate-limit windows in bounded batches. Cleanup failures are logged and retried on the next interval.
- PostgreSQL connections have a 5-second connect timeout and a 10-second statement timeout; shutdown drains requests and force-closes remaining HTTP connections after 10 seconds.
- In PostgreSQL mode, sensitive endpoints use atomic shared fixed-window counters, so multiple broker instances enforce the same limits. Defaults are 120 requests/minute for `/authorize` and `/userinfo`, 60 for `/callback` and `/logout`, and 30 for `/oauth/token`.
- Rate-limit bucket identifiers are HMACed with `AUTH_SESSION_SECRET`; raw client addresses are not persisted. The Node adapter uses the TCP peer address and does not trust `X-Forwarded-For`.
- The Vercel adapter obtains its client address from Vercel-managed `x-real-ip`; [Vercel documents that it overwrites the client-IP header](https://vercel.com/docs/headers/request-headers). Do not copy arbitrary forwarding headers into either resolver.
- The standard Node server and container are hosting-neutral and use the TCP peer address. When deployed behind a proxy or load balancer, use ingress-level rate limiting unless a trusted adapter is configured for the complete proxy chain.

When deploying behind a reverse proxy, configure an ingress-level rate limit using the proxy's trusted client-IP handling. The broker will otherwise see the proxy address as the peer and apply per-proxy limits. Do not enable forwarding-header trust unless the proxy chain is explicitly controlled and overwrites untrusted values.

The Node server/container performs bounded cleanup periodically. Serverless deployments without a persistent process can call `GET /internal/cleanup` from a platform scheduler using `Authorization: Bearer $CRON_SECRET`. Keep `CRON_SECRET` at least 32 characters in the platform's secret manager. The endpoint returns 401 unless the secret is configured and matches; it deletes at most 250 expired rows per storage table in one invocation. Vercel Cron is one optional scheduler; any trusted external scheduler can use the same authenticated endpoint.

## Monitoring

Aggregate the structured `authentication_request_completed` stdout event by operation and status to track counts and latency for:

- authorization starts
- upstream callback failures
- rejected redirect URIs
- invalid or reused codes
- token exchange failures
- denied users
- logout failures

The application emits structured request-completion, error, and lifecycle events without query strings, cookies, authorization codes, bearer tokens, raw client addresses, or exception messages. Request events use fixed operation labels, status codes, and duration only. Do not add request-supplied values to logs or metrics.

### Initial alert thresholds

Use these as starting points, then tune them to the measured baseline and the service SLO:

- Page after three consecutive readiness failures; alert separately on any sustained liveness failure.
- Alert when 5xx responses exceed 1% of authentication requests over five minutes, with at least 100 requests in the window.
- Alert on repeated PostgreSQL connection or statement timeouts, or sustained pool saturation reported by the database/hosting platform.
- Alert on persistent cleanup failures; investigate a sudden sustained increase in 429 responses as a possible abuse event or an undersized limit.

Do not treat an isolated 401, 403, 429, or invalid authorization request as a service failure. Group and alert on rates, not individual user events.

## Database migration and recovery

The migration runner applies ordered migrations in a transaction under a PostgreSQL advisory lock. Migration history is append-only; the application does not provide automatic down migrations.

### Release and rollback

1. Before applying a migration, take a provider-managed consistent backup/snapshot and confirm the restore procedure for that database service.
2. Test the backup in an isolated database. Do not use production credentials or restore over the live primary during a rehearsal.
3. Apply migrations with `npm run db:migrate`, then deploy the compatible application release and verify `/health/ready` and the authentication smoke tests.
4. If the application release must be rolled back, keep additive schema changes in place unless the prior release is confirmed compatible. Fix forward with a new migration rather than editing applied migration files or deleting migration-history rows.
5. For a database-level recovery, restore to a new database, verify migrations and application readiness there, then perform a controlled connection-string cutover. Preserve the original database until the recovered service is accepted.

### Backup and restore

- Use the database provider's encrypted backups, retention controls, and point-in-time recovery where available; keep backup access separate from application credentials.
- Set retention and recovery objectives according to organizational policy and the broker's availability needs; the application does not create database backups.
- Periodically rehearse restoring into an isolated database, applying any required forward migrations, and validating client registrations, users, sessions, and audit history before cutover.

## Incident response

1. Disable the affected client registration.
2. If affected broker sessions must be revoked, use an administrator-reviewed database procedure. The broker currently has no per-user session-revocation command; normal logout revokes only the presented session.
3. Rotate the affected client secret.
4. Review audit events.
5. Re-enable only after callback and redirect URI configuration is verified.

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
