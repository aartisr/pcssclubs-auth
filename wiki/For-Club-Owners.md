# For club owners

[← Wiki home](Home) · [Visit Pioneer Clubs →](https://pcssclubs.org/)

This path is for a club that already has an **approved website and hostname** under `pcssclubs.org`. Requesting sign-in credentials does not approve a club or publish a website.

## Connect an approved website

1. **Confirm the site is ready.** Your website needs a working HTTPS host, a sign-in callback, and a post logout URL on that same host.
2. **Sign in through Pioneer Clubs.** Use your verified school account at [pcssclubs.org](https://pcssclubs.org/), then open the portal's **Support → Manage club sign-in credentials** link.
3. **Request a client.** Enter the club, campus, advisor's school email, and the exact callback and logout URLs. The request receives a client ID but no secret yet.
4. **Wait for independent review.** A different school administrator verifies the club, requester, advisor, and hostname. Return to the request page to see the decision; it does not send an email notification.
5. **Claim your secret.** After approval, return with the same school account and choose **Create my client and show secret**. Copy it immediately to your website's **server-side** Production settings. It cannot be retrieved later.
6. **Test from the website.** Start sign-in at your club site. Check that a normal member cannot edit and an approved editor can. Test logout too.

If you lose the secret, the owner page can rotate it. The previous secret remains valid for one hour while you update your deployment. Never put a secret in browser JavaScript, Git, an issue, or a chat message.

For exact configuration and recovery details, use the [current club integration guide](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/CONNECT_AN_APPLICATION.md#connect-an-individual-club). If you need a **new website**, use the separate request path on [Pioneer Clubs](https://pcssclubs.org/).

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
