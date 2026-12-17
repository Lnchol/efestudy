"""Course builder and project scaffolder for efestudy.

Pure Python 3.10+ standard library — zero external dependencies.
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import shutil
from html.parser import HTMLParser
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from efestudy.markdown_engine import (
    _is_inline_quiz_line,
    _split_quiz_lines,
    extract_document_header,
    map_figure_src,
    render_inline,
    render_markdown,
    split_outside_math,
    strip_markdown_plain,
)
from efestudy import output
from efestudy.qa_parser import render_qa_markdown
from efestudy.search_indexer import write_search_index
from efestudy.slides_compiler import (
    BRAND_LOCKUP_HTML,
    BRAND_LOGO_SVG,
    MENU_TOGGLE_BTN_HTML,
    SEARCH_MODAL_HTML,
    STUDY_HEAD_ASSETS,
    compile_slides_markdown,
    math_head_assets,
)
from efestudy.urls import parse_link, parse_sibling_course_link

REPORT_HEAD_ASSETS = STUDY_HEAD_ASSETS + """
  <link rel="stylesheet" href="assets/report.css">
  <script defer src="assets/report.js"></script>"""

ANNOTATION_HEAD_ASSETS = """  <link rel="stylesheet" href="assets/annotations.css">
  <script defer src="assets/annotations.js"></script>"""


def _slugify_id(value: str, fallback: str = "course") -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or fallback


def _content_hash(text: str) -> str:
    normalized = re.sub(r"\s+", " ", text).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]


class _SlideHtmlIndexer(HTMLParser):
    """Extract slide titles and text from passthrough HTML slide decks for search."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.slides: List[Tuple[str, List[str]]] = []
        self._in_slide = False
        self._slide_depth = 0
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        d = dict(attrs)
        if tag in ("script", "style"):
            self._skip_depth += 1
            return
        if tag == "section" and "slide" in (d.get("class") or "").split():
            self._in_slide = True
            self._slide_depth = 1
            title = d.get("data-title") or f"Slide {len(self.slides) + 1}"
            self.slides.append((title, []))
        elif self._in_slide and tag == "section":
            self._slide_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style") and self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if self._in_slide and tag == "section":
            self._slide_depth -= 1
            if self._slide_depth <= 0:
                self._in_slide = False

    def handle_data(self, data: str) -> None:
        if self._in_slide and self._skip_depth == 0 and self.slides:
            stripped = data.strip()
            if stripped:
                self.slides[-1][1].append(stripped)


