"""Client-side search index writer (100% file:// offline safe)."""

from __future__ import annotations

import json
from pathlib import Path


def write_search_index(records: list[dict], out_path: Path) -> None:
    """Serialize search records to a JS global safe for offline file:// loading."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(records, ensure_ascii=False, separators=(",", ":"))
    # Prevent accidental </script> breakout while staying 100% valid JSON
    payload = payload.replace("</", "<\\/")
    out_path.write_text(f"window.EFESTUDY_INDEX = {payload};\n", encoding="utf-8")
