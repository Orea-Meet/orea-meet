# Changelog

All notable changes to **Orea Meet** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

---

## [1.0.0] - 2026-12-28

### Added
- **Audit regression coverage**: Added isolated PostgreSQL account-deletion and participant-state tests, plus upload authorization and executable-content rejection tests.

### Changed
- **Release version reset**: Set the current release line to 1.0.0 while preserving earlier changelog entries as history.
- **Deterministic browser tests**: Prevented the Playwright server from loading local environment files so E2E runs use isolated in-memory storage.

### Fixed
- **Cloudflare script CSP support**: Added per-response script nonces and disabled caching for HTML responses carrying dynamic nonces without weakening the policy with `unsafe-inline`.
- **Cloudflare Calls SFU negotiation**: Create SFU sessions before publishing or subscribing to tracks, wait for ICE gathering before SDP exchange, serialize subscription negotiations, and keep mesh active until SFU setup succeeds. Failed or unavailable SFU setup now remains on the mesh/adaptive fallback.
- **Media-routing documentation**: Clarified the roles of peer-to-peer mesh, STUN, optional TURN relaying, and the optional Cloudflare Calls SFU.

---

## [1.9.0] - 2026-12-18

### Added
- **Ephemeral TURN & SFU Scaling**: Added server-issued short-lived TURN credentials (`POST`/`GET /api/ice-servers`), automatic SFU transition above 4 participants, and WebRTC Encoded Transform (`RTCRtpScriptTransform`) media encryption.
- **AudioWorklet Noise Suppression**: Wired real-time `createNoiseSuppressedAudioPipeline` (`/public/worklets/noise-suppressor.js`) into live microphone capture, Push-to-Talk, and audio device switching.
- **PWA Support**: Added Web App Manifest, generated icons (`192x192`, `512x512`, maskable, and Apple Touch Icon), service worker caching via `vite-plugin-pwa`, offline indicator banner, and cross-browser install prompt (`PWAInstallButton`).
- **Keyboard Shortcuts Guide & Hand-Raise Queue**: Added the `?` shortcuts modal (`Space` Push-to-Talk, `M`, `V`, `H`, `C`, `P`, `S`, `?`, `Esc`) and a chronological raised-hand queue (`handRaisedAt`) with tile order badges and host Lower / Lower All controls.
- **Automated Smoke Tests**: Added Vitest API/auth/WebSocket signaling tests and Playwright end-to-end responsive & waiting-room smoke tests.

### Changed
- **Express 5 Migration**: Upgraded `express` to `^5.1.0` with Express 5 wildcard syntax (`{*splat}`), async error forwarding, and typed parameter helpers.

### Security
- **Hashed Meeting Passcodes**: Stored salted `scrypt` hashes for meeting passcodes and verified them with `crypto.timingSafeEqual` inside `verifyPasscodeConstantTime`.
- **Strict Security Headers**: Configured `helmet` Content-Security-Policy and `Permissions-Policy` headers in `server.ts`.

---

## [1.8.0] - 2026-12-18

### Added
- **Push-to-Talk**: Hold `Space` while muted to temporarily unmute, with automatic mic release on keyup or window blur and a live active indicator pill.
- **Muted Speaking Detection**: Web Audio API microphone monitoring displays an unobtrusive *"You're muted — speaking detected"* banner with a one-click **Unmute** action.
- **Audio-Only / Data Saver Mode**: One-click toggle across the camera menu, more menu, and in-call settings to pause incoming participant video feeds while keeping voice and screen sharing active.
- **Pre-Join Speaker Check**: Added speaker output selector and a 2-second test chime directly on the Pre-Join lobby screen.
- **Screen Share Safety Guards**: Added a prominent pre-share **Share Tab Audio** reminder and automatic self-preview minimization when sharing the active Orea Meet browser tab to prevent infinity-mirror feedback.

### Changed
- **Adaptive Weak-Wi-Fi Video**: Added periodic WebRTC `getStats()` packet-loss monitoring with audio-prioritized SDP bitrate constraints and automatic outgoing resolution scaling on unstable connections.

### Security
- **Waiting-Room Passcode Gate**: Enforced `meetingPasswordLimiter` rate limiting and constant-time SHA-256 passcode verification (`crypto.timingSafeEqual`) on `POST /api/meetings/:id/waiting-room/request`, `POST /api/meetings/:id/verify-password`, `GET /api/meetings/:id`, and `POST /api/meetings/:id/join`.
- **Dependency Upgrades**: Updated direct packages (`express` to `^4.22.3`, `ws` to `^8.23.3`, `react-router` to `^8.5.5`, `vite` to `^6.4.6`) to resolve known HTTP, WebSocket, router, and dev-server advisories.
- **Security Audit Documentation**: Completed threat-model review and security verification across auth, signaling, and passcode gates.

