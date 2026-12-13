"""URL policy shared by Markdown rendering and final HTML validation."""

import re
from urllib.parse import SplitResult, unquote, urlsplit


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
