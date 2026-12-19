# Club Login Lab

Open **`http://localhost:4000/lab`** after starting the broker. The lab gives a club operator two independent checks before connecting an application:

1. **Registration check:** enter a broker client ID, its secret, and the club's exact callback URL. An optional post logout URL can be checked too. The broker compares these against its current registration and explains each result. The secret is submitted directly to this broker over the page's origin, used only for the check, and never echoed into the result or stored by this feature.
2. **Simulated club login:** the lab acts as a dedicated club client. It creates state, nonce, and PKCE values, sends the browser through the broker and Google, receives a one-time code at `/lab/callback`, exchanges it using the same token-exchange logic as `/oauth/token`, and validates the ID token against the broker's public JWKS. It displays a plain-language success or failure report without showing tokens.

The simulation proves the broker can complete a club-style sign-in using **the lab client**. It does not by itself prove that a particular club app implements callback handling, role checks, or session creation correctly. Use the registration check for that club's credentials, then test the actual club app as a separate final step.

An optional **administrator section** creates clients and rotates lost secrets. It appears only when `AUTH_CLIENT_ADMIN_KEY` is configured. This key must differ from `AUTH_LAB_ACCESS_KEY`, which may be shared with operators who only need the checks above. Creating or rotating also requires a verified school sign-in, so the audit record names the administrator account. The administrator section issues a new secret and displays it on the immediate response only. Existing secrets are stored as hashes and cannot be displayed again.

For club-owner requests, review, one-time credential claims, and owner rotation, follow [Club-owner credentials](CLUB_OWNER_CREDENTIALS.md). The owner page is separate from the Lab and does not require a Lab key.

## Local setup

The development memory store includes an `auth-lab` client with callback `http://localhost:4000/lab/callback`. Its internal secret is only a local fixture; the page uses it server side. The existing Robotics fixture remains separate. Set a real upstream Google client ID and secret in `.env.local`, register `http://localhost:4000/callback` with Google, and run `npm run dev`. If you change `AUTH_ORIGIN`, the memory lab callback follows that origin. Without an operator key, the lab is accessible only when the broker origin is localhost and the connecting peer is loopback. The lab's start button is enabled only when its client registration and secret match.

To check Robotics at its current local default port 3010, enter `robotics-3010`, `local-robotics-3010-secret`, and `http://localhost:3010/api/auth/callback`. The older port 3000 fixture uses `robotics`, `local-client-secret`, and `http://localhost:3000/api/auth/callback`. The registration report checks those exact values. Keep production club secrets out of a local development broker unless you are intentionally testing a dedicated non-production credential.

## Production setup on Vercel

The lab is **hidden on Production and Preview hosts** unless `AUTH_LAB_ACCESS_KEY` is set to a random value of at least 32 characters. It is a separate operator key, not a club client secret. Store it in Vercel's encrypted environment variables and share it only with operators permitted to test client credentials. The unlock form creates an encrypted, HttpOnly, host-only, eight-hour browser cookie bound to the current operator key; rotating the key invalidates existing lab access. The page rejects cross-origin form submissions and rate limits attempts. Use the broker's HTTPS origin; never send credentials to a copy of the page on another host.

For full simulation in production, set a separate, stable, random `AUTH_LAB_CLIENT_SECRET` (at least 16 characters) in the **auth broker's Vercel Production environment**, then redeploy. The Vercel build creates the dedicated `auth-lab` client in the broker database and registers `${AUTH_ORIGIN}/lab/callback` and `${AUTH_ORIGIN}/lab`. On later builds it verifies that the existing client still matches the configured secret and URLs. A mismatch fails the build instead of silently rotating a credential. Copying the value into the ignored local `.env.prod` is optional for preparation; Vercel does not load that file automatically.

The CLI remains an alternative when you need to provision manually from a network that reaches the database:

```sh
npm run client:provision -- --client-id auth-lab --display-name "PCSS Club Login Lab" \
  --redirect-uri https://auth.pcssclubs.org/lab/callback \
  --logout-uri https://auth.pcssclubs.org/lab
```