---

## [1.7.0] - 2026-12-12

### Added
- **Persistent In-Call Chat & Export**: Stored active room chat messages in `sessionStorage` so accidental tab refreshes no longer wipe shared links or notes, plus a one-click **Export Chat (.txt)** action.
- **Community & Open-Source Links**: Redesigned the site footer and added direct links to [GitHub](https://github.com/Orea-Meet/orea-meet), [Facebook](https://facebook.com/oreameet), and [Instagram](https://www.instagram.com/orea_meet).

### Fixed
- **Remote Video Effects Rendering**: Processed live Background Blur (`Focus`, `Soft`, `Deep`) and color tone filters through the outgoing canvas `MediaStream` track so remote participants see active video effects across WebRTC connections.
- **WebRTC & UI Glitches**: Stabilized media track replacement, device switching, and participant grid rendering state during renegotiation.

### Security
- **Protected Clean URLs**: Removed sensitive meeting passcodes (`?pw=`), participant IDs, display names, mic/camera states, and WebSocket auth tokens (`?token=`) from browser URLs by moving call handoff state to `sessionStorage`, React Router navigation state, and in-band WebSocket `{ type: "auth", token }` frames.

---

## [1.6.0] - 2026-12-04

### Added
- **Activities Drawer Integration**: Connected Polls, Collaborative Notes, and Shared Files inside the live More menu with configurable Shared Notes permissions.
- **Automatic Post-Call Recaps**: Routed ended meetings directly to the Meeting Recap view (`/meet/:id/recap`) with exportable notes, poll results, and attendance summaries.

### Changed
- **Unified Live Room & Pre-Join Stage**: Refined the live meeting layout with a compact floating top bar, 6-control dock, and persisted audio/video device preferences across sessions.
- **Database Query Bounds**: Bounded PostgreSQL meeting queries and cleanup sweeps.

### Removed
- Removed unverified background presets and marketing claims.

---

## [1.5.0] - 2026-12-01

### Removed
- **Zero Recording Architecture**: Removed all meeting recording controls, browser `MediaRecorder` capture, recording permission flags, and server/database recording structures so meetings remain strictly live and unrecorded.

### Changed
- Updated the Privacy Policy to reflect a strictly non-recorded call model.

---

## [1.4.0] - 2026-11-12

### Added
- **Changelog & Ideas Pages**: Launched public `/changelog` and community `/ideas` routes accessible from the home header, backed by PostgreSQL and Admin management tools.

### Changed
- **Self-Hosted Typography**: Bundled `Plus Jakarta Sans Variable` and `JetBrains Mono Variable` locally via `@fontsource-variable/*` with zero third-party font CDN requests.
- **Cloudflare STUN Default**: Switched default WebRTC NAT traversal to `stun:stun.cloudflare.com:3478` with optional custom TURN relay configuration.

### Removed
- Removed browser `SpeechRecognition` live captions so microphone audio stays strictly peer-to-peer.

---

## [1.3.0] - 2026-10-15

### Changed
- **Streamlined Authentication**: Simplified sign-in supporting optional Google OAuth alongside zero-account instant Guest entry.
- **Theme Contrast & Surface Polish**: Balanced monochrome contrast in both light and dark modes across the pre-join stage, floating toolbar, and side panels.
- **Hot-Swap Hardware Switching**: Improved live microphone, camera, and speaker switching with clean hardware track disposal.

---

## [1.2.0] - 2026-09-10

### Added
- **Server-Authoritative Host Controls**: Added waiting room admission queue (`Admit`, `Admit All`, `Deny`), `Mute All`, camera disable, meeting lock, participant removal/blocking, and role delegation.
- **In-Room Collaboration**: Added live chat, reactions, polls, shared notes, agendas, decisions, action items, file sharing, and post-meeting recaps.

---

## [1.1.0] - 2026-08-05

### Added
- **Orea Meet Foundation**: Initial open-source release featuring encrypted peer-to-peer WebRTC audio/video, screen sharing, instant 6-digit room codes with optional passcodes, and PostgreSQL storage with an automatic in-memory fallback for local development.

---

[Unreleased]: https://github.com/Orea-Meet/orea-meet/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.0.0
[1.9.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.9.0
[1.8.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.8.0
[1.7.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.7.0
[1.6.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.6.0
[1.5.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.5.0
[1.4.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.4.0
[1.3.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.3.0
[1.2.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.2.0
[1.1.0]: https://github.com/Orea-Meet/orea-meet/releases/tag/v1.1.0
