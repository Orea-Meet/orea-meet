# Third-Party Notices

This repository redistributes or depends on third-party software libraries and typography assets. In accordance with `NOTICE` and `LICENSE` (`AGPL-3.0-only`), all third-party components remain governed by their respective license terms and copyright notices.

## Runtime Dependencies

| Package | Version | License |
|---|---|---|
| `@fontsource-variable/jetbrains-mono` | `5.3.1` | `OFL-1.1` |
| `@fontsource-variable/plus-jakarta-sans` | `5.3.1` | `OFL-1.1` |
| `cookie-parser` | `1.4.7` | `MIT` |
| `express` | `5.3.0` | `MIT` |
| `google-auth-library` | `11.4.1` | `Apache-2.0` |
| `helmet` | `9.0.0` | `MIT` |
| `lucide-react` | `0.546.0` | `ISC` |
| `motion` | `12.43.0` | `MIT` |
| `multer` | `2.5.0` | `MIT` |
| `pg` | `8.23.1` | `MIT` |
| `react` | `19.3.1` | `MIT` |
| `react-dom` | `19.3.1` | `MIT` |
| `react-router` | `8.5.5` | `MIT` |
| `ws` | `8.23.4` | `MIT` |

## Build, Tooling & Test Dependencies

| Package | Version | License |
|---|---|---|
| `@playwright/test` | `1.66.1` | `Apache-2.0` |
| `@tailwindcss/vite` | `4.3.5` | `MIT` |
| `@types/cookie-parser` | `1.4.10` | `MIT` |
| `@types/multer` | `2.3.0` | `MIT` |
| `@vitejs/plugin-react` | `5.2.0` | `MIT` |
| `vite-plugin-pwa` | `2.0.0` | `MIT` |
| `vitest` | `5.1.2` | `MIT` |
| `@types/express` | `5.0.6` | `MIT` |
| `@types/node` | `22.20.8` | `MIT` |
| `@types/pg` | `8.23.1` | `MIT` |
| `@types/react` | `19.3.4` | `MIT` |
| `@types/react-dom` | `19.3.0` | `MIT` |
| `@types/ws` | `8.18.2` | `MIT` |
| `esbuild` | `0.25.12` | `MIT` |
| `tailwindcss` | `4.3.5` | `MIT` |
| `tsx` | `4.23.16` | `MIT` |
| `typescript` | `5.8.3` | `Apache-2.0` |
| `vite` | `6.4.6` | `MIT` |

## Typography, Assets & Key Attribution Notices

- **Plus Jakarta Sans** (`@fontsource-variable/plus-jakarta-sans`) — SIL Open Font License 1.1 (`OFL-1.1`). Copyright 2020 The Plus Jakarta Sans Project Authors (<https://github.com/tokotype/PlusJakartaSans>). Bundled font files remain under `OFL-1.1`, and reserved font names apply per `OFL-1.1`.
- **JetBrains Mono** (`@fontsource-variable/jetbrains-mono`) — SIL Open Font License 1.1 (`OFL-1.1`). Copyright 2020 The JetBrains Mono Project Authors (<https://github.com/JetBrains/JetBrainsMono>). Bundled font files remain under `OFL-1.1`, and reserved font names apply per `OFL-1.1`.
- **Lucide Icons** (`lucide-react`) — ISC License. Copyright notices in package `LICENSE` must be retained in distributions.
- **Apache-2.0, BSD, `CC-BY-4.0` & `MPL-2.0` dependencies:**
  - `google-auth-library` (`Apache-2.0`, server runtime) and `typescript` / `@playwright/test` / `playwright` (`Apache-2.0`, build/test tooling; `playwright` includes an upstream `NOTICE` file attributing Microsoft Corporation and Puppeteer).
  - `caniuse-lite` (`CC-BY-4.0`, build-time browser-support dataset used by CSS/build tooling) is attributed to Fyrd / Alexis Deveria per its `LICENSE`; not shipped to end users as a runtime data API.
  - Note on `workbox-google-analytics`: Appears in `THIRD_PARTY_INVENTORY.md` solely as an unused build-time sub-dependency of `workbox-build` (pulled in by `vite-plugin-pwa`). `offlineGoogleAnalytics` is not enabled in `config/vite.config.ts`, and no Google Analytics code or runtime analytics scripts are included in the generated service worker or client bundle.

## Transitive Dependency Inventory

A generated inventory of unique `name@version` packages found in `node_modules/` and cross-checked against `bun.lock` is maintained in [`THIRD_PARTY_INVENTORY.md`](THIRD_PARTY_INVENTORY.md).

Because a package's declared SPDX metadata alone does not verify every redistribution requirement (such as copyright notices, Apache-2.0 `NOTICE` files, BSD/ISC notices, or `CC-BY-4.0`/`OFL-1.1` obligations), maintainers should manually review `THIRD_PARTY_INVENTORY.md` and each package's notice files when dependencies change.

## Compliance Review Status

This notice file does not by itself establish complete redistribution compliance for every transitive package. The following items require release/legal review; absence of a conventional root notice file is not treated as evidence of a license violation.

- **Alternative/compound license:** `type-fest@0.16.0` declares `(MIT OR CC0-1.0)`. The installed package includes an MIT license text, but the project has not selected which permitted upstream license applies to this distribution. Human/legal review should document the election or the redistribution basis.
- **Platform esbuild packages:** `@esbuild/win32-x64@0.25.12` and `@esbuild/win32-x64@0.28.2` declare MIT in package metadata but contain no conventional root notice file in the installed package. MIT notice text and Evan Wallace copyright text are present in the parent `esbuild` package; release tooling should determine whether and how the parent notice accompanies each shipped platform binary.
- **Optional Tailwind WASM packages:** `@tailwindcss/oxide-wasm32-wasi@4.3.5`, `@napi-rs/wasm-runtime@1.2.2`, and `@tybys/wasm-util@0.10.3` declare MIT but no conventional root license/notice text was found in the installed package directories. Obtain and review canonical upstream notices before concluding that redistribution text is complete.
- **MIT text in README rather than a conventional root notice file:** `cookie-signature@1.0.6`, `data-uri-to-buffer@4.0.1`, `is-module@1.0.0`, `is-regexp@1.0.0`, `pg-types@2.2.0`, and `pgpass@1.0.5` contain MIT/copyright text in their installed README or, for `pgpass`, dedicated README text. Confirm the release artifact includes the applicable notices and copyright holders; `is-regexp` currently provides only a short MIT attribution rather than full MIT text in the reviewed README.
- **Apache-2.0 metadata without a conventional root notice/license text:** `filelist@1.0.6` and `jake@10.9.4` declare Apache-2.0. The installed directories do not contain a conventional root license/notice file with full Apache-2.0 text (the Jake README only identifies the license URL). Review canonical upstream package/source contents, preserve applicable attribution/NOTICE obligations if present, and decide whether release tooling must add the Apache-2.0 text.

These unresolved items should remain visible until a maintainer or qualified reviewer confirms the release packaging. The generated [`THIRD_PARTY_INVENTORY.md`](THIRD_PARTY_INVENTORY.md) remains the package-level index, not a substitute for legal review.

Regenerate the inventory for every release after a clean frozen lockfile install:

```bash
bun install --frozen-lockfile && bun run generate-third-party-notices
```

For full verbatim license texts of individual packages, inspect each package's `LICENSE`, `COPYING`, or `NOTICE` file in `node_modules/` or its upstream repository.
