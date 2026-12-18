# Club-owner requests for shared login credentials

This workflow gives an approved club website its own OIDC client. A verified school account requests the exact site URLs. A different verified school account with the administrator key reviews the request. The requester then creates the client and sees its secret once. The raw secret is never saved in the database.

## Before opening requests

1. Deploy the login service with PostgreSQL, the `006_client_requests` migration, `AUTH_ALLOWED_EMAIL_DOMAINS=pioneercss.org`, and a working portal client. The owner page uses the broker session created when someone signs in to the Pioneer Clubs portal.
2. In the login service's Vercel **Production** variables, configure `AUTH_LAB_ACCESS_KEY` and a different, random `AUTH_CLIENT_ADMIN_KEY` of at least 32 characters. Redeploy after changing variables. Give the administrator key only to approved reviewers; club owners do not need either key.
3. Confirm the portal Support page points to `https://auth.pcssclubs.org/clubs/credentials` and that the portal signs in through this login service.

## Club owner: request credentials

1. Sign in to `https://pcssclubs.org` with a verified `@pioneercss.org` account. Open **Support → Manage club sign-in credentials**, or visit `https://auth.pcssclubs.org/clubs/credentials` in the same browser.
2. Enter your club name, campus, school advisor email, exact HTTPS callback URL, and exact post logout URL. The two URLs must be on the same approved `*.pcssclubs.org` host. The page shows the request as **Awaiting administrator review** and assigns a client ID. A request does not approve the club or create a credential.
3. Return to the same page to see the status. If denied, ask the site team for the reason through the normal school channel. The page does not publish private review notes.

## Site administrator: review

1. Sign in to the portal using your own verified school account. Open `https://auth.pcssclubs.org/lab`, unlock with the Lab access key, and choose **Review club-owner credential requests**. Enter the separate administrator key to load pending requests.
2. Check the club and advisor through the school's established approval process. Confirm that the requester is authorized to operate this club website. Verify that the requested hostname is assigned to the club in the school-controlled DNS and hosting configuration; check the callback and logout paths on that exact host. A typed advisor email or checkbox is not proof by itself.
3. Enter the request ID again, check the verification box, enter the administrator key, and approve. A reviewer cannot approve their own request. Deny requests that fail verification. The decision and reviewer account are recorded in the database audit log.

Only a pending request can be approved or denied. Approval does **not** create a client or reveal a secret to the reviewer.
The page does not email reviewers or owners. Reviewers should check pending requests regularly, and owners should return to their request page to see the decision.

## Club owner: claim and use the secret

1. Return to `https://auth.pcssclubs.org/clubs/credentials` with the same school account. An approved request shows **Create my client and show secret**.
2. Click that button once. The login service creates the client in a database transaction, stores a hash of the secret, and shows the plaintext secret in that one response. Copy the displayed client ID and secret immediately into the club site's **server-side** Production `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` variables. Do not use a `VITE_` variable, Git, browser JavaScript, or chat.
3. Configure the club site with `OIDC_ISSUER=https://auth.pcssclubs.org`, its exact site origin, and its own session secret. Redeploy the club site and test a complete school sign-in and logout. The shared login service does not assign club editor permissions; the club site must enforce those separately.

If the secret is lost, the owner can choose **Rotate and show new secret** on the same page. They must type the client ID to confirm. The old secret remains valid for one hour so the club can update its deployment. Only the approved owner account can use this owner rotation path; a site administrator can use the separately gated Lab tools for recovery.

## Boundaries and recovery

- A school sign-in establishes identity; club ownership is granted only after a separate administrator review. The login service requires a verified school email for the owner page and confines production callback hosts to `*.pcssclubs.org`.
- Requests, decisions, claims, and rotations are recorded as database audit events. Secret plaintext appears only on the create or rotate response. Responses use `Cache-Control: no-store`, an exact-origin form check, a restrictive Content Security Policy, and request rate limits.
- Request and audit records are retained until an approved retention policy is implemented. Administrators should review this policy before collecting real club-owner requests.
- The current workflow binds one owner account to each claimed client. Reassigning ownership requires an administrator-reviewed change; it must not be done by sharing the owner's school account or client secret. Until a transfer tool exists, use the site team's manual recovery process.
- Keep the portal's existing **Request a club website** email form for requests to build or publish a site. This credential workflow is for a site that has an approved hostname and is ready to connect to school sign-in.