class _AnchorExtractor(HTMLParser):
    """Extract element ids and slide anchors from a sibling HTML file."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.anchors: set[str] = set()
        self._slides = 0

    def _inspect(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        d = dict(attrs)
        if d.get("id"):
            self.anchors.add(d["id"])
        if tag == "section" and "slide" in (d.get("class") or "").split():
            self._slides += 1
            self.anchors.update((str(self._slides), f"slide-{self._slides}"))

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._inspect(tag.lower(), attrs)

    def handle_startendtag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._inspect(tag.lower(), attrs)


def _normalize_tags(raw: object) -> List[str]:
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    tags: List[str] = []
    for item in raw:
        text = str(item).strip()
        key = text.casefold()
        if text and key not in seen:
            seen.add(key)
            tags.append(text)
    return tags


def _safe_study_href(href: str) -> Optional[str]:
    """Allow safe local/web study links while blocking private PDFs and unsafe URLs."""
    cleaned = href.strip()
    if not cleaned:
        return None
    parts = parse_link(cleaned)
    if parts is None or parts.path.lower().endswith(".pdf"):
        return None
    return cleaned


def _render_study_context(item_meta: Optional[Dict]) -> str:
    """Render compact topic tags, prerequisites, and source provenance in the report header."""
    if not isinstance(item_meta, dict):
        return ""
    tags = _normalize_tags(item_meta.get("tags"))
    raw_prereqs = item_meta.get("prerequisites")
    prereqs = raw_prereqs if isinstance(raw_prereqs, list) else []
    raw_sources = item_meta.get("sources")
    sources = raw_sources if isinstance(raw_sources, list) else []

    if not tags and not prereqs and not sources:
        return ""

    blocks: List[str] = []
    if tags:
        tag_items = "".join(f'<li class="topic-tag">{html.escape(t)}</li>' for t in tags)
        blocks.append(f'          <ul class="topic-tags" aria-label="Topic tags">{tag_items}</ul>')

    rows: List[str] = []
    if prereqs:
        p_items: List[str] = []
        for entry in prereqs:
            if isinstance(entry, str):
                text = entry.strip()
                if text:
                    p_items.append(f'<li><span>{render_inline(text)}</span></li>')
            elif isinstance(entry, dict):
                label = str(entry.get("label") or "").strip()
                if not label:
                    continue
                href = _safe_study_href(str(entry.get("href") or ""))
                note = str(entry.get("note") or "").strip()
                note_html = f' <span class="context-note">&mdash; {render_inline(note)}</span>' if note else ""
                if href:
                    p_items.append(f'<li><a href="{html.escape(href, quote=True)}">{render_inline(label)}</a>{note_html}</li>')
                else:
                    p_items.append(f'<li><span>{render_inline(label)}</span>{note_html}</li>')
        if p_items:
            rows.append(
                '            <div class="context-row">\n'
                '              <dt>Prerequisites</dt>\n'
                f'              <dd><ul class="context-items">{"".join(p_items)}</ul></dd>\n'
                '            </div>'
            )

    if sources:
        s_items: List[str] = []
        for entry in sources:
            if isinstance(entry, str):
                text = entry.strip()
                if text:
                    s_items.append(
                        '<li><span class="provenance-chip">Source</span> '
                        f'<span>{render_inline(text)}</span></li>'
                    )
            elif isinstance(entry, dict):
                label = str(entry.get("label") or "").strip()
                status = str(entry.get("status") or "").strip().lower()
                href = _safe_study_href(str(entry.get("href") or ""))
                note = str(entry.get("note") or "").strip()
                if not label and not note:
                    continue
                note_html = f' <span class="context-note">&mdash; {render_inline(note)}</span>' if note else ""
                if status in ("missing", "none", "not-supplied", "not supplied", "unavailable", "unverified") or (
                    not href and status != "verified"
                ):
                    text_part = f'<span>{render_inline(label)}</span>' if label else ""
                    s_items.append(
                        '<li class="provenance-is-missing">'
                        '<span class="provenance-chip provenance-missing">Not supplied</span> '
                        f"{text_part}{note_html}</li>"
                    )
                elif href:
                    s_items.append(
                        '<li><span class="provenance-chip provenance-verified">Verified</span> '
                        f'<a href="{html.escape(href, quote=True)}">{render_inline(label or href)}</a>'
                        f"{note_html}</li>"
                    )
                else:
                    s_items.append(
                        '<li><span class="provenance-chip provenance-verified">Verified</span> '
                        f'<span>{render_inline(label)}</span>{note_html}</li>'
                    )
        if s_items:
            rows.append(
                '            <div class="context-row">\n'
                '              <dt>Sources</dt>\n'
                f'              <dd><ul class="context-items">{"".join(s_items)}</ul></dd>\n'
                '            </div>'
            )

    if rows:
        blocks.append(
            '          <dl class="context-list">\n'
            + "\n".join(rows)
            + "\n          </dl>"
        )

    if not blocks:
        return ""
    return (
        '        <div class="study-context" aria-label="Study context">\n'
        + "\n".join(blocks)
        + "\n        </div>"
    )


def _resolve_cross_course_entries(
    raw_entries: object,
    bundle_root: Optional[Path],
    audience: str,
    anchor_cache: Dict[Path, set[str]],
) -> List[Dict]:
    if not isinstance(raw_entries, list):
        return []
    resolved: List[Dict] = []
    for entry in raw_entries:
        if not isinstance(entry, dict):
            continue
        course = str(entry.get("course") or "").strip()
        title = str(entry.get("title") or "").strip()
        relation = str(entry.get("relation") or "").strip()
        if not course and not title:
            continue

        raw_href = str(entry.get("href") or "").strip()
        if not raw_href:
            slug_raw = str(entry.get("course_slug") or "").strip()
            target_raw = str(entry.get("target") or entry.get("page") or "").strip()
            if slug_raw and target_raw:
                raw_href = f"../{slug_raw}/{target_raw}"

        parsed = parse_sibling_course_link(raw_href) if raw_href else None
        live_href: Optional[str] = None
        if parsed is not None and audience == output.PRIVATE and bundle_root is not None:
            slug, page, frag = parsed
            try:
                sibling_dir = output.checked_path(bundle_root / slug)
                target_file = output.checked_path(sibling_dir / page)
                if target_file.is_relative_to(sibling_dir) and target_file.is_file():
                    frag_ok = True
                    if frag:
                        if target_file not in anchor_cache:
                            ext = _AnchorExtractor()
                            ext.feed(target_file.read_text(encoding="utf-8"))
                            ext.close()
                            anchor_cache[target_file] = ext.anchors
                        frag_ok = frag in anchor_cache[target_file]
                    if frag_ok:
                        live_href = f"../{slug}/{page}" + (f"#{frag}" if frag else "")
            except (OSError, ValueError):
                live_href = None

        resolved.append(
            {
                "course": course or "Companion course",
                "title": title or course,
                "relation": relation,
                "href": live_href,
            }
        )
    return resolved


def _render_cross_course_cards(resolved: List[Dict]) -> str:
    cards: List[str] = []
    for item in resolved:
        course_html = f'<span class="xref-course">{html.escape(item["course"])}</span>'
        title_html = f'<span class="xref-title">{render_inline(item["title"])}</span>'
        rel_html = (
            f'<span class="xref-relation">{render_inline(item["relation"])}</span>'
            if item["relation"] else ""
        )
        if item["href"]:
            cards.append(
                f'          <a class="xref-card xref-live" href="{html.escape(item["href"], quote=True)}">'
                f"{course_html}{title_html}{rel_html}"
                '<span class="xref-status">Open companion course &rarr;</span>'
                "</a>"
            )
        else:
            cards.append(
                '          <div class="xref-card xref-standalone">'
                f"{course_html}{title_html}{rel_html}"
                '<span class="xref-status">Companion course &middot; Not bundled in this standalone pack</span>'
                "</div>"
            )
    return "\n".join(cards)


def _render_related_nav(
    item_meta: Optional[Dict],
    bundle_root: Optional[Path],
    audience: str,
    anchor_cache: Dict[Path, set[str]],
) -> str:
    """Render related within-course links and cross-course connections without duplicating topbar/TOC."""
    if not isinstance(item_meta, dict):
        return ""
    raw_related = item_meta.get("related")
    related_list = raw_related if isinstance(raw_related, list) else []
    cross_resolved = _resolve_cross_course_entries(
        item_meta.get("cross_course"), bundle_root, audience, anchor_cache
    )

    sections: List[str] = []
    if related_list:
        rel_items: List[str] = []
        for entry in related_list:
            if not isinstance(entry, dict):
                continue
            label = str(entry.get("label") or "").strip()
            if not label:
                continue
            href = _safe_study_href(str(entry.get("href") or ""))
            note = str(entry.get("note") or "").strip()
            note_html = f'<span class="related-note">{render_inline(note)}</span>' if note else ""
            if href:
                rel_items.append(
                    f'          <li><a class="related-link" href="{html.escape(href, quote=True)}">'
                    f'<span class="related-label">{render_inline(label)}</span>{note_html}</a></li>'
                )
            else:
                rel_items.append(
                    '          <li><div class="related-link related-inert">'
                    f'<span class="related-label">{render_inline(label)}</span>{note_html}</div></li>'
                )
        if rel_items:
            sections.append(
                '        <div class="related-group">\n'
                '          <div class="related-heading">Related in This Course</div>\n'
                '          <ul class="related-list">\n'
                + "\n".join(rel_items)
                + "\n          </ul>\n"
                "        </div>"
            )

    if cross_resolved:
        sections.append(
            '        <div class="related-group">\n'
            '          <div class="related-heading">Cross-Course Connections</div>\n'
            '          <div class="xref-grid">\n'
            + _render_cross_course_cards(cross_resolved)
            + "\n          </div>\n"
            "        </div>"
        )

    if not sections:
        return ""
    return (
        '      <nav class="related-nav" aria-label="Related topics and cross-course links">\n'
        + "\n".join(sections)
        + "\n      </nav>"
    )


def _render_main_menu_drawer(nav_menu: Dict, current_page: str) -> str:
    course_title = str(nav_menu.get("course_title") or "Course Study Hub")
    course_code = str(nav_menu.get("course_code") or "").strip()
    code_html = (
        f'\n          <span class="main-menu-code">{html.escape(course_code)}</span>'
        if course_code else ""
    )
    hub_current = ' is-current" aria-current="page' if current_page == "index.html" else ""

    primer = nav_menu.get("primer")
    primer_html = ""
    if primer:
        p_cur = ' is-current" aria-current="page' if current_page == primer["output"] else ""
        primer_html = (
            '      <section class="main-menu-section" aria-label="Fundamentals primer">\n'
            '        <h2 class="main-menu-section-title">Start Here</h2>\n'
            f'        <a href="{html.escape(primer["output"], quote=True)}" class="main-menu-primer-link{p_cur}">'
            f'<span class="main-menu-badge main-menu-badge--teal">00</span>'
            f'<span>{html.escape(primer["title"])}</span></a>\n'
            '      </section>\n'
        )

    lec_items: List[str] = []
    for idx, lec in enumerate(nav_menu.get("lectures") or []):
        modes: List[str] = []
        for href, label, cls in (
            (lec.get("report_out", ""), "Report", ""),
            (lec.get("slides_out", ""), "Slides", " main-menu-mode--slides"),
            (lec.get("qa_out", ""), "Exam Q&amp;A", " main-menu-mode--qa"),
        ):
            if href:
                cur = ' is-current" aria-current="page' if current_page == href else ""
                modes.append(
                    f'<a href="{html.escape(href, quote=True)}" class="main-menu-mode{cls}{cur}">{label}</a>'
                )
        lec_items.append(
            f'          <li class="main-menu-lecture" data-accent-idx="{idx % 4}">\n'
            '            <div class="main-menu-lecture-head">\n'
            f'              <span class="main-menu-badge">{html.escape(lec["id"])}</span>\n'
            f'              <span class="main-menu-lecture-title">{html.escape(lec["title"])}</span>\n'
            '            </div>\n'
            f'            <div class="main-menu-modes">{"".join(modes)}</div>\n'
            '          </li>'
        )

    lectures_html = ""
    if lec_items:
        lectures_html = (
            '      <section class="main-menu-section" aria-label="Course lectures">\n'
            '        <h2 class="main-menu-section-title">Lectures</h2>\n'
            '        <ul class="main-menu-lectures">\n'
            + "\n".join(lec_items)
            + '\n        </ul>\n'
            '      </section>\n'
        )

    return f"""  <div id="main-menu-backdrop" class="main-menu-backdrop" hidden></div>
  <aside id="main-menu-drawer" class="main-menu-drawer" role="dialog" aria-modal="true" aria-label="Course main menu" hidden>
    <div class="main-menu-header">
      <div class="main-menu-brand">
        <a class="brand-link" href="index.html" aria-label="efestudy course hub">{BRAND_LOCKUP_HTML}</a>
        <div class="main-menu-course">{html.escape(course_title)}</div>{code_html}
      </div>
      <button type="button" id="main-menu-close-btn" class="main-menu-close" aria-label="Close main menu">Close</button>
    </div>
    <nav class="main-menu-body" aria-label="Course navigation">
      <div class="main-menu-quick">
        <a href="index.html" class="main-menu-quick-link{hub_current}">Course Hub</a>
        <a href="index.html#study-progress" class="main-menu-quick-link">Progress</a>
        <button type="button" id="main-menu-search-btn" class="main-menu-quick-link main-menu-search-trigger">Search</button>
      </div>
{primer_html}{lectures_html}    </nav>
  </aside>"""


def _build_topbar(
    doc_kind: str,
    short_title: str,
    lec_id: Optional[str],
    available_tabs: Dict[str, str],
) -> str:
    tabs: List[str] = []
    if lec_id is None:
        tabs.append('<a href="00_Fundamentals_Primer.html" class="mode-tab active" aria-current="page">Primer</a>')
        tabs.append('<a href="index.html" class="mode-tab">efestudy</a>')
        if "first_lecture" in available_tabs:
            tabs.append(f'<a href="{html.escape(available_tabs["first_lecture"], quote=True)}" class="mode-tab">Lecture 1 &rarr;</a>')
    else:
        for key, label in (("report", "Report"), ("slides", "Slides"), ("qa", "Exam Q&amp;A")):
            href = available_tabs.get(key)
            if not href:
                continue
            active = ' class="mode-tab active" aria-current="page"' if doc_kind == key else ' class="mode-tab"'
            tabs.append(f'<a href="{html.escape(href, quote=True)}"{active}>{label}</a>')

    tabs_html = "".join(tabs)
    return f"""  <header class="report-topbar">
    <div class="topbar-left">
      {MENU_TOGGLE_BTN_HTML}
      <a href="index.html" class="brand-link" aria-label="efestudy course hub">{BRAND_LOGO_SVG}</a>
      <a href="index.html" class="back-link">&larr; efestudy</a>
      <span class="topbar-title">{html.escape(short_title)}</span>
    </div>
    <div class="topbar-right">
      <nav class="mode-tabs" aria-label="View mode">
        {tabs_html}
      </nav>
      <button type="button" id="search-open-btn" aria-label="Search course">Search</button>
      <button type="button" id="toc-mobile-btn" aria-expanded="false" aria-controls="report-toc">Contents</button>
      <button type="button" id="theme-toggle" aria-pressed="false">Dark Mode</button>
      <button type="button" id="print-btn">Print / PDF</button>
    </div>
  </header>"""


def _build_toc_html(toc_items: List[Tuple[int, str, str]]) -> str:
    lis = []
    for level, slug, plain_title in toc_items:
        cls = ' class="toc-sub"' if level == 3 else ""
        lis.append(f'        <li><a href="#{html.escape(slug, quote=True)}"{cls}>{html.escape(plain_title)}</a></li>')
    return (
        '    <aside id="report-toc" class="report-toc" aria-label="Table of contents">\n'
        '      <div class="toc-heading">Contents</div>\n'
        '      <ul>\n'
        + "\n".join(lis)
        + "\n      </ul>\n"
        "    </aside>"
    )


def _format_page_title(short_title: str, course_meta: Dict) -> str:
    code = str(course_meta.get("code") or "").strip()
    title = str(course_meta.get("title") or "").strip()
    suffix = code or title
    return f"{short_title} — {suffix}" if suffix else short_title


def _prepare_markdown_for_search(md_chunk: str) -> str:
    """Strip source directives and hidden :::quiz model answers before search indexing."""
    lines = md_chunk.splitlines()
    out: List[str] = []
    i = 0
    n = len(lines)
    while i < n:
        stripped = lines[i].strip()
        if re.match(r"^:::source\b", stripped):
            i += 1
            continue
        quiz_m = re.match(r"^:::quiz(?:\s+(.*))?$", stripped)
        if quiz_m:
            tail = (quiz_m.group(1) or "").strip()
            inline_parts = split_outside_math(tail, maxsplit=1) if tail else []
            if len(inline_parts) == 2:
                if inline_parts[0]:
                    out.append(inline_parts[0])
                i += 1
                continue
            # Multi-line fenced :::quiz ... ::: block: collect until matching :::
            inner: List[str] = []
            depth = 1
            i += 1
            while i < n and depth > 0:
                st = lines[i].strip()
                if st == ":::":
                    depth -= 1
                    if depth == 0:
                        i += 1
                        break
                    inner.append(lines[i])
                elif st.startswith(":::") and not (
                    re.match(
                        r"^:::(?:figure(?:\[(?:source|illustrative)\])?|widget|kicker|source|evidence)\b",
                        st,
                        re.IGNORECASE,
                    )
                    or _is_inline_quiz_line(st)
                ):
                    depth += 1
                    inner.append(lines[i])
                else:
                    inner.append(lines[i])
                i += 1
            combined = ([tail] if tail else []) + inner
            q_raw, _a_raw = _split_quiz_lines(combined)
            if q_raw:
                out.append(q_raw)
            continue
        out.append(lines[i])
        i += 1
    return "\n".join(out)


def _extract_section_search_records(
    md_body: str,
    toc_entries: List[Tuple[int, str, str]],
    page_filename: str,
    doc_title: str,
    lecture_id: str,
    doc_type: str,
) -> List[Dict]:
    """Build granular search records for each h2/h3 section in a report/primer."""
    records: List[Dict] = []
    # Split body by headings to associate text snippets with each TOC entry
    plain_full = strip_markdown_plain(_prepare_markdown_for_search(md_body))
    if not toc_entries:
        snippet = (plain_full[:180] + "…") if len(plain_full) > 180 else plain_full
        records.append(
            {
                "type": doc_type,
                "lecture_id": lecture_id,
                "title": doc_title,
                "url": page_filename,
                "snippet": snippet,
                "text": plain_full,
            }
        )
        return records

    heading_positions: List[Tuple[int, str]] = []
    lines = md_body.splitlines()
    for idx, line in enumerate(lines):
        hm = re.match(r"^(#{2,3})\s+(.*)$", line.strip())
        if hm:
            heading_positions.append((idx, strip_markdown_plain(hm.group(2))))

    for i, (_level, slug, plain_heading) in enumerate(toc_entries):
        section_text = plain_heading
        if i < len(heading_positions):
            start_line = heading_positions[i][0] + 1
            end_line = heading_positions[i + 1][0] if i + 1 < len(heading_positions) else len(lines)
            chunk = _prepare_markdown_for_search("\n".join(lines[start_line:end_line]))
            plain_chunk = strip_markdown_plain(chunk)
            if plain_chunk:
                section_text = f"{plain_heading} — {plain_chunk}"
        snippet = (section_text[:180] + "…") if len(section_text) > 180 else section_text
        records.append(
            {
                "type": doc_type,
                "lecture_id": lecture_id,
                "title": f"{doc_title} · {plain_heading}",
                "url": f"{page_filename}#{slug}",
                "snippet": snippet,
                "text": section_text,
            }
        )
    return records


def _render_report_page(
    md_path: Path,
    out_path: Path,
    lec_id: Optional[str],
    kicker: str,
    short_title: str,
    course_meta: Dict,
    available_tabs: Dict[str, str],
    item_meta: Optional[Dict] = None,
    bundle_root: Optional[Path] = None,
    audience: str = output.PRIVATE,
    anchor_cache: Optional[Dict[Path, set[str]]] = None,
    course_slug: str = "",
    nav_menu: Optional[Dict] = None,
) -> List[Dict]:
    md_text = md_path.read_text(encoding="utf-8")
    doc_title, meta_lines, body_md = extract_document_header(md_text)
    if not doc_title:
        doc_title = short_title
    body_html, toc_entries = render_markdown(body_md)
    notes, recall_heading, recall = body_html.partition('<h2 id="no-notes-recall">')
    if lec_id and toc_entries and toc_entries[-1][1] == "no-notes-recall" and recall_heading and notes.strip():
        body_html = (
            '<p class="recall-entry"><a href="#no-notes-recall">Open recall-only view</a></p>\n'
            f'<div id="study-notes" class="study-notes">{notes}</div>\n'
            '<section class="study-recall" aria-labelledby="no-notes-recall">\n'
            f'{recall_heading}{recall}\n'
            '<p class="recall-return"><a href="#study-notes">Check with the lesson notes</a></p>\n'
            '</section>'
        )

    meta_html = ""
    if meta_lines:
        spans = [f"<span>{render_inline(line)}</span>" for line in meta_lines]
        meta_html = (
            '        <div class="report-meta">\n          '
            + "\n          ".join(spans)
            + "\n        </div>"
        )

    context_html = _render_study_context(item_meta)
    related_html = _render_related_nav(
        item_meta, bundle_root, audience, anchor_cache if anchor_cache is not None else {}
    )
    topbar = _build_topbar("report", short_title, lec_id, available_tabs)
    toc_html = _build_toc_html(toc_entries)
    page_title = _format_page_title(short_title, course_meta)
    math_head = math_head_assets(doc_title + meta_html + context_html + body_html + related_html)
    resolved_course = _slugify_id(
        course_slug or str(course_meta.get("id") or course_meta.get("title") or "course")
    )
    lesson_id = f"{resolved_course}:{lec_id or 'primer'}:report"
    content_digest = _content_hash(body_md)
    menu_html = _render_main_menu_drawer(nav_menu, out_path.name) if nav_menu else ""

    page = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{html.escape(page_title)}</title>
{math_head}
{REPORT_HEAD_ASSETS}
{ANNOTATION_HEAD_ASSETS}
</head>
<body>
{topbar}
{menu_html}
{SEARCH_MODAL_HTML}
  <div class="report-shell">
{toc_html}
    <main class="report-main" data-page-kind="report" data-lesson-id="{html.escape(lesson_id, quote=True)}" data-content-hash="{content_digest}">
      <header class="report-header">
        <span class="kicker">{html.escape(kicker)}</span>
        <h1>{render_inline(doc_title)}</h1>
{meta_html}
{context_html}
      </header>
{body_html}
{related_html}
    </main>
  </div>
</body>
</html>
"""
    out_path.write_text(page, encoding="utf-8")

    return _extract_section_search_records(
        body_md,
        toc_entries,
        out_path.name,
        short_title,
        lec_id or "00",
        "primer" if lec_id is None else "report",
    )


