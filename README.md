<div align="center">

<img src="public/logo.png" alt="Orea Meet Logo" width="96" />

# Orea Meet

A free, open-source, browser-based video conferencing app built for instant, private meetings.

[Live App](https://orea.xps-global.site) · [Changelog](CHANGELOG.md) · [Privacy](PRIVACY.md) · [Deployment](DEPLOYMENT.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-black.svg)](LICENSE)
[![Version](https://img.shields.io/badge/Version-1.0.0-black.svg)](CHANGELOG.md)

</div>

---

## Features

- **Video & audio** — Browser-based WebRTC calls with adaptive quality, Data Saver audio-only mode, Push-to-Talk (`Space`), noise suppression, and speaker check.
- **Media routing** — Calls use peer-to-peer mesh for up to four participants. Above four, the client attempts the optional Cloudflare Calls SFU when configured; if SFU setup fails or is not configured, it retains the mesh/adaptive fallback. STUN helps discover network paths; TURN relays media only when selected by ICE.
- **Screen sharing** — Screen and tab audio sharing with self-preview minimization for the active call tab.
- **Collaboration** — In-call chat (with `.txt` export), polls, Q&A, shared notes, files, agendas, decisions, action items, whiteboard, and reactions.
- **Host controls** — Lobby, hashed passcodes, waiting room, room lock, mute/camera controls, and raised-hand queue.
- **Access** — Join as a guest (expires after 72h of inactivity) or sign in with Google or Xaccount.
- **Installable & private** — PWA support, keyboard shortcuts (`?`), self-hosted fonts, no live call recording, no runtime ads or behavioral trackers, and no in-app AI calls.

## Privacy & Security

- **No commercial exploitation** of personal meeting data on the official service (`PRIVACY.md`).
- **Unrecorded calls** with client-side AES-128-GCM media frame encryption (ephemeral ECDH P-256 key wrapping and 128-bit safety codes). Chat, notes, and shared files use TLS in transit.
- **Automatic cleanup** — Guest sessions expire after 72 hours of inactivity; ended meeting recaps expire after 24 hours by default.
- **External services** — Optional Google or Xaccount sign-in, default STUN discovery, and deployment-configured TURN/SFU; see [privacy details](PRIVACY.md#4-external-services-and-data-processing) and [deployment requirements](DEPLOYMENT.md).
- **Private vulnerability reporting** — See [SECURITY.md](SECURITY.md) or open a [GitHub Security Advisory](https://github.com/Orea-Meet/orea-meet/security/advisories/new).

## Quick Start

Requires **Bun 1.5.0** (Node.js 22+ is also supported for running the built server). Production deployments require PostgreSQL via `DATABASE_URL`; local development falls back to in-memory storage when omitted.

```bash
git clone https://github.com/Orea-Meet/orea-meet.git
cd orea-meet
bun install --frozen-lockfile
cp .env.example .env
bun run dev
```

### Common Commands

```bash
bun run lint      # TypeScript type-check
bun run test      # Unit and API/signaling tests
bun run test:e2e  # Playwright end-to-end tests
bun run build     # Production frontend and server build
bun run start     # Start built server
```

## Contributing & Governance

Contributions are welcome under `AGPL-3.0-only` with no copyright assignment required. See [CONTRIBUTING.md](CONTRIBUTING.md) and [GOVERNANCE.md](GOVERNANCE.md).

## License & Legal

Copyright © 2026 Z. Hasan (MD Zahidul Hasan Khan) and Fardin Elham Siam; contributors hold copyright in their respective contributions.
Licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](LICENSE).

- [NOTICE](NOTICE) — Copyright, licensing, and project notices
- [PRIVACY.md](PRIVACY.md) — Privacy commitments and data handling
- [DEPLOYMENT.md](DEPLOYMENT.md) — Runtime, database, authentication, and WebRTC configuration
- [SECURITY.md](SECURITY.md) — Vulnerability reporting and security overview
- [TRADEMARKS.md](TRADEMARKS.md) — Name and logo policy
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — Third-party attributions and [inventory](THIRD_PARTY_INVENTORY.md)
- [CONTRIBUTING.md](CONTRIBUTING.md) — Contribution guidelines and licensing policy
- [GOVERNANCE.md](GOVERNANCE.md) — Decision-making and funding principles
- [CHANGELOG.md](CHANGELOG.md) — Release notes

**Contact:** [orea@xps-global.site](mailto:orea@xps-global.site) · [Terms](https://orea.xps-global.site/terms) · [Privacy Policy](https://orea.xps-global.site/privacy) · [GitHub](https://github.com/Orea-Meet/orea-meet)
