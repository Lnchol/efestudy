"""Math-safe Markdown rendering engine with custom STEM directives.

Pure Python 3.10+ standard library — zero external dependencies.
"""

from __future__ import annotations

import html
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from efestudy.urls import parse_link


# ---------------------------------------------------------------------------
# Slug & Plain-Text Helpers
# ---------------------------------------------------------------------------

def strip_markdown_plain(text: str) -> str:
    """Convert Markdown/LaTeX-flavored text into clean plain text for TOC/search."""
    clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    clean = re.sub(r"\$\$?([^$]+)\$\$?", r"\1", clean)
    clean = re.sub(r"`([^`]+)`", r"\1", clean)
    clean = re.sub(r"\*{1,3}([^*]+)\*{1,3}", r"\1", clean)
    clean = re.sub(r"\\(?:mathrm|text|operatorname|mathbf|mathcal)\{([^}]+)\}", r"\1", clean)
    clean = re.sub(r"\\[a-zA-Z]+", "", clean)
    clean = re.sub(r"[{}]", "", clean)
    clean = re.sub(r"\s+", " ", clean).strip()
    return clean


def make_slug(text: str, used: Dict[str, int]) -> str:
    """Generate a deterministic, unique URL anchor slug from a heading."""
    clean = strip_markdown_plain(text).lower()
    clean = re.sub(r"[^a-z0-9]+", "-", clean).strip("-")
    if not clean:
        clean = "section"
    count = used.get(clean, 0)
    used[clean] = count + 1
    return clean if count == 0 else f"{clean}-{count + 1}"


# ---------------------------------------------------------------------------
# Inline Markdown Parser (Math-Safe)
# ---------------------------------------------------------------------------

def render_inline(text: str) -> str:
    """Render inline Markdown while protecting $...$, $$...$$, and `...` spans."""
    text = text.replace("\x00", "\ufffd")
    placeholders: List[str] = []

    def stash(html_snip: str) -> str:
        idx = len(placeholders)
        placeholders.append(html_snip)
        return f"\x00PH{idx}\x00"

    # 1. Stash inline code `...` first so $ inside code is never treated as math
    def stash_code(m: re.Match[str]) -> str:
        return stash(f"<code>{html.escape(m.group(1))}</code>")

    text = re.sub(r"`([^`]+)`", stash_code, text)

    # 2. Stash display math $$...$$ if present inline
    def stash_disp(m: re.Match[str]) -> str:
        return stash("$$" + html.escape(m.group(1), quote=False) + "$$")

    text = re.sub(r"(?<!\\)\$\$(.+?)(?<!\\)\$\$", stash_disp, text)

    # 3. Stash inline math $...$ (avoid matching currency like "$5" or empty "$$")
    def stash_math(m: re.Match[str]) -> str:
        return stash("$" + html.escape(m.group(1), quote=False) + "$")

    text = re.sub(r"(?<!\\)\$(?!\s)([^\$\n]+?)(?<!\s)(?<!\\)\$", stash_math, text)

    # 4. Escape remaining HTML entities
    text = html.escape(text, quote=False)

    # 5. Markdown links [label](url)
    def repl_link(m: re.Match[str]) -> str:
        label = m.group(1)
        # Undo step 4 once. Keep attributes out of subsequent emphasis parsing.
        url = html.unescape(m.group(2))
        if parse_link(url) is None:
            return label
        opening = stash(f'<a href="{html.escape(url, quote=True)}">')
        return opening + label + "</a>"

    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", repl_link, text)

    # 6. Bold + italic ***...***
    text = re.sub(r"\*\*\*((?:(?!\*\*\*).)+?)\*\*\*", r"<strong><em>\1</em></strong>", text)
    # 7. Bold **...** (supports nested single-asterisk italic inside bold)
    text = re.sub(r"\*\*((?:(?!\*\*).)+?)\*\*", r"<strong>\1</strong>", text)
    # 8. Italic *...*
    text = re.sub(r"(?<!\*)\*([^*\n]+?)\*(?!\*)", r"<em>\1</em>", text)

    # 9. Explicit trailing two-space line break
    text = re.sub(r"  \n", "<br>\n", text)

    # 10. Restore stashed placeholders (multiple passes for nested spans)
    def restore(m: re.Match[str]) -> str:
        return placeholders[int(m.group(1))]

    for _ in range(4):
        if "\x00PH" not in text:
            break
        text = re.sub(r"\x00PH(\d+)\x00", restore, text)

    return text


