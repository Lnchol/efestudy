---
name: efficient-codebase-navigation
description: Navigate repositories with minimal tokens using repo maps, targeted symbol search, bounded line reads, and stale-index fallback.
---

# Efficient codebase navigation

## When to use

Use when locating, tracing, reviewing, or modifying code in a repository so you find exact files and symbols without scanning the whole tree, dumping full files, or looping on a stale or blocked index. Works with or without a local code index.

## Steps

1. **Orient from lightweight maps first.**
   - Read root `AGENTS.md` and any linked repository map (`docs/architecture/repo-map.md`, `REPO-MAP.md`).
   - If resuming an unfinished task, load only the matching checkpoint in `docs/memory/checkpoints/<task-slug>.md`.
   - Honor nested directory-scoped `AGENTS.md` files for the folder you edit. Never treat template payloads (such as `templates/project/AGENTS.md`) as active repo rules.

2. **Probe an available index once, then fall back immediately.**
   - If the project configures a local index (`efes-code-map` / `Query-CodeMap.ps1`, LSP, or code-search MCP) and it covers the target file type, run **at most one** focused query (combine with a bounded source lookup when a path or symbol is already known).
   - If the index is absent, stale, unsupported for the target type (such as Markdown or config), returns no useful hit, or is denied by the client, switch immediately to targeted source search for the rest of the session. Never retry a stale or denied query in a loop.

3. **Run targeted path and symbol search with exclusions.**
   - Search by exact symbol, function name, error string, or path glob using `rg`, `git grep`, `Select-String`, or native search tools scoped to the owning directory.
   - Exclude generated, vendor, build, fixture, and mirror trees unless the task explicitly targets them: `node_modules/`, `vendor/`, `.venv/`, `__pycache__/`, `dist/`, `build/`, `out/`, `target/`, `graphify-out/`, `.agents/skills/`, `.claude/skills/`, `skills/superpowers/`, `tests/fixtures/`, `docs/memory/checkpoints/`, plus `.gitignore` and `.graphifyignore` entries.

4. **Read bounded line ranges.**
   - Open only the matched symbol or block plus ~30–80 surrounding lines rather than reading whole files.
   - Expand only to direct callers, shared contracts, or tests required for a safe change.

5. **Edit narrowly, test narrow-then-full, and reuse verified references.**
   - Confirm callers and contracts in source before editing; keep diffs minimal and preserve unrelated user changes.
   - Run the narrowest relevant test or check first, then run the repository's verification command.
   - Pass source-confirmed `path:line` and `symbol` references to subagents (`smart-routing`) or task checkpoints (`wrap-session`) so downstream sessions do not repeat discovery.

## Guardrails

- Never read, print, or commit secrets (`.env*`, `*.pem`, `*.key`).
- Source files always outrank cached indexes, maps, or summaries; verify before editing.
- Keep edits inside module boundaries and follow the repository's existing conventions.
