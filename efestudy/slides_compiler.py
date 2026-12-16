"""Slide-deck Markdown compiler for efestudy interactive HTML5 decks.

Pure Python 3.10+ standard library — zero external dependencies.
"""

from __future__ import annotations

import hashlib
import html
import re
from typing import Dict, List, Tuple

from efestudy.markdown_engine import (
    MarkdownRenderer,
    render_figure_directive,
    render_inline,
    render_source_directive,
    split_outside_math,
    strip_markdown_plain,
)

STUDY_HEAD_ASSETS = """  <link rel="stylesheet" href="assets/fonts/fonts.css">
  <link rel="stylesheet" href="assets/theme.css">
  <link rel="stylesheet" href="assets/focus-timer.css">
  <script defer src="assets/focus-timer.js"></script>
  <script>
    if (location.protocol === 'https:' || location.protocol === 'http:') {
      var tabMotion = document.createElement('style');
      tabMotion.textContent = '@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }';
      document.head.appendChild(tabMotion);
    }
  </script>"""

MATH_HEAD_ASSETS = """  <link rel="stylesheet" href="assets/katex/katex.min.css">
  <script defer src="assets/katex/katex.min.js"></script>
  <script defer src="assets/katex/contrib/auto-render.min.js"></script>"""


def math_head_assets(content: str) -> str:
    return MATH_HEAD_ASSETS if any(marker in content for marker in ("$", r"\[", r"\(")) else ""

DECK_HEAD_ASSETS = """  <link rel="stylesheet" href="assets/deck.css">
  <script defer src="assets/deck.js"></script>
  <link rel="stylesheet" href="assets/annotations.css">
  <script defer src="assets/annotations.js"></script>"""

BRAND_LOGO_SVG = (
    '<svg class="brand-mark" viewBox="0 0 28 28" width="26" height="26" aria-hidden="true" focusable="false">'
    '<rect class="brand-tile" x="1.5" y="1.5" width="25" height="25" rx="7"></rect>'
    '<path class="brand-page" d="M5.5 8.5C8.6 7.5 11.6 7.9 14 9.7C16.4 7.9 19.4 7.5 22.5 8.5V19.6C19.5 18.6 16.5 19.0 14 20.7C11.5 19.0 8.5 18.6 5.5 19.6Z"></path>'
    '<line class="brand-spine" x1="14" y1="9.7" x2="14" y2="20.7"></line>'
    '<path class="brand-curve" d="M8.5 16.6C10.5 16.6 11.4 11.6 14 11.6C16.6 11.6 17.4 15.2 19.5 11.4"></path>'
    '<circle class="brand-node" cx="19.7" cy="11.1" r="2.1"></circle>'
    '</svg>'
)

BRAND_LOCKUP_HTML = (
    BRAND_LOGO_SVG
    + '<span class="brand-wordmark">efe<span class="brand-wordmark-study">study</span></span>'
)

MENU_TOGGLE_BTN_HTML = (
    '<button type="button" id="main-menu-btn" class="menu-toggle-btn" aria-expanded="false" '
    'aria-controls="main-menu-drawer" aria-label="Open main menu">'
    '<svg class="menu-toggle-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">'
    '<path d="M2.5 4h11M2.5 8h11M2.5 12h7.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"></path>'
    '</svg><span>Menu</span></button>'
)

def _slugify_id(value: str, fallback: str = "course") -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or fallback

def _content_hash(text: str) -> str:
    normalized = re.sub(r"\s+", " ", text).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]

SEARCH_MODAL_HTML = """  <div id="search-modal" class="search-modal" role="dialog" aria-modal="true" aria-label="Search course" hidden>
    <div class="search-dialog">
      <div class="search-header">
        <input type="search" id="search-input" placeholder="Search reports, slides, and exam Q&amp;A…" autocomplete="off" aria-label="Search course">
        <button type="button" id="search-close-btn" aria-label="Close search">&times;</button>
      </div>
      <div id="search-results" class="search-results" role="listbox"></div>
    </div>
  </div>"""