# ---------------------------------------------------------------------------
# Pipe Splitting, Tables, Callouts, and Directives
# ---------------------------------------------------------------------------

def split_outside_math(text: str, maxsplit: int = -1) -> List[str]:
    """Split text on unescaped '|' only outside $...$ math and `...` code."""
    parts: List[str] = []
    buf: List[str] = []
    in_code = False
    in_math = False
    i = 0
    n = len(text)
    splits = 0
    while i < n:
        ch = text[i]
        if ch == "\\" and i + 1 < n and text[i + 1] == "|":
            buf.append("|")
            i += 2
            continue
        if ch == "`" and not in_math:
            in_code = not in_code
            buf.append(ch)
            i += 1
            continue
        if ch == "$" and not in_code:
            # Handle $$ as a single toggle
            if i + 1 < n and text[i + 1] == "$":
                in_math = not in_math
                buf.append("$$")
                i += 2
                continue
            if i == 0 or text[i - 1] != "\\":
                in_math = not in_math
            buf.append(ch)
            i += 1
            continue
        if ch == "|" and not in_code and not in_math and (maxsplit < 0 or splits < maxsplit):
            parts.append("".join(buf).strip())
            buf = []
            splits += 1
            i += 1
            continue
        buf.append(ch)
        i += 1
    parts.append("".join(buf).strip())
    return parts


def classify_callout(text: str) -> str:
    """Auto-classify a blockquote into .box-trap, .box-fund, or .box-note."""
    upper = text.upper()
    if any(k in upper for k in ("WARNING", "TRAP", "CONTRADICTION", "NEVER", "CAUTION", "PITFALL", "DO NOT")):
        return "box-trap"
    if any(k in upper for k in ("ANALOGY", "INTUITION", "FUNDAMENTAL", "CORE PRINCIPLE")):
        return "box-fund"
    return "box-note"


def is_table_sep(line: str) -> bool:
    s = line.strip()
    if "|" not in s:
        return False
    cells = [c.strip() for c in s.strip("|").split("|")]
    return bool(cells) and all(re.fullmatch(r":?-{2,}:?", c) for c in cells)


