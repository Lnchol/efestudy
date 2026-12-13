"""Static HTML5 output validator for efestudy dist directories.

Pure Python 3.10+ standard library — zero external dependencies.
"""

from __future__ import annotations

import json
import re
from html.parser import HTMLParser
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import unquote

from efestudy import output
from efestudy.urls import parse_link

REQUIRED_ASSETS: Tuple[str, ...] = (
    "assets/search-index.js",
    "assets/theme.css",
    "assets/report.css",
    "assets/report.js",
    "assets/deck.css",
    "assets/deck.js",
    "assets/fonts/fonts.css",
    "assets/katex/katex.min.css",
    "assets/katex/katex.min.js",
    "assets/katex/contrib/auto-render.min.js",
)


class _DistAuditParser(HTMLParser):
    """HTML5 structural, link, tag-balance, and math-delimiter auditor."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.refs: List[str] = []
        self.svg_depth: int = 0
        self.svg_underflow: bool = False
        self.section_depth: int = 0
        self.section_underflow: bool = False
        self.skip_text_depth: int = 0
        self.visible_text_chunks: List[str] = []

    def _record_attrs(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        d = dict(attrs)
        if tag in ("a", "link", "area") and d.get("href"):
            self.refs.append(d["href"] or "")
        if tag in ("script", "img", "source", "iframe", "embed", "audio", "video") and d.get("src"):
            self.refs.append(d["src"] or "")

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        self._record_attrs(t, attrs)
        if t in ("code", "pre", "script", "style"):
            self.skip_text_depth += 1
        elif t == "svg":
            self.svg_depth += 1
        elif t == "section":
            self.section_depth += 1

    def handle_startendtag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._record_attrs(tag.lower(), attrs)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("code", "pre", "script", "style"):
            if self.skip_text_depth > 0:
                self.skip_text_depth -= 1
        elif t == "svg":
            self.svg_depth -= 1
            if self.svg_depth < 0:
                self.svg_underflow = True
        elif t == "section":
            self.section_depth -= 1
            if self.section_depth < 0:
                self.section_underflow = True

    def handle_data(self, data: str) -> None:
        if self.skip_text_depth == 0:
            self.visible_text_chunks.append(data)


def validate_dist(dist_dir: Path) -> Tuple[bool, List[str]]:
    """Validate a built efestudy dist directory.

    Returns:
        (ok, errors) where ok is True iff errors is empty.
    """
    try:
        dist_dir = output.checked_path(dist_dir)
        files = output.inventory(dist_dir)
    except (OSError, ValueError) as exc:
        return False, [str(exc)]
    errors: List[str] = []

    if not dist_dir.exists() or not dist_dir.is_dir():
        return False, [f"Distribution directory does not exist: {dist_dir}"]

    try:
        output.verify(files)
    except (OSError, ValueError) as exc:
        errors.append(str(exc))

    # 1. Verify required core assets exist
    for rel_asset in REQUIRED_ASSETS:
        asset_path = dist_dir / rel_asset
        if not asset_path.is_file():
            errors.append(f"Missing required asset: {rel_asset}")

    # 2. Validate assets/search-index.js syntax & JSON payload
    search_idx_path = dist_dir / "assets" / "search-index.js"
    if search_idx_path.is_file():
        raw_idx = search_idx_path.read_text(encoding="utf-8").strip()
        prefix = "window.EFESTUDY_INDEX = "
        if not raw_idx.startswith(prefix) or not raw_idx.endswith(";"):
            errors.append("assets/search-index.js must start with 'window.EFESTUDY_INDEX = ' and end with ';'")
        else:
            json_body = raw_idx[len(prefix) : -1].strip()
            try:
                parsed = json.loads(json_body)
                if not isinstance(parsed, list):
                    errors.append("assets/search-index.js JSON payload must be a list")
            except json.JSONDecodeError as exc:
                errors.append(f"assets/search-index.js contains invalid JSON: {exc}")

    # 3. Audit all HTML files in dist_dir
    html_files = [path for name, path in files.items() if name.endswith(".html")]
    if not html_files:
        errors.append(f"No .html files found in {dist_dir}")

    for html_file in html_files:
        rel_name = str(html_file.relative_to(dist_dir)).replace("\\", "/")
        raw_html = html_file.read_text(encoding="utf-8")

        parser = _DistAuditParser()
        parser.feed(raw_html)
        parser.close()

        # 3a. Local href/src resolution
        for ref in parser.refs:
            parts = parse_link(ref)
            if parts is None:
                errors.append(f"{rel_name}: unsupported or malformed reference {ref!r}")
                continue
            if parts.scheme or not parts.path:
                continue
            target = html_file.parent / unquote(parts.path)
            if not target.is_relative_to(dist_dir) or target.relative_to(dist_dir).as_posix() not in files:
                errors.append(f"{rel_name}: broken local reference '{ref}'")

        # 3b. Balanced <svg> and <section> tags
        if parser.svg_underflow or parser.svg_depth != 0:
            errors.append(f"{rel_name}: unbalanced <svg> tags (final depth={parser.svg_depth})")
        if parser.section_underflow or parser.section_depth != 0:
            errors.append(f"{rel_name}: unbalanced <section> tags (final depth={parser.section_depth})")

        # 3c. Even display $$ and inline $ parity outside code/pre/script/style
        vis = "\n".join(parser.visible_text_chunks)
        disp_tokens = re.findall(r"(?<!\\)\$\$", vis)
        if len(disp_tokens) % 2 != 0:
            errors.append(f"{rel_name}: odd number of display '$$' delimiters ({len(disp_tokens)})")
        vis_no_disp = re.sub(r"(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$", "", vis)
        inline_tokens = re.findall(r"(?<!\\)\$", vis_no_disp)
        if len(inline_tokens) % 2 != 0:
            errors.append(f"{rel_name}: odd number of inline '$' delimiters ({len(inline_tokens)})")

    return len(errors) == 0, errors