def _render_qa_page(
    md_path: Path,
    out_path: Path,
    lec_id: str,
    kicker: str,
    short_title: str,
    course_meta: Dict,
    available_tabs: Dict[str, str],
    nav_menu: Optional[Dict] = None,
) -> List[Dict]:
    md_text = md_path.read_text(encoding="utf-8")
    doc_title, meta_lines, body_md = extract_document_header(md_text)
    if not doc_title:
        doc_title = short_title

    body_html, card_records = render_qa_markdown(body_md, lec_id)

    # Build TOC from tier headings and questions
    toc_entries: List[Tuple[int, str, str]] = []
    seen_tiers: set[str] = set()
    for card in card_records:
        tslug = card["tier_slug"]
        if tslug not in seen_tiers:
            seen_tiers.add(tslug)
            toc_entries.append((2, tslug, card["tier_heading"]))
        toc_entries.append((3, card["slug"], card["title"]))

    meta_html = ""
    if meta_lines:
        spans = [f"<span>{render_inline(line)}</span>" for line in meta_lines]
        meta_html = (
            '        <div class="report-meta">\n          '
            + "\n          ".join(spans)
            + "\n        </div>"
        )

    topbar = _build_topbar("qa", short_title, lec_id, available_tabs)
    toc_html = _build_toc_html(toc_entries)
    page_title = _format_page_title(short_title, course_meta)
    math_head = math_head_assets(doc_title + meta_html + body_html)
    menu_html = _render_main_menu_drawer(nav_menu, out_path.name) if nav_menu else ""

    page = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{html.escape(page_title)}</title>
{math_head}
{REPORT_HEAD_ASSETS}
{ANNOTATION_HEAD_ASSETS}
</head>
<body>
{topbar}
{menu_html}
{SEARCH_MODAL_HTML}
  <div class="report-shell">
{toc_html}
    <main class="report-main" data-page-kind="qa">
      <header class="report-header">
        <span class="kicker">{html.escape(kicker)}</span>
        <h1>{render_inline(doc_title)}</h1>
{meta_html}
      </header>
{body_html}
    </main>
  </div>
