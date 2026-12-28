# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `1.0.x` | Yes |
| `< 1.0.0` | No (upgrade to the latest release) |

## Reporting a Vulnerability

**Do not report exploitable vulnerabilities, credential leaks, or privacy bypasses in public issues or discussions.**

Submit reports privately via:

- [GitHub Security Advisories](https://github.com/Orea-Meet/orea-meet/security/advisories/new)
- Email: `orea@xps-global.site`

Include:

1. A concise description of the issue and affected component or route.
2. Reproduction steps or a minimal proof of concept.
3. Potential impact (e.g., auth bypass, passcode bypass, XSS, SSRF, data exposure).
4. Suggested mitigation, if known.

We aim to acknowledge private reports promptly, investigate confidentially, and coordinate fixes before public disclosure.

## Security Overview

- **Unrecorded calls:** Live audio and video are never recorded or stored on Orea Meet servers.
- **Media encryption:** WebRTC DTLS/SRTP plus fail-closed AES-128-GCM encoded-frame encryption (`RTCRtpScriptTransform` / `createEncodedStreams`) with ephemeral ECDH P-256 + HKDF-SHA-256 key wrapping, a 32-bit epoch bound via AAD, replay protection, and 128-bit safety codes in Settings to detect signaling-server interception. Chat, notes, and shared files use TLS in transit.
- **Access & session hardening:** Meeting passcodes are stored as salted `scrypt` hashes and verified in constant time behind rate limits. The current join form does not create password-bearing links, but a legacy `?pw=` query parameter is accepted and scrubbed after page load, so a password may briefly appear in the URL.
- **Origin & HTTP defenses:** Strict WebSocket `Origin` validation, rate limiting, and hardened HTTP headers (CSP, `Permissions-Policy`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`).
- **Audit logging:** Minimal security events (timestamps, event names, and applicable actor/IP/meeting IDs; never passwords, tokens, emails, messages, files, or media) are retained for 30 days by default and restricted to authorized operators.
- **Edge protection:** Any DDoS or edge protection provider is deployment-specific and must be verified by the operator.

## Authorized Testing

Good-faith security testing against your own deployment is welcome. Do not run unauthorized testing, denial-of-service attacks, or data access against the official service or third-party deployments.
