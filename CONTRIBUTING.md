# Contributing to Orea Meet

Contributions are welcome under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**—including bug reports, fixes, documentation, accessibility, translations, and tests.

## Workflow

1. Check existing issues and pull requests first; open an issue before large refactors.
2. Install dependencies with Bun and run the relevant checks:

   ```bash
   bun install --frozen-lockfile
   bun run lint
   bun run test
   bun run build
   bun run test:e2e
   ```

   The PostgreSQL integration tests in `tests/postgres-*.integration.test.ts` require `TEST_DATABASE_URL`; they are skipped when it is unset. Use an isolated test database, never a production database. CI provisions PostgreSQL 16 for these tests.

3. If you change dependencies, update `THIRD_PARTY_NOTICES.md` and run `bun run generate-third-party-notices` to refresh `THIRD_PARTY_INVENTORY.md`.
4. Keep changes focused, avoid unnecessary dependencies, and never commit secrets, `.env` values, or private user data.
5. Respect Orea Meet's privacy model: no runtime third-party trackers, no behavioral analytics, and no call recording (`PRIVACY.md`).

## Licensing & Contributor Policy

*(Project policy pending legal review — not a formally executed CLA or legal advice.)*

- **Inbound = Outbound:** `AGPL-3.0-only` (`LICENSE`) is the project's intended contribution license. Each pull request should include the contribution declaration in `.github/PULL_REQUEST_TEMPLATE.md`, or an equivalent written declaration covering the same requirements: intent to license the contribution under `AGPL-3.0-only`; authorship or authority to submit it, including applicable employer or institutional permission; retained contributor copyright with no assignment; disclosure of third-party material for license and notice review; and confirmation that no secrets or private user data are included. Maintainers must verify contributor authority before merging.
- **Authorship and authority:** Contributors should confirm that they authored the contribution or have authority to submit it under `AGPL-3.0-only`, including applicable employer or institutional permission.
- **Retained copyright:** Contributors retain copyright in their original contributions. No copyright assignment to founders or maintainers is required. No founder or maintainer receives exclusive commercial or resale rights, or authority to privately relicense contributor-owned code.
- **Third-party material:** Disclose any third-party code, fonts, or assets so maintainers can review the applicable licenses and required notices before merging.
- **Minors and non-code contributions:** Bug reports, discussions, suggestions, and other non-code participation are welcome regardless of age. Restrict only code contributions from minors under applicable law that require formal legal agreements: do not merge them until an appropriately reviewed guardian-authorization process exists. Informal notices and pull-request checkboxes are not guardian authorization.
- **Trademarks:** Contributions and forks remain subject to `TRADEMARKS.md`, which protects Orea Meet's name and logo without restricting `AGPL-3.0-only` software rights.

## Conduct & Security

- Communicate respectfully and avoid harassment or discrimination.
- Report security vulnerabilities privately via [SECURITY.md](SECURITY.md) — never in public issues.
- See [GOVERNANCE.md](GOVERNANCE.md) for maintainer roles and decision-making.
