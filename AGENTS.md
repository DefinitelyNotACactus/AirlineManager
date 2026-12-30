# AirlineManager Agent Guidelines

## Project Overview

AirlineManager is a standalone, single-player, turn-based airline simulation web game hosted statically on GitHub Pages (zero backend).

## Architecture Boundaries

- `src/engine/` is 100% pure TypeScript. It must never import from `src/ui/`, `src/persistence/`, `src/renderer/`, `src/data/`, or browser/DOM APIs.
- Simulation logic must be deterministic: use an explicit seeded PRNG and pure state transitions. Never use `Math.random()` or wall-clock time inside `src/engine/`.
- `src/data/` owns pure tabular codecs and static dataset loading (types, constants, and pure helpers from `@/engine`, validation from `zod`). It must never contain inline world fixtures or simulation math, and must never import from `src/ui/`, `src/persistence/`, `src/renderer/`, `three`, `solid-js`, `world-atlas`, `topojson-client`, or `node:*`, with `tabular.ts`, `codecs.ts`, and `parseDataset.ts` free of browser/DOM/Node globals.
- `src/renderer/` owns rendering, pure spherical/camera/picking math, ViewModel adaptation, and the Canvas2D fallback. It must never import from `src/ui/`, `src/persistence/`, or `src/data/` (consuming `ResolvedWorld` and display metadata from `@/engine`), and is split into enforced sub-boundaries:
  - `src/renderer/math/`, `src/renderer/types.ts`, and `src/renderer/viewModel.ts`: 100% pure TypeScript with zero `three`, `solid-js`, `world-atlas`, `topojson-client`, or browser/DOM/Node globals.
  - `src/renderer/shared/`: lazy-only, zero-`three` TopoJSON decoders shared by `globe/` and `fallback/`.
  - `src/renderer/runtime/`: lazy shared `three` runtime (`RenderRuntime`, `SceneModule`, scheduler, resource registry). It must never import from `src/engine/`, `src/data/`, `src/ui/`, `src/persistence/`, `src/renderer/globe/`, `src/renderer/fallback/`, or `src/renderer/shared/`.
  - `src/renderer/globe/`: lazy `three` globe host and overlays; may import from `three`, `src/renderer/runtime/`, `src/renderer/math/`, and `src/renderer/shared/`, never from `src/ui/`, `src/persistence/`, `src/renderer/fallback/`, or `solid-js`.
  - `src/renderer/fallback/`: lazy zero-`three` Canvas2D orthographic fallback; may import from `src/renderer/math/` and `src/renderer/shared/`.
- `src/persistence/` owns browser storage, JSON export/import, schema validation, and forward save migrations. It must never import from `src/ui/`, `src/renderer/`, or `src/data/`.
- `src/ui/` owns presentation and user interaction only. Keep domain logic out of UI components. It must never directly import `three`, `world-atlas`, `topojson-client`, `src/renderer/runtime/`, or `src/renderer/shared/`, and loads `globe/` or `fallback/` exclusively via dynamic `import()`.

## Code Standards

- **No comments in source code.** Source code is the sole source of truth for _what_ the software does. Communicate intent through clear names, small focused functions, and strict types. `specs/` is the source of truth for _why_ decisions were made.
- Do not add lint-suppression comments (such as `eslint-disable` or `@ts-ignore`); fix the underlying issue.
- Use strict TypeScript: no `any`, no unsafe type assertions, and handle indexed lookups safely.
- Use `@/` module path aliases instead of relative imports (`./` or `../`) across `src/`, `tests/`, and `e2e/`.
- Never use sleeps or fixed timer waits (`sleep`, `setTimeout`, `waitForTimeout`) in tests; assert expected behavior with bounded timeouts instead.
- Keep scope narrow. Never bundle unrelated refactors into a feature task.

## User-Facing Text Standards

- Use US English (`en-US`) in a crisp, clear aviation-management voice.
- Keep UI labels, tooltips, and reports concise and scannable; avoid filler prose.
- Never expose internal error codes, stack traces, or developer jargon in player-facing copy. Make error messages calm and actionable.
- Format numbers, currency, distances, and turn dates consistently through shared formatters.

## Spec & Artifact Standards

- Feature specs live under `specs/<feature-slug>/`.
- Create only the artifacts a feature actually needs (`spec.md` and `tasks.md` by default; add `decisions.md` or `architecture.md` only when real trade-offs or structural choices exist).
- Keep specs crisp and bloat-free: concrete requirements, explicit non-goals, and testable acceptance criteria.

## Software Factory Workflow

1. **Trigger (`.agents/skills/spec-forge/SKILL.md`):** Refine requirements with the author into crisp `specs/<feature-slug>/` artifacts, then run an adversarial blind review loop (zero prior context, max 3 rounds) until zero blockers remain.
2. **Main Loop (`.agents/skills/task-loop/SKILL.md`):** Execute one narrow task at a time with an Implementer agent and an independent Test & Review agent (max 3 fix-verify cycles per task). If a task proves too broad during implementation, stop and split it before coding.

## Git & Verification Rules

- Develop each feature on a dedicated branch (`feat/<feature-slug>`).
- **One commit per feature on `main`:** squash-merge the completed feature branch so `main` contains exactly one commit with the feature's specs, code, and tests together.
- Use Conventional Commits (`feat:`, `fix:`, `chore:`, `ci:`, `docs:`) with a maximum commit message length of 128 characters.
- Every feature merge must pass `pnpm run verify` (`verify:fast` = `lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`; plus `test:e2e`). During `task-loop`, the Implementer runs `pnpm run verify:fast` per task, the Verifier runs only targeted checks on any new adversarial tests it writes, and the Coordinator hands off tasks without duplicating verification runs.

## Automate Before You Review

- Any rule that can be checked mechanically must be enforced by a lint rule, type check, test threshold, or script, never by agent judgment. When you notice a reviewable rule that could be automated, automate it.
- Reviewers spend their effort only on what tooling cannot check: spec conformance, correctness of logic and math, edge cases, and test adequacy.