def _split_slides(md_text: str) -> List[List[str]]:
    """Split slide Markdown on standalone '---' lines outside fenced code & SVG blocks."""
    slides: List[List[str]] = []
    current: List[str] = []
    in_code = False
    in_svg = False

    for line in md_text.splitlines():
        st = line.strip()
        if st.startswith("```"):
            in_code = not in_code
            current.append(line)
            continue
        if not in_code:
            if "<svg" in st and "</svg>" not in st:
                in_svg = True
            if in_svg:
                current.append(line)
                if "</svg>" in st:
                    in_svg = False
                continue
            if st == "---":
                if any(l.strip() for l in current):
                    slides.append(current)
                current = []
                continue
        current.append(line)

    if any(l.strip() for l in current):
        slides.append(current)
    return slides


def _collect_directive_block(lines: List[str], start: int) -> Tuple[List[str], int]:
    """Collect lines inside a `:::...` container until its matching `:::`."""
    inner: List[str] = []
    depth = 1
    i = start
    n = len(lines)
    while i < n:
        st = lines[i].strip()
        if st == ":::":
            depth -= 1
            if depth == 0:
                return inner, i + 1
            inner.append(lines[i])
        elif st.startswith(":::") and not re.match(r"^:::(?:figure(?:\[(?:source|illustrative)\])?|widget|kicker|quiz|source)\b", st, re.IGNORECASE):
            depth += 1
            inner.append(lines[i])
        else:
            inner.append(lines[i])
        i += 1
    return inner, i