def split_table_row(line: str) -> List[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith(r"\|"):
        s = s[:-1]
    return split_outside_math(s)


def is_numeric_cell(cell: str) -> bool:
    plain = re.sub(r"[`$*_]", "", cell).strip()
    return bool(
        re.fullmatch(
            r"[~±+\-<>≤≥]?\s*\d[\d.,\s–\-/×^]*(?:%|kHz|MHz|Hz|Pa|kPa|MPa|mbar|bar|m/s|mm|cm|m|ms|s|K|°C|°|px)?",
            plain,
        )
    )


def render_table(headers: List[str], rows: List[List[str]]) -> str:
    ncols = len(headers)
    col_is_num: List[bool] = []
    for c in range(ncols):
        vals = [r[c] for r in rows if c < len(r) and r[c].strip()]
        col_is_num.append(bool(vals) and all(is_numeric_cell(v) for v in vals))

    thead_cells = []
    for idx, h in enumerate(headers):
        cls = ' class="num"' if col_is_num[idx] else ""
        thead_cells.append(f"<th{cls}>{render_inline(h)}</th>")

    tbody_rows = []
    for r in rows:
        tds = []
        for idx in range(ncols):
            val = r[idx] if idx < len(r) else ""
            cls = ' class="num"' if col_is_num[idx] else ""
            tds.append(f"<td{cls}>{render_inline(val)}</td>")
        tbody_rows.append("<tr>" + "".join(tds) + "</tr>")

    return (
        '<div class="table-wrap" tabindex="0" role="region" aria-label="Data table">'
        '<table class="report-table">'
        "<thead><tr>" + "".join(thead_cells) + "</tr></thead>"
        "<tbody>" + "".join(tbody_rows) + "</tbody>"
        "</table></div>"
    )


def map_figure_src(raw_path: str) -> str:
    """Map figures/<name>, assets/img/<name>, or <name> cleanly to assets/img/<basename>."""
    cleaned = raw_path.strip().replace("\\", "/")
    parts = parse_link(cleaned)
    if not parts or parts.scheme or not parts.path or parts.query or parts.fragment:
        raise ValueError("Figures must use local image paths")
    basename = Path(cleaned).name
    return f"assets/img/{basename}"


_FIGURE_KINDS = {
    "source": "Source figure",
    "illustrative": "Illustrative schematic",
}


def _parse_figure_kind(token: str) -> Optional[str]:
    cleaned = token.strip().lower()
    if cleaned.startswith("kind="):
        cleaned = cleaned[5:].strip()
    return cleaned if cleaned in _FIGURE_KINDS else None


def render_figure_directive(
    arg: str, fig_class: str = "sci-fig", fig_kind: Optional[str] = None
) -> str:
    """Render `:::figure figures/foo.svg | Caption text [| Alt text] [| source|illustrative]`."""
    parts = split_outside_math(arg, maxsplit=3)
    src_raw = parts[0].strip() if parts else ""
    caption_raw = parts[1].strip() if len(parts) > 1 else ""
    alt_raw = ""
    resolved_kind = _parse_figure_kind(fig_kind) if fig_kind else None
    if len(parts) >= 4:
        alt_raw = parts[2].strip()
        resolved_kind = _parse_figure_kind(parts[3]) or resolved_kind
    elif len(parts) == 3:
        parsed_kind = _parse_figure_kind(parts[2])
        if parsed_kind is not None:
            resolved_kind = parsed_kind
        else:
            alt_raw = parts[2].strip()

    src = map_figure_src(src_raw)
    if alt_raw:
        alt_text = strip_markdown_plain(alt_raw)
    elif caption_raw:
        alt_text = strip_markdown_plain(caption_raw)
    else:
        alt_text = Path(src).stem.replace("_", " ")
    cap_html = render_inline(caption_raw) if caption_raw else html.escape(alt_text)

    classes = fig_class
    kind_attr = ""
    badge_html = ""
    if resolved_kind:
        classes = f"{fig_class} fig-kind-{resolved_kind}"
        kind_attr = f' data-figure-kind="{resolved_kind}"'
        badge_label = _FIGURE_KINDS[resolved_kind]
        badge_html = (
            f'<span class="fig-kind-badge fig-kind-badge-{resolved_kind}">'
            f"{html.escape(badge_label)}</span> "
        )

    return (
        f'<figure class="{html.escape(classes, quote=True)}"{kind_attr}>'
        f'<img src="{html.escape(src, quote=True)}" alt="{html.escape(alt_text, quote=True)}" loading="lazy" decoding="async">'
        f"<figcaption>{badge_html}{cap_html}</figcaption>"
        f"</figure>"
    )


_EVIDENCE_TIER_LABELS = {
    "official": "Official",
    "recollection": "Recollection",
    "prediction": "Prediction",
}


def render_evidence_directive(arg: str) -> str:
    """Render `:::evidence <tier> | <label> | <source_or_url> | <rationale>`."""
    parts = split_outside_math(arg, maxsplit=3)
    tier_raw = parts[0].strip().lower() if parts else ""
    if tier_raw not in _EVIDENCE_TIER_LABELS:
        raise ValueError(
            f"Unsupported evidence tier {tier_raw!r}; expected one of: official, recollection, prediction"
        )
    tier_label = _EVIDENCE_TIER_LABELS[tier_raw]
    label_raw = parts[1].strip() if len(parts) > 1 else ""
    source_raw = parts[2].strip() if len(parts) > 2 else ""
    rationale_raw = parts[3].strip() if len(parts) > 3 else ""

    label_html = f'<span class="evidence-label">{render_inline(label_raw)}</span>' if label_raw else ""

    source_html = ""
    if source_raw:
        parsed = parse_link(source_raw)
        is_safe_href = (
            parsed is not None
            and not parsed.path.lower().endswith(".pdf")
            and (
                parsed.scheme in ("http", "https")
                or source_raw.startswith("#")
                or parsed.path.lower().endswith((".html", ".htm"))
            )
        )
        if is_safe_href and parsed is not None:
            rel_attr = ' rel="noopener noreferrer"' if parsed.scheme in ("http", "https") else ""
            source_html = (
                f'<a class="evidence-source" href="{html.escape(source_raw, quote=True)}"{rel_attr}>'
                f"{html.escape(source_raw)}</a>"
            )
        else:
            source_html = f'<span class="evidence-source">{render_inline(source_raw)}</span>'

    rationale_html = (
        f'<p class="evidence-rationale">{render_inline(rationale_raw)}</p>'
        if rationale_raw
        else ""
    )

    head_parts = [f'<span class="evidence-badge evidence-badge-{tier_raw}">{tier_label}</span>']
    if label_html:
        head_parts.append(label_html)
    if source_html:
        head_parts.append(source_html)

    return (
        f'<div class="evidence-callout evidence-tier-{tier_raw}" data-evidence-tier="{tier_raw}">'
        f'<div class="evidence-head">{" ".join(head_parts)}</div>'
        f"{rationale_html}"
        "</div>"
    )


def _is_inline_quiz_line(stripped: str) -> bool:
    m = re.match(r"^:::quiz\s+(.+)$", stripped)
    if not m:
        return False
    return len(split_outside_math(m.group(1), maxsplit=1)) == 2


def _split_quiz_lines(lines: List[str]) -> Tuple[str, str]:
    for idx, line in enumerate(lines):
        if line.strip() == "|":
            return "\n".join(lines[:idx]).strip(), "\n".join(lines[idx + 1 :]).strip()
    combined = "\n".join(lines).strip()
    parts = split_outside_math(combined, maxsplit=1)
    q_raw = parts[0].strip() if parts else ""
    a_raw = parts[1].strip() if len(parts) > 1 else ""
    return q_raw, a_raw


_MISSING_SOURCE_TOKENS = frozenset({"missing", "none", "not-supplied", "not supplied", "unavailable", "unverified"})


def render_source_directive(arg: str) -> str:
    """Render `:::source Label | href [| note]` or `:::source missing | note`."""
    parts = split_outside_math(arg, maxsplit=2)
    first = parts[0].strip() if parts else ""
    if not first or first.lower() in _MISSING_SOURCE_TOKENS:
        note = " — ".join(p.strip() for p in parts[1:] if p.strip()) or "Source slide or PDF page not supplied."
        return (
            '<p class="source-provenance provenance-is-missing">'
            '<span class="provenance-badge provenance-missing">Source not supplied</span> '
            f'<span class="provenance-note">{render_inline(note)}</span>'
            "</p>"
        )
    if len(parts) >= 2:
        second = parts[1].strip()
        note = parts[2].strip() if len(parts) > 2 else ""
        if second.lower() in _MISSING_SOURCE_TOKENS:
            note_text = note or "Source slide or PDF page not supplied."
            return (
                '<p class="source-provenance provenance-is-missing">'
                '<span class="provenance-badge provenance-missing">Source not supplied</span> '
                f'<span class="provenance-label">{render_inline(first)}</span> '
                f'<span class="provenance-note">&mdash; {render_inline(note_text)}</span>'
                "</p>"
            )
        parsed = parse_link(second)
        note_html = f' <span class="provenance-note">&mdash; {render_inline(note)}</span>' if note else ""
        if parsed is not None and not parsed.path.lower().endswith(".pdf"):
            return (
                '<p class="source-provenance">'
                '<span class="provenance-badge provenance-verified">Source</span> '
                f'<a href="{html.escape(second, quote=True)}">{render_inline(first)}</a>'
                f"{note_html}"
                "</p>"
            )
        return (
            '<p class="source-provenance provenance-is-missing">'
            '<span class="provenance-badge provenance-missing">Source link omitted</span> '
            f'<span class="provenance-label">{render_inline(first)}</span>'
            f"{note_html}"
            "</p>"
        )
    return (
        '<p class="source-provenance">'
        '<span class="provenance-badge">Source</span> '
        f'<span class="provenance-note">{render_inline(first)}</span>'
        "</p>"
    )


def extract_document_header(md_text: str) -> Tuple[str, List[str], str]:
    """Extract leading H1 title, metadata lines before first --- or ##, and remaining body."""
    lines = md_text.splitlines()
    n = len(lines)
    i = 0
    while i < n and not lines[i].strip():
        i += 1
    title = ""
    meta_lines: List[str] = []
    if i < n and lines[i].startswith("# "):
        title = lines[i][2:].strip()
        i += 1
        while i < n and not lines[i].startswith("## "):
            s = lines[i].strip()
            if s == "---":
                i += 1
                break
            if s:
                meta_lines.append(s)
            i += 1
        return title, meta_lines, "\n".join(lines[i:])
    return title, meta_lines, md_text


# ---------------------------------------------------------------------------
# Block Markdown Renderer
# ---------------------------------------------------------------------------

class MarkdownRenderer:
    """Block-level Markdown renderer with TOC extraction and custom directives."""

    def __init__(self, collect_toc: bool = True, quiz_prefix: str = "report-quiz") -> None:
        self.collect_toc = collect_toc
        self.quiz_prefix = quiz_prefix
        self._quiz_counter = 0
        self._sub_counter = 0
        self.used_slugs: Dict[str, int] = {}
        self.toc: List[Tuple[int, str, str]] = []  # (level, slug_id, plain_title)

    def _next_sub_prefix(self) -> str:
        self._sub_counter += 1
        return f"{self.quiz_prefix}-s{self._sub_counter}"

    def _render_quiz_block(self, q_raw: str, a_raw: str) -> str:
        self._quiz_counter += 1
        answer_id = f"{self.quiz_prefix}-answer-{self._quiz_counter}"
        if "\n" in q_raw:
            q_html = MarkdownRenderer(collect_toc=False, quiz_prefix=self._next_sub_prefix()).render(q_raw)
        else:
            q_html = f"<p>{render_inline(q_raw)}</p>"
        if "\n" in a_raw:
            a_html = MarkdownRenderer(collect_toc=False, quiz_prefix=self._next_sub_prefix()).render(a_raw)
        else:
            a_html = f"<p>{render_inline(a_raw)}</p>"
        return (
            '<div class="report-quiz" data-report-quiz>'
            '<div class="report-quiz-head">'
            '<span class="report-quiz-badge">Exam Check</span>'
            f'<div class="report-quiz-question">{q_html}</div>'
            "</div>"
            '<div class="report-quiz-actions">'
            f'<button type="button" class="report-quiz-btn" aria-expanded="false" aria-controls="{html.escape(answer_id, quote=True)}">Show model answer</button>'
            "</div>"
            f'<div class="report-quiz-answer" id="{html.escape(answer_id, quote=True)}" hidden>{a_html}</div>'
            "</div>"
        )

    def render(self, md_text: str) -> str:
        lines = md_text.splitlines()
        out: List[str] = []
        i = 0
        n = len(lines)

        while i < n:
            line = lines[i]
            stripped = line.strip()

            if not stripped:
                i += 1
                continue

            # Custom directive: :::figure[source|illustrative] <path> | <caption> [| <alt>] [| <kind>]
            fig_m = re.match(r"^:::figure(?:\[(source|illustrative)\])?\s+(.+)$", stripped, re.IGNORECASE)
            if fig_m:
                out.append(
                    render_figure_directive(
                        fig_m.group(2), fig_class="sci-fig", fig_kind=fig_m.group(1)
                    )
                )
                i += 1
                continue

            # Custom directive: :::evidence <tier> | <label> | <source_or_url> | <rationale>
            ev_m = re.match(r"^:::evidence\s+(.+)$", stripped)
            if ev_m:
                out.append(render_evidence_directive(ev_m.group(1)))
                i += 1
                continue

            # Custom directive: :::quiz Question | Answer (single-line or multi-line fenced)
            quiz_m = re.match(r"^:::quiz(?:\s+(.*))?$", stripped)
            if quiz_m:
                tail = (quiz_m.group(1) or "").strip()
                inline_parts = split_outside_math(tail, maxsplit=1) if tail else []
                if len(inline_parts) == 2:
                    q_raw, a_raw = inline_parts[0], inline_parts[1]
                    i += 1
                else:
                    inner_lines, i = self._collect_fenced_directive(lines, i + 1)
                    combined_lines = ([tail] if tail else []) + inner_lines
                    q_raw, a_raw = _split_quiz_lines(combined_lines)
                out.append(self._render_quiz_block(q_raw, a_raw))
                continue

            # Custom directive: :::source <label> | <href> [| <note>] or :::source missing | <note>
            src_m = re.match(r"^:::source\s+(.+)$", stripped)
            if src_m:
                out.append(render_source_directive(src_m.group(1)))
                i += 1
                continue

            # Custom directive: :::widget <name>
            wid_m = re.match(r"^:::widget\s+([^\s]+)\s*$", stripped)
            if wid_m:
                wname = html.escape(wid_m.group(1).strip(), quote=True)
                out.append(f'<div class="sim-panel" data-widget="{wname}"></div>')
                i += 1
                continue

            # Custom directive: :::explain <Summary title> ... :::
            exp_m = re.match(r"^:::explain(?:\s+(.*))?$", stripped)
            if exp_m:
                summary_raw = (exp_m.group(1) or "Details").strip()
                inner_lines, i = self._collect_fenced_directive(lines, i + 1)
                sub_renderer = MarkdownRenderer(collect_toc=False, quiz_prefix=self._next_sub_prefix())
                inner_html = sub_renderer.render("\n".join(inner_lines))
                out.append(
                    f'<details class="explain"><summary>{render_inline(summary_raw)}</summary>'
                    f'<div class="explain-body">\n{inner_html}\n</div></details>'
                )
                continue

            # Horizontal rule
            if re.fullmatch(r"-{3,}|\*{3,}", stripped):
                out.append("<hr>")
                i += 1
                continue

            # Headings #..####
            hm = re.match(r"^(#{1,4})\s+(.*)$", stripped)
            if hm:
                level = len(hm.group(1))
                raw_text = hm.group(2).strip()
                slug = make_slug(raw_text, self.used_slugs)
                if self.collect_toc and level in (2, 3):
                    self.toc.append((level, slug, strip_markdown_plain(raw_text)))
                out.append(f'<h{level} id="{slug}">{render_inline(raw_text)}</h{level}>')
                i += 1
                continue

            # Display math block $$...$$
            if stripped.startswith("$$"):
                if stripped.endswith("$$") and len(stripped) > 4:
                    tex = stripped[2:-2].strip()
                    out.append(f'<div class="eq-block">$${html.escape(tex, quote=False)}$$</div>')
                    i += 1
                    continue
                math_lines = [stripped[2:]]
                i += 1
                while i < n and not lines[i].strip().endswith("$$"):
                    math_lines.append(lines[i])
                    i += 1
                if i < n:
                    tail = lines[i].strip()[:-2]
                    if tail:
                        math_lines.append(tail)
                    i += 1
                tex = "\n".join(math_lines).strip()
                out.append(f'<div class="eq-block">$${html.escape(tex, quote=False)}$$</div>')
                continue

            # Fenced code block ```
            if stripped.startswith("```"):
                lang = stripped[3:].strip()
                code_lines: List[str] = []
                i += 1
                while i < n and not lines[i].strip().startswith("```"):
                    code_lines.append(lines[i])
                    i += 1
                if i < n:
                    i += 1
                cls = f' class="language-{html.escape(lang, quote=True)}"' if lang else ""
                out.append(f"<pre><code{cls}>{html.escape(chr(10).join(code_lines))}</code></pre>")
                continue

            # Blockquote > ...
            if stripped.startswith(">"):
                bq_lines: List[str] = []
                while i < n and lines[i].strip().startswith(">"):
                    bq_lines.append(re.sub(r"^>\s?", "", lines[i].strip()))
                    i += 1
                bq_raw = "\n".join(bq_lines)
                box_cls = classify_callout(bq_raw)
                sub_renderer = MarkdownRenderer(collect_toc=False)
                inner_html = sub_renderer.render(bq_raw)
                out.append(f'<div class="{box_cls}">{inner_html}</div>')
                continue

            # GFM Table (math-safe)
            if "|" in stripped and i + 1 < n and is_table_sep(lines[i + 1]):
                headers = split_table_row(lines[i])
                i += 2
                rows: List[List[str]] = []
                while i < n and "|" in lines[i].strip() and lines[i].strip():
                    rows.append(split_table_row(lines[i]))
                    i += 1
                out.append(render_table(headers, rows))
                continue

            # Lists (unordered -/* or ordered 1.)
            if re.match(r"^\s*(?:[-*]|\d+\.)\s+", line):
                list_html, i = self._parse_list(lines, i)
                out.append(list_html)
                continue

            # Paragraph
            para_lines: List[str] = []
            while i < n:
                cur = lines[i]
                st = cur.strip()
                if (
                    not st
                    or st.startswith("#")
                    or st.startswith(">")
                    or st.startswith("$$")
                    or st.startswith("```")
                    or st.startswith(":::")
                    or re.fullmatch(r"-{3,}|\*{3,}", st)
                    or re.match(r"^\s*(?:[-*]|\d+\.)\s+", cur)
                    or ("|" in st and i + 1 < n and is_table_sep(lines[i + 1]))
                ):
                    break
                para_lines.append(st)
                i += 1
            # An unrecognized block marker is literal text. Always advance.
            if not para_lines:
                para_lines.append(stripped)
                i += 1
            para_text = " ".join(para_lines)
            out.append(f"<p>{render_inline(para_text)}</p>")

        return "\n".join(out)

    def _collect_fenced_directive(self, lines: List[str], start: int) -> Tuple[List[str], int]:
        """Collect lines inside a `:::...` block until the matching closing `:::`."""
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
            elif st.startswith(":::") and not (
                re.match(r"^:::(?:figure(?:\[(?:source|illustrative)\])?|widget|kicker|source|evidence)\b", st, re.IGNORECASE)
                or _is_inline_quiz_line(st)
            ):
                depth += 1
                inner.append(lines[i])
            else:
                inner.append(lines[i])
            i += 1
        return inner, i

    def _parse_list(
        self, lines: List[str], start: int, base_indent: Optional[int] = None
    ) -> Tuple[str, int]:
        n = len(lines)
        first_m = re.match(r"^(\s*)(?:([-*])|(\d+\.))\s+(.*)$", lines[start])
        assert first_m is not None
        if base_indent is None:
            base_indent = len(first_m.group(1))
        is_ordered = first_m.group(3) is not None
        tag = "ol" if is_ordered else "ul"
        items_html: List[str] = []
        i = start

        while i < n:
            line = lines[i]
            if not line.strip():
                j = i + 1
                while j < n and not lines[j].strip():
                    j += 1
                if j < n:
                    nm = re.match(r"^(\s*)(?:([-*])|(\d+\.))\s+", lines[j])
                    if nm and len(nm.group(1)) >= base_indent:
                        i = j
                        continue
                break

            m = re.match(r"^(\s*)(?:([-*])|(\d+\.))\s+(.*)$", line)
            if not m:
                break
            indent = len(m.group(1))
            if indent < base_indent:
                break
            if indent > base_indent:
                sub_html, i = self._parse_list(lines, i, indent)
                if items_html:
                    items_html[-1] = items_html[-1][:-5] + "\n" + sub_html + "</li>"
                else:
                    items_html.append(f"<li>{sub_html}</li>")
                continue

            if (m.group(3) is not None) != is_ordered:
                break

            item_parts = [render_inline(m.group(4).strip())]
            i += 1

            while i < n:
                cl = lines[i]
                cst = cl.strip()
                if not cst:
                    break
                c_indent = len(cl) - len(cl.lstrip(" "))
                sub_m = re.match(r"^(\s*)(?:([-*])|(\d+\.))\s+", cl)
                if sub_m:
                    if len(sub_m.group(1)) > base_indent:
                        sub_html, i = self._parse_list(lines, i, len(sub_m.group(1)))
                        item_parts.append(sub_html)
                        continue
                    break
                if c_indent > base_indent:
                    if cst.startswith("$$") and cst.endswith("$$") and len(cst) > 4:
                        tex = cst[2:-2].strip()
                        item_parts.append(f'<div class="eq-block">$${html.escape(tex, quote=False)}$$</div>')
                        i += 1
                    elif cst.startswith("$$"):
                        ml = [cst[2:]]
                        i += 1
                        while i < n and not lines[i].strip().endswith("$$"):
                            ml.append(lines[i].strip())
                            i += 1
                        if i < n:
                            tail = lines[i].strip()[:-2]
                            if tail:
                                ml.append(tail)
                            i += 1
                        tex = "\n".join(ml).strip()
                        item_parts.append(f'<div class="eq-block">$${html.escape(tex, quote=False)}$$</div>')
                    else:
                        item_parts.append(f"<p>{render_inline(cst)}</p>")
                        i += 1
                else:
                    break

            items_html.append("<li>" + "\n".join(item_parts) + "</li>")

        return f"<{tag}>\n" + "\n".join(items_html) + f"\n</{tag}>", i


def render_markdown(md_text: str) -> Tuple[str, List[Tuple[int, str, str]]]:
    """Render Markdown text into HTML and extract (level, slug_id, plain_title) TOC entries for h2/h3."""
    renderer = MarkdownRenderer(collect_toc=True)
    html_body = renderer.render(md_text)
    return html_body, renderer.toc
