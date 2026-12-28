# Orea Meet Privacy Commitments

This document describes privacy commitments and data-handling practices for the official Orea Meet service ([orea.xps-global.site](https://orea.xps-global.site)). Software licensing is governed separately by `LICENSE` (`AGPL-3.0-only`); this policy adds no restrictions to the software license.

## 1. No Commercial Exploitation of Personal Meeting Data

On the official service, Orea Meet strictly prohibits selling, renting, licensing, brokering, trading, or commercially exploiting personal meeting data—including:

- Participant names, display names, emails, and profile avatars.
- IP addresses, connection metadata, and session identifiers.
- Meeting titles, room codes, waiting-room requests, and attendance logs.
- In-room chat messages, shared notes, polls, Q&A entries, agendas, decisions, action items, whiteboards, and uploaded files.
- Audio, video, and screen-sharing streams or behavioral usage profiles.

Data is processed solely to operate active meetings and authorized collaboration—never for targeted advertising, behavioral profiling, data brokerage, or AI/LLM training.

## 2. Unrecorded & Encrypted Calls

- Live audio, video, and screen-sharing streams are **never** recorded or archived on Orea Meet servers.
- WebRTC calls use DTLS/SRTP with fail-closed client-side **AES-128-GCM** media frame encryption (`ECDH P-256` + `HKDF-SHA-256` key wrapping) and **128-bit safety codes** in Settings so participants can verify keys independently.
- In-room chat, notes, and uploaded files are encrypted in transit via TLS rather than client-side E2EE.
- **Browser storage:** The browser stores the session bearer token and cached profile in `localStorage` so sign-in survives page reloads. Logout and account deletion call code that removes these values. A meeting password entered through the current join flow may temporarily exist in both `sessionStorage` and React Router `location.state`. The app removes its `sessionStorage` entry after a successful join and when the waiting request is cancelled. Direct join handling also removes it for several denied, terminal, missing-meeting, and password-error responses. Waiting-room polling and approval failures do not consistently clear it, and transient failures can leave it for retry. Clearing `sessionStorage` does not necessarily clear a copy held in browser history state; prior navigation entries may retain that state. Browser storage and same-origin history state are accessible to scripts running on this site.

## 3. Data Retention, Deletion & Backups

- **Registered accounts:** Display name, email (when provided), avatar URL, and active sessions are retained while your account exists.
- **Self-service deletion:** Users and guests can click **Delete** in the **Profile** modal (`DELETE /api/user`) to immediately remove their account profile, active sessions, and any matching newsletter subscription records stored in Orea Meet's own database (no third-party newsletter provider is used, and no public newsletter sign-up form is currently active). Community idea authorship is anonymized to `Deleted User`, and meeting-note author links are cleared in the same transaction.
- **Email deletion requests:** Send verified requests to `orea@xps-global.site`.
- **Guest sessions:** Created without an email or password; expire after **72 hours** of inactivity.
- **Ended meetings:** Post-call recaps expire automatically (**24 hours** after meeting end by default).
- **Meeting passcodes:** Stored server-side as salted hashes. The current join form passes an entered password through `sessionStorage` and React Router `location.state`, rather than constructing a password-bearing link. For backward compatibility, the app still accepts a legacy `?pw=` query parameter and replaces the URL after the page loads. That legacy value can therefore appear briefly in the URL, so passcodes cannot be described as never appearing in URLs.
- **Backups & secondary storage:** Removal from the primary live database is immediate and transactional, but expiration from backups or retained secondary storage follows the deployment's backup rotation schedule and is not instant across every layer.
- **Deployment details:** Specific hosting providers, storage regions, and backup schedules are deployment-specific and are not verified by this repository; operators must document those details for their live service before public reliance.

## 4. External Services and Data Processing

- **Authentication:** Guest access does not require an external account. When Google sign-in is available, the browser loads Google's sign-in client; if sign-in is used, Orea Meet sends the returned credential to its server for verification with Google. Google is an external provider for this optional flow. The login screen also loads the Xaccount logo from `xps-global.site`; when Xaccount sign-in is used, Orea Meet exchanges authorization data there and requests the account profile. Those requests expose ordinary connection metadata to that host. The repository does not establish whether Xaccount and Orea Meet share an operator. These sign-in flows depend on operator configuration; providers process sign-in information and Orea Meet stores the resulting profile fields described above.
- **Database:** Production requires PostgreSQL. Orea Meet stores account and session records, meeting and collaboration data, and uploaded file contents in its database. The operator supplies `DATABASE_URL`; this repository does not establish the database provider, hosting location, or backup arrangements.
- **WebRTC connectivity:** The client is configured to contact Cloudflare and Google STUN servers to discover network paths. These external providers can receive the connecting device's network address and connection metadata. TURN relaying is optional and depends on deployment configuration: it may use third-party Cloudflare Calls TURN or a TURN service selected and potentially operated by the deployer. If configured, that relay processes relayed media traffic and connection metadata.
- **Large-room media:** Cloudflare Calls SFU is optional and is used for rooms above four participants only when the operator configures it. In that mode, media is routed through Cloudflare Calls, which processes the media traffic and session/connection metadata. This repository does not establish Cloudflare's retention or regional handling for a particular deployment.
- **Hosting and other integrations:** The hosting provider is selected by the operator and cannot be identified from this repository. The PostgreSQL provider and its operator also depend on deployment configuration. The repository contains no configured third-party analytics, error-reporting, email-sending, or external object-storage integration. Uploaded file contents use database-backed storage.
- **Bundled assets:** Fonts are served from the Orea Meet application build; the client does not use an external font CDN.

## 5. Security Audit Logs

Orea Meet maintains security audit logs for authentication and abuse prevention. Entries contain timestamps, event names, and applicable actor ID, client IP, and meeting/target ID. The application code avoids logging passwords, passcodes, tokens, emails, chat content, notes, files, or media payloads. The default retention is **30 days**, configurable by the operator. Access and any additional hosting logs depend on the deployment.

## 6. Independent Deployments

Section 1 applies to the official service (`orea.xps-global.site`). Anyone operating an independent deployment under `AGPL-3.0-only` is solely responsible for their own hosting, privacy policy, log retention, security, and legal compliance, and must follow `TRADEMARKS.md`.

## 7. Contact & Status

- **Privacy & general contact:** `orea@xps-global.site`
- **In-app Privacy Policy:** https://orea.xps-global.site/privacy
- **Security reporting:** `SECURITY.md`
- **Review notice:** Complete operational disclosures—including live hosting/database provider, region, backup schedule, and statutory notices—should be confirmed by the operator and reviewed by qualified counsel with appropriate adult/guardian involvement prior to public reliance.