Save the printed secret in Vercel's `AUTH_LAB_CLIENT_SECRET` Production variable. Do not use a real club's secret for the lab. The lab client ID is `auth-lab`; its callback must equal `${AUTH_ORIGIN}/lab/callback`. Redeploy after changing Vercel variables. If you used the CLI first, keep that exact issued secret; the build will verify it rather than replace it. Provision a separate `auth-lab` client and secret in an isolated Preview database if Preview testing is needed. The Google upstream callback remains `${AUTH_ORIGIN}/callback`, a different URL from the lab's downstream callback.

**Production checklist:** `AUTH_ORIGIN=https://auth.pcssclubs.org`, real Google upstream client credentials, PostgreSQL and migrations, stable RSA signing key, `AUTH_LAB_ACCESS_KEY`, registered `auth-lab` client, matching `AUTH_LAB_CLIENT_SECRET`, and a working HTTPS domain. See [Vercel setup](VERCEL_SETUP.md) for the rest of the broker deployment.

### Create the portal client from the Lab

This avoids connecting your Mac or Windows computer directly to the production database; the deployed login service performs the database write. Use this only after the production login service is deployed and its database is ready.

1. Generate a **separate** random administrator key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Put it in the login service's Vercel **Production** `AUTH_CLIENT_ADMIN_KEY` variable. Keep `AUTH_LAB_ACCESS_KEY` configured too. Redeploy the login service after changing Vercel variables. Give this administrator key only to people authorized to create and rotate client credentials.
2. Open `https://auth.pcssclubs.org/lab` and unlock it with the **Lab access key**. Choose **Sign in with school Google** in step 1, then return to the Lab. You should see **School sign-in complete**. A portal still configured for direct Google login does not create a broker session. If the button says **Setup needed**, set `AUTH_LAB_CLIENT_SECRET` in the auth broker's Vercel Production environment and redeploy; check the build log for Lab client setup success.
3. In step 2, **Create a website client**, the portal values are prefilled: ID `portal-prod`, callback `https://pcssclubs.org/api/auth/callback`, and post logout URL `https://pcssclubs.org/`. Check these exact URLs, enter the **administrator key**, and select **Create client and show secret**.
4. Copy the displayed secret immediately into the portal's Vercel **Production** `OIDC_CLIENT_SECRET` variable. Set `OIDC_CLIENT_ID=portal-prod` there too. Redeploy the portal and test sign-in. Do not put the secret in Git, browser JavaScript, or chat.

If `portal-prod` already exists and its secret is lost, expand **Already have a client? Rotate a lost secret**. Enter its ID twice and the administrator key. The old secret remains valid for one hour; copy the new secret into the portal's Vercel Production variable and redeploy before that hour ends. The Lab never retrieves a stored secret. The same forms can register another club by changing the client ID, display name, and exact callback/logout URLs. Step 3, **Check an existing client**, is read only and can be used whenever you have a client ID, secret, and callback URL.

## How to read a report

| Result | Meaning | Next step |
| --- | --- | --- |
| Client ID failed | No registration has that ID. | Provision the client or correct the ID. |
| Client enabled failed | The registration is disabled. | Re-enable it only after its callback and secret are reviewed. |
| Client secret failed | No active secret matches. | Use the current provisioned secret, or rotate it and update the club's server-side deployment variable. |
| Callback URL failed | The entered URL is not an exact registered URI. | Check scheme, host, port, path, and trailing slash; provision the exact URL. |
| Post logout URL failed | The optional URL is not an exact registered logout URI. | Register it or omit the field if the club will not use it. |
| Simulation unavailable | The dedicated `auth-lab` client or its secret is missing. | Finish lab client setup for this environment. |
| Google login denied | Google rejected or the user cancelled upstream sign-in. | Check Google web client callback, user access, and broker upstream settings. |
| Code exchange failed | The one-time code, secret, redirect URI, or PKCE verifier did not validate. | Check the lab client registration and retry a fresh flow. |
| Signed identity failed | The ID token signature or claims did not match broker issuer, audience, nonce, and JWKS. | Inspect broker signing-key and token configuration before connecting clubs. |

