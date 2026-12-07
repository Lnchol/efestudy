"""Oral-exam Q&A Markdown parser and interactive drill-card renderer.

Pure Python 3.10+ standard library — zero external dependencies.
"""

from __future__ import annotations

import html
import re
from typing import Dict, List, Optional, Tuple

from efestudy.markdown_engine import make_slug, render_inline, strip_markdown_plain

TIER_LABELS: Dict[str, str] = {
    "1": "Tier 1 · What Is This?",
    "2": "Tier 2 · How Did We Achieve This?",
    "3": "Tier 3 · Why Did We Write This?",
}


def _parse_qa_structure(md_text: str, lecture_id: str) -> List[Dict]:
    """Parse Tier 1/2/3 sections and Q# cards from Q&A Markdown."""
    lines = md_text.splitlines()
    n = len(lines)
    i = 0

    tiers: List[Dict] = []
    current_tier: Optional[Dict] = None
    current_q: Optional[Dict] = None
    current_field: Optional[str] = None

    while i < n:
        stripped = lines[i].strip()

        # Tier heading: ## Tier 1 ...
        tm = re.match(r"^##\s+(Tier\s+(\d+).*)$", stripped, re.IGNORECASE)
        if tm:
            current_tier = {
                "num": tm.group(2),
                "heading": tm.group(1).strip(),
                "questions": [],
            }
            tiers.append(current_tier)
            current_q = None
            current_field = None
            i += 1
            continue

        # Question heading: ### Q1. Title
        qm = re.match(r"^###\s+Q(\d+)(?:[\.\:\-–—]\s*|\s+)(.*)$", stripped, re.IGNORECASE)
        if qm:
            if current_tier is None:
                current_tier = {"num": "1", "heading": "Tier 1", "questions": []}
                tiers.append(current_tier)
            q_num = int(qm.group(1))
            current_q = {
                "num": q_num,
                "qa_id": f"{lecture_id}-Q{q_num}",
                "tier": current_tier["num"],
                "title": qm.group(2).strip(),
                "prompt": [],
                "spoken": [],
                "equations": [],
                "trap": [],
            }
            current_tier["questions"].append(current_q)
            current_field = None
            i += 1
            continue

        if current_q is None:
            i += 1
            continue

        if not stripped or stripped == "---":
            i += 1
            continue

        # Bullet field headers inside a question
        fm_q = re.match(r"^[-*]\s*\*\*Question:\*\*\s*(.*)$", stripped, re.IGNORECASE)
        fm_s = re.match(r"^[-*]\s*\*\*30-Second Spoken Answer:\*\*\s*(.*)$", stripped, re.IGNORECASE)
        fm_e = re.match(
            r"^[-*]\s*\*\*(?:Core Principle\s*(?:&|and)\s*Formula|Key Equations?\s*/?\s*Numbers?|Key Formula):\*\*\s*(.*)$",
            stripped,
            re.IGNORECASE,
        )
        fm_t = re.match(r"^[-*]\s*\*\*Trap to Avoid:\*\*\s*(.*)$", stripped, re.IGNORECASE)

        if fm_q:
            current_field = "prompt"
            if fm_q.group(1).strip():
                current_q["prompt"].append(fm_q.group(1).strip())
        elif fm_s:
            current_field = "spoken"
            val = re.sub(r"^>\s?", "", fm_s.group(1).strip())
            if val:
                current_q["spoken"].append(val)
        elif fm_e:
            current_field = "equations"
            if fm_e.group(1).strip():
                current_q["equations"].append(fm_e.group(1).strip())
        elif fm_t:
            current_field = "trap"
            if fm_t.group(1).strip():
                current_q["trap"].append(fm_t.group(1).strip())
        else:
            if current_field == "spoken":
                cleaned = re.sub(r"^>\s?", "", stripped)
                if cleaned:
                    current_q["spoken"].append(cleaned)
            elif current_field in ("equations", "trap", "prompt"):
                current_q[current_field].append(stripped)

        i += 1

    return tiers


def _format_field_items(items: List[str]) -> str:
    if not items:
        return "<p></p>"
    bullet_items = [re.sub(r"^[-*]\s+", "", x) for x in items if re.match(r"^[-*]\s+", x)]
    if len(bullet_items) == len(items):
        lis = "".join(f"<li>{render_inline(b)}</li>" for b in bullet_items)
        return f"<ul>{lis}</ul>"
    parts: List[str] = []
    for x in items:
        if x.startswith("$$") and x.endswith("$$") and len(x) > 4:
            tex = x[2:-2].strip()
            parts.append(f'<div class="eq-block">$${html.escape(tex, quote=False)}$$</div>')
        elif re.match(r"^[-*]\s+", x):
            parts.append(f"<p>&bull; {render_inline(re.sub(r'^[-*]\s+', '', x))}</p>")
        else:
            parts.append(f"<p>{render_inline(x)}</p>")
    return "\n".join(parts)


