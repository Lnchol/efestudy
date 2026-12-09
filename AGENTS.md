# AGENTS.md — `efestudy` Engineering Governance

## EFES routing

Use [EFES Smart Routing](.agents/skills/smart-routing/SKILL.md) when coordinating Ants. Verify the available model and use at least high reasoning for each Ant.

### PDF reading

- Extract embedded text locally first. Use [local PaddleOCR](HOW-TO-USE.md#reading-scanned-pdfs-on-windows) for scanned pages and record the physical PDF page number with each finding.
- Use Terra or a suitable lighter model for delegated page mapping, transcription, and summarization. Assign PDF reading separately from technical review.
- Escalate only the pages or claims that need deeper review because of ambiguous scans, conflicting sources, or technical uncertainty.

## Overview

`efestudy` is a zero-dependency Python 3.10+ static HTML5 study-pack generator for STEM courses. Output sites must work 100% offline over `file://` as well as on static hosts like GitHub Pages.

## Module Map

- `efestudy.py` — top-level executable CLI entrypoint (`python efestudy.py ...`).
- `efestudy/cli.py` — `argparse` subcommands: `init`, `build`, `validate`, `serve`.
- `efestudy/builder.py` — course scaffolding (`init_course`) and static site builder (`build_course`).
- `efestudy/markdown_engine.py` — math-safe inline/block Markdown renderer, GFM tables, `:::figure`, `:::widget`, `:::explain`.
- `efestudy/slides_compiler.py` — Markdown-to-HTML5 interactive deck compiler (`---` slide breaks, `:::kicker`, `:::fund`, `:::trap`, `:::math`, `:::grid-2`, `:::quiz`).
- `efestudy/qa_parser.py` — 3-tier What/How/Why oral exam Q&A Markdown parser and drill-card renderer.
- `efestudy/search_indexer.py` — builds `assets/search-index.js` (`window.EFESTUDY_INDEX = [...];`).
- `efestudy/validator.py` — audits built `dist/` for required assets, valid `search-index.js` JSON, broken local links, balanced `<svg>`/`<section>` tags, and even `$`/`$$` math parity.
- `templates/assets/` — shared static CSS/JS (`theme.css`, `report.css`, `report.js`, `deck.css`, `deck.js`).
- `examples/fluids-101/` — anonymized, self-contained demo course used by CI and GitHub Pages.
- `tests/test_efestudy.py` — stdlib `unittest` suite.

## Non-Negotiable Rules

1. **Zero external Python dependencies:** Use Python 3.10+ standard library only. Never introduce third-party `pip` packages into `efestudy/`.
2. **100% `file://` offline compatibility:** Never require `fetch()` of local JSON/HTML files or a running dev server for core navigation, search, mastery tracking, or math rendering.
3. **Math-safe parsing:** Inline `$...$` and display `$$...$$` spans (including `|` inside math in GFM tables or `:::quiz`) must never be mangled by Markdown emphasis or pipe-splitting rules.
4. **No generated artifacts in git:** Keep `dist/` and `__pycache__/` gitignored.
5. **Privacy in repo content:** Keep `examples/` and docs 100% generic and free of personal student/instructor/university identifiers.

## Required Validation Commands

Run all three before finishing any change:

```powershell
py -3 -m unittest discover -s tests -v
py -3 efestudy.py build examples/fluids-101 -o dist
py -3 efestudy.py validate dist
```