The registration form does not call Google. The simulation does not use the credentials typed into the registration form. This separation lets operators distinguish a broken club registration from a broken upstream or broker sign-in path. Only the separately gated administrator forms modify client registrations. They do not grant club editor access.

## Architecture and extension points

| Module | Responsibility |
| --- | --- |
| `src/lab/routes.ts` | Thin Hono adapters, request parsing, origin checks, and flow orchestration |
| `src/lab/domain.ts` | Registration rules, result types, and lab-client readiness |
| `src/lab/simulation.ts` | PKCE request construction, one-time code exchange, and ID-token verification |
| `src/lab/security.ts` | Purpose-bound encrypted cookies, production gate, and shared rate-limit calls |
| `src/lab/view.ts` and `styles.ts` | Accessible HTML components and visual design; no secret or storage logic |
| `src/clients/credentials.ts` | Active client-secret verification shared with the broker token endpoint |
| `src/clients/registration.ts` | Exact redirect/logout URI matching shared with broker routes |
| `src/http/parameters.ts` and `rate-limit.ts` | Single-value parameter parsing and store-backed rate limits shared with broker routes |
| `src/token-exchange.ts` | One code-exchange contract shared by `/oauth/token` and the lab |
| `src/storage/dev-clients.ts` | Local-only Robotics and lab fixtures, separate from persistence logic |

The lab receives the broker's validated configuration, store, token service, and trusted client-address resolver from `createApp`. It creates no second database connection, no global service singleton, and no alternative identity rules. To add another registration check, put its pure rule in `domain.ts`, render its result in `view.ts`, and keep route parsing and HTTP status behavior in `routes.ts`. If the token endpoint changes, its shared exchange contract ensures the simulation exercises the same credential and code checks. Tests cover the route flow plus the shared credential verifier; expand them when changing security rules.

## Security and accessibility

- The form uses native HTML inputs and sends club secrets only to the broker's `/lab/check` endpoint. The response never repeats a submitted secret. No browser JavaScript or third-party scripts run on the page.
- Client creation and rotation require an unlocked Lab, a verified school session, and the separate administrator key on each request. The administrator form checks the request origin, rate limits attempts, records the school account in an audit event, and returns `no-store` HTML. It displays only the newly issued secret, never an existing one.
- Every lab response is `no-store`; the page has a restrictive Content Security Policy, no framing, and a `same-origin` referrer policy. That policy suppresses referrers sent to other sites while allowing the browser to send its real `Origin` on the lab's same-origin form posts. The unlock, check, and start actions check that origin and use shared store rate limits.
- State and the PKCE verifier are stored in an encrypted, short-lived, HttpOnly cookie. The callback clears it, verifies state, exchanges the one-time code, then checks the signed ID token. Replaying a code fails.
- The school sign-in action is a normal browser navigation protected by a short-lived start token in an HttpOnly cookie. This lets the browser follow the broker-to-Google redirect without treating it as a form submission. An expired or missing token returns to the Lab with a clear retry message.
- The page uses labeled fields, visible focus, semantic result lists, sufficient status text beyond color, responsive layouts, and reduced-motion support.
- Production access is deliberately opt-in. If `AUTH_LAB_ACCESS_KEY` is absent, `/lab` returns 404. Turn access off by removing the key and redeploying; rotate it if it is exposed.

## Design references

The interface uses original PCSS styling and copy. Five product sites informed specific decisions:

1. [GOV.UK validation pattern](https://design-system.service.gov.uk/patterns/validation/) — errors say what action to take next, including when a sign-in prerequisite is missing.
2. [Stripe payments quickstart](https://docs.stripe.com/payments/quickstart) — the main task is a short sequence with concrete actions.
3. [Clerk setup guide](https://clerk.com/docs/getting-started/quickstart/setup-clerk) — onboarding starts with the action that unlocks later steps.
4. [Vercel environment variables](https://vercel.com/docs/environment-variables/managing-environment-variables) — production setup guidance names the environment and redeployment step.
5. [Linear design refresh](https://linear.app/now/behind-the-latest-design-refresh) — the current task is visually prominent while advanced actions recede.

The page does not copy their layouts or assets. It uses a PCSS-branded, responsive sequence with an actionable report.
