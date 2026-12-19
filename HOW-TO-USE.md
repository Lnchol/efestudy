# How to Use `efestudy`

This guide covers setting up a study hub, writing weekly lessons and lab reports, and using the oral exam drills.

The study pages use glass navigation controls. Open the menu for the light or dark theme and, on reports, **Print / PDF**. The deployment demo is kept separately in `ui/deploy-preview`.

## Regular Course workflow

Build the anonymized `examples/fluids-101` demo, open `dist/index.html`, and choose **Report** on **L3 — From Pressure Difference to Airspeed**. The report leads to the practice slide and back to the recall checkpoint.

1. **Before class (5 min).** Link to two or three prerequisites in the shared primer and ask one short diagnostic question.
2. **Pomodoro 1 · Understand (25 min).** Spend 5 minutes on prerequisites and recall, 15 minutes on the lesson, and 5 minutes on the critical parts. Explain the intuition, equation and units where applicable, assumptions, and an application. Pair a relevant source figure with a prompt to explain a key relationship. Then sketch or state that relationship from memory. Cite the physical PDF page or slide when available. Use Turkish for difficult intuition when useful and keep course terms, notation, and prompts in English.
3. **Break (5 min).** Pause before starting the practice block.
4. **Pomodoro 2 · Practice and recall (25 min).** Spend 15 minutes on a worked example and a related exercise. Ask the learner to write a solution before opening the `:::quiz` reveal. Have them compare their reasoning and fix one mistake. For conceptual topics, give contrasting scenarios and ask for a reasoned prediction. Finish with three no-notes prompts. On later visits, open the recall-only view before reading. Use days 1, 3 and 7 as a starting schedule, and revisit missed prompts sooner.

### Review a slide deck

Open a deck with quiz cards and select **Practice**. The due count includes new questions. Choose **Due & new** for today's review, **Retry missed** for questions you last marked Missed, or **All questions** to include cards scheduled for later.

Write your reasoning and units if helpful, then select **Show model answer**. Compare your work and rate it yourself. **Missed** keeps the question due immediately. **Hard**, **Good** and **Easy** schedule it for 1, 3 and 7 days from now. These intervals are fixed. The results count every rating except Missed as recalled and let you retry mistakes from that session.

The browser saves review dates and missed status locally for each deck path. Written answers are discarded. Keep using the same browser and file location to retain progress. Ratings do not sync across devices.

### Authoring practice material

Use **Exam-style practice** for exercises you create from a lecture or exercise sheet. Label official exam information separately and cite the source. Keep private source figures in the private study pack.

Use the existing `report` field for the lesson Markdown and `slides` for the practice deck. A lecture without oral drills can omit the `qa` key and the default `L*_Exam_Questions.md` file. Lab analysis and oral drills can be offered alongside the weekly lesson when useful.

### Why this study sequence

