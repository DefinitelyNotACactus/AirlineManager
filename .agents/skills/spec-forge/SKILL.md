---
name: spec-forge
description: >-
  Use when starting a new feature, milestone, or infrastructure change to author
  crisp specification artifacts with the user and run an adversarial blind review
  loop until convergence (max 3 rounds).
---

# Spec Forge (Trigger Loop)

Produce lean, unambiguous feature artifacts under `specs/<feature-slug>/` and validate them with a blind reviewer before any implementation begins.

## Steps

1. **Refine with the Author**
   - Clarify goal, non-goals, user-facing rules, edge cases, and testable acceptance criteria with the user.
   - Break work into narrow, independently testable vertical task slices. Each task must have a tightly bounded scope.

2. **Write Only Necessary Artifacts**
   - Create `specs/<feature-slug>/spec.md` and `specs/<feature-slug>/tasks.md` using the templates in `specs/_templates/`.
   - Create `specs/<feature-slug>/decisions.md` (or other docs) only when genuine architectural trade-offs or non-obvious decisions need recording.
   - Strip filler, repetition, and speculative future-proofing.

3. **Run Blind Adversarial Review (Max 3 Rounds)**
   - **Round 1 (Full Blind Audit):** Invoke a fresh reviewer subagent with **zero conversation history** (prefer a different model family when available). Provide only `AGENTS.md`, `specs/<feature-slug>/*`, and directly relevant existing repo files. Audit the full specification for:
     - Ambiguous or untestable requirements
     - Missing edge cases, failure modes, or save-compatibility risks
     - Oversized or overly broad tasks that should be split
     - Architecture boundary violations
     - **Bloat, fluff, or over-engineering**
   - **Rounds 2–3 (Scoped Re-Review of Changes Only):** Invoke a fresh reviewer subagent with zero authoring history, providing the previous round's findings list, the exact diff of edits made to resolve them, and the current artifacts for surrounding context only. Strictly scope the review:
     - Verify whether every previous `BLOCKER` was cleanly resolved.
     - Flag new `BLOCKER`s **only** if introduced by the changed sections (or a direct contradiction caused by those changes).
     - **Do not** raise new blockers on unchanged sections that already passed Round 1.
   - Require the reviewer in every round to classify each finding strictly as:
     - `BLOCKER`: Must be fixed before convergence (ambiguity, gap, contradiction, oversized task, boundary violation, significant bloat).
     - `NIT`: Optional suggestion; does not block convergence.

4. **Resolve and Converge**
   - Address every `BLOCKER` (and any clearly worthwhile `NIT`), updating the files in `specs/<feature-slug>/`.
   - If the reviewer reported `0 BLOCKER`s, the trigger loop has converged. Present the converged artifacts to the user for approval before starting `task-loop`.
   - If `BLOCKER`s remain after round 3, **stop** and escalate the unresolved findings to the user.
