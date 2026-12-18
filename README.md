# PCSS Clubs Auth

Standalone central authentication broker for PCSS Clubs applications.

This project is deliberately independent from any club site. It delegates identity verification to the configured upstream OIDC provider, then gives each registered application a short-lived authorization code. Applications create their own secure local sessions and keep their own editor permissions.

Read the implementation and launch plan in [docs/README.md](docs/README.md) and [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

## Commands

```bash
npm install
npm run typecheck
npm run build
npm test
npm run dev
```

The default development storage is in-memory. For PostgreSQL setup and migrations, see [docs/README.md](docs/README.md). Configure a durable store before production use; the storage boundary is intentionally isolated from protocol and HTTP code.

For embedding, [`createService`](src/service.ts) accepts explicit configuration, a trusted client-address resolver, and optional storage/OIDC/token adapters. Each instance has its own lifecycle and an idempotent `close()` method. See [extension contracts](docs/README.md#embedding-and-extension-contracts) for adapter guarantees and resource ownership.
