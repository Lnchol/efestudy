# How to Use `efestudy`

This guide walks through creating your own course study hub, authoring rich STEM Markdown directives, and using the interactive oral exam drills.

---

## 1. Scaffold a New Course

Use `init` to generate a ready-to-edit course directory:

```bash
py -3 efestudy.py init my-course --title "Thermodynamics 101"
```

This creates:
- `my-course/course.json` — course metadata, exam date, primer, and lecture list.
- `my-course/00_Fundamentals_Primer.md` — optional ground-zero primer.
- `my-course/L1_Study_Report.md`, `L1_Slides.md`, `L1_Exam_Questions.md` — starter lecture files.
- `my-course/figures/` — drop your `.svg`, `.png`, or `.jpg` diagrams here.

Build and validate at any time:

```bash
py -3 efestudy.py build my-course -o my-course/dist
py -3 efestudy.py validate my-course/dist
```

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

---

## 3. Writing Interactive Slide Decks (`*_Slides.md`)

Separate slides with standalone `---` lines. The first `# Heading` on each slide sets its title and grid-overview label.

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
5. Use **Export Progress** on `index.html` to back up your local checklist and mastery state.
