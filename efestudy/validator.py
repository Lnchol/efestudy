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
from efestudy.urls import parse_link, parse_sibling_course_link

REQUIRED_ASSETS: Tuple[str, ...] = (
    "assets/search-index.js",
    "assets/theme.css",
    "assets/focus-timer.css",
    "assets/focus-timer.js",
    "assets/annotations.css",
    "assets/annotations.js",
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

    def __init__(self, public_demo: bool = False) -> None:
        super().__init__(convert_charrefs=True)
        self.public_demo = public_demo
        self.refs: list[tuple[str, str]] = []
        self.anchors: set[str] = set()
        self.slides = 0
        self.svg_depth: int = 0
        self.svg_underflow: bool = False
        self.section_depth: int = 0
        self.section_underflow: bool = False
        self.skip_text_depth: int = 0
        self.visible_text_chunks: List[str] = []

    def _record_attrs(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        d = dict(attrs)
        if not self.public_demo:
            if tag in ("a", "link", "area") and d.get("href"):
                self.refs.append(("link", d["href"]))
            if tag in ("script", "img", "source", "iframe", "embed", "audio", "video") and d.get("src"):
                self.refs.append(("asset", d["src"]))
            return
        if d.get("id"):
            self.anchors.add(d["id"])
        if tag == "section" and "slide" in (d.get("class") or "").split():
            self.slides += 1
            self.anchors.update((str(self.slides), f"slide-{self.slides}"))
        for attr in ("href", "src", "poster", "xlink:href", "srcset", "imagesrcset"):
            if attr in d:
                kind = "link" if tag in ("a", "area") and attr == "href" else f"{tag}.{attr}"
                self.refs.append((kind, d[attr] or ""))
        if tag == "object" and "data" in d:
            self.refs.append(("object.data", d["data"] or ""))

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


def validate_dist(dist_dir: Path, *, public_demo: bool = False) -> Tuple[bool, List[str]]:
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
        output.verify(files, output.PUBLIC if public_demo else None)
    except (OSError, ValueError) as exc:
        if public_demo:
            return False, [f"Public demo inventory: {exc}"]
        errors.append(str(exc))

    # 1. Verify required core assets exist
    for rel_asset in REQUIRED_ASSETS:
        asset_path = dist_dir / rel_asset
        if not asset_path.is_file():
            errors.append(f"Missing required asset: {rel_asset}")

    # 2. Validate assets/search-index.js syntax & JSON payload
    search_urls = []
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
                elif public_demo:
                    for i, record in enumerate(parsed):
                        url = record.get("url") if isinstance(record, dict) else None
                        if not isinstance(url, str) or not url:
                            errors.append(f"assets/search-index.js: missing URL at record {i}")
                        else:
                            search_urls.append(url)
            except json.JSONDecodeError as exc:
                errors.append(f"assets/search-index.js contains invalid JSON: {exc}")

    # 3. Audit all HTML files in dist_dir
    html_files = [path for name, path in files.items() if name.endswith(".html")]
    if not html_files:
        errors.append(f"No .html files found in {dist_dir}")

    anchors = {}
    fragments = []
    sibling_anchors = {}

    def check_ref(source, kind, ref):
        parts = parse_link(ref)
        if parts is None:
            if not public_demo and kind == "link":
                sibling = parse_sibling_course_link(ref)
                if sibling is not None:
                    slug, page_name, fragment = sibling
                    try:
                        sibling_dir = output.checked_path(dist_dir.parent / slug)
                        sibling_file = output.checked_path(sibling_dir / page_name)
                    except (OSError, ValueError):
                        errors.append(f"{source}: unsafe cross-course reference {ref!r}")
                        return
                    if not sibling_file.is_relative_to(sibling_dir) or not sibling_file.is_file():
                        errors.append(f"{source}: broken cross-course reference {ref!r}")
                        return
                    if fragment:
                        if sibling_file not in sibling_anchors:
                            sp = _DistAuditParser(public_demo=True)
                            sp.feed(sibling_file.read_text(encoding="utf-8"))
                            sp.close()
                            sibling_anchors[sibling_file] = sp.anchors
                        if fragment not in sibling_anchors[sibling_file]:
                            errors.append(f"{source}: missing fragment in cross-course reference {ref!r}")
                    return
            errors.append(f"{source}: unsupported or malformed reference {ref!r}")
            return
        if parts.scheme:
            if public_demo and kind != "link":
                errors.append(f"{source}: {kind} must be local: {ref!r}")
            return
        base = Path() if kind == "search" else Path(source).parent
        target = (base / unquote(parts.path)).as_posix() if parts.path else source
        if kind == "search" and not target.endswith(".html"):
            errors.append(f"{source}: invalid search destination {ref!r}")
        elif target not in files:
            errors.append(f"{source}: broken local reference {ref!r}")
        elif public_demo and parts.fragment and target.endswith(".html"):
            fragments.append((source, ref, target, unquote(parts.fragment)))

    for html_file in html_files:
        rel_name = str(html_file.relative_to(dist_dir)).replace("\\", "/")
        raw_html = html_file.read_text(encoding="utf-8")

        parser = _DistAuditParser(public_demo)
        parser.feed(raw_html)
        parser.close()

        # 3a. Local href/src resolution
        anchors[rel_name] = parser.anchors
        for kind, ref in parser.refs:
            if kind.endswith("srcset"):
                for candidate in ref.split(","):
                    check_ref(rel_name, kind, re.split(r"\s+", candidate.strip(), maxsplit=1)[0])
            else:
                check_ref(rel_name, kind, ref)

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

    for url in search_urls:
        check_ref("assets/search-index.js", "search", url)
    if public_demo:
        for name, path in files.items():
            if name.endswith(".css"):
                css = re.sub(r"/\*.*?\*/", "", path.read_text(encoding="utf-8"), flags=re.S)
                for ref in re.findall(r"""(?:url\(\s*["']?|@import\s+["'])([^"')]+)""", css, re.I):
                    check_ref(name, "stylesheet asset", ref.strip())
    for source, ref, target, fragment in fragments:
        if fragment not in anchors[target]:
            errors.append(f"{source}: missing fragment in {ref!r}")
    return len(errors) == 0, errors
