---
name: task-loop
description: >-
  Use to execute converged tasks in specs/<feature-slug>/tasks.md via the
  software factory main loop: narrow-scope implementer, independent adversarial
  tester/reviewer, deterministic gates, max 3 fix cycles per task, and a single
  squashed feature commit on main.
---

# Task Loop (Main Loop)

Execute converged tasks from `specs/<feature-slug>/tasks.md` sequentially on branch `feat/<feature-slug>`, converging each task before moving to the next.

## Deterministic Gates & Division of Labor

Everything mechanically checkable is enforced by tooling, with zero duplicate gate runs across roles:

- **Implementer** owns full fast verification (`pnpm run verify:fast`: `lint`, `format:check`, `typecheck`, full `test` with per-file coverage thresholds, `build`, `check:size`).
  - Lint enforces: zero comments and no inline disables, `@/` imports only, layer boundaries, engine purity (no browser/Node globals, `Math.random`, `Date`, `Intl`, `localeCompare`, `toLocaleString`), read-only engine parameters and no parameter mutation, no type assertions in `src/`, type-aware strict rules (no `any` leakage, exhaustive switches), and no sleeps or focused/skipped tests.
- **Verifier** focuses strictly on the changed files for spec conformance, math/logic correctness, and edge cases. If it makes no edits, it runs zero tests; if it adds new adversarial tests to `<test-file>`, it runs only targeted checks on that file (`prettier`, `eslint`, and `vitest run <test-file>`).
- **Coordinator** orchestrates handoffs, updates `tasks.md`, and creates checkpoint commits without re-running per-task verification; full `pnpm run verify` (including `test:e2e`) runs once at feature completion before PR/merge.

## Preconditions

- `specs/<feature-slug>/` has converged via `spec-forge` and is approved by the user.
- Work on branch `feat/<feature-slug>` created from an up-to-date `main`.

## Per-Task Loop

Repeat for each `pending` task in `specs/<feature-slug>/tasks.md`:

1. **Spawn Fresh Implementer Agent (Narrow Scope)**
   - Default Implementer model: `Gemini Helium (High)` for fast, focused execution on narrow slices (escalate to a heavier model only if a task hits a complex blocker).
   - Give the Implementer a fresh context with: `AGENTS.md`, `specs/<feature-slug>/spec.md`, `specs/<feature-slug>/tasks.md` (including prior handoff notes), and only the single target task.
   - **Dynamic Scope Guard:** If the task proves too broad, stop without forcing a large diff, propose smaller testable sub-tasks, replace the task in `tasks.md` (marking the original `split`), and restart Step 1 on the first sub-task.
   - The Implementer iterates until `pnpm run format` and `pnpm run verify:fast` pass before handing off.

2. **Spawn Fresh Test & Review Agent (Independent Verifier)**
   - Run the Verifier on a stronger reasoning model (preferring a cross-family model such as Claude or GPT when available) for asymmetric review independence.
   - Give the Verifier a fresh context (no Implementer history) with: `AGENTS.md`, `specs/<feature-slug>/spec.md`, the target task's acceptance criteria, and only the files changed by the Implementer.
   - The Verifier spends 100% of its effort on what tooling cannot check:
     - Spec conformance of behavior, formulas, and outputs.
     - Correctness bugs, numeric hazards, and missing edge cases.
     - Writing targeted adversarial and property tests for gaps or risky edge cases.
   - If the Verifier adds adversarial tests, it runs only targeted checks (`prettier`, `eslint`, `vitest run <test-file>`) on the test file(s) it touched. If it makes no edits, it runs zero tests.
   - Classify findings strictly as `BLOCKER` (spec violation, bug, failing test written by the Verifier) or `NIT`.
   - The Verifier must not fix `src/` itself; it leaves failing tests or precise findings.

3. **Fix & Re-Verify (Max 3 Cycles)**
   - If the Verifier reports `0 BLOCKER`s (and any newly added adversarial tests pass), the task has converged.
   - Otherwise send the `BLOCKER` list and failing output to the Implementer to fix and re-run `pnpm run verify:fast`, then re-trigger the Verifier on the changed diff.
   - **Cap:** Maximum **3 fix-verify cycles** per task. If not converged after cycle 3, stop and escalate to the user.

4. **Record Handoff & Checkpoint**
   - Mark the task `done` in `specs/<feature-slug>/tasks.md` with a 2–3 line handoff note listing key files and exports.
   - Create a local checkpoint commit on `feat/<feature-slug>` before moving to the next task.

## Feature Completion (Single Commit on `main`)

1. Once all tasks are `done`, run `pnpm run verify` (including `test:e2e`) once to confirm the complete feature end-to-end.
2. Open a Pull Request or squash-merge `feat/<feature-slug>` into `main` so `main` receives **exactly one commit** containing the feature's specs, code, and tests.
