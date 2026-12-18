# EFEStudy

Build offline STEM study packs from `course.json` and Markdown. This file owns project rules. Preserve [EFES-managed files](docs/efes/manifest.json), including the Claude import.

## Start with the change

- Check `git status --short` and applicable scoped rules. Preserve unrelated work. Flag conflicting instructions before acting. Get authorization for irreversible actions.
- For a small reversible edit, find the owning symbol and test with `rg`, edit inline and run the focused check. For uncertain, risky or cross-module work, trace callers and data, test assumptions, plan and verify independently as needed.
- Follow `src/main.rs` into `src/cli.rs` and `src/builder.rs` (zero external crates, Rust `std` only). Use `src/markdown_engine.rs` for notes, `src/slides_compiler.rs` for decks and quizzes, `src/qa_parser.rs` for oral drills, `src/search_indexer.rs` for search, `src/exam_prep.rs` for incremental exam-prep updates, `src/serve.rs` for local HTTP preview and `src/validator.rs` for output checks.
- Browser assets live in `templates/assets/`. Preserve vendored `ui/deploy-preview/components/liquid-glass/`. Check `tests/rust_integration.rs` for behavior. Open [usage](HOW-TO-USE.md) for commands or [authoring](skills/efestudy/SKILL.md) for course formats.

Use Rust for implementation, automation and tests wherever feasible. Keep browser-native code and existing platform security tools where required. Only use Python if essential for an explicitly approved Vercel-GitHub connection. Leave legacy sources intact.

## Protect the study pack

- Rust `std` library only (empty `[dependencies]` in `Cargo.toml`). Navigation, search, mastery and bundled math must work over `file://` without a server or local `fetch()`. Preserve iPad layout. Protect `$...$` and `$$...$$` from Markdown formatting and pipe splitting in tables and quizzes.
- Reuse study pages and reveal quizzes for weekly study. Keep oral rehearsal optional and independent. Use supplied sources, cite physical PDF pages and distinguish practice from official assessment.
- Keep private sources, extracts, figures and builds outside the public repo. Anonymize examples and docs, including people and institutions. Keep `dist/`, `target/` and `__pycache__/` ignored.

## Delegate only substantial independent work

These rules override [Smart Routing](.agents/skills/smart-routing/SKILL.md) defaults in every client. Load it for coordination or advisory work. Keep the main model user-controlled. Assign clear ownership to at most two workers, without nesting.

- The user-selected main model is the only planner and task assigner. It owns scope, approvals, decisions, and final verification. Never change its model or reasoning setting; workers never delegate or plan the overall task.
- For read-only lookup, extraction, and mechanical writes with exact instructions, pick the cheapest eligible model from the live client catalog and the lowest suitable supported effort. A change that needs implementation judgment is not a mechanical write.
- For all other delegated execution (including implementation, debugging, test interpretation, and review), use the verified model one tier below the client's strongest model. Never dispatch the strongest tier for execution, including as a fallback; a role name such as Astra is not authority to use that model. Select the least costly supported effort suitable for that task. If the required tier, input, context, access or effective model and effort cannot be verified, report the blocker; do not silently substitute a stronger model or perform the blocked worker task on the lead.
- This project policy overrides model names, tier and effort floors in bundled Smart Routing, Smart Office and role defaults. Reuse their scope, permission, context, evidence, and concurrency checks; do not use a dispatch path that cannot honor this override. No new provider or global setting changes.
- For PDFs, extract locally first. Use [PaddleOCR for scans](HOW-TO-USE.md#reading-scanned-pdfs-on-windows). Before sharing course material, verify effective model and effort in host metadata and test the same input type on a non-course sample. Do not send private materials to a new provider as a fallback.

## Verify every change

```powershell
cargo test
cargo build --release
.\target\release\efestudy.exe build examples/fluids-101 -o dist
.\target\release\efestudy.exe validate dist
cargo run --example public_release -- dist
```

To protect checkout output, substitute one temporary directory for all `dist` arguments and report it. For browser changes also check affected flows over `file://` and at iPad sizes.

## Release and handoff

- Get authorization before committing, pushing, opening a PR or releasing. Check deployment triggers first. Pushes to `main` publish the anonymized demo to public Pages.
- Keep Vercel disconnected from Git. Use only separately approved manual uploads of verified sealed artifacts, never a repository or plaintext site. Before any real course upload, confirm permission and verify signed-out denial on production, enabled previews and branches, and direct assets including figures, PDFs and search indexes. If protection is unavailable, stop before upload.
- For PC-off access, test static HTTPS in iPad Safari on another network with Windows and Tailscale off. Check lessons, formulas, images, quiz reveal and search. Verify offline use and progress sync separately.
- Report the diff, commands, results and gaps. At [handoff](.agents/skills/wrap-session/SKILL.md), record state and next action without private data. Keep checkpoints local and verify Git ignores them before writing. On resume check branch, revision and working-tree drift.