Practice testing and distributed practice have broad support across learning tasks. Retrieve from memory, check the result, and try again after a delay. The best gap depends partly on how long you need to remember the material. [Dunlosky et al., 2013](https://doi.org/10.1177/1529100612453266) · [Cepeda et al., 2008](https://pubmed.ncbi.nlm.nih.gov/19076480/)

Use the representation the task calls for. A flow diagram helps with tracing a path, while a worked calculation helps with choosing and applying a model. Pair source graphics with explanations and follow examples with independent practice. Evidence is insufficient to recommend assigning instruction by fixed visual or auditory learning styles. [IES practice guide](https://ies.ed.gov/ncee/WWC/PracticeGuide/1) · [Pashler et al.](https://doi.org/10.1111/j.1539-6053.2009.01038.x) · [2024 meta-analysis](https://doi.org/10.3389/fpsyg.2024.1428732)

### Reading scanned PDFs on Windows

Try `pdftotext` first for PDFs with selectable text. For scans, the optional PaddleOCR 3.8.0 installation uses CPU inference and local PP-OCRv6 models under `%LOCALAPPDATA%\EFEStudy`. Run this in PowerShell and set `$pdf` to the path of a local file.

```powershell
$pdf = 'C:\path\to\lecture.pdf'
$ocrHome = Join-Path $env:LOCALAPPDATA 'EFEStudy'
$models = Join-Path $ocrHome 'ocr-models'
$output = Join-Path $env:TEMP ('efestudy-ocr-' + [guid]::NewGuid())
$env:PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK = 'True'
$env:PADDLE_PDX_LOCAL_FONT_FILE_PATH = Join-Path $env:WINDIR 'Fonts\arial.ttf'

& (Join-Path $ocrHome 'paddleocr\Scripts\paddleocr.exe') ocr -i $pdf --save_path $output `
  --device cpu --enable_mkldnn False --cpu_threads 4 `
  --text_detection_model_name PP-OCRv6_small_det --text_detection_model_dir (Join-Path $models 'PP-OCRv6_small_det') `
  --text_recognition_model_name PP-OCRv6_small_rec --text_recognition_model_dir (Join-Path $models 'PP-OCRv6_small_rec') `
  --use_doc_orientation_classify False --use_doc_unwarping False --use_textline_orientation False
$output
```

Read `rec_texts` in each page's `*_res.json`. Add one to `page_index` for the physical PDF page number. Check equations, units, and symbols against the scan. The files in `$output` may contain course material, so keep them outside the repository and deployment folder. [PaddleOCR CLI documentation](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/OCR.html)

---

## 1. Scaffold a New Course

Use `init` to generate a ready-to-edit course directory:

Build the native zero-dependency Rust binary first (`cargo build --release`), then use `.\target\release\efestudy.exe` for `init`, `build`, `validate`, `update`, and `serve`:

```bash
cargo build --release
./target/release/efestudy init my-course --title "Thermodynamics 101"
```

This creates:
- `my-course/course.json` — course metadata, exam date, primer, and lecture list.
- `my-course/00_Fundamentals_Primer.md` — optional ground-zero primer.
- `my-course/L1_Study_Report.md`, `L1_Slides.md`, `L1_Exam_Questions.md` — starter lecture files.
- `my-course/figures/` — drop your `.svg`, `.png`, or `.jpg` diagrams here.

Build and validate at any time:

```bash
./target/release/efestudy build my-course -o my-course/dist
./target/release/efestudy validate my-course/dist
```

### Output boundaries and migration

Only the bundled `examples/fluids-101` course with bundled templates builds as
`public-demo`. The repository's top-level `dist/` is reserved for it. Other
courses build as `private`. Keep them outside this checkout. The label does
not restrict access on a host.

- Use relative forward-slash paths within the course for Markdown and reviewed
  HTML decks. Use plain `.html` filenames for generated pages. Links, junctions,
  hidden asset names and duplicate destinations are rejected.
- Keep only SVG, PNG, JPG/JPEG, GIF and WebP in `figures/`. Move PDFs, original
  notes, metadata files and exports elsewhere. Template assets accept CSS, JS,
  WOFF, WOFF2, TTF and license/legal notices. Review SVG, scripts and embedded
  metadata yourself. File extensions do not guarantee safe content.
- Public inputs are pinned in `efestudy/public-demo.sha256`. Review any change
  for privacy before updating the affected path and SHA-256. Hash text with LF
  endings and font binaries as-is. New demo pages or asset layouts may also
  require a policy change in `src/output.rs`.
- Each build stages a fresh pack and writes `manifest.json` with its audience
  and sorted relative paths and SHA-256 hashes, excluding the manifest itself.
  Rebuilding a verified pack removes obsolete generated files. For legacy,
  modified or mixed output, preserve the old directory and build to a new empty
  one. Validate that same directory. Never add files after validation.

### iPad Safari preview

On a lesson or slide, the floating glass toolbar has three shortcuts. The pencil
opens handwriting, the lined pencil opens markup, and the folded note opens
**Course notes**. Drag the dotted grip to move the toolbar. On the writing sheet,
use the sliders for color and thickness, **…** for paper, finger drawing and
export, and the checkmark to close. The stopwatch starts a 25-minute session.

Open **Course notes** from a lesson, write a note, then save it as a yellow
card. Drag the card's move handle onto the relevant text or figure, or select
**Place on page** before saving. Use **Bullet** for lists and leave blank lines
between sections. Standard text fields support iPad Scribble on compatible
devices. Use the lesson ink canvas for handwritten equations and diagrams.

Device notes stay in the current browser. When opening a pack through
`file://`, a browser may keep separate storage for individual pages.
Use **Course notes library** from a lesson to open the common collection.

After building the demo into `dist`, run this from the repository folder in Windows PowerShell.

```powershell
.\target\release\efestudy.exe serve dist --host 0.0.0.0 --port 8000
```

For your own course, substitute its built folder for `dist`. Keep the server running and connect the iPad to the same trusted local network as the PC. Use `ipconfig` on Windows to find your Wi‑Fi or Ethernet IPv4 address. Enter it in iPad Safari with port `8000`, for example `http://192.168.1.23:8000/`. If Windows Firewall prompts for efestudy, allow it on the trusted private network. Press **Ctrl+C** on the PC to stop serving.

Use **Previous**, **Next**, **Grid**, or **Contents** in a slide deck. Swipe sideways within wide tables and equations. Use the Safari URL for the interactive site. For offline reading in iPad Files, save a PDF from **Print / PDF** on a report or question page. Opening only an HTML file in Files can leave its scripts, figures, fonts, and sibling pages unavailable.

### iPad Safari with Windows off

Keep private Vercel projects disconnected from Git. For each release, verify protection and request approval before manually uploading only the sealed files and reviewed host configuration. Keep the unlock key, local inventory, plaintext output and both repositories off the host.

Build the anonymized demo into a clean output folder and validate it on Windows.

```powershell
.\target\release\efestudy.exe build examples/fluids-101 -o dist
.\target\release\efestudy.exe validate dist
```

With the owner's approval, publish the validated static files to an HTTPS host. The public GitHub Pages workflow is for the anonymized demo. Keep real course sources and their built output outside the public repository and its deployment folder.

For owner-only access, check **Project configuration → General → Visitor access → Project visibility** in the existing Netlify account. If **Private** is available, check protection for production and previews before any private content goes up. Use the anonymized demo to test signed-out requests to lessons, figures, PDFs if included, and `assets/search-index.js` on all enabled deploy URLs. Confirm permission to upload real material. If suitable private hosting is unavailable, use exported PDFs in iCloud Drive for read-only access. [Netlify project visibility](https://docs.netlify.com/manage/security/secure-access-to-sites/project-visibility/)

For acceptance, shut Windows down completely and turn off Tailscale. On another network, sign in from iPad Safari, open a lesson, check formulas and figures, reveal a quiz answer, and use search. Test signed-out access separately. Offline reading and cross-device progress sync have their own acceptance checks.

---

## 2. Writing Reports (`*_Study_Report.md` & Primers)

Reports support standard GitHub-Flavored Markdown (headings, lists, code blocks, math-safe tables) plus STEM directives:

### Math (KaTeX + Offline Safe)
- Inline math: `$q = \frac{1}{2}\rho U^2$`
- Display math:
  ```markdown
  $$U = \sqrt{\frac{2q}{\rho}}$$
  ```
- Pipes inside math inside GFM tables (e.g., `| Metric | $\max |\Delta \theta|$ |`) are automatically preserved and never split the table cell.

### Figures (`:::figure`)
Place images or standalone SVGs in `figures/` and embed them with automatic asset mapping and captions:

```markdown
:::figure figures/diag_pressures.svg | Static wall tap vs. Pitot stagnation nose.
```

### Collapsible Explanations (`:::explain`)
Use collapsible `<details>` boxes for derivations, worked numerical examples, or intuition checks (they auto-expand when printing to PDF):

```markdown
:::explain Why zero-offset drift hurts low-speed readings
At $U = 3\,\text{m/s}$, $q \approx 5.4\,\text{Pa}$, so a $2\,\text{Pa}$ drift biases velocity by nearly $17\%$.
:::
```

### Interactive Widgets (`:::widget`)
Embed built-in interactive browser simulations directly inside reports or slides:

```markdown
:::widget pressure-mach
:::widget karman-shedding
```

### Source Provenance, Topic Tags & Cross-Course Links
Cite verified slide or section locations inline with `:::source`, and explicitly mark missing page provenance instead of inventing numbers:

```markdown
:::source L1 Slides · Slide 3 | L1_Slides.html#slide-3 | Linear calibration & hysteresis
:::source missing | Original lecture PDF page numbers not supplied
```

In `course.json`, `primer` and each entry in `lectures` optionally accept `tags` (indexed in `assets/search-index.js`), `prerequisites`, `sources`, `related` (same-course section links), and `cross_course` (manually confirmed sibling-course connections). In a multi-course bundle built side-by-side (`../<course-slug>/<page>.html#section`), verified sibling links render as clickable relative links that work over both `file://` and static HTTPS. In standalone packs (including the public demo), unbundled companion courses render cleanly as non-link references with zero broken links. Never link to private source PDFs in public packs.

---

## 3. Writing Interactive Slide Decks (`*_Slides.md`)

Separate slides with standalone `---` lines. The first `# Heading` on each slide sets its title and grid-overview label.

Use relative links inside the pack, anchors, or explicit `https:`, `http:`, `mailto:` and `tel:` links. Unsupported destinations display as label text. For offline use, link to sibling pages by filename. Avoid rooted paths, parent traversal and explicit `file:` URLs. Use simple local filenames for lecture IDs and primer output.

Markdown treats inline HTML and SVG as text. Move reviewed diagrams into `figures/` and reference them with `:::figure figures/plot.svg | Caption`. HTML files in that folder stop the build. Review other files, including SVGs, because the builder copies them verbatim.

Prefer Markdown slide decks. To import reviewed HTML decks, run `./target/release/efestudy build my-course -o dist --trust-html-slides`. This authorizes **every** selected HTML deck in that build, including automatically discovered `L*_Slides.html`. The generator copies those files verbatim, including scripts. Keep them inside the course folder. Use a fresh output directory when changing trust levels to avoid carrying over older files.

Supported slide directives:
- `:::kicker Label Text` — small uppercase kicker above the slide title.
- `:::fund Title ... :::` — highlighted core takeaway box.
- `:::trap Title ... :::` — terracotta exam-trap warning box.
- `:::note Title ... :::` — neutral callout box.
- `:::math ... :::` — centered display equation block.
- `:::grid-2 ... ::col:: ... :::` — responsive two-column layout.
- `:::figure figures/my_plot.svg | Caption` — responsive slide figure.
- `:::explain Summary ... :::` — expandable explanation drawer.
- `:::quiz Question text | Model answer text` — interactive reveal flashcard.

**Slide keyboard shortcuts:**
- `←` / `→` or `Space`: previous / next slide
- `G`: toggle slide grid overview
- `Ctrl+K` (or `/`): open global course search
- `Escape`: close grid or search modal

---

## 4. Writing 3-Tier Oral Exam Drills (`*_Exam_Questions.md`)

Organize oral defense questions into three progressive tiers:

```markdown
## Tier 1 — What Is This?

### Q1. Short Topic Title
- **Question:** Clear oral exam prompt?
- **30-Second Spoken Answer:**
  > Concise, speakable 2–3 sentence answer you can deliver out loud.
- **Core Principle & Formula:**
  $$\mathrm{St} = \frac{f D}{U}$$
- **Trap to Avoid:** Common misconception examiners test for.

## Tier 2 — How Did We Achieve This?
...

## Tier 3 — Why Did We Write This?
...
```

### Oral Exam Prep Workflow
1. Open any `L*_Exam_Questions.html` page.
2. Click **Shuffle Oral Drill** to randomize question order.
3. Say your 30-second answer out loud *before* clicking **Show Model Answer**.
4. Mark mastered cards as you go, then switch to **Unmastered Only** on your final pass before exam day.
5. Use **Export Progress** on `index.html` to back up the current course's local checklist and exam mastery. **Reset** clears only those two records after confirmation. Notes, timers, slide practice and other courses are preserved.

Older exam marks did not identify a course. When **Import older marks** appears on an exam page, use it only if the matching question numbers belong to that lesson. It copies marks without changing the original records. Progress is browser-local. If your browser isolates individual `file://` pages, the hub can export or reset only the records it can access.