</body>
</html>
"""
    out_path.write_text(page, encoding="utf-8")

    search_records: List[Dict] = []
    for card in card_records:
        search_records.append(
            {
                "type": "qa",
                "lecture_id": lec_id,
                "qa_id": card["id"],
                "tier": card["tier"],
                "title": f"{lec_id} {card['title']}",
                "url": f"{out_path.name}#{card['slug']}",
                "snippet": card["snippet"],
                "text": card["text"],
            }
        )
    return search_records


def _render_hub_page(
    out_path: Path,
    course_meta: Dict,
    primer_info: Optional[Dict],
    built_lectures: List[Dict],
    out_dir: Path,
    bundle_root: Optional[Path] = None,
    audience: str = output.PRIVATE,
    anchor_cache: Optional[Dict[Path, set[str]]] = None,
    nav_menu: Optional[Dict] = None,
) -> None:
    course_title = str(course_meta.get("title") or "Course Study Hub")
    course_code = str(course_meta.get("code") or "").strip()
    subtitle = str(course_meta.get("subtitle") or "Interactive Study Pack · Reports, Slides & Oral Exam Drills")
    exam_date = str(course_meta.get("exam_date") or "").strip()
    updated_at = str(course_meta.get("updated_at") or "").strip()

    countdown_html = ""
    if exam_date:
        countdown_html = (
            f'      <div id="exam-countdown" class="exam-countdown" '
            f'data-exam-date="{html.escape(exam_date, quote=True)}">'
            f'Exam Date: {html.escape(exam_date)}</div>'
        )

    # Study progress checklist items
    checklist_items: List[str] = []
    if primer_info:
        checklist_items.append(
            '        <label class="checklist-item">'
            '<input type="checkbox" class="study-check" data-check-id="primer-read"> '
            f'<span>{html.escape(primer_info["short_title"])}</span></label>'
        )
    for lec in built_lectures:
        lid = lec["id"]
        ltitle = lec["title"]
        for suffix, label in (("report", "Report"), ("slides", "Slides"), ("qa", "Exam Q&A")):
            if lec.get(f"{suffix}_out"):
                cid = f"{lid}-{suffix}"
                checklist_items.append(
                    '        <label class="checklist-item">'
                    f'<input type="checkbox" class="study-check" data-check-id="{html.escape(cid, quote=True)}"> '
                    f'<span>{html.escape(lid)} · {html.escape(ltitle)} ({label})</span></label>'
                )

    checklist_html = f"""    <section id="study-progress" class="hub-progress" aria-label="Study progress checklist">
      <div class="hub-section-head">
        <h2>Study Progress</h2>
        <div class="progress-actions">
          <button type="button" id="export-progress-btn" class="tool-btn">Export Progress</button>
          <button type="button" id="reset-progress-btn" class="tool-btn">Reset</button>
        </div>
      </div>
      <div class="checklist-grid">
{chr(10).join(checklist_items)}
      </div>
    </section>"""

    # Primer card
    primer_card_html = ""
    if primer_info:
        p_out = html.escape(primer_info["output"], quote=True)
        p_title = html.escape(primer_info["title"])
        p_summary = html.escape(primer_info.get("summary") or "Ground-zero fundamentals, definitions, and core equations.")
        p_tags = primer_info.get("tags") or []
        p_tags_html = (
            '\n          <ul class="card-tags" aria-label="Topic tags">'
            + "".join(f'<li>{html.escape(t)}</li>' for t in p_tags[:4])
            + "</ul>"
            if p_tags else ""
        )
        primer_card_html = f"""    <section id="primer" class="hub-section" aria-label="Fundamentals primer">
      <h2>Start Here · Fundamentals Primer</h2>
      <article class="hub-card primer-card">
        <div class="card-body">
          <span class="kicker">{html.escape(primer_info.get("kicker") or "Module 00 · Primer")}</span>
          <h3>{p_title}</h3>
          <p>{p_summary}</p>{p_tags_html}
          <div class="card-links">
            <a href="{p_out}" class="card-btn primary">Open Primer &rarr;</a>
          </div>
        </div>
      </article>
    </section>"""

    # Lecture cards
    lecture_cards: List[str] = []
    for lec in built_lectures:
        lid = lec["id"]
        ltitle = lec["title"]
        lsummary = lec.get("summary") or ""
        ltags = lec.get("tags") or []
        ltags_html = (
            '\n          <ul class="card-tags" aria-label="Topic tags">'
            + "".join(f'<li>{html.escape(t)}</li>' for t in ltags[:4])
            + "</ul>"
            if ltags else ""
        )
        thumb_raw = lec.get("thumbnail") or ""
        thumb_html = ""
        if thumb_raw:
            mapped = map_figure_src(thumb_raw)
            if (out_dir / mapped).exists():
                thumb_html = (
                    f'        <div class="card-thumb">'
                    f'<img src="{html.escape(mapped, quote=True)}" alt="{html.escape(ltitle, quote=True)}" loading="lazy">'
                    f"</div>"
                )
        if not thumb_html:
            thumb_html = f'        <div class="card-thumb card-thumb-badge"><span>{html.escape(lid)}</span></div>'

        links: List[str] = []
        if lec.get("report_out"):
            links.append(f'<a href="{html.escape(lec["report_out"], quote=True)}" class="card-btn primary card-btn-report">Report</a>')
        if lec.get("slides_out"):
            links.append(f'<a href="{html.escape(lec["slides_out"], quote=True)}" class="card-btn card-btn-slides">Slides</a>')
        if lec.get("qa_out"):
            links.append(f'<a href="{html.escape(lec["qa_out"], quote=True)}" class="card-btn card-btn-qa">Exam Q&amp;A</a>')

        lecture_cards.append(
            f"""      <article class="hub-card">
{thumb_html}
        <div class="card-body">
          <span class="kicker">{html.escape(lid)}</span>
          <h3>{html.escape(ltitle)}</h3>
          <p>{html.escape(lsummary)}</p>{ltags_html}
          <div class="card-links">
            {' '.join(links)}
          </div>
        </div>
      </article>"""
        )

    cross_course_section = ""
    course_xrefs = _resolve_cross_course_entries(
        course_meta.get("cross_course"),
        bundle_root,
        audience,
        anchor_cache if anchor_cache is not None else {},
    )
    if course_xrefs:
        cross_course_section = (
            '    <section id="cross-course" class="hub-section hub-cross-course" aria-label="Cross-course connections">\n'
            '      <h2>Cross-Course Connections</h2>\n'
            '      <div class="xref-grid">\n'
            + _render_cross_course_cards(course_xrefs)
            + "\n      </div>\n"
            "    </section>"
        )

    nav_links: List[str] = []
    if primer_info:
        nav_links.append('<a href="#primer">Primer</a>')
    nav_links.append('<a href="#lectures">Lectures</a>')
    if course_xrefs:
        nav_links.append('<a href="#cross-course">Connections</a>')
    nav_links.append('<a href="#study-progress">Progress</a>')
    hub_nav_html = "\n        ".join(nav_links)

    hero_pills: List[str] = []
    if primer_info:
        hero_pills.append('        <span class="hub-stat-pill hub-stat-pill--teal">Fundamentals Primer</span>')
    lec_count = len(built_lectures)
    lec_word = "Lecture" if lec_count == 1 else "Lectures"
    hero_pills.append(f'        <span class="hub-stat-pill hub-stat-pill--cobalt">{lec_count} {lec_word}</span>')
    if countdown_html:
        hero_pills.append(countdown_html)
    if updated_at:
        hero_pills.append(f'        <span class="hub-stat-pill hub-stat-pill--updated">Updated {html.escape(updated_at)}</span>')
    hero_meta_html = '      <div class="hub-hero-meta">\n' + "\n".join(hero_pills) + "\n      </div>"
    menu_html = _render_main_menu_drawer(nav_menu, "index.html") if nav_menu else ""

    code_badge = f'<span class="kicker">{html.escape(course_code)}</span>\n' if course_code else ""
    page_title = f"efestudy · {course_title}" if not course_code else f"efestudy · {course_code} · {course_title}"
    math_head = math_head_assets(
        course_title + subtitle + primer_card_html + "".join(lecture_cards) + cross_course_section + checklist_html
    )
    hub_style = (
        '  <link rel="stylesheet" href="assets/hub.css">'
        if (out_dir / "assets" / "hub.css").is_file() else ""
    )
    preview_head = ""
    preview_section = ""
    if all((out_dir / "assets" / file).is_file()
           for file in ("deploy-preview.css", "deploy-preview.js", "deploy-preview-loader.js")):
        preview_head = '  <script defer src="assets/deploy-preview-loader.js"></script>'
        preview_section = """    <section class="deploy-preview" id="deploy-preview" aria-labelledby="deploy-title">
      <div>
        <h2 id="deploy-title">Deployment preview</h2>
        <p id="deployment-preview-description">Try the button states locally. This preview does not publish the site.</p>
      </div>
      <div data-deploy-preview></div>
    </section>"""

    hub_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{html.escape(page_title)}</title>
{math_head}
{REPORT_HEAD_ASSETS}
{ANNOTATION_HEAD_ASSETS}
{hub_style}
{preview_head}
</head>
<body class="hub-page">
  <header class="report-topbar">
    <div class="topbar-left">
      {MENU_TOGGLE_BTN_HTML}
      <a class="brand-link" href="index.html" aria-label="efestudy course hub">{BRAND_LOGO_SVG}</a>
      <a class="hub-wordmark" href="index.html">efestudy</a>
    </div>
    <div class="topbar-right">
      <nav class="hub-main-nav" aria-label="Course sections">
        {hub_nav_html}
      </nav>
      <button type="button" id="search-open-btn" aria-label="Search course">Search</button>
      <button type="button" id="theme-toggle" aria-pressed="false">Dark Mode</button>
    </div>
  </header>
{menu_html}
{SEARCH_MODAL_HTML}
  <main class="hub-main">
    <header class="hub-hero">
      {code_badge}<h1>{html.escape(course_title)}</h1>
      <p class="hub-subtitle">{html.escape(subtitle)}</p>
{hero_meta_html}
    </header>
{primer_card_html}
    <section id="lectures" class="hub-section" aria-label="Lectures">
      <h2>Lectures</h2>
      <div class="hub-grid">
{chr(10).join(lecture_cards)}
      </div>
    </section>
{cross_course_section}
{checklist_html}
{preview_section}
  </main>
</body>
</html>
"""
    out_path.write_text(hub_html, encoding="utf-8")


