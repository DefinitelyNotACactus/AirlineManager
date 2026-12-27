# Decisions: Walking Skeleton & Release Pipeline

## D1: SolidJS Over React for UI Layer

- **Context:** The game targets high runtime performance and will host a 60 FPS 3D `<canvas>` alongside data-heavy management UIs on static GitHub Pages.
- **Decision:** Use SolidJS with strict TypeScript `.tsx` and Tailwind CSS v4.
- **Alternatives Rejected:** React (Virtual DOM overhead and larger runtime); Svelte 5 (fast, but adds `.svelte` compiler/tooling glue compared to standard `.tsx`).
- **Trade-offs:** Smaller third-party component ecosystem than React; custom UI components are built directly with Tailwind.

## D2: Reserve `src/renderer/` for Imperative 3D, Defer Three.js Install

- **Context:** Light 3D features (globe, aircraft models, airports) are planned, while the walking skeleton ships a "Coming Soon" landing page and CI/CD foundation.
- **Decision:** Enforce the `src/renderer/` architectural boundary now via ESLint and `AGENTS.md`, and install Three.js when the first 3D feature is specified.
- **Alternatives Rejected:** Installing Three.js or a framework wrapper (e.g., React Three Fiber) in the walking skeleton, which would bloat the initial bundle and violate zero-bloat principles.
- **Trade-offs:** 3D WebGL smoke testing in CI is deferred until the first 3D feature.

## D3: ESLint Flat Config + Prettier Over Biome Alone

- **Context:** Repository rules require mechanical enforcement of zero comments across all JS/TS files (`noInlineConfig: true` + AST comment ban) and per-directory import/global boundaries.
- **Decision:** Use ESLint flat config with a small local zero-comment rule alongside Prettier.
- **Alternatives Rejected:** Biome alone (faster in Rust, but lacks a built-in universal no-comments rule and flexible custom AST boundary rules).
- **Trade-offs:** Slightly slower linting than Rust-based linters, acceptable for fast CI runs on this codebase size.

## D4: Auto-Deploy to GitHub Pages After Green `ci.yml` on `main`

- **Context:** Every feature merges to `main` as a single verified squash commit, and unverified commits must never be published live.
- **Decision:** Trigger `deploy.yml` via `workflow_run` only after `ci.yml` succeeds on `main` (plus `workflow_dispatch`), followed by a live Playwright smoke test asserting the deployed commit SHA.
- **Alternatives Rejected:** Triggering `deploy.yml` directly on `push` to `main` in parallel with `ci.yml` (risks publishing broken code); tag-only deploys (adds manual friction during early iterations).
- **Trade-offs:** Deployment waits for `ci.yml` completion before starting.
