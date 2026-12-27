# AirlineManager

A standalone, single-player, turn-based airline simulation web game where you build and manage an airline competing against AI rivals—hosted statically on GitHub Pages.

**Live Site:** [https://definitelynotacactus.github.io/AirlineManager/](https://definitelynotacactus.github.io/AirlineManager/)

## Prerequisites

- **Node.js 22 LTS** (pinned in `.nvmrc` and `package.json`)
- **pnpm 10** (pinned via `packageManager` in `package.json`; install or activate with `corepack enable`)

## Local Development

```bash
pnpm install --frozen-lockfile
pnpm run dev
```

The development server runs under the `/AirlineManager/` base path (`http://localhost:5173/AirlineManager/`).

Additional build commands:

- `pnpm run build` — Build the static production bundle into `dist/`
- `pnpm run preview` — Serve `dist/` locally under `/AirlineManager/`

## Quality Gates

| Command                 | Purpose                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm run lint`         | ESLint strict TypeScript, SolidJS, zero-comment, and architecture boundary checks                      |
| `pnpm run format:check` | Verify Prettier formatting across repository files                                                     |
| `pnpm run format`       | Apply Prettier formatting across repository files                                                      |
| `pnpm run typecheck`    | Strict `tsc -b --noEmit` across app (`src/`, `tests/`) and Node (`e2e/`, configs)                      |
| `pnpm run test`         | Vitest unit, simulation soak, persistence, and Solid UI tests with coverage                            |
| `pnpm run check:commit` | Validate a Conventional Commit header from stdin (`feat`, `fix`, `chore`, `ci`, `docs`, max 128 chars) |
| `pnpm run build`        | Production Vite build under `/AirlineManager/`                                                         |
| `pnpm run check:size`   | Enforce bundle size budgets (`150 KiB` gzipped JS + CSS, `500 KiB` raw `dist/`)                        |
| `pnpm run test:e2e`     | Playwright browser E2E checks against built `dist/` on desktop and mobile viewports                    |
| `pnpm run test:smoke`   | Playwright live deployment smoke check requiring `SMOKE_URL` and 7-char `EXPECTED_SHA`                 |

Before running Playwright suites locally for the first time, install Chromium with `pnpm exec playwright install chromium`.

## CI/CD & GitHub Pages Release Flow

- **CI (`.github/workflows/ci.yml`):** Runs on pull requests (`opened`, `synchronize`, `reopened`, `edited`) and pushes to `main`. Enforces frozen dependencies, PR title commit policy, lint, formatting, typecheck, Vitest suite with coverage, production build, bundle size budget, and Playwright E2E tests.
- **Deploy (`.github/workflows/deploy.yml`):** Triggers automatically after a green `CI` run for a `push` to `main` (or manually via `workflow_dispatch`). Checks out the verified commit SHA, builds and checks bundle size, deploys `dist/` to GitHub Pages, and runs `pnpm run test:smoke` against the published URL to verify the deployed build SHA.

## Architecture Principles

- **100% Client-Side Static App:** Runs entirely in the browser with no backend hosting costs.
- **Pure Simulation Engine:** Game state, turn resolution, seeded RNG, and AI logic live in a pure TypeScript module decoupled from the UI for deterministic testing and replayability.
- **Versioned Saves:** Browser persistence with schema validation and forward migrations so updates do not break player progress.
- **Automated Quality Gates:** Strict typechecking, linting, architecture boundary enforcement, unit/soak simulation tests, and Playwright E2E tests against production builds.

## Copyright & License

Copyright (c) 2026. All rights reserved.

This repository is publicly visible to support GitHub Pages hosting, but no license is granted to copy, modify, redistribute, or use this code outside of playing the hosted game.
