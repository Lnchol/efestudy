---
name: efestudy
description: Turn STEM lecture PDFs, notes, and lab reports into an offline-first efestudy static HTML5 study hub with editorial reports, interactive slide decks, custom SVG diagrams, and 3-tier What/How/Why oral exam drills.
---

# efestudy Course Authoring Skill

Use this skill when a user wants to convert course lectures, lab handouts, or Markdown notes into an interactive `efestudy` static HTML5 study pack.

## Workflow

### 1. Inspect or Scaffold the Course Directory
Build the CLI with `cargo build --release` from the generator root. For a new course, run
```bash
./target/release/efestudy init <course_dir> --title "<Course Title>"
```
Verify `course.json` defines:
- `title`, `code`, `subtitle`, and optional `exam_date` (`YYYY-MM-DDTHH:MM:SS`).
- `primer` (optional ground-zero `00_Fundamentals_Primer.md` explaining prerequisites from scratch).
- `lectures` array with `id` (`L1`, `L2`, ...), `title`, `short_title`, `summary`, `thumbnail`, `report`, `slides`, and `qa` when oral drills are needed.

### Regular Course path

For a weekly lesson, use the existing report page and link to a short practice deck. Follow the [Pomodoro workflow](../../HOW-TO-USE.md#regular-course-workflow) and the anonymized [L3 example](../../examples/fluids-101/L3_Study_Report.md). Use one 25-minute block for the concepts, a sourced figure and the critical parts, then a 5-minute break and one 25-minute block for practice and no-notes recall. Distinguish your exam-style questions from any cited official assessment information. Omit the `qa` key and its default source file if there are no oral drills. For lab reports and oral exam preparation, use the sections below.

### 2. Author High-Clarity Visual Study Reports (`L#_Study_Report.md`)
- Open with `# L# — Title`, concise metadata lines, and a `---` divider.
- Use clean LaTeX (`$...$` inline, `$$...$$` display) and keep all `$` and `$$` delimiters balanced.
- Create crisp standalone textbook SVG diagrams in `figures/*.svg` (`viewBox="0 0 960 420"`, light `#FAF9F5` paper background, high-contrast navy/teal/terracotta accents) and embed them with:
  ```markdown
  :::figure figures/diag_topic.svg | Descriptive figure caption.
  ```
- Add `:::explain <Title> ... :::` callouts for worked numerical examples and physical intuition.
- Add `:::widget <widget-name>` where an interactive simulation strengthens intuition.
- End every report with a short **What / How / Why** oral defense summary.

### 3. Author Interactive Slide Decks (`L#_Slides.md`)
- Separate slides with standalone `---` lines (6–10 focused slides per lecture).
- Start each slide with `:::kicker ...` and `# Slide Title`.
- Mix `:::fund`, `:::trap`, `:::math`, `:::grid-2`/`::col::`, `:::figure`, `:::explain`, and `:::quiz Question | Answer` flashcards so every slide is active rather than a wall of text.

### 4. Author 3-Tier Oral Exam Drills (`L#_Exam_Questions.md`)
Structure every Q&A file into three tiers (at least 3 questions per tier = 9+ questions per lecture):
- `## Tier 1 — What Is This?` (definitions, physical meaning, core regimes)
- `## Tier 2 — How Did We Achieve This?` (experimental setup, calibration, data processing)
- `## Tier 3 — Why Did We Write This?` (error propagation, design trade-offs, failure modes)

Use this exact card format so `src/qa_parser.rs` parses every field cleanly:
```markdown
### Q1. Concise Topic Title
- **Question:** Direct oral exam question?
- **30-Second Spoken Answer:**
  > Crisp 2–3 sentence answer that sounds natural when spoken aloud.
- **Core Principle & Formula:**
  $$...$$
- **Trap to Avoid:** Specific misconception or exam pitfall.
```

### 5. Build and Validate
Always run both commands and confirm `0 errors`:
```bash
./target/release/efestudy build <course_dir> -o <course_dir>/dist
./target/release/efestudy validate <course_dir>/dist
```
Fix any broken local references, unbalanced `<svg>`/`<section>` tags, or odd `$`/`$$` counts reported by `validate` before finishing.