def _check_page_name(name: str) -> None:
    """Navigation and the search index use the output filename as a relative URL."""
    parts = parse_link(name)
    if not parts or parts.scheme or parts.path != name or "/" in name or "%" in name:
        raise ValueError(f"Expected a local page filename: {name!r}")
    output.safe_name(name)
    if not name.endswith(".html"):
        raise ValueError("Expected a local page ending in .html")


def _slide_source(course_dir: Path, lecture: Dict, trust_html: bool) -> Optional[Path]:
    """Resolve both configured and implicit decks before writing any output."""
    lecture_id = str(lecture.get("id", "L1"))
    if lecture.get("slides"):
        source = output.source(course_dir, str(lecture["slides"]), (".md", ".html", ".htm"))
    else:
        source = output.source(course_dir, f"{lecture_id}_Slides.md")
        if not source.exists():
            source = output.source(course_dir, f"{lecture_id}_Slides.html", (".html",))
    if not source.exists():
        return None
    suffix = source.suffix.lower()
    if suffix not in (".md", ".html", ".htm"):
        raise ValueError(f"Unsupported slide format: {source.name}")
    if suffix != ".md":
        if not trust_html:
            raise ValueError(f"HTML slides require --trust-html-slides after review: {source.name}")
    return source


def build_course(
    course_dir: Path,
    out_dir: Path,
    templates_dir: Optional[Path] = None,
    *,
    trust_html_slides: bool = False,
) -> Dict:
    """Build a complete static HTML5 study pack from a course directory."""
    course_dir = output.checked_path(course_dir)
    out_dir = output.checked_path(out_dir)
    templates_dir = output.checked_path(templates_dir or output.TEMPLATES)
    if (course_dir.is_relative_to(out_dir) or templates_dir.is_relative_to(out_dir)
            or out_dir.is_relative_to(templates_dir) or out_dir.is_relative_to(course_dir / "figures")):
        raise ValueError("Output overlaps course or template sources")
    audience = output.PUBLIC if course_dir == output.DEMO else output.PRIVATE
    if audience == output.PRIVATE and out_dir.is_relative_to(output.ROOT / "dist"):
        raise ValueError("The repository dist directory is reserved for the public demo")
    if audience == output.PUBLIC:
        output.check_demo(templates_dir)
    bundle_root = out_dir.parent if audience == output.PRIVATE else None
    with output.stage(out_dir, audience) as fresh:
        result = _build_pack(course_dir, fresh, templates_dir, trust_html_slides, bundle_root, audience)
        expected = [*result["pages"], "assets/search-index.js"]
        expected.extend("assets/" + name for name in result["assets"])
        expected.extend("assets/img/" + name for name in result["figures"])
        output.seal(fresh, audience, expected)
    return {**result, "out_dir": str(out_dir), "audience": audience}