def _render_slide_blocks(lines: List[str], is_top_level: bool = True) -> Tuple[str, str]:
    """Render slide directives + Markdown blocks. Returns (html, slide_title)."""
    out: List[str] = []
    slide_title = ""
    md_buffer: List[str] = []

    def flush_md() -> None:
        if not md_buffer:
            return
        chunk = "\n".join(md_buffer)
        md_buffer.clear()
        if chunk.strip():
            renderer = MarkdownRenderer(collect_toc=False)
            out.append(renderer.render(chunk))

    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        st = line.strip()

        # First `# Heading` in a slide sets data-title and renders <h2>
        if is_top_level and not slide_title and re.match(r"^#\s+(.+)$", st):
            flush_md()
            raw_heading = re.sub(r"^#\s+", "", st).strip()
            slide_title = strip_markdown_plain(raw_heading)
            out.append(f"<h2>{render_inline(raw_heading)}</h2>")
            i += 1
            continue

        # :::kicker <text>
        km = re.match(r"^:::kicker\s+(.+)$", st)
        if km:
            flush_md()
            out.append(f'<span class="kicker">{render_inline(km.group(1).strip())}</span>')
            i += 1
            continue

        # :::figure[source|illustrative] figures/x.svg | Caption
        fm = re.match(r"^:::figure(?:\[(source|illustrative)\])?\s+(.+)$", st, re.IGNORECASE)
        if fm:
            flush_md()
            out.append(render_figure_directive(fm.group(2), fig_class="slide-fig", fig_kind=fm.group(1)))
            i += 1
            continue

        # :::source <label> | <href> [| <note>] or :::source missing | <note>
        sm = re.match(r"^:::source\s+(.+)$", st)
        if sm:
            flush_md()
            out.append(render_source_directive(sm.group(1)))
            i += 1
            continue

        # :::widget <name>
        wm = re.match(r"^:::widget\s+([^\s]+)\s*$", st)
        if wm:
            flush_md()
            wname = html.escape(wm.group(1).strip(), quote=True)
            out.append(f'<div class="sim-panel" data-widget="{wname}"></div>')
            i += 1
            continue

        # :::quiz Question | Answer
        qm = re.match(r"^:::quiz\s+(.+)$", st)
        if qm:
            flush_md()
            parts = split_outside_math(qm.group(1), maxsplit=1)
            q_text = parts[0] if parts else ""
            a_text = parts[1] if len(parts) > 1 else ""
            out.append(
                '<div class="quiz-card">'
                f'<div class="quiz-q">{render_inline(q_text)}</div>'
                '<button type="button" class="reveal-btn" aria-expanded="false">Show Model Answer</button>'
                f'<div class="quiz-answer">{render_inline(a_text)}</div>'
                "</div>"
            )
            i += 1
            continue

        # :::fund ... :::, :::trap ... :::, :::note ... :::
        box_m = re.match(r"^:::(fund|trap|note)(?:\s+(.*))?$", st)
        if box_m:
            flush_md()
            kind = box_m.group(1)
            box_title = (box_m.group(2) or "").strip()
            inner_lines, i = _collect_directive_block(lines, i + 1)
            inner_html, _ = _render_slide_blocks(inner_lines, is_top_level=False)
            title_html = f'<span class="box-title">{render_inline(box_title)}</span>\n' if box_title else ""
            out.append(f'<div class="box-{kind}">\n{title_html}{inner_html}\n</div>')
            continue

        # :::math ... :::
        if st == ":::math" or st.startswith(":::math "):
            flush_md()
            inline_tail = st[7:].strip()
            if inline_tail:
                tex = inline_tail
                i += 1
            else:
                inner_lines, i = _collect_directive_block(lines, i + 1)
                tex = "\n".join(inner_lines).strip()
            if tex.startswith("$$") and tex.endswith("$$") and len(tex) >= 4:
                tex = tex[2:-2].strip()
            out.append(f'<div class="eq-block">$${html.escape(tex, quote=False)}$$</div>')
            continue

        # :::explain Summary ... :::
        exp_m = re.match(r"^:::explain(?:\s+(.*))?$", st)
        if exp_m:
            flush_md()
            summary = (exp_m.group(1) or "Details").strip()
            inner_lines, i = _collect_directive_block(lines, i + 1)
            inner_html, _ = _render_slide_blocks(inner_lines, is_top_level=False)
            out.append(
                f'<details class="explain"><summary>{render_inline(summary)}</summary>'
                f'<div class="explain-body">\n{inner_html}\n</div></details>'
            )
            continue

        # :::grid-2 ... ::col:: ... :::
        if st == ":::grid-2":
            flush_md()
            inner_lines, i = _collect_directive_block(lines, i + 1)
            cols: List[List[str]] = [[]]
            for il in inner_lines:
                if il.strip() == "::col::":
                    cols.append([])
                else:
                    cols[-1].append(il)
            col_htmls: List[str] = []
            for col in cols:
                c_html, _ = _render_slide_blocks(col, is_top_level=False)
                col_htmls.append(f'<div class="grid-col">\n{c_html}\n</div>')
            out.append('<div class="grid-2">\n' + "\n".join(col_htmls) + "\n</div>")
            continue

        md_buffer.append(line)
        i += 1

    flush_md()
    return "\n".join(out), slide_title


