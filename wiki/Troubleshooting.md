# Troubleshooting

[← Wiki home](Home) · [Visit Pioneer Clubs →](https://pcssclubs.org/)

Start at the **website's** sign-in control. A healthy broker endpoint alone cannot prove that a club site created a local session.

| What you see | First check |
| --- | --- |
| Broker readiness fails | PostgreSQL URL, migrations, and database availability in that environment. |
| Google says `redirect_uri_mismatch` | The Google Web client must register the **broker** callback: `https://auth.pcssclubs.org/callback` in Production. |
| Broker says `invalid_client_or_redirect_uri` | Compare the website's client ID and callback with the broker registration character for character. |
| Token exchange says `invalid_client` | Check that site's **broker-issued** secret in server settings, not the Google secret. |
| Token exchange says `invalid_grant` | Start a new flow; check the one-time code, exact callback, and PKCE verifier. |
| Lab works, club sign-in fails | Check the club's own callback, token validation, and local session. The Lab uses a different client. |
| Member can sign in but cannot edit | Check the site's explicit editor allowlist and verified school email policy. |

Do not paste tokens, cookies, client secrets, or database URLs into issues or chat. Share HTTP status codes and redacted errors instead. The [integration guide](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/CONNECT_AN_APPLICATION.md#verify-each-website) and [operations runbook](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/OPERATIONS.md) have the full checks.

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
