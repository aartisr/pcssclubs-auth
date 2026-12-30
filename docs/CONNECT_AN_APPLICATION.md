# Connect pcssclubs.org and club websites to shared sign-in

This is the application integration guide for PCSS Clubs Auth. The broker at `https://auth.pcssclubs.org` signs people in; `pcssclubs.org` and each club website create their **own** sessions and enforce their **own** permissions. Complete the broker [deployment and readiness checks](VERCEL_SETUP.md) first.

## Pick the right path

| Website | Who issues credentials | Start at |
| --- | --- | --- |
| Central portal, `https://pcssclubs.org` | Broker administrator | [Portal setup](#connect-the-central-portal) |
| Approved club site, `https://<club>.pcssclubs.org` | Club owner after independent administrator review | [Club setup](#connect-an-individual-club) |

Every website gets a distinct broker client ID and secret. The upstream Google Web client ID and secret belong to the **broker**; do not copy them into a website. The Lab access key and administrator key are separate operator credentials. Store website client secrets only in server-side deployment settings.

## Understand the two callbacks

```text
Website → auth.pcssclubs.org/authorize → Google
Google → auth.pcssclubs.org/callback
Broker → website's registered /api/auth/callback?code=...&state=...
Website server → auth.pcssclubs.org/oauth/token → website session
```

Register `https://auth.pcssclubs.org/callback` on the **Production Google Web client**. Register each website's exact callback on its **broker client**. Scheme, host, port, path, and trailing slash must match. The `/api/auth/callback` path below is the known portal path and a club example; a club must register the path its own application actually implements.

## Connect the central portal

For the documented portal rollout, use broker client ID `portal-prod`, callback `https://pcssclubs.org/api/auth/callback`, and post logout URL `https://pcssclubs.org/`. Confirm the actual registration and deployed portal settings before treating the integration as live. The club-owner request page is for club subdomains; it cannot register the portal.

1. **Prepare broker administration.** In the auth broker's Vercel **Production** environment, set a unique `AUTH_LAB_ACCESS_KEY` (32+ characters), a different `AUTH_CLIENT_ADMIN_KEY` (32+ characters), and a separate stable `AUTH_LAB_CLIENT_SECRET` (16+ characters). Redeploy the **broker**. The build creates or verifies its dedicated `auth-lab` client. Check `/health/ready` and the build log. See [Lab production setup](VERCEL_SETUP.md#club-login-lab-setup).
2. **Sign in and create the portal client.** Open `https://auth.pcssclubs.org/lab`, unlock with the Lab access key, and choose **Sign in with school Google**. After **School sign-in complete** appears, use **Create a website client** with the exact portal ID, callback, and post logout URL above. Enter the separate administrator key. Copy the issued client secret immediately; it appears only once. If `portal-prod` already exists, use the guarded rotation form instead of trying to create it again. See [Club Login Lab](#club-login-lab).
3. **Configure the portal.** Set these **server-side Production** variables in the portal's deployment project, using the secret issued in step 2:

   ```dotenv
   OIDC_IDENTITY_SOURCE=broker
   OIDC_ISSUER=https://auth.pcssclubs.org
   OIDC_CLIENT_ID=portal-prod
   OIDC_CLIENT_SECRET=THE_BROKER_ISSUED_PORTAL_SECRET
   OIDC_APP_ORIGIN=https://pcssclubs.org
   OIDC_SESSION_SECRET=A_NEW_32_BYTE_BASE64URL_SECRET
   OIDC_REQUIRED_HOSTED_DOMAIN=pioneercss.org
   ```

   Generate the portal's **own** session secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Keep the portal's approved editors in its `OIDC_ALLOWED_EMAILS` setting. Broker subject IDs differ from direct Google subject IDs, so verify the portal's member/editor mapping. The portal repository's `docs/central-login-setup.md` contains its application-specific setup and rollback procedure.
4. **Redeploy and verify the portal.** Start at `https://pcssclubs.org/my`, sign in, and check `https://pcssclubs.org/api/auth/session` in the same browser for `authenticated: true`. Confirm an ordinary user cannot edit and an approved editor can. Test logout. The broker Lab alone does not prove a portal session.

### If the Lab cannot create the portal client

An administrator with network access to the **Production Neon database** can provision from this repository after loading the broker's Production environment into that process:

```sh
npm run build
node --env-file=.env.prod dist/clients/provision.js provision \
  --client-id portal-prod --display-name "Pioneer Clubs portal" \
  --redirect-uri https://pcssclubs.org/api/auth/callback \
  --logout-uri https://pcssclubs.org/
```

The example assumes you have created an ignored local `.env.prod` with the correct Production settings; Vercel does not create or load it automatically. Confirm it targets the intended database before running the command. The CLI prints the new secret once. If the client already exists, use a rotation path. See [client administration](README.md#local-start).

## Connect an individual club

Use this path only for an approved `*.pcssclubs.org` website with a working HTTPS host and a known sign-in callback. The portal must already sign in through the broker, and the [club-owner workflow](#club-owner-review-and-recovery) must be enabled. The broker requires a verified school account for requests; a different school account reviews each request.

1. **Request a client.** Sign in at `https://pcssclubs.org` with a verified `@pioneercss.org` account. Open **Support → Manage club sign-in credentials**, or open `https://auth.pcssclubs.org/clubs/credentials` in the same browser. Enter the club name, campus, advisor's school email, and the exact callback and post logout URLs for the approved club host. For example, `https://example.pcssclubs.org/api/auth/callback` and `https://example.pcssclubs.org/` are valid only if that website implements them. The request assigns a client ID but creates no secret.
2. **Wait for independent review.** A school administrator verifies the club, the requester, and control of the requested hostname, then approves or denies the request. The reviewer cannot approve their own request. Return to the request page to see the decision; the service does not email it. See [review procedure](#club-owner-review-and-recovery).
3. **Claim the one-time secret.** Using the **same school account** that requested the client, return to the request page. When it says **Approved — ready to claim**, choose **Create my client and show secret**. Copy the client ID and secret immediately into the club site's server-side Production settings. The service stores only a hash; it cannot display the secret later. If lost, use **Rotate and show new secret** on that page. The old secret remains valid for one hour during owner rotation.
4. **Configure and test the club site.** Set the OIDC issuer to `https://auth.pcssclubs.org`, its issued client ID and secret, its exact public origin, and a new session secret. Use the site's server-side configuration names; applications using the portal's convention map these to `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_APP_ORIGIN`, and `OIDC_SESSION_SECRET`. Redeploy the club website, then run the [end-to-end checks](#verify-each-website).

Club editor rights remain in the club application. Authentication alone must not grant editing. Use distinct client credentials for local development, Preview, and Production. Never use the broker's local Robotics fixtures in a deployed website.

### Club owner review and recovery

Before accepting requests, deploy PostgreSQL with migration `006_client_requests`, set `AUTH_ALLOWED_EMAIL_DOMAINS=pioneercss.org`, configure a working portal client, and set separate `AUTH_LAB_ACCESS_KEY` and `AUTH_CLIENT_ADMIN_KEY` values in the broker's Production environment. Confirm the portal Support page points to `/clubs/credentials` on the broker.

An approved reviewer signs in with their **own** verified school account, opens `/lab`, unlocks it, and chooses **Manage club-owner credential requests**. After entering the administrator key and selecting **Load pending requests**, they verify the club, advisor, requester, and control of the exact DNS and hosting setup through the school's approval process. A typed advisor email is not proof. The reviewer types the request ID again, checks the verification box, and approves or denies it. The requester cannot review their own request. Approval records an audit event but does not create a client or reveal a secret.

The original requester returns to `/clubs/credentials` with the same school account to claim the client and one-time secret. If the secret is lost, that owner can use **Rotate and show new secret** after typing the client ID; the old secret remains valid for one hour. A separately authorized administrator can use the Lab rotation form for recovery. There is no owner-transfer tool: transfer requires an administrator-reviewed manual process, not account sharing. The page sends no decision email; owners and reviewers must check their pages. Request and audit records remain until a retention policy is implemented.

This credential workflow is for a site with an approved hostname. It does not approve a new club or publish a website; the portal's separate **Request a club website** form handles that request.

## Application implementation contract

A club website that does not already support broker OIDC needs server-side integration. Once deployed, the broker's [discovery document](https://auth.pcssclubs.org/.well-known/openid-configuration) is the protocol source of truth for that environment. The current implementation advertises Authorization Code, `S256` PKCE, `client_secret_post`, and RS256 ID tokens.

1. Start authorization at `/authorize` with `response_type=code`, registered `client_id`, **exact** `redirect_uri`, a new unpredictable `state`, a new `nonce`, a PKCE S256 `code_challenge`, `code_challenge_method=S256`, and supported scopes such as `openid profile email`. Keep the state and verifier in a short-lived, server-controlled browser flow.
2. On the callback, check the returned state and error before accepting a code. Exchange the code **once**, from the server, by POSTing form data to `/oauth/token`: `grant_type=authorization_code`, `client_id`, `client_secret`, `code`, the same `redirect_uri`, and the matching `code_verifier`. The broker accepts the client secret in the form body, as advertised by discovery.
3. Validate the ID token's signature against the broker JWKS and check issuer, audience/client ID, expiry, and nonce. Bind the resulting broker identity to a local user. Apply the site's own school membership and editor policy, then create a secure local session. Never treat an email address or an unverified JWT payload as proof of authorization.
4. On logout, clear the **website's** session. To end the broker session too, send the browser to `/logout` with `client_id` and an exactly registered `post_logout_redirect_uri` (and optional state). Test the full return path.

The broker's session can let another integrated site authorize without another Google prompt, but it does not create that site's session or grant that site's roles. A client can request `prompt=login` for a fresh upstream login or `prompt=none` for a silent check; handle `login_required` and returned state when no broker session exists.

## Verify each website

Start at the **website's** sign-in control, not at Google or the broker. Record the environment, client ID, callback, and result, without recording secrets or tokens.

| Check | Passing evidence |
| --- | --- |
| Redirect | Browser reaches the broker, then Google if a fresh sign-in is needed. |
| Callback | Browser returns to this website's exact registered callback. |
| Token and session | Website validates the broker token and recognizes the expected user in its own session. |
| Authorization | An ordinary member cannot edit; an approved editor can. |
| Isolation | Signing in to another site does not expose this site's local data or permissions. |
| Logout | Website session ends; broker logout returns only to a registered URL when requested. |

Use the [Club Login Lab](#club-login-lab) to diagnose broker sign-in or check an existing client registration. Its simulation uses the separate `auth-lab` client and cannot establish a website session.

| Symptom | Check first |
| --- | --- |
| Google `redirect_uri_mismatch` | Google Web client must register `https://auth.pcssclubs.org/callback`, not the website callback. |
| Broker `invalid_client_or_redirect_uri` | Compare client ID and callback character for character with the broker registration. |
| Token endpoint `invalid_client` | Check the broker-issued client secret in the website's server settings. Do not use the Google client secret. |
| Token endpoint `invalid_grant` | Start a new flow; verify one-time code, callback URL, and PKCE verifier match. |
| Lab works but website login fails | Inspect that website's callback, token validation, and local session code. |
| Sign-in works but editor rights are wrong | Inspect the website's local role mapping; broker sign-in establishes identity only. |
| Club request page says setup is in progress | Complete [club-owner workflow setup](#club-owner-review-and-recovery). |

## Club Login Lab

The broker's `/lab` page offers two distinct checks. **Check an existing client** compares a client ID, secret, exact callback, and optional logout URL against the broker's registration; it does not call Google or store the submitted secret. **Sign in with school Google** makes the Lab act as its own `auth-lab` client: it completes a Google → broker → Lab code exchange and verifies the signed ID token. The simulation does not use credentials entered in the registration check, and neither check creates a session in the portal or a club application.

Locally, start the broker and open `http://localhost:4000/lab`. The memory store includes `auth-lab`, `robotics` on port 3000, and `robotics-3010` on port 3010. To check the current Robotics local registration, enter `robotics-3010`, `local-robotics-3010-secret`, and `http://localhost:3010/api/auth/callback`. These fixture secrets are local only. The Lab requires a valid upstream Google client and its exact broker callback for a browser sign-in.

In Production, the Lab is hidden unless `AUTH_LAB_ACCESS_KEY` is configured. Set a distinct `AUTH_LAB_CLIENT_SECRET` and redeploy to create or verify its `auth-lab` registration. Client creation and rotation additionally require `AUTH_CLIENT_ADMIN_KEY`, a verified school session, and an exact-origin request. The Lab displays only newly issued secrets, never stored secrets. [Vercel setup](VERCEL_SETUP.md#club-login-lab-setup) has the configuration steps.

For deployment details, return to the [repository README](../README.md) or the [Vercel runbook](VERCEL_SETUP.md). Never paste client secrets, database URLs, tokens, or session cookies into issues or chat.

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
