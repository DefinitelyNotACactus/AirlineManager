# Tasks: Walking Skeleton & Release Pipeline

Prerequisites: Local Node 22 LTS and `pnpm` installed before running Task Loop.

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Toolchain, Build Config & Boundary Docs

- **Status:** `done`
- **Scope:** `.nvmrc`, `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `vite.config.ts`, `src/globals.d.ts`, `AGENTS.md` (add `src/renderer/` boundary), `.github/dependabot.yml` (enable `npm` ecosystem and remove placeholder comment).
- **Covers:** R1, R2 (docs/dependabot)
- **Done When:** `pnpm install --frozen-lockfile` and `pnpm run typecheck` (`tsc -b --noEmit` covering app and node configs) exit `0` on Node 22, `vite.config.ts` unconditionally sets `base: '/AirlineManager/'` and defines `__APP_VERSION__` and 7-char lowercase hex `__GIT_SHA__` (`BUILD_GIT_SHA` -> `git rev-parse --short=7 HEAD` -> `GITHUB_SHA` -> `"dev"`), and `src/globals.d.ts` contains zero comments.
- **Handoff Notes:** Pinned Node 22, pnpm `10.34.10`, SolidJS `1.9.21`, Zod `4.6.7`, Vite `8.4.6`, Tailwind CSS `4.3.5`, and TS `5.9.3` (`tsconfig.app.json` for `src/` + `tests/`, `tsconfig.node.json` for root `*.ts` + `e2e/`). `vite.config.ts` sets `base: '/AirlineManager/'` and defines `__APP_VERSION__`/`__GIT_SHA__` with types in `src/globals.d.ts`. Updated `AGENTS.md` and `.github/dependabot.yml`.

## T2: ESLint, Prettier & Commit Policy Gates

- **Status:** `done`
- **Scope:** `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `commitlint.config.mjs`, `package.json` scripts (`lint`, `format`, `format:check`, `check:commit`).
- **Covers:** R2, AC2, AC3
- **Done When:** `pnpm run lint` and `pnpm run format:check` exit `0`, and CLI negative verification confirms ESLint rejects comments in any repo JS/TS file, forbidden imports/globals (`src/ui/`, `node:*`, `Date`, `crypto`, `globalThis`, `self`, `process`, `setTimeout`, `Math.random()`) in `src/engine/`, `src/ui/` in `src/persistence/`, and `src/ui/` or `src/persistence/` in `src/renderer/`, while `pnpm run check:commit` rejects >128-char headers or unapproved types and accepts valid messages with uppercase nouns.
- **Handoff Notes:** Added ESLint 10 flat config (`eslint.config.mjs`) with `noInlineConfig: true`, `local/no-comments`, strict TS + SolidJS rules, and `engine`/`persistence`/`renderer` boundaries; Prettier (`.prettierrc.json`, `.prettierignore`); and `commitlint.config.mjs` (5 types, 128-char header max, `subject-case: 0`) wired to `lint`, `format`, `format:check`, and `check:commit`.

## T3: Pure Engine Skeleton & Vitest Setup

- **Status:** `done`
- **Scope:** `vitest.config.ts`, `src/engine/rng.ts`, `src/engine/state.ts`, `src/engine/turn.ts`, `src/engine/index.ts`, `tests/engine/*`.
- **Covers:** R3, AC4
- **Done When:** `pnpm run test` passes unit and 500-turn deterministic soak tests for `normalizeSeed` (including non-finite inputs), `nextRandom`, `createInitialState`, and `advanceTurn` asserting unsigned 32-bit `rngState` (`0..4294967295`) on every turn, >= 90% line and branch coverage on `src/engine/`, and zero lint/type errors.
- **Handoff Notes:** Added Vitest 5.1.2 + `@vitest/coverage-v8` (`vitest.config.ts`) enforcing >= 90% lines/branches on `src/engine/**`. Implemented `src/engine/` (`normalizeSeed`, `nextRandom`, `RandomResult`, `SimulationState`, `createInitialState`, `advanceTurn` via `src/engine/index.ts`) with 21 unit/soak/adversarial tests in `tests/engine/` at 100% coverage.

## T4: Schema-Validated Persistence & Migrations

- **Status:** `done`
- **Scope:** `src/persistence/schema.ts`, `src/persistence/migrations.ts`, `src/persistence/storage.ts`, `src/persistence/index.ts`, `tests/persistence/*`.
- **Covers:** R4, AC5
- **Done When:** `pnpm run test` passes `v1` round-trip, absent save (`{ ok: true, state: null }`), corrupt JSON, out-of-range numbers, invalid/past/future schema versions, storage-unavailable/quota failures on `loadSave`/`saveGame`/`clearSave`, and `migrateEnvelope` multi-step (`v1 -> v2 -> v3`) + throwing migration tests without uncaught throws.
- **Handoff Notes:** Added Zod persistence layer under `src/persistence/` (`schema.ts`, `migrations.ts`, `storage.ts`, `index.ts`) exporting `CURRENT_SCHEMA_VERSION`, `saveEnvelopeSchema`, `migrateEnvelope`, `serializeSave`, `deserializeSave`, `loadSave`, `saveGame`, and `clearSave`, returning player-safe discriminated results without throwing. Covered by 35 unit/adversarial tests in `tests/persistence/`.