def compile_slides_markdown(
    md_text: str,
    lecture_meta: Dict,
    course_meta: Dict,
    menu_html: str = "",
) -> Tuple[str, List[Dict]]:
    """Compile slide Markdown into a complete HTML5 slide deck and search records."""
    lec_id = str(lecture_meta.get("id", "L1"))
    lec_title = str(lecture_meta.get("short_title") or lecture_meta.get("title") or lec_id)
    course_title = str(course_meta.get("title") or "Study Pack")
    course_code = str(course_meta.get("code") or "").strip()
    page_title = f"{lec_title} — Slides"
    if course_code:
        page_title = f"{page_title} · {course_code}"
    elif course_title:
        page_title = f"{page_title} · {course_title}"

    raw_slides = _split_slides(md_text)
    if not raw_slides:
        raw_slides = [["# " + lec_title]]

    total = len(raw_slides)
    section_chunks: List[str] = []
    slide_records: List[Dict] = []

    for idx, slide_lines in enumerate(raw_slides, start=1):
        body_html, slide_title = _render_slide_blocks(slide_lines, is_top_level=True)
        if not slide_title:
            # Fallback to first ## heading or generic slide number
            for sl in slide_lines:
                hm = re.match(r"^##\s+(.+)$", sl.strip())
                if hm:
                    slide_title = strip_markdown_plain(hm.group(1))
                    break
        if not slide_title:
            slide_title = f"Slide {idx}"

        active_cls = " active" if idx == 1 else ""
        section_chunks.append(
            f'    <section class="slide{active_cls}" data-title="{html.escape(slide_title, quote=True)}">\n'
            f"{body_html}\n"
            f"    </section>"
        )

        # Keep reveal-only feedback out of search results.
        search_html = re.sub(r'<div class="quiz-answer">.*?</div>', "", body_html, flags=re.DOTALL)
        plain_body = strip_markdown_plain(re.sub(r"<[^>]+>", " ", search_html))
        snippet = (plain_body[:180] + "…") if len(plain_body) > 180 else plain_body
        slide_records.append(
            {
                "type": "slide",
                "lecture_id": lec_id,
                "slide_index": idx,
                "title": f"{lec_id} Slide {idx}: {slide_title}",
                "url": f"{lec_id}_Slides.html#{idx}",
                "snippet": snippet,
                "text": plain_body,
            }
        )

    report_href = f"{lec_id}_Study_Report.html"
    slides_html = "\n".join(section_chunks)
    math_head = math_head_assets(lec_title + slides_html)
    course_seed = course_title or course_code or "course"
    lesson_id = f"{_slugify_id(course_seed)}:{lec_id}:slides"
    slide_digest = _content_hash(md_text)

    full_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{html.escape(page_title)}</title>
{STUDY_HEAD_ASSETS}
{math_head}
{DECK_HEAD_ASSETS}
</head>
<body class="deck-page">
  <header class="topbar">
    <div class="topbar-left">
      {MENU_TOGGLE_BTN_HTML}
      <a href="index.html" class="brand-link" aria-label="efestudy course hub">{BRAND_LOGO_SVG}</a>
      <a href="index.html" class="back-link">&larr; efestudy</a>
      <a href="{html.escape(report_href, quote=True)}" class="back-link">Report</a>
      <span class="deck-title">{html.escape(lec_title)}</span>
    </div>
    <div class="topbar-right">
      <button type="button" id="search-open-btn" aria-label="Search course">Search</button>
      <button type="button" id="theme-toggle" aria-pressed="false">Dark Mode</button>
      <span id="slide-counter" aria-live="polite">1 / {total}</span>
      <button type="button" id="grid-btn" aria-expanded="false" aria-controls="slide-grid-overlay">Grid</button>
      <button type="button" id="toc-btn" aria-expanded="false" aria-controls="toc-drawer">Contents</button>
    </div>
    <div class="progress-track"><div id="progress-fill"></div></div>
  </header>
{menu_html}
  <aside id="toc-drawer" class="toc-drawer" aria-label="Slide contents" hidden></aside>
{SEARCH_MODAL_HTML}

  <main class="deck" data-page-kind="slides" data-lesson-id="{html.escape(lesson_id, quote=True)}" data-content-hash="{slide_digest}">
{slides_html}
  </main>

  <footer class="controls">
    <button type="button" id="prev-btn">&larr; Previous</button>
    <span class="key-hint">&larr; / &rarr; &middot; M menu &middot; T contents &middot; G grid &middot; Ctrl+K search</span>
    <button type="button" id="next-btn">Next &rarr;</button>
  </footer>
</body>
</html>
"""
    return full_html, slide_records
