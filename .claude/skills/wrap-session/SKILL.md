---
name: wrap-session
description: Use for end-of-session handoff or mid-task checkpoints when handing off work, resuming in a new session, hitting context-window pressure, or switching agents or providers.
---

# Wrap session and task handoff

General-purpose context management and handoff for any workflow in this project. Specialties such as `design-chief` may use this skill for multi-step handoffs, but do not own it or trigger it on unrelated tasks.

## End-of-session wrap (durable project memory)

Run the relevant final checks. In `docs/memory/progress.md`, add a short dated entry for the goal, what changed and how it was verified, any unresolved blocker, and one next action. Leave an explicit pending item when a check could not run. Update `docs/memory/context.md` and `docs/memory/decisions.md` only when working state or settled decisions changed. Keep active progress focused on open work and move completed entries verbatim to `docs/memory/progress-archive.md`.

If `docs/process/ai-session-protocol.md` exists, follow its end-of-session checklist and rotation rules. Otherwise keep the latest handoff easy to scan.

## Mid-task checkpoint and resume (temporary task state)

Write or update a task checkpoint **only** on: (1) explicit user request (handoff, checkpoint, pause, switch agent/provider), (2) host-signaled context-window pressure (rely on existing host signals; never add a model call per message), or (3) pausing an unfinished multi-step task at a meaningful milestone. Do **not** write checkpoints for routine single-turn or completed small tasks.

1. **Path and Git safety:** Write to `docs/memory/checkpoints/<task-slug>.md` (local, gitignored). In a Git repo, verify `git check-ignore -q docs/memory/checkpoints/` before writing; if unignored, warn the user and ask before writing.
2. **Compact versioned format (`schema_version: 1`, target <= 2,500 bytes):**
   - YAML frontmatter: `schema_version: 1`, `task`, `updated_utc`, `repo`, `branch`, `revision` (short SHA), `working_tree` (`clean` or `dirty (N files)`), `source_agent`.
   - Body sections: `Objective`, `Current state` (done vs in progress), `Relevant references` (`path`, symbol, lines), `Decisions & constraints`, `Verification status` (`Verified locally` with exact command/exit code vs `Reported / unverified`), `Blockers & open risks`, and `Next action`.
   - Never include secrets, tokens, `.env` values, PII, repeated `AGENTS.md` rules, full transcripts, or large code dumps.
3. **Resume and stale check:** Load **only** the checkpoint matching the resumed task. Before acting, compare frontmatter `branch`, `revision`, and `working_tree` against live `git rev-parse --abbrev-ref HEAD`, `git rev-parse --short HEAD`, and `git status --short`. If drifted, flag **stale** and inspect the diff first. Verify cited paths/symbols exist on disk, preserve existing user edits and unresolved blockers, and treat prior `Verified locally` results as reported until re-run if relevant code changed.
4. **Cleanup:** When the task finishes, promote the concise outcome to `docs/memory/progress.md` and delete `docs/memory/checkpoints/<task-slug>.md` so stale checkpoints and recursive summaries never accumulate.

Preserve existing notes and project rules. Commit or push only when asked.
