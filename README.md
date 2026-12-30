# PCSS Clubs Auth

**One school sign-in. Independent, accountable club websites.**

Created by **[Aarti S Ravikumar](https://ai-aarti.com/)**. [Explore the visual overview](https://aartisr.github.io/pcssclubs-auth/) or visit the [Pioneer Clubs website](https://pcssclubs.org/).

PCSS Clubs Auth is the OpenID Connect (OIDC) service for the [Pioneer Clubs portal](https://github.com/aartisr/pcss-clubs) and approved club sites such as [PCSS II Robotics](https://github.com/aartisr/pcss-robotics). It verifies a school account through an upstream identity provider, then gives each connected website a secure way to sign that person in.

Each website keeps its own session, content, and editor permissions. Sign-in proves **who someone is**; it does not make them an editor of every club.

> **Rollout status:** The broker and application integration code exist. A production website is connected only after its own client registration, deployment settings, and complete browser sign-in test. The Club Login Lab tests the broker with a dedicated test client; a successful Lab run does not prove that the portal or a club site created a session.

## Choose your path

| I want to… | Start here |
| --- | --- |
| Understand the design | [How sign-in works](#how-sign-in-works) |
| Run the broker locally | [Local quick start](#local-quick-start) |
| Connect the portal or a club website | [Connect a website](docs/CONNECT_AN_APPLICATION.md) |
| Request or approve club credentials | [Club-owner workflow](docs/CONNECT_AN_APPLICATION.md#club-owner-review-and-recovery) |
| Check a client and simulate a login | [Club Login Lab](docs/CONNECT_AN_APPLICATION.md#club-login-lab) |
| Deploy with Google, Neon, and Vercel | [Vercel setup](docs/VERCEL_SETUP.md) |
| Operate or troubleshoot a deployment | [Operations runbook](docs/OPERATIONS.md) |
| Publish the public overview and wiki | [GitHub publishing guide](docs/PUBLISH_GITHUB.md) |
| Browse the public project guide | [GitHub Pages](https://aartisr.github.io/pcssclubs-auth/) and [wiki](https://github.com/aartisr/pcssclubs-auth/wiki) |
| See project credits | [PCSS Clubs Auth credits](https://aartisr.github.io/pcssclubs-auth/credits/) |

## How sign-in works

There are **two OIDC connections**: the broker is a client of the school's identity provider, and each website is a client of the broker.

```text
Portal or club site ── 1. Request sign-in ──▶ PCSS Clubs Auth
                                               │
                           2. If needed, send the person to school Google
                                               │
                         3. Google returns to the broker's /callback
                                               │
Portal or club site ◀── 4. One-time code ──────┘
         │
         └── 5. Its server exchanges the code, verifies the signed ID token,
                applies its own permissions, and creates its own session.
```

The website starts **Authorization Code + PKCE** with its registered client ID, exact callback URL, random `state` and `nonce`, and an S256 code challenge. The broker validates the client and either uses an existing broker session or sends the person to the upstream provider. After verifying the provider's response and any configured school-email restriction, it returns a short-lived, one-time code to the website's callback. The website exchanges that code **from its server**, using its own client secret and PKCE verifier. It validates the broker's signed ID token against the broker's public keys and checks issuer, audience, expiry, and nonce.

The provider's callback is `https://auth.pcssclubs.org/callback`; the portal's callback is `https://pcssclubs.org/api/auth/callback`. A club has its **own** callback registered with the broker. These addresses have different owners and must match their registrations exactly.

An existing broker session can let a second connected site sign in without another Google prompt. That site still performs its own code exchange and creates its own session. Shared sign-in does **not** share application cookies or editor rights. [See the architecture diagrams](docs/architecture/README.md).

## Local quick start

This path runs the broker with in-memory storage. It needs **Node.js 22+**, npm, and a Google Web application OIDC client for a real browser login. Memory data disappears on restart and is rejected in production.

### 1. Install and configure

```sh
npm ci
cp -n .env.example .env.local
```

On Windows PowerShell, use `if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }` instead of `cp -n`. Keep an existing `.env.local`; it may contain credentials. The file is Git-ignored. In it, set:

```dotenv
NODE_ENV=development
AUTH_ORIGIN=http://localhost:4000
AUTH_STORAGE=memory
UPSTREAM_OIDC_ISSUER=https://accounts.google.com
UPSTREAM_OIDC_CLIENT_ID=YOUR_GOOGLE_WEB_CLIENT_ID
UPSTREAM_OIDC_CLIENT_SECRET=YOUR_GOOGLE_WEB_CLIENT_SECRET
AUTH_SESSION_SECRET=YOUR_RANDOM_32_BYTE_BASE64URL_SECRET
AUTH_ALLOWED_EMAIL_DOMAINS=pioneercss.org
```

Generate the session secret with:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Paste the result into `AUTH_SESSION_SECRET`. Use development Google credentials and keep the secret server-side. Existing process environment variables override `.env.local`.

### 2. Register Google's callback

Add **exactly** `http://localhost:4000/callback` to the Google Web application's authorized redirect URIs. This is the provider-to-broker callback; a club callback is registered separately with the broker. The upstream provider must offer standard OIDC discovery metadata.

### 3. Start and check the broker

```sh
npm run dev
```

In another terminal:

```sh
curl http://localhost:4000/health/ready
curl http://localhost:4000/.well-known/openid-configuration
```

PowerShell users should run `curl.exe` instead of `curl`. Readiness should return HTTP 200 with `"ok":true`. Discovery should report `http://localhost:4000` as the issuer. These checks prove that the broker and store respond; **they do not test Google sign-in**.

Open `http://localhost:4000/lab` and choose **Sign in with school Google** to test the provider → broker → Lab path. Then start sign-in **from the actual portal or club site** to verify that site's client registration, callback, local session, and permissions. [The Lab guide](docs/CONNECT_AN_APPLICATION.md#club-login-lab) explains both checks.

If you change the port, change `PORT`, `AUTH_ORIGIN`, and the Google callback together. For example, port 4100 requires `AUTH_ORIGIN=http://localhost:4100` and `http://localhost:4100/callback` in Google.

### Local website clients

The memory store includes these **development-only** registrations:

| Client ID | Secret | Exact callback |
| --- | --- | --- |
| `robotics` | `local-client-secret` | `http://localhost:3000/api/auth/callback` |
| `robotics-3010` | `local-robotics-3010-secret` | `http://localhost:3010/api/auth/callback` |

The Robotics app defaults to port 3010. Each fixture's logout return is its site's root URL. Never deploy these credentials. For distinct local clients or durable multi-site testing, use PostgreSQL and [provision each client](#postgresql-and-client-registration).

## Connect a website

Follow the [website integration guide](docs/CONNECT_AN_APPLICATION.md) for the portal, Robotics, or another approved site. Each independent website and environment needs:

1. Its **own broker client ID and generated secret**, stored only in server-side settings.
2. An **exact registered callback and logout URL**. Production URLs use HTTPS.
3. A server-side Authorization Code + PKCE integration that validates the broker ID token.
4. Its **own secure session and permission rules**, including an explicit editor policy.
5. A real browser test for member access, denied editing, approved editing, and logout.

The broker holds the upstream Google client credentials. Club websites use broker-issued credentials; they never need the Google client secret. A directory listing or a link to a club site does not connect that site's login automatically.

For a new approved club website, a verified school account can [request credentials](docs/CONNECT_AN_APPLICATION.md#club-owner-review-and-recovery). A different administrator reviews the club and hostname before the owner claims a one-time secret. That review is separate from approval to create or publish a club website.

## PostgreSQL and client registration

Use PostgreSQL when sessions and registrations must survive restarts or work across broker instances. Set `AUTH_STORAGE=postgres`, `DATABASE_URL`, and a stable `AUTH_SIGNING_PRIVATE_KEY` (PKCS#8 PEM RSA, at least 2048 bits). For Neon, use the pooled URL at runtime and the matching direct URL for migrations. [Local Neon verification](docs/VERCEL_SETUP.md#verify-neon-locally) covers the details.

```sh
npm run db:migrate
npm run dev
```

The broker checks database connectivity and does not fall back to memory if PostgreSQL fails. Migrations are transactional and safe to rerun. Register an application against the same database and environment where it will sign in:

```sh
npm run client:provision -- \
  --client-id robotics-local \
  --display-name "Robotics local" \
  --redirect-uri http://localhost:3010/api/auth/callback \
  --logout-uri http://localhost:3010/
```

The generated secret appears **once**; store it in that website's server-side settings. To rotate, disable, or re-enable a client, use `npm run client:rotate`, `npm run client:disable`, or `npm run client:enable` with `-- --client-id <id>`. The [operations guide](docs/OPERATIONS.md) covers rotation and recovery.

## Production rollout and verification

For Vercel, follow [Vercel setup](docs/VERCEL_SETUP.md) in order: configure the production Google callback, PostgreSQL/Neon, stable signing and session secrets, migrations, broker domain, and **separate clients** for the portal and each club. Preview and Production need separate credentials and databases. Node and container deployments can use `npm ci`, `npm run build`, and `npm start`; the [technical docs](docs/README.md) cover host adapters and cleanup. Production uses PostgreSQL; in-memory mode is local only.

### Verify the production deployment

Run these from a network that can reach the intended broker domain (use `curl.exe` in PowerShell):

```sh
curl -i https://auth.pcssclubs.org/health/live
curl -i https://auth.pcssclubs.org/health/ready
curl -i https://auth.pcssclubs.org/.well-known/openid-configuration
curl -i https://auth.pcssclubs.org/.well-known/jwks.json
```

1. **Process:** `/health/live` returns HTTP 200.
2. **Store:** `/health/ready` returns HTTP 200 with `"ok":true`.
3. **Issuer and keys:** Discovery reports `https://auth.pcssclubs.org` as the exact issuer; JWKS publishes the broker's public signing key.
4. **Identity flow:** If the Lab is enabled, its simulation completes a Google → broker → Lab sign-in.
5. **Each website:** Start from its sign-in control, complete the callback, and confirm a local session. Test an ordinary school member, an approved editor, a denied account, and logout. Only this last check proves that website is integrated.

If the custom domain is unreachable, test the deployment URL to isolate hosting from DNS, then return to the custom domain and exact issuer before considering production login verified. For failures, use the [Vercel setup troubleshooting guide](docs/VERCEL_SETUP.md) and [operations runbook](docs/OPERATIONS.md). Do not share tokens, cookies, secrets, or database URLs in logs or support requests.

## Reference

| Need | Where to look |
| --- | --- |
| Local environment template and configuration details | [`.env.example`](.env.example) and [configuration docs](docs/README.md) |
| Protocol routes and discovery | [`src/broker-app.ts`](src/broker-app.ts) |
| Club registration, approval, and secret claim | [Club-owner workflow](docs/CONNECT_AN_APPLICATION.md#club-owner-review-and-recovery) |
| Health, cleanup, rate limits, key rotation, and incidents | [Operations runbook](docs/OPERATIONS.md) |
| Hosting and extension contracts | [Technical documentation](docs/README.md) |
| Architecture diagrams and leadership overview | [Architecture](docs/architecture/README.md) |

Useful commands:

```sh
npm run typecheck       # Check source and tests
npm test                # Run the automated suite
npm run build           # Compile TypeScript
npm run benchmark       # Local memory/stub diagnostic, not production capacity
```

The standard tests use isolated memory stores and mocked OIDC providers. For the PostgreSQL storage contract, set `TEST_DATABASE_URL` to a **disposable** database before running `npm test`; the test creates and drops a temporary schema. Never point it at production.

## Credits

Begun by [Aarti S Ravikumar](https://ai-aarti.com/) of [PCSS II](https://saugus.pioneercss.org/) in service of the PCSS club community. The [credits page](https://github.com/aartisr/pcss-clubs/blob/main/credits/index.html) recognizes everyone whose confirmed work helps it grow.

## Authorship and AI acknowledgment

The original idea, direction, design, and responsibility for PCSS Clubs Auth belong to [**Aarti S Ravikumar**](https://ai-aarti.com/). AI tools assisted with development, testing, documentation, and refinement. The project's decisions and accountability remain with its author.
