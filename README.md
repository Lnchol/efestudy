# efestudy

**Turn Markdown notes, lab reports, and figures into a polished, offline-first static HTML5 study hub — with zero external Python dependencies.**

`efestudy` is a pure Python 3.10+ standard-library static site generator built for STEM courses, lab reports, and oral exam preparation. Point it at a folder with a `course.json` and Markdown files, and it builds a self-contained static HTML5 study pack that opens straight from `file://` or deploys cleanly to GitHub Pages.

## Key Features

- **Zero-dependency Python stdlib CLI** — no `pip install`, no Node.js toolchain, no bundler lockfiles. Just Python 3.10+.
- **Editorial textbook HTML reports** — clean paper typography, sticky table of contents, callouts (`:::explain`), figure captions (`:::figure`), and interactive physics widgets (`:::widget`).
- **Local KaTeX and fonts** — generated pages ship with the math renderer and fonts so equations render without internet access.
- **iPad Safari layouts** — touch-sized controls, scrollable tables and equations, and slide navigation that stays in view.
- **Markdown-to-Interactive-Slides** — write slides separated by `---` with `:::kicker`, `:::fund`, `:::trap`, `:::math`, `:::grid-2`/`::col::`, and `:::quiz` reveal cards; navigate with `←`/`→` and press `G` for grid overview.
- **3-Tier What / How / Why Oral Exam Drills** — structured Q&A cards with *Show Model Answer*, *Mastery Tracking*, *Shuffle Oral Drill*, and *Unmastered Only* focus mode.
- **`file://`-safe `Ctrl+K` global search** — pre-built JS search index (`assets/search-index.js`) requiring zero server or `fetch()` calls.
- **Built-in study utilities** — live exam countdown timer, local progress checklist with export/reset, print-to-PDF auto-expansion, and persistent dark mode.
- **Bundled Agent Skill** — includes [`skills/efestudy/SKILL.md`](skills/efestudy/SKILL.md) so any AI coding agent can turn lecture PDFs and lab reports into an `efestudy` visual study hub automatically.

## 30-Second Quickstart

Build and validate the included demo course (`examples/fluids-101`):

```bash
# Windows
py -3 efestudy.py build examples/fluids-101 -o dist
py -3 efestudy.py validate dist

# macOS / Linux
python3 efestudy.py build examples/fluids-101 -o dist
python3 efestudy.py validate dist
```

Then either double-click `dist/index.html` directly (works 100% over `file://`) or serve it locally:

```bash
py -3 efestudy.py serve dist
```

For weekly study, choose **Report** under **L3 — From Pressure Difference to Airspeed**. [Regular Course workflow](HOW-TO-USE.md#regular-course-workflow)

To read from iPad Safari, see the [local preview](HOW-TO-USE.md#ipad-safari-preview) or the [static HTTPS delivery and acceptance checks](HOW-TO-USE.md#ipad-safari-with-windows-off).

## 1-Second tailscale Startup
 & 'c:\Users\efeko\efestudy\target\release\efestudy.exe' serve 'c:\Users\efeko\efestudy-private\site' --host 127.0.0.1 --port 8787

## CLI Reference

| Command | Description |
| --- | --- |
| `efestudy.py init <target_dir> [--title "..."]` | Scaffold a new starter course directory with `course.json` and sample Markdown files. |
| `efestudy.py build <course_dir> [-o <dist_dir>]` | Compile reports, slides, Q&A drills, figures, and search index into a static HTML5 site. |
| `efestudy.py validate <dist_dir>` | Audit local links, required assets, `<svg>`/`<section>` tag balance, math `$`/`$$` parity, and `search-index.js` JSON. |
| `efestudy.py serve <dist_dir> [--host 127.0.0.1] [--port 8000]` | Serve a built `dist/` folder over local HTTP. |

## `course.json` Schema

```json
{
  "title": "Experimental Fluid Mechanics 101",
  "code": "Demo Course · efestudy",
  "subtitle": "Interactive Fundamentals, Lab Reports, Slides & Oral Exam Drills",
  "exam_date": "2026-12-20T14:00:00",
  "primer": {
    "file": "00_Fundamentals_Primer.md",
    "title": "Fluid Mechanics Fundamentals Primer",
    "short_title": "00 — Fundamentals Primer",
    "kicker": "Module 00 · Ground-Zero Primer",
    "summary": "Core definitions and equations from first principles.",
    "thumb": "figures/diag_pressures.svg"
  },
  "lectures": [
    {
      "id": "L1",
      "title": "Pressure & Pitot Measurement Fundamentals",
      "short_title": "L1 — Pressure & Pitot Measurement",
      "summary": "Static taps, Pitot-static probes, calibration, and SNR scaling.",
      "thumbnail": "figures/diag_pressures.svg",
      "report": "L1_Study_Report.md",
      "slides": "L1_Slides.md",
      "qa": "L1_Exam_Questions.md"
    }
  ]
}
```

## Public release checks

After building and validating the demo, run `python -m checks.public_release dist`
from the repository root. This CI check requires local Chrome or Chromium.
Set `CHROME_BIN` to its executable if it is outside PATH. No browser driver,
server or package installation is needed for the check.

The gate requires a verified `public-demo` [output manifest](HOW-TO-USE.md#output-boundaries-and-migration)
before starting Chrome. It checks local assets, page and search links, and
slide fragments. External navigation links follow the Markdown URL policy
and are never visited. Headless Chrome opens a disposable copy over `file://`
at 390 and 820 CSS pixels to check layout, basic labels, search, math,
answer reveal and mastery. These checks do not measure performance or replace
physical Safari and accessibility testing.

The CI job has read-only permissions. The separate Pages workflow runs
independently and does not wait for this check.

## Deploy to GitHub Pages

This repository includes [`.github/workflows/pages.yml`](.github/workflows/pages.yml) out of the box:

1. Push your fork to GitHub.
2. Go to **Settings → Pages → Build and deployment** and select **GitHub Actions**.
3. Every push to `main` builds the anonymized `examples/fluids-101` demo, runs `validate`, and publishes `dist/` automatically. Keep real course material and its output outside the public repository.

## Documentation & License

- Step-by-step authoring guide: [`HOW-TO-USE.md`](HOW-TO-USE.md)
- AI coding agent skill: [`skills/efestudy/SKILL.md`](skills/efestudy/SKILL.md)
- Contributing & engineering rules: [`AGENTS.md`](AGENTS.md)
- License: [MIT](LICENSE)