def _build_pack(course_dir, out_dir, templates_dir, trust_html_slides, bundle_root=None, audience=output.PRIVATE):
    config_path = output.source(course_dir, "course.json", (".json",))
    if not config_path.exists():
        raise FileNotFoundError(f"Missing course.json in {course_dir}")

    course_meta = json.loads(config_path.read_text(encoding="utf-8"))
    course_slug = _slugify_id(str(course_meta.get("id") or course_meta.get("title") or course_dir.name))
    anchor_cache: Dict[Path, set[str]] = {}
    lectures_cfg = course_meta.get("lectures") or []
    for lecture in lectures_cfg:
        _check_page_name(f"{lecture.get('id', 'L1')}_Study_Report.html")
    primer_cfg = course_meta.get("primer")
    if isinstance(primer_cfg, dict) and "output" in primer_cfg:
        _check_page_name(str(primer_cfg["output"]))
    slide_sources = [_slide_source(course_dir, lec, trust_html_slides) for lec in lectures_cfg]
    copied_assets = output.copy_assets(templates_dir / "assets", out_dir / "assets")
    if not copied_assets:
        raise ValueError("Missing or empty template assets directory")
    copied_figures = output.copy_assets(course_dir / "figures", out_dir / "assets/img", figures=True)

    search_records: List[Dict] = []
    built_pages: List[str] = []

    first_lecture_href = ""
    if lectures_cfg:
        first_id = str(lectures_cfg[0].get("id", "L1"))
        first_lecture_href = f"{first_id}_Study_Report.html"

    # Pre-compute course navigation model for the persistent Main Menu on every page
    if isinstance(primer_cfg, str):
        primer_cfg = {"file": primer_cfg}
    nav_primer: Optional[Dict] = None
    if primer_cfg:
        p_file = output.source(course_dir, str(primer_cfg.get("file", "00_Fundamentals_Primer.md")))
        if p_file.exists():
            nav_primer = {
                "title": str(primer_cfg.get("title", "Fundamentals Primer")),
                "output": str(primer_cfg.get("output", "00_Fundamentals_Primer.html")),
            }
    nav_lectures: List[Dict] = []
    for lec, slides_src in zip(lectures_cfg, slide_sources):
        lid = str(lec.get("id", "L1"))
        ltitle = str(lec.get("title", lid))
        r_src = output.source(course_dir, str(lec.get("report", f"{lid}_Study_Report.md")))
        q_src = output.source(course_dir, str(lec.get("qa", f"{lid}_Exam_Questions.md")))
        nav_lectures.append(
            {
                "id": lid,
                "title": ltitle,
                "report_out": f"{lid}_Study_Report.html" if r_src.exists() else "",
                "slides_out": f"{lid}_Slides.html" if slides_src else "",
                "qa_out": f"{lid}_Exam_Questions.html" if q_src.exists() else "",
            }
        )
    nav_menu = {
        "course_title": str(course_meta.get("title") or "Course Study Hub"),
        "course_code": str(course_meta.get("code") or "").strip(),
        "primer": nav_primer,
        "lectures": nav_lectures,
    }

    # 3. Build Primer (if defined)
    primer_info: Optional[Dict] = None
    if primer_cfg:
        p_file = output.source(course_dir, str(primer_cfg.get("file", "00_Fundamentals_Primer.md")))
        if p_file.exists():
            p_out_name = str(primer_cfg.get("output", "00_Fundamentals_Primer.html"))
            p_title = str(primer_cfg.get("title", "Fundamentals Primer"))
            p_short = str(primer_cfg.get("short_title", f"00 — {p_title}"))
            p_kicker = str(primer_cfg.get("kicker", "Module 00 · Ground-Zero Primer"))
            p_tabs = {"first_lecture": first_lecture_href} if first_lecture_href else {}
            p_tags = _normalize_tags(primer_cfg.get("tags"))
            recs = _render_report_page(
                p_file,
                output.destination(out_dir, p_out_name),
                None,
                p_kicker,
                p_short,
                course_meta,
                p_tabs,
                item_meta=primer_cfg,
                bundle_root=bundle_root,
                audience=audience,
                anchor_cache=anchor_cache,
                course_slug=course_slug,
                nav_menu=nav_menu,
            )
            if p_tags:
                for rec in recs:
                    rec["tags"] = p_tags
            search_records.extend(recs)
            built_pages.append(p_out_name)
            primer_info = {
                "title": p_title,
                "short_title": p_short,
                "kicker": p_kicker,
                "summary": str(primer_cfg.get("summary", "")),
                "output": p_out_name,
                "tags": p_tags,
            }

    # 4. Build Lectures (Report, Slides, Q&A)
    built_lectures: List[Dict] = []
    for lec, slides_src in zip(lectures_cfg, slide_sources):
        lec_id = str(lec.get("id", "L1"))
        lec_title = str(lec.get("title", lec_id))
        lec_short = str(lec.get("short_title", f"{lec_id} — {lec_title}"))
        lec_tags = _normalize_tags(lec.get("tags"))

        report_src = output.source(course_dir, str(lec.get("report", f"{lec_id}_Study_Report.md")))
        qa_src = output.source(course_dir, str(lec.get("qa", f"{lec_id}_Exam_Questions.md")))

        report_out = f"{lec_id}_Study_Report.html" if report_src.exists() else ""
        slides_out = f"{lec_id}_Slides.html" if slides_src else ""
        qa_out = f"{lec_id}_Exam_Questions.html" if qa_src.exists() else ""

        available_tabs: Dict[str, str] = {}
        if report_out:
            available_tabs["report"] = report_out
        if slides_out:
            available_tabs["slides"] = slides_out
        if qa_out:
            available_tabs["qa"] = qa_out

        if report_out:
            kicker = str(lec.get("kicker", f"{lec_id} · Study Report"))
            recs = _render_report_page(
                report_src,
                output.destination(out_dir, report_out),
                lec_id,
                kicker,
                lec_short,
                course_meta,
                available_tabs,
                item_meta=lec,
                bundle_root=bundle_root,
                audience=audience,
                anchor_cache=anchor_cache,
                course_slug=course_slug,
                nav_menu=nav_menu,
            )
            if lec_tags:
                for rec in recs:
                    rec["tags"] = lec_tags
            search_records.extend(recs)
            built_pages.append(report_out)

        if qa_out:
            qa_kicker = str(lec.get("qa_kicker", f"Oral Exam Drill · {lec_id}"))
            qa_short = str(lec.get("qa_short_title", f"{lec_id} — Oral Exam Q&A"))
            recs = _render_qa_page(
                qa_src,
                output.destination(out_dir, qa_out),
                lec_id,
                qa_kicker,
                qa_short,
                course_meta,
                available_tabs,
                nav_menu=nav_menu,
            )
            if lec_tags:
                for rec in recs:
                    rec["tags"] = lec_tags
            search_records.extend(recs)
            built_pages.append(qa_out)

        if slides_src:
            if slides_src.suffix.lower() == ".md":
                md_text = slides_src.read_text(encoding="utf-8")
                slide_menu_html = _render_main_menu_drawer(nav_menu, slides_out)
                slide_html, slide_recs = compile_slides_markdown(
                    md_text, lec, course_meta, menu_html=slide_menu_html
                )
                output.destination(out_dir, slides_out).write_text(slide_html, encoding="utf-8")
                if lec_tags:
                    for rec in slide_recs:
                        rec["tags"] = lec_tags
                search_records.extend(slide_recs)
            else:
                shutil.copyfile(slides_src, output.destination(out_dir, slides_out))
                raw_html = (out_dir / slides_out).read_text(encoding="utf-8")
                indexer = _SlideHtmlIndexer()
                indexer.feed(raw_html)
                indexer.close()
                for idx, (stitle, chunks) in enumerate(indexer.slides, start=1):
                    plain = " ".join(chunks)
                    snippet = (plain[:180] + "…") if len(plain) > 180 else plain
                    rec = {
                        "type": "slide",
                        "lecture_id": lec_id,
                        "slide_index": idx,
                        "title": f"{lec_id} Slide {idx}: {stitle}",
                        "url": f"{slides_out}#{idx}",
                        "snippet": snippet,
                        "text": plain,
                    }
                    if lec_tags:
                        rec["tags"] = lec_tags
                    search_records.append(rec)
            built_pages.append(slides_out)

        built_lectures.append(
            {
                "id": lec_id,
                "title": lec_title,
                "short_title": lec_short,
                "summary": str(lec.get("summary", "")),
                "thumbnail": str(lec.get("thumbnail", "")),
                "report_out": report_out,
                "slides_out": slides_out,
                "qa_out": qa_out,
                "tags": lec_tags,
            }
        )

    # 5. Build Hub index.html
    _render_hub_page(
        output.destination(out_dir, "index.html"),
        course_meta,
        primer_info,
        built_lectures,
        out_dir,
        bundle_root=bundle_root,
        audience=audience,
        anchor_cache=anchor_cache,
        nav_menu=nav_menu,
    )
    built_pages.insert(0, "index.html")

    # 6. Write client-side search index
    write_search_index(search_records, output.destination(out_dir, "assets/search-index.js"))

    return {
        "out_dir": str(out_dir),
        "pages": built_pages,
        "search_records": len(search_records),
        "figures": copied_figures,
        "assets": copied_assets,
    }