def render_qa_markdown(md_text: str, lecture_id: str) -> Tuple[str, List[Dict]]:
    """Render Q&A Markdown into interactive drill-card HTML and structured card records.

    Returns:
        (html_body, card_records)
    """
    tiers = _parse_qa_structure(md_text, lecture_id)
    total_qs = sum(len(t["questions"]) for t in tiers)
    tier_counts: Dict[str, int] = {"1": 0, "2": 0, "3": 0}
    for t in tiers:
        tier_counts[t["num"]] = tier_counts.get(t["num"], 0) + len(t["questions"])

    toolbar_html = f"""      <div class="qa-toolbar" role="region" aria-label="Question filters and progress">
        <div class="tier-filters">
          <button type="button" class="tier-btn active" data-tier="all">All ({total_qs})</button>
          <button type="button" class="tier-btn" data-tier="1">What Is This? ({tier_counts.get('1', 0)})</button>
          <button type="button" class="tier-btn" data-tier="2">How Did We Achieve This? ({tier_counts.get('2', 0)})</button>
          <button type="button" class="tier-btn" data-tier="3">Why Did We Write This? ({tier_counts.get('3', 0)})</button>
        </div>
        <div class="qa-toolbar-right">
          <button type="button" id="unmastered-btn" class="tool-btn">Unmastered Only</button>
          <button type="button" id="shuffle-btn" class="tool-btn">Shuffle Oral Drill</button>
          <button type="button" id="reveal-all-btn" class="tool-btn">Reveal All</button>
          <span id="mastery-counter">0 / {total_qs} mastered</span>
        </div>
      </div>
      <div id="shuffle-banner" class="shuffle-banner" hidden></div>"""

    used_slugs: Dict[str, int] = {}
    sections_html: List[str] = [toolbar_html]
    card_records: List[Dict] = []

    for tier in tiers:
        tnum = tier["num"]
        t_slug = make_slug(tier["heading"], used_slugs)
        sections_html.append(f'<h2 id="{t_slug}">{render_inline(tier["heading"])}</h2>')

        for q in tier["questions"]:
            q_slug = make_slug(f"q{q['num']}", used_slugs)
            q_heading_text = f"Q{q['num']}. {q['title']}"

            prompt_text = " ".join(q["prompt"])
            prompt_html = (
                f'        <p class="muted">{render_inline(prompt_text)}</p>\n'
                if prompt_text
                else ""
            )

            spoken_text = " ".join(q["spoken"])
            eq_html = _format_field_items(q["equations"])
            trap_text = " ".join(q["trap"])

            tier_label = html.escape(TIER_LABELS.get(tnum, f"Tier {tnum}"))
            qa_id_esc = html.escape(q["qa_id"], quote=True)

            card_html = f"""      <article class="qa-card" data-tier="{html.escape(tnum, quote=True)}" data-qa-id="{qa_id_esc}">
        <div class="qa-card-head">
          <span class="tier-pill tier-{html.escape(tnum, quote=True)}">{tier_label}</span>
          <span class="mono muted">{qa_id_esc}</span>
        </div>
        <h3 id="{q_slug}" class="qa-question">{render_inline(q_heading_text)}</h3>
{prompt_html}        <div class="qa-actions">
          <button type="button" class="qa-reveal-btn" aria-expanded="false">Show Model Answer</button>
        </div>
        <div class="qa-body">
          <div class="box-fund">
            <span class="box-title">30-Second Spoken Answer</span>
            <p>{render_inline(spoken_text)}</p>
          </div>
          <div class="box-note">
            <span class="box-title">Core Principle &amp; Formula</span>
            {eq_html}
          </div>
          <div class="box-trap">
            <span class="box-title">Trap to Avoid</span>
            <p>{render_inline(trap_text)}</p>
          </div>
          <label class="mastery-check"><input type="checkbox"> Mastered</label>
        </div>
      </article>"""
            sections_html.append(card_html)

            plain_title = strip_markdown_plain(q_heading_text)
            plain_prompt = strip_markdown_plain(prompt_text)
            plain_spoken = strip_markdown_plain(spoken_text)
            plain_eq = strip_markdown_plain(" ".join(q["equations"]))
            plain_trap = strip_markdown_plain(trap_text)
            combined_text = " ".join(
                part for part in (plain_title, plain_prompt, plain_spoken, plain_eq, plain_trap) if part
            )
            snippet_src = plain_prompt or plain_spoken or plain_eq
            snippet = (snippet_src[:180] + "…") if len(snippet_src) > 180 else snippet_src

            card_records.append(
                {
                    "id": q["qa_id"],
                    "slug": q_slug,
                    "tier_slug": t_slug,
                    "tier_heading": strip_markdown_plain(tier["heading"]),
                    "num": q["num"],
                    "tier": tnum,
                    "title": plain_title,
                    "prompt": plain_prompt,
                    "spoken": plain_spoken,
                    "equations": plain_eq,
                    "trap": plain_trap,
                    "snippet": snippet,
                    "text": combined_text,
                }
            )

    return "\n".join(sections_html), card_records
