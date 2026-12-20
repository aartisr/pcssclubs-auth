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

The portal is the first Production website to connect. Its broker client ID is `portal-prod`, callback is `https://pcssclubs.org/api/auth/callback`, and post logout URL is `https://pcssclubs.org/`. The club-owner request page is for club subdomains; it cannot register the portal.

1. **Prepare broker administration.** In the auth broker's Vercel **Production** environment, set a unique `AUTH_LAB_ACCESS_KEY` (32+ characters), a different `AUTH_CLIENT_ADMIN_KEY` (32+ characters), and a separate stable `AUTH_LAB_CLIENT_SECRET` (16+ characters). Redeploy the **broker**. The build creates or verifies its dedicated `auth-lab` client. Check `/health/ready` and the build log. See [Lab production setup](CLUB_LOGIN_LAB.md#production-setup-on-vercel).
2. **Sign in and create the portal client.** Open `https://auth.pcssclubs.org/lab`, unlock with the Lab access key, and choose **Sign in with school Google**. After **School sign-in complete** appears, use **Create a website client** with the exact portal ID, callback, and post logout URL above. Enter the separate administrator key. Copy the issued client secret immediately; it appears only once. If `portal-prod` already exists, use the guarded rotation form instead of trying to create it again. See [Lab client administration](CLUB_LOGIN_LAB.md#create-the-portal-client-from-the-lab).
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

`.env.prod` is an ignored local preparation file; Vercel does not load it automatically. Confirm it targets the intended database before running the command. The CLI prints the new secret once. If the client already exists, use a rotation path. See [client administration](README.md#local-start).

## Connect an individual club

Use this path only for an approved `*.pcssclubs.org` website with a working HTTPS host and a known sign-in callback. The portal must already sign in through the broker, and the [club-owner workflow](CLUB_OWNER_CREDENTIALS.md#before-opening-requests) must be enabled. The broker requires a verified school account for requests; a different school account reviews each request.

1. **Request a client.** Sign in at `https://pcssclubs.org` with a verified `@pioneercss.org` account. Open **Support → Manage club sign-in credentials**, or open `https://auth.pcssclubs.org/clubs/credentials` in the same browser. Enter the club name, campus, advisor's school email, and the exact callback and post logout URLs for the approved club host. For example, `https://example.pcssclubs.org/api/auth/callback` and `https://example.pcssclubs.org/` are valid only if that website implements them. The request assigns a client ID but creates no secret.
2. **Wait for independent review.** A school administrator verifies the club, the requester, and control of the requested hostname, then approves or denies the request. The reviewer cannot approve their own request. Return to the request page to see the decision; the service does not email it. See [review procedure](CLUB_OWNER_CREDENTIALS.md#site-administrator-review).
3. **Claim the one-time secret.** Using the **same school account** that requested the client, return to the request page. When it says **Approved — ready to claim**, choose **Create my client and show secret**. Copy the client ID and secret immediately into the club site's server-side Production settings. The service stores only a hash; it cannot display the secret later. If lost, use **Rotate and show new secret** on that page. The old secret remains valid for one hour during owner rotation.
4. **Configure and test the club site.** Set the OIDC issuer to `https://auth.pcssclubs.org`, its issued client ID and secret, its exact public origin, and a new session secret. Use the site's server-side configuration names; applications using the portal's convention map these to `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_APP_ORIGIN`, and `OIDC_SESSION_SECRET`. Redeploy the club website, then run the [end-to-end checks](#verify-each-website).

Club editor rights remain in the club application. Authentication alone must not grant editing. Use distinct client credentials for local development, Preview, and Production. Never use the broker's local Robotics fixtures in a deployed website.

## Application implementation contract

A club website that does not already support broker OIDC needs server-side integration. The broker's [discovery document](https://auth.pcssclubs.org/.well-known/openid-configuration) is the protocol source of truth. At present, it advertises Authorization Code, `S256` PKCE, `client_secret_post`, and RS256 ID tokens.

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

Use the [Club Login Lab](CLUB_LOGIN_LAB.md) to diagnose broker sign-in or check an existing client registration. Its simulation uses the separate `auth-lab` client and cannot establish a website session.

| Symptom | Check first |
| --- | --- |
| Google `redirect_uri_mismatch` | Google Web client must register `https://auth.pcssclubs.org/callback`, not the website callback. |
| Broker `invalid_client_or_redirect_uri` | Compare client ID and callback character for character with the broker registration. |
| Token endpoint `invalid_client` | Check the broker-issued client secret in the website's server settings. Do not use the Google client secret. |
| Token endpoint `invalid_grant` | Start a new flow; verify one-time code, callback URL, and PKCE verifier match. |
| Lab works but website login fails | Inspect that website's callback, token validation, and local session code. |
| Sign-in works but editor rights are wrong | Inspect the website's local role mapping; broker sign-in establishes identity only. |
| Club request page says setup is in progress | Complete [club-owner workflow setup](CLUB_OWNER_CREDENTIALS.md#before-opening-requests). |

For deployment details, return to the [repository README](../README.md) or the [Vercel runbook](VERCEL_SETUP.md). Never paste client secrets, database URLs, tokens, or session cookies into issues or chat.
