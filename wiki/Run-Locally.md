# Run locally

[← Wiki home](Home) · [Visit Pioneer Clubs →](https://pcssclubs.org/)

For a first run, follow the [repository quick start](https://github.com/aartisr/pcssclubs-auth#local-quick-start). It keeps the broker in development-only memory mode.

1. Install Node.js 22+ and run `npm ci`.
2. Copy `.env.example` to an ignored `.env.local` without overwriting an existing secret file.
3. Set the development Google Web client ID and secret, the broker origin `http://localhost:4000`, and a generated 32-byte base64url `AUTH_SESSION_SECRET`.
4. Register `http://localhost:4000/callback` on that Google client.
5. Run `npm run dev`; check `/health/ready` and the OIDC discovery endpoint.
6. Open `/lab` and complete its Google sign-in check. Then test sign-in from the actual portal or Robotics app if you are integrating one.

The memory store resets on restart. It includes local-only Robotics clients on ports 3000 and 3010. Use [PostgreSQL and separate client registrations](https://github.com/aartisr/pcssclubs-auth#postgresql-and-client-registration) for durable or multi-site tests. Never deploy local fixture secrets.

For installation and test commands, use the [technical guide](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/README.md). For a development Neon branch, use [local Neon verification](https://github.com/aartisr/pcssclubs-auth/blob/main/docs/VERCEL_SETUP.md#verify-neon-locally).

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
