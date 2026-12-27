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

## Preconditions

- `specs/<feature-slug>/` has converged via `spec-forge` and is approved by the user.
- Work on branch `feat/<feature-slug>` created from an up-to-date `main`.

## Per-Task Loop

Repeat for each `pending` task in `specs/<feature-slug>/tasks.md`:

1. **Spawn Fresh Implementer Agent (Narrow Scope)**
   - Default Implementer model: `Gemini Helium (High)` for fast, focused execution on narrow slices (escalate to a heavier model only if a task hits a complex blocker).
   - Give the Implementer a fresh context with: `AGENTS.md`, `specs/<feature-slug>/spec.md`, `specs/<feature-slug>/tasks.md` (including prior handoff notes), and only the single target task.
   - **Dynamic Scope Guard:** Instruct the Implementer to assess scope before (and during) coding. If the task is too broad or touches too many concerns:
     - Stop implementation immediately without forcing a large diff.
     - Propose a breakdown into smaller, testable sub-tasks.
     - Replace the task in `tasks.md` with the smaller sub-tasks (marking the original `split`) and restart Step 1 on the first sub-task.
   - Implement the task following `AGENTS.md` (strict TypeScript, architecture boundaries, **zero comments in source code**).
   - Run all deterministic gates locally (`lint`, `format:check`, `typecheck`, existing tests, `build`) and fix all errors before handoff.

2. **Spawn Fresh Test & Review Agent (Independent Verifier)**
   - Run the Verifier on a stronger reasoning model (preferring a cross-family model such as Claude or GPT when available, otherwise the coordinator's default reasoning model) for asymmetric review independence.
   - Give the Verifier a fresh context (no Implementer conversation history) with: `AGENTS.md`, `specs/<feature-slug>/spec.md`, the target task's acceptance criteria, and the current git diff.
   - Verifier responsibilities:
     - Write spec-compliance and adversarial tests (edge cases, invariants, boundary conditions, save migrations if relevant) with **zero comments in source code**.
     - Run **all deterministic gates** (`lint`, `format:check`, `typecheck`, full test suite, `build`, and `e2e` when applicable).
     - Review implementation and tests for spec adherence, bugs, architecture boundary leaks, scope creep, and zero-comment compliance.
     - Classify findings strictly as `BLOCKER` (failing test/gate, spec violation, bug, comment in source code, boundary leak, out-of-scope change) or `NIT`.

3. **Fix & Re-Verify (Max 3 Cycles)**
   - If `0 BLOCKER`s and every deterministic gate passes, the task has converged.
   - Otherwise, send the exact failing checks and `BLOCKER` list to the Implementer to fix, then re-trigger the Test & Review Agent.
   - **Cap:** Maximum **3 fix-verify cycles** per task. If not converged after cycle 3, stop and escalate the unresolved findings to the user.

4. **Record Handoff & Checkpoint**
   - Mark the task `done` in `specs/<feature-slug>/tasks.md` and append a 2–3 line handoff note listing key files/exports added.
   - Create a local checkpoint commit on `feat/<feature-slug>` before moving to the next task.

## Feature Completion (Single Commit on `main`)

1. Once all tasks in `specs/<feature-slug>/tasks.md` are `done`, run the full quality gate suite (including production build and E2E tests).
2. Open a Pull Request from `feat/<feature-slug>` into `main` (or squash locally if merging directly) and **squash-merge** so `main` receives **exactly one commit** containing the feature's specs, code, and tests.
