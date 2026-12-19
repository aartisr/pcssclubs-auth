# Connect a website to PCSS Clubs Auth

PCSS Clubs Auth signs people in with Google. Each website then keeps its own session and decides who can edit. Every website needs its **own client ID and client secret** issued by PCSS Clubs Auth.

| I manage… | Start here |
|---|---|
| The central portal, `pcssclubs.org` | [A. Connect the central portal](#a-connect-the-central-portal) |
| A club website at `*.pcssclubs.org` | [B. Request credentials for a club](#b-request-credentials-for-a-club) |

The Google client secret, Lab access key, and administrator key are **different** from a website's client secret. Never put a client secret in Git, chat, or a `VITE_` variable.

## A. Connect the central portal

The portal must be connected before club owners can use its school sign-in to request credentials. **Do not use the club request page for `pcssclubs.org`.** That page is for club subdomains.

1. **Create the portal client in PCSS Clubs Auth.** Its client ID is `portal-prod`, callback is `https://pcssclubs.org/api/auth/callback`, and post logout URL is `https://pcssclubs.org/`. A broker administrator can use **Issue a client secret** at `https://auth.pcssclubs.org/lab` after unlocking the Lab **and** completing a broker school sign-in. Choose **Sign in with school Google** in step 1. When you return and see **School sign-in complete**, enter the separate administrator key in step 2 and create the client. Copy the new secret immediately.
2. **If the Lab says “Setup needed,” finish its one-time setup.** Set `AUTH_LAB_CLIENT_SECRET` to a separate stable random value in the **auth broker's Vercel Production environment** and redeploy. The build creates or verifies `auth-lab` in Neon. Reload the Lab and choose **Sign in with school Google**. The ignored local `.env.prod` has a generated value you can copy, but Vercel does not load that file automatically.

   An administrator can instead bootstrap the portal directly using the CLI from the **`pcssclubs-auth` repo** on a computer that can reach Production Neon:

   ```text
   npm run build
   node --env-file=.env.prod dist/clients/provision.js provision --client-id portal-prod --display-name "Pioneer Clubs portal" --redirect-uri https://pcssclubs.org/api/auth/callback --logout-uri https://pcssclubs.org/
   ```

   If `portal-prod` already exists, stop and [rotate its secret](CLUB_LOGIN_LAB.md#create-the-portal-client-from-the-lab); the old value cannot be shown again. A restricted network may prevent the CLI from reaching Neon.
3. **Set the portal's Vercel Production variables:**

   ```dotenv
   OIDC_IDENTITY_SOURCE=broker
   OIDC_ISSUER=https://auth.pcssclubs.org
   OIDC_CLIENT_ID=portal-prod
   OIDC_CLIENT_SECRET=THE_SECRET_ISSUED_IN_STEP_1_OR_2
   OIDC_APP_ORIGIN=https://pcssclubs.org
   OIDC_SESSION_SECRET=A_NEW_32_BYTE_BASE64URL_SECRET
   OIDC_REQUIRED_HOSTED_DOMAIN=pioneercss.org
   ```

   Generate the portal's own session secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Keep approved editors in `OIDC_ALLOWED_EMAILS`; old Google subject IDs will not match broker IDs. Redeploy **the portal**, then sign in from `https://pcssclubs.org/my`. Check `https://pcssclubs.org/api/auth/session` in the same browser for `authenticated: true`. The portal repo's `docs/central-login-setup.md` has its full setup and rollback instructions.

## B. Request credentials for a club

These steps work after the portal signs in through PCSS Clubs Auth and the broker's [club-owner workflow](CLUB_OWNER_CREDENTIALS.md) is enabled.

1. **Request:** Sign in at `https://pcssclubs.org` with a verified school account. Open **Support → Manage club sign-in credentials** or visit `https://auth.pcssclubs.org/clubs/credentials` in the same browser. Enter the club name, campus, advisor's school email, and the exact sign-in callback and post logout URLs for your approved `*.pcssclubs.org` website. For example, a site at `https://example.pcssclubs.org` might use `https://example.pcssclubs.org/api/auth/callback` and `https://example.pcssclubs.org/`. Use the paths your website actually implements.
2. **Wait for review:** A different school account with administrator access verifies the club and site address and approves the request. The request page shows its status. Submitting a request does **not** create a secret.
3. **Claim:** Return to the request page with the **same school account**. When it says **Approved — ready to claim**, choose **Create my client and show secret**. Copy the client ID and secret immediately; the secret appears only once. If lost, use **Rotate and show new secret** on that page.
4. **Connect your website:** Put the issued client ID and secret in the club website's **server-side Production** settings. Set its OIDC issuer to `https://auth.pcssclubs.org`, its application origin to its exact public URL, and a new session secret for that website. Redeploy the club website and test a full sign-in from it.

The club website must support OIDC Authorization Code with PKCE, use its exact registered callback, validate the broker's signed ID token, and create its **own** session. It decides member and editor permissions locally. If the app uses `OIDC_*` variables like the portal, map the values to `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_APP_ORIGIN`, and `OIDC_SESSION_SECRET`. Other applications may name these settings differently.

## Check the result

Start sign-in **from the website**, not from Google or the broker URL. The browser should go to PCSS Clubs Auth, then Google if needed, then return to the website's callback. Confirm the website recognizes the user, an ordinary member cannot edit, an approved editor can edit, and logout works. A successful broker health check or [Lab simulation](CLUB_LOGIN_LAB.md) alone does not prove the website's session works.

| Problem | Next step |
|---|---|
| Lab says “Sign in with a verified school account” | Unlocking the Lab does not sign you in. Choose **Sign in with school Google** in step 1. If it says **Setup needed**, add the Lab client secret to Vercel and redeploy as in Path A, step 2. |
| Club request page says “Setup is still in progress” | The broker administrator must enable its [club-owner workflow](CLUB_OWNER_CREDENTIALS.md#before-opening-requests) in Vercel and redeploy. |
| Club request page asks you to sign in again | The portal may still sign in directly with Google. Finish path A, then sign in to the portal again. |
| Broker says the client or callback is invalid | Compare the client ID and callback URL with the broker registration, character for character. |
| Token exchange says `invalid_client` | Check the **broker-issued** client secret in the website's server settings. Do not use the Google client secret. |

Use a separate client and secret for local development, Preview, and Production. Never use a local fixture in a deployed website. For broker deployment details, see [Vercel setup](VERCEL_SETUP.md).
