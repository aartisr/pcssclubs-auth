# For site administrators

[← Wiki home](Home) · [Visit Pioneer Clubs →](https://pcssclubs.org/)

This page is a decision guide. The [Vercel runbook](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/VERCEL_SETUP.md) and [operations runbook](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/OPERATIONS.md) contain the exact commands and environment variables.

For a leadership briefing, start with the [visual overview](https://aartisr.github.io/pcssclubs-auth/#architecture) or the [management overview PDF](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/architecture/pcssclubs-auth-management-demo.pdf).

## What you approve

**A person's identity** comes from the school provider. **A website client** is issued only for an approved site and exact callback. **Editor authority** belongs to that website, not to the broker. These are three separate decisions.

Before approving a club client, verify the club and advisor through the school's process, confirm the requester is authorized to operate the site, and check that the hostname is controlled in school-approved DNS and hosting. A typed advisor email or checkbox is not sufficient evidence. The requester cannot approve their own request. Approval records the decision; the original requester claims the one-time client secret.

## Release checkpoints

| Check | Evidence required |
| --- | --- |
| Broker health | Liveness, readiness, discovery, and public signing keys respond at the intended origin. |
| School identity | A browser login completes through the configured provider and broker callback. |
| Client registration | Every website has its own secret and exact callback/logout URLs. |
| Website session | Sign-in started from that website returns to its callback and creates its local session. |
| Permissions | Ordinary members cannot edit; explicitly approved editors can. |
| Operations | PostgreSQL migrations, backup/restore, monitoring, cleanup, and rollback are checked in the deployment environment. |

The Club Login Lab can test the broker's own path. It does **not** prove that the portal or a club site has a working session. See [[How sign-in works|How-Sign-In-Works]] and the [website verification checklist](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/CONNECT_AN_APPLICATION.md#verify-each-website).

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