def init_course(target_dir: Path, title: str) -> None:
    """Scaffold a generic, build-ready starter STEM course workspace."""
    target_dir = Path(target_dir).resolve()
    figures_dir = target_dir / "figures"
    figures_dir.mkdir(parents=True, exist_ok=True)

    course_json = {
        "title": title,
        "code": "STEM-101",
        "subtitle": "Interactive Study Reports, Slide Decks, and Oral Exam Drills",
        "exam_date": "2026-07-15",
        "primer": {
            "title": "Fundamentals Primer",
            "short_title": "00 — Fundamentals Primer",
            "kicker": "Module 00 · Ground-Zero Primer",
            "summary": "Core physical quantities, dimensional analysis, and governing equations.",
            "file": "00_Fundamentals_Primer.md",
            "output": "00_Fundamentals_Primer.html",
        },
        "lectures": [
            {
                "id": "L1",
                "title": "Conservation Laws & Dynamic Response",
                "short_title": "L1 — Conservation Laws & Dynamic Response",
                "kicker": "Lecture 1 · Study Report",
                "summary": "Mass, momentum, and energy balances plus linear system frequency response.",
                "thumbnail": "figures/sample_diagram.svg",
                "report": "L1_Study_Report.md",
                "slides": "L1_Slides.md",
                "qa": "L1_Exam_Questions.md",
            }
        ],
    }
    (target_dir / "course.json").write_text(
        json.dumps(course_json, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    sample_svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 260" role="img" aria-label="Control volume schematic">
  <rect width="640" height="260" rx="12" fill="#f8fafc" stroke="#cbd5e1"/>
  <rect x="200" y="65" width="240" height="130" rx="10" fill="#e0f2fe" stroke="#0284c7" stroke-width="2.5" stroke-dasharray="6 4"/>
  <line x1="70" y1="130" x2="192" y2="130" stroke="#0f172a" stroke-width="3"/>
  <polygon points="198,130 184,122 184,138" fill="#0f172a"/>
  <line x1="440" y1="130" x2="562" y2="130" stroke="#0f172a" stroke-width="3"/>
  <polygon points="568,130 554,122 554,138" fill="#0f172a"/>
  <text x="320" y="125" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="600" fill="#0c4a6e">Control Volume</text>
  <text x="320" y="152" text-anchor="middle" font-family="monospace" font-size="14" fill="#0369a1">dm/dt = m_in - m_out</text>
  <text x="125" y="114" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#334155">Inlet</text>
  <text x="505" y="114" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#334155">Outlet</text>
</svg>
"""
    (figures_dir / "sample_diagram.svg").write_text(sample_svg, encoding="utf-8")

    primer_md = f"""# {title} — Fundamentals Primer

Module 00 · Core Notation & Governing Principles

---

## 1. Dimensional Consistency

Every physical equation must balance dimensionally across all terms. For kinetic energy per unit volume:

$$q = \\frac{{1}}{{2}} \\rho u^2$$

| Quantity | Symbol | SI Unit |
| --- | --- | --- |
| Density | $\\rho$ | $\\mathrm{{kg/m^3}}$ |
| Velocity | $u$ | $\\mathrm{{m/s}}$ |
| Dynamic pressure | $q$ | $\\mathrm{{Pa}}$ |

> **Intuition:** Always check units before substituting numbers—dimensional analysis catches sign and scaling errors immediately.

:::figure figures/sample_diagram.svg | Control-volume schematic showing inlet and outlet fluxes.

:::explain Quick Dimensional Check
Since $[\\rho] = \\mathrm{{kg/m^3}}$ and $[u^2] = \\mathrm{{m^2/s^2}}$, the product has units $\\mathrm{{kg/(m \\cdot s^2)}} = \\mathrm{{N/m^2}} = \\mathrm{{Pa}}$.
:::
"""
    (target_dir / "00_Fundamentals_Primer.md").write_text(primer_md, encoding="utf-8")

    report_md = """# L1 — Conservation Laws & Dynamic Response

Lecture 1 · Core Theory & Worked Summary

---

## 1. Control-Volume Conservation

For a fixed control volume with steady inlet and outlet streams, mass conservation requires $\\dot{m}_{\\mathrm{in}} = \\dot{m}_{\\mathrm{out}}$.

$$\\frac{\\mathrm{d}m_{\\mathrm{CV}}}{\\mathrm{d}t} = \\sum \\dot{m}_{\\mathrm{in}} - \\sum \\dot{m}_{\\mathrm{out}}$$

:::figure figures/sample_diagram.svg | Steady control-volume balance across an inlet and outlet boundary.

> **Warning:** Never confuse static pressure $p$ with stagnation pressure $p_0 = p + \\frac{1}{2}\\rho u^2$ in low-speed flow.

## 2. Interactive Exploration

:::widget pressure-mach

:::explain Derivation Step
Integrating the one-dimensional Euler equation along a steady, incompressible streamline yields $p + \\frac{1}{2}\\rho u^2 = \\mathrm{const}$.
:::
"""
    (target_dir / "L1_Study_Report.md").write_text(report_md, encoding="utf-8")

    slides_md = """:::kicker Lecture 1 · Overview
# Conservation Laws & Dynamic Response

:::fund Core Idea
Track mass, momentum, and energy across a well-defined **control volume** before writing algebraic equations.
:::

:::figure figures/sample_diagram.svg | Control-volume boundary with inlet and outlet fluxes.

---

:::kicker Governing Equation
# Control-Volume Mass Balance

:::grid-2
- Identify the control surface clearly.
- Count every inflow and outflow port.
- Check steady-state assumptions ($\\mathrm{d}/\\mathrm{d}t = 0$).
::col::
:::math
\\frac{\\mathrm{d}m_{\\mathrm{CV}}}{\\mathrm{d}t} = \\sum \\dot{m}_{\\mathrm{in}} - \\sum \\dot{m}_{\\mathrm{out}}
:::
:::

:::trap Common Mistake
Forgetting density variations when Mach number exceeds $\\mathrm{Ma} \\approx 0.3$.
:::

---

:::kicker Active Recall
# Quick Concept Check

:::quiz When can density be treated as constant in internal or external gas flows? | Typically when $\\mathrm{Ma} < 0.3$, where compressibility changes density by less than about $5\\%$.

:::explain Why Ma = 0.3?
From isentropic stagnation relations, $\\rho_0 / \\rho = (1 + \\frac{\\gamma - 1}{2}\\mathrm{Ma}^2)^{1/(\\gamma - 1)} \\approx 1.046$ at $\\mathrm{Ma} = 0.3$ for $\\gamma = 1.4$.
:::
"""
    (target_dir / "L1_Slides.md").write_text(slides_md, encoding="utf-8")

    qa_md = """# L1 — Oral Exam Questions

3-Tier Oral Drill · Active Recall Practice

---

## Tier 1 — What Is This?

### Q1. Control Volume vs. Control Mass
- **Question:** What is the difference between a control volume and a control mass?
- **30-Second Spoken Answer:**
  > A control mass follows a fixed collection of matter as it moves and deforms, whereas a control volume defines a fixed region in space across whose boundaries mass and energy can flow.
- **Core Principle & Formula:** $\\frac{\\mathrm{d}m_{\\mathrm{CV}}}{\\mathrm{d}t} = \\sum \\dot{m}_{\\mathrm{in}} - \\sum \\dot{m}_{\\mathrm{out}}$
- **Trap to Avoid:** Mixing Lagrangian particle tracking with Eulerian control-volume flux terms in the same equation.

## Tier 2 — How Did We Achieve This?

### Q2. Choosing the Incompressible Limit
- **Question:** How do we justify treating a gas flow as incompressible?
- **30-Second Spoken Answer:**
  > We compute the Mach number $\\mathrm{Ma} = u / a$ and verify that $\\mathrm{Ma} < 0.3$, which keeps isentropic density variations below roughly $5\\%$.
- **Core Principle & Formula:** $\\mathrm{Ma} = u / \\sqrt{\\gamma R T}$
- **Trap to Avoid:** Using incompressible Bernoulli's equation at transonic or supersonic speeds.

## Tier 3 — Why Did We Write This?

### Q3. Why Dimensional Analysis Comes First
- **Question:** Why verify dimensional homogeneity before evaluating numerical results?
- **30-Second Spoken Answer:**
  > Checking SI base units immediately exposes missing factors such as density or area conversions before they silently corrupt downstream plots and conclusions.
- **Core Principle & Formula:** $[q] = [\\rho][u^2] = \\mathrm{kg/(m\\cdot s^2)} = \\mathrm{Pa}$
- **Trap to Avoid:** Substituting gauge pressure in bar directly into formulas expecting Pascals.
"""
    (target_dir / "L1_Exam_Questions.md").write_text(qa_md, encoding="utf-8")
