# EFEStudy agent rules

EFEStudy builds offline STEM study packs from `course.json` and Markdown. This file is canonical. Preserve [EFES-managed files](docs/efes/manifest.json), including the `CLAUDE.md` import.

## Discover and decide

- Check the working tree and scoped rules. Use the map, `rg --files` or a symbol search to find the owning code and tests. Load linked guidance on demand.
- Handle small reversible work directly. For ambiguous, cross-module or risky work, trace callers, verify assumptions and plan or check independently as needed. Bound reads while preserving reasoning depth.
- Respect scope, permissions and privacy. Preserve unrelated edits, flag conflicts before acting and require authorization for irreversible operations and releases.

## Repo map

- `efestudy.py` and `efestudy/cli.py` expose `init`, `build`, `validate` and `serve`.
- In `efestudy/`, `builder.py` assembles pages, `markdown_engine.py` renders notes, `slides_compiler.py` builds decks and quizzes, `qa_parser.py` handles oral drills, `search_indexer.py` builds search, and `validator.py` checks output.
- `templates/assets/` holds browser assets. `ui/deploy-preview/` wraps Liquid Glass. Preserve vendored `components/liquid-glass/`.
- `tests/test_efestudy.py` covers the generator. `examples/fluids-101/` is the demo. Load [usage](HOW-TO-USE.md) or [course authoring](skills/efestudy/SKILL.md) as needed.

## Product and source gates

- Python 3.10+ standard library only. Preserve `file://` navigation, search, mastery and bundled math without a server or local `fetch()`. Preserve iPad layouts and `$...$`, `$$...$$` and math pipes in tables and quizzes.
- Separate weekly study from oral rehearsal. Reuse study and reveal features. Ground notes in supplied sources, cite physical PDF pages and distinguish practice from official assessment.
- Read PDFs locally using embedded text or [PaddleOCR for scans](HOW-TO-USE.md#reading-scanned-pdfs-on-windows). Keep private sources, extracts, figures and builds outside the public repository. Keep examples and docs generic and free of personal and institution identifiers. Keep `dist/` and `__pycache__/` ignored.

## EFEStudy routing

Apply the rules below for model selection, reasoning, and fallback. They override those defaults in [Smart Routing](.agents/skills/smart-routing/SKILL.md), including in managed copies loaded by the client. Use the skill for advisory workflows and worker coordination.

- Work inline by default. Delegate only substantial independent work within scope. Use at most two non-nested workers with clear ownership. Keep the main model user-controlled.
- Before starting, replacing, or resuming any worker, check the live model catalog, context support, and per-worker controls. Use an unpinned route and explicitly set at least high reasoning, including for read-only work. Low, medium, and unexposed reasoning settings are ineligible. Work inline whenever the route cannot guarantee the chosen model and effort.
- Use local PDF extraction and OCR first. Delegate only bounded PDF tasks such as page mapping, figure selection, transcription, or first-pass notes, and use only a lighter document-capable model. Before sending course material, confirm the worker's effective model, high-or-above reasoning, and document support on a non-course sample. Handle other PDF work inline and return inline if any check fails or the evidence remains uncertain.
- For delegated non-PDF work, use a verified current general-purpose worker. Use a specialist only for an explicitly authorized assignment. Report the effective model and effort for delegated work.

## Verification, release and handoff

Run all three before finishing a change:

```powershell
py -3 -m unittest discover -s tests -v
py -3 efestudy.py build examples/fluids-101 -o dist
py -3 efestudy.py validate dist
```

Use the same temporary output path for build and validation when protecting checkout output. Report the substitution. Add targeted `file://` and iPad layout checks for browser changes.

Commit, push, open a PR or release only with authorization. Check deploy triggers before pushing. Public Pages serves the anonymized demo. Before uploading real course content, verify permission and signed-out protection across production, enabled previews and direct assets such as figures, PDFs and search indexes. For PC-off acceptance, use static HTTPS and test in iPad Safari from another network with Windows and Tailscale off. Check offline use and progress sync separately.

Report the diff, commands, results and gaps. For handoff use [Wrap Session](.agents/skills/wrap-session/SKILL.md). Record state and next action without private data, keep checkpoints local and gitignored, and check branch and working-tree drift on resume.
