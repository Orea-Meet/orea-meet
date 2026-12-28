# Deployment

This document describes the requirements visible in the repository. The hosting provider and deployment topology are selected by each operator and are not identified here.

## Runtime and database

- Build with Bun using `bun install --frozen-lockfile` and `bun run build`.
- Run the built server with Node.js 22 or newer using `bun run start`. The start script sets `NODE_ENV=production` before loading `dist/server.cjs`, so Vite development middleware is not loaded in production.
- Production requires a reachable PostgreSQL database configured with `DATABASE_URL`. The application stores account/session data, meeting and collaboration data, and uploaded file contents in PostgreSQL. Production does not fall back to in-memory storage.
- If your PostgreSQL provider uses a private root CA (such as Supabase's pooler CA), set `DATABASE_CA_CERT` (in `.env` or environment secret variables) using either a multi-line PEM, a single-line PEM with `\n` escapes or spaces, or a base64-encoded PEM certificate.
- Set `PORT` if the deployment does not use the default port `3000`.
- Serve the application over HTTPS and support WebSocket upgrades for browser media signaling. Configure ingress and proxy behavior according to the actual deployment; this repository does not define a provider or proxy topology.
- HTTPS may terminate at the deployment's reverse proxy. For direct Node.js TLS in development or production, set both `TLS_CERT_FILE` and `TLS_KEY_FILE` to readable certificate and private-key files. The certificate must be trusted by each client device and cover the exact hostname or IP address opened in the browser. Keep the private key out of source control. Without TLS, camera and microphone access is available only from a browser secure context such as `localhost`; a LAN IP over HTTP cannot provide it.

## Authentication

Authentication providers are optional. Guest access is available without configuring an external identity provider.

- For Google sign-in, configure `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` with the same Web client ID.
- For Xaccount sign-in, configure `XPS_CLIENT_ID` and `XPS_CLIENT_SECRET`. Set `APP_URL` to the public application origin so OAuth callbacks and origin checks use the deployed address. A custom `XPS_REDIRECT_URI` may be supplied when the registered callback differs from the default `${APP_URL}/oauth/callback`.

Keep all credentials server-side where applicable and out of source control. `VITE_GOOGLE_CLIENT_ID` is a public client identifier, not a secret.

## WebRTC services

- The client uses Cloudflare and Google STUN endpoints by default for ICE connectivity checks. STUN assists path discovery; it does not relay media.
- Calls use peer-to-peer mesh for up to four participants. The application server handles signaling and room/API traffic; it does not relay the WebRTC media stream.
- TURN is optional. Configure one supported option in `.env.example`: Cloudflare Calls TURN credentials (`CLOUDFLARE_TURN_TOKEN_ID` and `CLOUDFLARE_TURN_API_TOKEN`), a TURN URI with `TURN_SHARED_SECRET`, or a TURN URI with static `TURN_USERNAME` and `TURN_CREDENTIAL` values. TURN URLs and credentials must come from an operator-selected TURN service. When ICE selects a relay route, that TURN service carries the relayed media; configuring TURN does not mean every call uses it.
- Cloudflare Calls SFU is optional. For rooms above four participants, the client attempts SFU when both `CLOUDFLARE_CALLS_APP_ID` and `CLOUDFLARE_CALLS_APP_SECRET` are configured. It switches only after SFU setup succeeds; otherwise it retains the mesh/adaptive fallback. SFU-routed media goes through Cloudflare Calls, not the Orea Meet application server. This repository does not establish provider capacity, retention, or regional handling for a particular deployment.

No external email, analytics, error-reporting, or object-storage service is required by the repository configuration. See [PRIVACY.md](PRIVACY.md#4-external-services-and-data-processing) for the associated data flows.
