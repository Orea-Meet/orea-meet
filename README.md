<div align="center">

<img src="assets/logo.png" alt="Orea Meet Logo" width="110" />

# Orea Meet

**Private conversations. Open technology.**

A free, browser-based, open-source video conferencing platform built with privacy and digital rights in mind.

[**Visit Orea Meet**](https://orea.xps-global.site) · [Organization](https://github.com/Orea-Meet) · [Report a Vulnerability](https://github.com/Orea-Meet/orea-meet/security/advisories/new)

<br />

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL--3.0-black.svg)](LICENSE)
[![Privacy](https://img.shields.io/badge/Privacy-First-black.svg)](https://orea.xps-global.site)
[![WebRTC](https://img.shields.io/badge/Communication-WebRTC-black.svg)](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API)
[![Open Source](https://img.shields.io/badge/Source-Open-black.svg)](https://github.com/Orea-Meet/orea-meet)

</div>

---

## Overview

Orea Meet is a free, browser-based video conferencing platform that makes real-time communication accessible through the web.

The platform brings together video, audio, screen sharing, and live chat in a unified meeting experience.

Orea Meet is developed with a privacy-first philosophy: communication should not require behavioral surveillance, unnecessary tracking, or opaque infrastructure.

The source code is publicly available so developers, researchers, and the wider community can inspect its implementation, evaluate its security, and contribute to its continued development.

**Live platform:** [https://orea.xps-global.site](https://orea.xps-global.site)

## Core capabilities

| Capability | Description |
|---|---|
| Video conferencing | Real-time video communication through the browser |
| Audio communication | Live audio during meetings |
| Screen sharing | Share screen content with meeting participants |
| Live chat | Exchange messages during a meeting |
| Browser-based experience | Access the platform through a compatible web browser |
| Ephemeral rooms | Temporary room-oriented communication architecture |

## Our principles

### Privacy without behavioral surveillance

Orea Meet follows a privacy-first model.

- No third-party tracking.
- No behavioral telemetry.
- No advertising-oriented behavioral profiling.
- An ephemeral room architecture.
- An emphasis on transparent, reviewable implementation.

Privacy is an architectural consideration, not merely a product feature.

### Open-source transparency

We believe communication infrastructure should be inspectable.

Publishing the source code enables:

- Independent code reviews.
- Security auditing.
- Technical verification.
- Community contributions.
- Greater accountability in software development.

Orea Meet is licensed under GNU AGPLv3.

### Digital-rights stewardship

Access to private communication and trustworthy digital infrastructure matters.

Orea Meet aims to contribute to an internet where individuals can communicate without unnecessary surveillance and where the software behind essential communication tools remains open to examination.

## Architecture

<table>
<tr>
<td width="50%" valign="top">

### 01. Client layer

The browser-based application provides the meeting interface and participant interactions.

Responsibilities:

- Meeting interface
- Camera and microphone access
- Screen sharing
- Participant controls

</td>
<td width="50%" valign="top">

### 02. Communication layer

WebRTC provides the foundation for real-time media communication.

Responsibilities:

- Audio and video sessions
- Peer connection negotiation
- Media exchange
- Network connectivity handling

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 03. Room and signaling layer

The room architecture coordinates temporary meeting sessions.

Responsibilities:

- Room lifecycle
- Participant coordination
- Connection signaling
- Session-related communication

</td>
<td width="50%" valign="top">

### 04. Infrastructure layer

The infrastructure supports platform availability and operational protection.

Responsibilities:

- Web application delivery
- Infrastructure protection
- Operational security
- Platform reliability

</td>
</tr>
</table>

### Communication model

WebRTC provides the real-time media communication foundation, while signaling supports the establishment and coordination of connections.

The exact media routing may depend on the implementation and network conditions. This documentation does not claim that all media traffic always follows a direct peer-to-peer path.

The architecture is designed around temporary communication sessions rather than persistent meeting spaces.

For implementation details, inspect the relevant source files in this repository.

## Privacy and security

Privacy is one of the central design principles of Orea Meet.

### Privacy commitments

| Area | Approach |
|---|---|
| Third-party tracking | None |
| Behavioral telemetry | None |
| Meeting architecture | Ephemeral rooms |
| Source transparency | Public source code |
| Licensing | GNU AGPLv3 |
| Infrastructure protection | Cloudflare Project Galileo |

These commitments describe the platform's intended privacy model. They should not be interpreted as a claim that every network intermediary or infrastructure provider is technically incapable of processing connection metadata.

### Infrastructure protection

Orea Meet's infrastructure is protected under [Cloudflare Project Galileo](https://www.cloudflare.com/galileo/).

Project Galileo supports the protection of vulnerable public-interest organizations and projects against digital threats.

Infrastructure-level protection complements, but does not replace, secure application development, code review, vulnerability management, and responsible disclosure.

### Security disclosure

We take security reports seriously and encourage responsible vulnerability research.

If you discover a potential security vulnerability, please report it privately.

<details>
<summary><strong>Responsible vulnerability disclosure procedure</strong></summary>

**Primary reporting channel:**

[GitHub Private Vulnerability Reporting — Orea Meet](https://github.com/Orea-Meet/orea-meet/security/advisories/new)

When reporting a vulnerability, include:

1. A concise description of the issue.
2. The affected component or functionality.
3. The potential impact.
4. Reproduction steps or supporting evidence.
5. Any relevant mitigation suggestions.

**Responsible disclosure expectations:**

- Do not publicly disclose an unpatched vulnerability.
- Avoid accessing or modifying other people's information.
- Do not disrupt platform availability.
- Do not conduct testing beyond what is necessary to establish the reported issue.
- Give maintainers reasonable time to investigate and coordinate remediation.

The maintainers will assess reports and coordinate appropriate remediation and disclosure.

If GitHub Private Vulnerability Reporting is unavailable, do not publish sensitive vulnerability details in public issues.

</details>

## Local development and code auditing

Orea Meet's public source repository is intended to support technical inspection, security auditing, and local development.

The following workflow provides a starting point for developers interested in examining the project.

### 1. Obtain the source code

```bash
git clone https://github.com/Orea-Meet/orea-meet.git
cd orea-meet
```

### 2. Inspect the repository

Before running the application, review the repository structure and development configuration.

Pay particular attention to:

- Application entry points.
- Dependency manifests and lockfiles.
- Build and development scripts.
- Communication and signaling implementation.
- WebRTC connection handling.
- Room lifecycle management.
- Security-sensitive configuration.
- Existing tests and validation workflows.

### 3. Review dependencies

Inspect the dependency manifests and lockfiles before installing packages.

Use the package manager and runtime appropriate to the actual project configuration.

Review:

- Direct dependencies.
- Transitive dependencies.
- Dependency versions.
- Known security advisories.
- Third-party service integrations.

### 4. Run the local application

Use the development instructions and scripts defined in the repository's current configuration.

Do not assume production environment variables, credentials, or infrastructure services are available locally.

Where configuration is required, use documented development values and keep credentials outside version control.

### 5. Validate changes

Before submitting changes:

- Run the available test suite.
- Run configured linting and formatting checks.
- Review browser console errors.
- Validate camera and microphone permissions.
- Test media connection behavior.
- Verify screen-sharing behavior.
- Review changes for unintended data collection.

**Important:** Local development and security auditing should be performed in an environment you control, using test accounts and test participants where applicable.

## Contributing

Orea Meet welcomes contributions that strengthen the project's technical quality and long-term sustainability.

We particularly value improvements to:

- Security and privacy.
- WebRTC communication reliability.
- Accessibility.
- Browser compatibility.
- Performance and resource efficiency.
- User experience.
- Code quality and maintainability.
- Developer documentation.

### Contribution workflow

1. Explore existing issues and discussions.
2. Identify the problem or improvement you want to address.
3. Discuss substantial architectural changes before implementation.
4. Create a focused branch for your work.
5. Implement and test your changes.
6. Submit a pull request with a clear explanation.
7. Respond to review feedback and make necessary revisions.

### Pull request expectations

A useful pull request should contain:

- A clear description of the change.
- The problem it addresses.
- Relevant implementation details.
- Testing performed.
- Potential compatibility or security implications.

Keep changes focused and avoid introducing unrelated modifications.

All contributions remain subject to the repository's licensing terms.

## Governance

Orea Meet is an open-source project maintained with an emphasis on transparent technical stewardship.

<details>
<summary><strong>Project decision-making</strong></summary>

Project maintainers oversee the direction, maintenance, and release stewardship of Orea Meet.

Technical decisions should prioritize:

- User privacy and digital rights.
- Security and reliability.
- Architectural simplicity where practical.
- Long-term maintainability.
- Open-source sustainability.

Substantial changes should be discussed through repository issues or pull requests.

Decisions affecting security, compatibility, privacy, or project direction should have an understandable rationale.

Until a separate formal governance charter is published, repository maintainers remain responsible for project-level decisions.

</details>

<details>
<summary><strong>Licensing and contribution rights</strong></summary>

Orea Meet is distributed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**.

The license governs the use, modification, and distribution of the software.

In particular, the AGPL includes source-code availability obligations for modified versions offered over a network.

Before contributing, distributing modified versions, or integrating Orea Meet into another project, review the complete license.

[Read the GNU AGPLv3 license](LICENSE).

</details>

<details>
<summary><strong>Community standards</strong></summary>

Participation in the project should be constructive, respectful, and technically focused.

We expect contributors to:

- Communicate respectfully.
- Provide actionable technical feedback.
- Respect privacy and security boundaries.
- Avoid harassment and discriminatory conduct.
- Report security issues through appropriate private channels.
- Respect the licensing requirements of the project.

Where a formal Code of Conduct is published, it takes precedence for community participation.

</details>

## License

Orea Meet is open-source software licensed under the **GNU Affero General Public License v3.0**.

You may use, study, modify, and redistribute the software under the terms and conditions of that license.

Network deployment of modified versions is subject to the AGPL's applicable source-code disclosure requirements.

See the [LICENSE](LICENSE) file for the complete legal terms.

## Project links

| Resource | Link |
|---|---|
| Live platform | [orea.xps-global.site](https://orea.xps-global.site) |
| GitHub organization | [Orea-Meet](https://github.com/Orea-Meet) |
| Source repository | [orea-meet](https://github.com/Orea-Meet/orea-meet) |
| License | [GNU AGPLv3](https://github.com/Orea-Meet/orea-meet/blob/main/LICENSE) |
| Security reporting | [Private Vulnerability Reporting](https://github.com/Orea-Meet/orea-meet/security/advisories/new) |
| Infrastructure protection | [Cloudflare Project Galileo](https://www.cloudflare.com/galileo/) |

---

<div align="center">

### Communication should be open. Privacy should be fundamental.

[**Explore Orea Meet**](https://orea.xps-global.site)

[GitHub Organization](https://github.com/Orea-Meet) · [Source Code](https://github.com/Orea-Meet/orea-meet)

<sub>Built with a commitment to open technology, privacy, and digital rights.</sub>

</div>
