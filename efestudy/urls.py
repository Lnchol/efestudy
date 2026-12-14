"""URL policy shared by Markdown rendering and final HTML validation."""

import re
from urllib.parse import SplitResult, unquote, urlsplit

_DEVICE_NAME = re.compile(r"(?i)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)")
_SAFE_SLUG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
_SAFE_HTML_PAGE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*\.html$")


def parse_link(value: str) -> SplitResult | None:
    """Return a permitted destination, or None for malformed or unsupported URLs."""
    if not value or value != value.strip() or re.search(r'[\x00-\x1f\x7f\\<>"]|%(?![0-9a-fA-F]{2})', value):
        return None
    try:
        parts = urlsplit(value)
        if parts.scheme in ("http", "https"):
            if not parts.hostname or parts.username is not None or any(c.isspace() for c in parts.netloc):
                return None
            # Accessing port also validates its syntax and range.
            if parts.port is None and parts.netloc.endswith(":"):
                return None
            return parts
        if parts.scheme in ("mailto", "tel"):
            return parts if parts.path and not parts.path.startswith("/") and not parts.netloc else None
        if parts.scheme or parts.netloc:
            return None
        path = unquote(parts.path, errors="strict")
    except ValueError:
        return None
    if path.startswith("/") or ":" in path.split("/", 1)[0] or ".." in path.split("/"):
        return None
    if re.search(r"[\x00-\x1f\x7f\\]", path):
        return None
    return parts


def parse_sibling_course_link(value: str) -> tuple[str, str, str] | None:
    """Parse a strictly scoped sibling-course link `../<course-slug>/<page>.html[#frag]`.

    Rejects percent-encoded traversal, multi-level parent traversal, non-HTML targets
    (such as PDFs), queries, schemes, and unsafe segment names.
    """
    if not value or value != value.strip() or re.search(r'[\x00-\x1f\x7f\\<>"]|%(?![0-9a-fA-F]{2})', value):
        return None
    try:
        parts = urlsplit(value)
        if parts.scheme or parts.netloc or parts.query:
            return None
        if "%" in parts.path:
            return None
        fragment = unquote(parts.fragment, errors="strict") if parts.fragment else ""
    except ValueError:
        return None
    if re.search(r"[\x00-\x1f\x7f\\]", fragment):
        return None
    segments = parts.path.split("/")
    if len(segments) != 3 or segments[0] != "..":
        return None
    slug, page = segments[1], segments[2]
    if not _SAFE_SLUG.fullmatch(slug) or slug.endswith(".") or _DEVICE_NAME.match(slug):
        return None
    if not _SAFE_HTML_PAGE.fullmatch(page) or _DEVICE_NAME.match(page):
        return None
    return slug, page, fragment