## T5: SolidJS "Coming Soon" Landing Page & Error Boundary

- **Status:** `done`
- **Scope:** `index.html` (including inline SVG data-URI favicon), `src/index.css`, `src/main.tsx`, `src/ui/App.tsx`, `src/ui/ErrorBoundary.tsx`, `src/ui/buildInfo.ts`, `vitest.config.ts` (Solid/jsdom test environment), `tests/ui/*`.
- **Covers:** R1 (build injection verified), R5, AC6
- **Done When:** `pnpm run build` succeeds under `/AirlineManager/`, rendering exact "Coming Soon" copy and `Build v<version> · <sha>`, and Solid component tests verify both the landing page and `ErrorBoundary` fallback + `Reload` button with zero stack traces or error codes.
- **Handoff Notes:** Built SolidJS + Tailwind v4 "Coming Soon" landing page (`index.html`, `src/index.css`, `src/main.tsx`, `src/ui/App.tsx`, `src/ui/ErrorBoundary.tsx`, `src/ui/buildInfo.ts`) with inline SVG favicon, exact spec copy, `Build v<version> · <sha>` footer stamp, and calm `AppErrorBoundary`. Configured Vitest 5 `projects` (`unit` on `node`, `ui` on `jsdom`) with 16 UI tests passing and 9.65 kB total gzipped JS+CSS.

## T6: Bundle Budget Check & Playwright E2E / Smoke Suites

- **Status:** `done`
- **Scope:** `scripts/check-bundle-size.mjs`, `playwright.config.ts`, `playwright.smoke.config.ts`, `e2e/landing.spec.ts`, `e2e/smoke.spec.ts`, `package.json` scripts (`check:size`, `test:e2e`, `test:smoke`).
- **Covers:** R6, AC1, AC7
- **Done When:** `pnpm run check:size` enforces `150 KiB` gzipped JS+CSS / `500 KiB` total `dist/` budgets and fails on missing `dist/` or zero JS/CSS assets; `pnpm run test:e2e` runs only `e2e/landing.spec.ts` against `vite preview` under `/AirlineManager/` on desktop (`1280x800`) and mobile (`375x667`) viewports with zero console/page/network errors; and `pnpm run test:smoke` runs only `e2e/smoke.spec.ts` (timeout `>= 120s`, fail-fast env guard, 90s cache-bypassed retry/backoff, per-attempt error reset, zero failed HTTP requests) and passes locally against `vite preview` with matching `SMOKE_URL` and `EXPECTED_SHA`.
- **Handoff Notes:** Added `scripts/check-bundle-size.mjs` (`150 KiB` gz JS+CSS / `500 KiB` raw `dist/`), `@playwright/test` `1.66.1`, `playwright.config.ts` (`e2e/landing.spec.ts` on `vite preview`), and `playwright.smoke.config.ts` (`e2e/smoke.spec.ts`, 120s timeout, fail-fast env guard, 90s cache-bypassed retry with error reset). Wired `check:size`, `test:e2e`, and `test:smoke` in `package.json`.

## T7: GitHub Actions CI, Pages Deploy & README Update

- **Status:** `done`
- **Scope:** `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `README.md`.
- **Covers:** R7, AC8 (live verification runs on PR & post-merge)
- **Done When:** `ci.yml` (`name: CI`, least-privilege `permissions: { contents: read }`, PR-only `concurrency`) runs all gates + `pull_request` (`opened`, `synchronize`, `reopened`, `edited`) PR title check via `env: PR_TITLE` + E2E with failure artifact upload; `deploy.yml` triggers via `workflow_run` on green `CI` push to `main` (plus `workflow_dispatch`), checks out `TARGET_SHA` passing `BUILD_GIT_SHA: TARGET_SHA`, deploys with required Pages permissions/environment/concurrency, and runs `test:smoke` against `page_url`; `README.md` documents local dev and quality gate commands; YAML syntax and all local gates pass pre-merge.
- **Handoff Notes:** Added `.github/workflows/ci.yml` (`CI` on PR `opened`/`synchronize`/`reopened`/`edited` + push to `main` with safe `PR_TITLE` commitlint check and failure artifact upload) and `.github/workflows/deploy.yml` (`Deploy` on green `CI` push to `main` or `workflow_dispatch`, passing `BUILD_GIT_SHA`, deploying to `github-pages`, and running live `test:smoke` against `page_url`). Updated `README.md` with setup, commands, and pipeline overview.
