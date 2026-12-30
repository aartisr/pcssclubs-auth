# PCSS Clubs authentication architecture

These diagrams describe the intended integration of `pcssclubs.org`, `auth.pcssclubs.org`, and approved club websites. They reflect this repository's implementation and integration guide; they do **not** assert that every production client has been connected and verified.

The diagrams below show the broker and website trust boundaries. They are design illustrations; confirm each deployed client and domain separately.

The [nine-slide management demo](pcssclubs-auth-management-demo.pdf) is also available. Its rollout examples are presentation material; use the current [integration guide](../CONNECT_AN_APPLICATION.md) for setup and verification.

## System architecture

![System architecture](system-architecture.svg)

The portal and each club website are separate OIDC clients of the broker. Each has a distinct client ID, server-held secret, exact callback and logout URLs, and its own application session. The broker is the only OIDC client of school Google. It stores shared identity, broker sessions, one-time authorization flows/codes, client registrations, request decisions, audit events, and rate-limit counters in PostgreSQL. Application data and editor permissions stay with the portal or club website.

## Broker component diagram

![Broker components](broker-components.svg)

`createService` composes the Hono HTTP app, `Store`, upstream OIDC adapter, and token service. Node/container and Vercel are alternative host adapters. The production store is PostgreSQL; in-memory storage is local development only. A client-address resolver uses trusted host transport metadata for rate limiting.

## Sign-in sequence

1. The website starts Authorization Code + PKCE at broker `/authorize` with exact redirect URI, state, nonce, and an S256 challenge.
2. The broker checks the registered client. If it has no usable broker session, it redirects the browser to school Google. Google returns to the **broker** `/callback`.
3. The broker verifies the upstream identity and redirects a short-lived, one-time code to the **website** callback.
4. The website server checks state and exchanges the code once at `/oauth/token` using its secret and PKCE verifier.
5. The website verifies the RS256 ID token against broker JWKS and checks issuer, audience, expiry, and nonce. It then maps the user, enforces its own roles, and creates its own secure session.
6. A later visit to another integrated site may reuse the broker session, but that site still completes its own code exchange and creates a separate local session.

## Club credential lifecycle

An approved club host needs a working HTTPS callback. A verified school account requests credentials, a different administrator verifies the club, requester, and hostname, and the original requester claims the one-time client secret. The secret is stored only as a hash by the broker and belongs in the club server's deployment settings. This workflow is separate from school approval to create or publish a club site.

## Rollout status

The broker flow and local tests are implemented. The repository states that the Production portal client, its deployment settings, and each club integration require registration and complete end-to-end verification. The Lab's simulation uses its own test client and cannot prove that a portal or club application created a session. See [integration guide](../CONNECT_AN_APPLICATION.md) and [operations guide](../OPERATIONS.md).

## Authorship and AI acknowledgment

The original idea, direction, and design are the work of **[Aarti S. Ravikumar](https://ai-aarti.com)**, who is responsible for the project's use of AI. AI tools assisted with development, testing, documentation, and these presentation materials. The choices made with that assistance, and the accountability for them, remain with the author.
