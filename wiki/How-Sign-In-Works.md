# How sign-in works

[← Wiki home](Home) · [Visit Pioneer Clubs →](https://pcssclubs.org/)

## The short version

One service verifies school identity; each website owns its own permissions. OpenID Connect (OIDC) carries a verified identity from the broker to a registered website. Authorization Code + PKCE keeps the browser from needing a website's client secret.

```text
Club website → PCSS Clubs Auth → school identity provider
Club website ← one-time code  ← PCSS Clubs Auth
Club server  → exchanges code → verifies signed identity → creates its own session
```

## What happens on a first visit

1. **Begin at the website.** The portal or club sends the browser to the broker with its registered client ID, exact callback URL, a random state and nonce, and a PKCE challenge.
2. **Verify the person.** If there is no broker session, the broker uses the configured school identity provider. Google returns to the broker's `/callback`, not to the club site.
3. **Return a one-time code.** After validating the provider response and configured email policy, the broker returns a short-lived code to the website's registered callback.
4. **Finish on the website's server.** The website exchanges the code with its client secret and PKCE verifier, checks the signed ID token's issuer, audience, expiry, and nonce, then creates its own secure session.
5. **Apply local permissions.** The website checks its own member and editor rules on protected actions. A verified account alone cannot publish content.

On a later visit to another connected site, an existing broker session may avoid another Google prompt. The new site still performs its own code exchange and creates a separate local session. Browser cookies and editor lists are not shared between sites.

[View the full-size system architecture diagram](https://aartisr.github.io/pcssclubs-auth/system-architecture.svg) to see the boundaries between the websites, broker, school provider, and database.

## Two different callbacks

| Connection | Production example |
| --- | --- |
| School provider → broker | `https://auth.pcssclubs.org/callback` |
| Broker → portal | `https://pcssclubs.org/api/auth/callback` |
| Broker → an independent club | That club's exact registered callback |

These are examples of intended hosts, not proof of live deployment. [Read the source architecture diagrams](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/architecture/README.md) or the [application integration contract](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/CONNECT_AN_APPLICATION.md#application-implementation-contract).

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
