# PCSS Clubs Auth

**One school sign-in. Independent club websites.**

PCSS Clubs Auth is the shared OpenID Connect (OIDC) sign-in service designed for the [Pioneer Clubs website](https://pcssclubs.org/) and approved club sites. The portal helps students discover clubs. Each independent site can use the same school identity while keeping its own content, session, and editor permissions.

> **Start with the main website:** [Explore Pioneer Clubs →](https://pcssclubs.org/)

## Find your path

| You are… | Start here |
| --- | --- |
| A student or visitor | [Pioneer Clubs](https://pcssclubs.org/) |
| A club owner connecting an approved website | [[For club owners|For-Club-Owners]] |
| A school reviewer or site administrator | [[For site administrators|For-Site-Administrators]] |
| A developer working locally | [[Run locally|Run-Locally]] |
| Curious about the security model | [[How sign-in works|How-Sign-In-Works]] |
| Solving a sign-in problem | [[Troubleshooting|Troubleshooting]] |

## The idea in one minute

The **school identity provider** verifies the person. The **shared broker** issues a one-time code to a registered website. That **website** verifies the signed identity and decides which of its own pages or editing tools the person may use. A school sign-in never grants club-wide editing automatically.

The source code and current setup instructions live in the [PCSS Clubs Auth repository](https://github.com/aartisr/pcssclubs-auth). The [visual overview](https://aartisr.github.io/pcssclubs-auth/) explains the project in plain language and displays the [system architecture](https://aartisr.github.io/pcssclubs-auth/system-architecture.svg) and [broker component diagram](https://aartisr.github.io/pcssclubs-auth/broker-components.svg). The [architecture guide](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/architecture/README.md) explains both diagrams; the [management overview PDF](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/architecture/pcssclubs-auth-management-demo.pdf) is available for a presentation.

**Rollout note:** This wiki explains the implemented design. A deployed portal or club site must still pass its own client registration, configuration, and end-to-end sign-in checks before its production integration is considered verified.

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
