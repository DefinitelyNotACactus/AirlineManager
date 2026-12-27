# Spec: Walking Skeleton & Release Pipeline

## Goal

Establish AirlineManager's performance-first frontend stack (Node 22, pnpm, TypeScript, Vite, SolidJS, Tailwind CSS v4, Zod), enforce all repository quality gates mechanically in CI, and publish a crisp "Coming Soon" landing page automatically to GitHub Pages after every green `ci.yml` run on `main`.

## Non-Goals

- Gameplay mechanics, airports, aircraft catalogs, routes, or AI competitors.
- Installing Three.js or rendering 3D scenes (deferred until the first 3D feature; only the `src/renderer/` boundary is reserved now).
- Custom domain setup, PWA/service worker caching, or analytics/telemetry.
- Exposing developer debug controls or placeholder turn buttons on the public landing page.

## Requirements

- **R1 (Toolchain & Build):**
  - Pin Node `22` (`.nvmrc`, `package.json` `engines`) and `pnpm` (`packageManager`).
  - Configure project-referenced strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`):
    - `tsconfig.app.json` covering `src/` and `tests/` with `"types": ["vite/client"]`.
    - `tsconfig.node.json` covering root `.ts` config files and `e2e/` with `"types": ["node"]`.
    - Root `tsconfig.json` referencing both configs, with `pnpm run typecheck` running `tsc -b --noEmit`.
    - `src/globals.d.ts` declaring `__APP_VERSION__` and `__GIT_SHA__` without triple-slash reference comments.
  - Configure Vite with SolidJS, Tailwind CSS v4, unconditional `base: '/AirlineManager/'` across dev, preview, and production builds, and build-time injection of `__APP_VERSION__` (from `package.json`) and `__GIT_SHA__` resolved with precedence `BUILD_GIT_SHA` -> `git rev-parse --short=7 HEAD` -> `GITHUB_SHA` -> `"dev"`, normalizing any hex SHA via `.trim().slice(0, 7).toLowerCase()` and falling back to `"dev"` if empty or not matching `/^[0-9a-f]{7}$/`.
- **R2 (Deterministic Lint, Format & Commit Policy):**
  - ESLint flat config + Prettier covering all repository JS/TS files (`src/`, `tests/`, `e2e/`, `scripts/`, and root `.mjs`/`.ts` config files) enforcing strict TypeScript, SolidJS best practices, zero comments anywhere (`linterOptions: { noInlineConfig: true }` plus local AST rule rejecting every comment), and directory boundaries:
    - `src/engine/` must not import from `src/ui/`, `src/persistence/`, `src/renderer/`, or `node:*`, and must not reference browser/Node/non-deterministic globals (`window`, `document`, `navigator`, `self`, `process`, `globalThis`, `localStorage`, `sessionStorage`, `indexedDB`, `fetch`, `performance`, `Date`, `crypto`, `setTimeout`, `setInterval`, `requestAnimationFrame`, `Math.random`).
    - `src/renderer/` must not import from `src/ui/` or `src/persistence/`.
    - `src/persistence/` must not import from `src/ui/` or `src/renderer/`.
  - Commit policy enforced via `commitlint` (`pnpm run check:commit` reading a message from stdin) allowing strictly `AGENTS.md`'s 5 Conventional Commit types (`feat`, `fix`, `chore`, `ci`, `docs`), `header-max-length: 128`, and `subject-case: [0]` (so proper nouns like `AirlineManager`, `CI`, and Dependabot package names are allowed).
  - Update `AGENTS.md` to document the reserved `src/renderer/` boundary, enable the `npm` ecosystem block in `.github/dependabot.yml`, and remove its placeholder comment.
- **R3 (Pure Engine Skeleton):** Implement a minimal pure TypeScript engine under `src/engine/`:
  - Deterministic Mulberry32 PRNG: `normalizeSeed(seed)` coerces non-finite inputs (`NaN`, `±Infinity`) to `0` and normalizes finite numbers via `>>> 0`; `nextRandom(rngState)` normalizes input `rngState` and output `nextState` via `>>> 0` (guaranteeing unsigned 32-bit integers in `0..4294967295`) and returns `{ value, nextState }` with `value` in `[0, 1)`.
  - Unversioned `SimulationState` (`{ seed: number; rngState: number; turn: number }`), `createInitialState(seed)` returning `{ seed: normalized, rngState: normalized, turn: 0 }`, and pure `advanceTurn(state)` returning a new state with `turn: state.turn + 1` and `rngState` stepped deterministically via Mulberry32 (`nextState` in `0..4294967295`) without mutating input state.
  - Vitest configuration enforcing >= 90% line and branch coverage on `src/engine/`.
- **R4 (Schema-Validated Persistence & Migrations):** Implement `src/persistence/`:
  - Single-version envelope `SaveEnvelope` (`{ schemaVersion: 1; state: SimulationState }`, `CURRENT_SCHEMA_VERSION = 1`) validated by Zod with explicit numeric bounds (`seed` and `rngState` integers in `0..4294967295`; `turn` non-negative safe integer).
  - Sequential migration runner `migrateEnvelope(raw, targetVersion, migrations)` returning `{ ok: true; value: unknown } | { ok: false; message: string }`: rejects non-objects and missing/non-integer/out-of-range (`< 1` or `> targetVersion`) `schemaVersion` values, applies sequential `v -> v + 1` steps up to `targetVersion`, verifies each step advances `schemaVersion` to `v + 1`, and catches thrown errors without rethrowing.
  - `serializeSave(state)` returns JSON for a `v1` `SaveEnvelope`; `deserializeSave(json)` parses JSON, runs `migrateEnvelope(parsed, CURRENT_SCHEMA_VERSION, productionMigrations)`, and validates with Zod, returning `{ ok: true; state: SimulationState } | { ok: false; message: string }`.
  - Safe browser storage adapter catching storage unavailability and quota errors:
    - `loadSave(storage?)` returns `{ ok: true; state: SimulationState | null } | { ok: false; message: string }` (`state: null` when no save key exists yet).
    - `saveGame(state, storage?)` and `clearSave(storage?)` return `{ ok: true } | { ok: false; message: string }`.
  - All failure `message` strings are calm, player-safe US English with zero internal error codes or stack traces.
- **R5 ("Coming Soon" Landing Page & Resilience):** Render a static SolidJS landing page under `src/ui/`:
  - Accessible semantic HTML (`<main>`, single `<h1>`, high contrast, responsive mobile-to-desktop layout), inline SVG `<link rel="icon" ...>` data URI in `index.html` (preventing root `/favicon.ico` 404 requests), and zero external runtime network requests (no external fonts, CDNs, or trackers).
  - Displays the exact player-facing copy below, including footer build metadata `Build v<version> · <sha>` (where `<sha>` is the 7-char lowercase hex SHA or `dev`).
  - Root Solid `ErrorBoundary` catching render errors and displaying a calm fallback message with a `Reload` button and zero internal stack traces or error codes.
- **R6 (Production Bundle Budget & Browser E2E):**
  - Deterministic bundle size script (`pnpm run check:size`) failing if `dist/` does not exist, contains zero JS or CSS assets, total gzipped JS + CSS in `dist/` exceeds `150 KiB` (`153,600` bytes), or total uncompressed `dist/` exceeds `500 KiB` (`512,000` bytes).
  - Isolated Playwright suites:
    - `pnpm run test:e2e` runs only `e2e/landing.spec.ts` against `vite preview` (`webServer` in `playwright.config.ts`) serving `dist/` under `/AirlineManager/`, verifying HTTP 200, zero console/page errors, zero failed network requests, zero third-party network requests, visible landing page copy and build stamp, and layout integrity (`scrollWidth <= innerWidth` with visible `<h1>` and footer) on mobile (`375x667`) and desktop (`1280x800`).
    - `pnpm run test:smoke` runs only `e2e/smoke.spec.ts` with a dedicated config (`playwright.smoke.config.ts`, no `webServer`, test timeout `>= 120s`) targeting `SMOKE_URL` and `EXPECTED_SHA` env vars. Fails fast if `SMOKE_URL` is missing or `EXPECTED_SHA` does not match `/^[0-9a-f]{7}$/`. Polls with bounded retry/backoff up to `90s`, creating a fresh browser context with cache-busting query param and `Cache-Control: no-cache` header on each attempt (bypassing GitHub Pages `max-age=600` caching) and resetting error collectors per attempt, asserting HTTP 200, zero failed HTTP requests, visible `AirlineManager` heading, zero console/page errors on the passing attempt, and the expected 7-char `EXPECTED_SHA` in the footer stamp.
- **R7 (CI & GitHub Pages Deployment):**
  - Repository prerequisite (already configured): GitHub Pages build source set to **GitHub Actions** (`workflow`).
  - Both workflows install pnpm via `pnpm/action-setup` without specifying a `version` input so it reads `packageManager` from `package.json`.
  - `.github/workflows/ci.yml` (`name: CI`) runs on `pull_request` (`types: [opened, synchronize, reopened, edited]`, `branches: [main]`) and `push` (`branches: [main]`), with `permissions: { contents: read }` and `concurrency: { group: ci-${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: ${{ github.event_name == 'pull_request' }} }`: frozen pnpm install, `lint`, `format:check`, `typecheck`, PR title validation on `pull_request` passing `${{ github.event.pull_request.title }}` through an `env:` variable (`PR_TITLE`) piped safely to `pnpm run check:commit`, Vitest unit + soak + migration + UI + coverage tests, production `build`, `check:size`, and `test:e2e` (uploading Playwright HTML report/trace on failure).
  - `.github/workflows/deploy.yml` triggers on `workflow_run` (`workflows: ["CI"]`, `types: [completed]`) and `workflow_dispatch`, with `permissions: { contents: read, pages: write, id-token: write }`, `environment: github-pages`, and `concurrency: { group: pages, cancel-in-progress: false }`.
  - `deploy.yml` gates execution on `github.event_name == 'workflow_dispatch' || (github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push' && github.event.workflow_run.head_branch == 'main')`, resolves `TARGET_SHA` (`github.event.workflow_run.head_sha` on `workflow_run`, `github.sha` on `workflow_dispatch`), checks out `ref: TARGET_SHA`, runs `pnpm run build` with `BUILD_GIT_SHA: TARGET_SHA` (never overriding reserved `GITHUB_SHA`), deploys `dist/` via `actions/configure-pages`, `actions/upload-pages-artifact`, and `actions/deploy-pages`, installs Chromium, and runs `pnpm run test:smoke` with `SMOKE_URL: ${{ steps.deployment.outputs.page_url }}` and `EXPECTED_SHA` set to the first 7 lowercase chars of `TARGET_SHA`.

## User-Facing Behavior & Copy

- Page `<title>`: `AirlineManager — Turn-Based Airline Simulation`
- Primary badge/eyebrow: `COMING SOON`
- Headline (`<h1>`): `AirlineManager`
- Subheadline: `A standalone, single-player, turn-based airline simulation. Build routes, manage your fleet, and outmaneuver AI rivals—directly in your browser.`
- Status line: `In active development. Pre-flight systems are coming online.`
- Footer stamp: `Build v<version> · <sha>` (e.g., `Build v0.1.0 · a1b2c3d` or `Build v0.1.0 · dev`)
- Error boundary fallback: `Something went wrong while loading AirlineManager. Reload the page to try again.` with a `Reload` button.

## Acceptance Criteria

- [ ] **AC1:** Running `pnpm run lint`, `pnpm run format:check`, `pnpm run typecheck`, `pnpm run test`, `pnpm run build`, `pnpm run check:size`, and `pnpm run test:e2e` all exit `0` locally on Node 22.
- [ ] **AC2:** Adding any comment (`//`, `/* */`, or `eslint-disable`) in `src/`, `tests/`, `e2e/`, `scripts/`, or root config files; referencing `src/ui/`, `node:*`, `Date`, `crypto`, `globalThis`, `self`, `process`, `setTimeout`, or `Math.random()` inside `src/engine/`; importing `src/ui/` inside `src/persistence/`; or importing `src/ui/` or `src/persistence/` inside `src/renderer/` causes `pnpm run lint` to fail.
- [ ] **AC3:** Passing a header exceeding 128 characters or using an unapproved type (e.g., `refactor: x`) to `pnpm run check:commit` fails; valid messages using `feat`, `fix`, `chore`, `ci`, or `docs` within 128 header characters (including uppercase nouns) pass.
- [ ] **AC4:** `src/engine/` unit and 500-turn headless soak tests verify `normalizeSeed` (including `NaN`/`Infinity` -> `0`), `createInitialState`, deterministic `advanceTurn` progression (`turn` increments and `rngState` advances identically for the same seed), immutability, unsigned 32-bit `rngState` (`0..4294967295`) on every turn, zero `NaN`/`Infinity` values, and >= 90% line and branch coverage.
- [ ] **AC5:** `src/persistence/` tests verify valid `v1` round-trip, absent save returning `{ ok: true, state: null }`, corrupt JSON and out-of-range numeric fields (e.g., `{ turn: -1.5 }`), missing/non-integer/unsupported past or future schema versions, storage-unavailable/quota failures on `loadSave`/`saveGame`/`clearSave`, and sequential multi-step upgrades (`v1 -> v2 -> v3`) + throwing migration handling via `migrateEnvelope`—all returning calm `{ ok: false, message }` on failure without uncaught throws.
- [ ] **AC6:** Solid UI component tests verify the "Coming Soon" copy, `Build v<version> · <sha>` stamp, and that a thrown render error renders the `ErrorBoundary` fallback copy and `Reload` button with zero stack traces or error codes.
- [ ] **AC7:** Playwright `test:e2e` against built `dist/` under `/AirlineManager/` passes on desktop (`1280x800`) and mobile (`375x667`) viewports with zero console/page errors, zero failed requests (including no `/favicon.ico` 404), zero third-party network requests, and `scrollWidth <= innerWidth`; `test:smoke` fails fast on missing `SMOKE_URL` or invalid `EXPECTED_SHA`, bypasses HTTP cache across retries, and passes locally against `vite preview` with matching `SMOKE_URL` and `EXPECTED_SHA`.
- [ ] **AC8 (PR & Post-Merge Verification):** Opening the PR triggers `ci.yml` (and editing the PR title re-triggers it) with all jobs passing; after squash-merge to `main`, green `ci.yml` triggers `deploy.yml`, publishing to GitHub Pages and passing `test:smoke` against the live `page_url` with the deployed commit SHA.

## Verification Plan

- Static & Policy: ESLint (zero-comment + directory/global boundaries across all JS/TS files), Prettier check, strict `tsc -b --noEmit` across app and node configs, `commitlint` via `pnpm run check:commit`, and KiB bundle budget script.
- Unit, Simulation & UI: Vitest engine unit + 500-turn soak tests (>= 90% coverage on `src/engine/`), persistence/migration tests, and Solid component tests (`@solidjs/testing-library` + `jsdom`).
- E2E & Live Smoke: Playwright `e2e/landing.spec.ts` against production `vite preview` in CI and `e2e/smoke.spec.ts` against `vite preview` locally and against the live GitHub Pages deployment URL post-merge.
