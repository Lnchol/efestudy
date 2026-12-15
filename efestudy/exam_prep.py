"""Incremental exam-prep update engine for efestudy (Schema v1).

Pure Python 3.10+ standard library â€” zero external dependencies.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

SCHEMA_VERSION = 1

EVIDENCE_TIERS: Tuple[str, ...] = ("official", "recollection", "prediction")
EVIDENCE_RANK: Dict[str, int] = {
    "prediction": 1,
    "recollection": 2,
    "official": 3,
}

_TRACKING_QUERY_PARAMS = frozenset(
    {
        "fbclid",
        "gclid",
        "highlight",
        "order",
        "page",
        "ref",
        "session",
        "si",
        "sid",
        "sort",
        "source",
        "t",
    }
)

_PRIVATE_QUERY_PATTERN = re.compile(
    r"(?i)(?:file:///|[a-z]:[\\/]|/(?:users|home)/|\.pdf\b|[\r\n])"
)
_MAX_PUBLIC_TERM_LEN = 120


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format (seconds precision)."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def normalize_evidence_tier(tier: Optional[str]) -> str:
    """Validate and normalize an evidence tier string."""
    cleaned = str(tier or "prediction").strip().lower()
    if cleaned not in EVIDENCE_RANK:
        raise ValueError(
            f"Unsupported evidence_tier {tier!r}; expected one of: {', '.join(EVIDENCE_TIERS)}"
        )
    return cleaned


def normalize_url(url: str) -> str:
    """Normalize a forum/web URL by stripping trailing slashes, fragments, and query noise."""
    raw = str(url or "").strip()
    if not raw:
        return ""
    parts = urlsplit(raw)
    scheme = parts.scheme.lower() or "https"
    hostname = (parts.hostname or "").lower()
    port = parts.port
    if (scheme == "http" and port == 80) or (scheme == "https" and port == 443):
        port = None
    netloc = f"{hostname}:{port}" if port else hostname

    path = re.sub(r"/{2,}", "/", parts.path or "").rstrip("/")
    kept_query = sorted(
        (k.lower(), v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if not k.lower().startswith("utm_") and k.lower() not in _TRACKING_QUERY_PARAMS
    )
    query = urlencode(kept_query)
    return urlunsplit((scheme, netloc, path, query, ""))


def normalize_exam_term(term: Optional[str]) -> str:
    """Normalize exam term strings while keeping 'unknown' as 'unknown'."""
    raw = re.sub(r"\s+", " ", str(term or "").strip()).lower()
    if not raw or raw in {"unknown", "n/a", "none", "tbd", "?"}:
        return "unknown"

    # Winter term patterns: WS 2024/25, WS2024-25, Winter 2024/25, WiSe 24/25
    ws_m = re.fullmatch(
        r"(?:ws|wise|winter(?:\s+semester)?)\s*(\d{2,4})(?:\s*[/\-]\s*(\d{2,4}))?",
        raw,
    )
    if ws_m:
        y1 = ws_m.group(1)
        if len(y1) == 2:
            y1 = "20" + y1
        y2 = ws_m.group(2)
        if y2:
            y2_short = y2[-2:]
            return f"ws{y1}/{y2_short}"
        return f"ws{y1}"

    # Summer term patterns: SS 2025, SoSe 2025, Summer 2025
    ss_m = re.fullmatch(r"(?:ss|sose|summer(?:\s+semester)?)\s*(\d{2,4})", raw)
    if ss_m:
        year = ss_m.group(1)
        if len(year) == 2:
            year = "20" + year
        return f"ss{year}"

    return raw


def _validate_public_term(term: str, field_name: str) -> str:
    cleaned = str(term).strip()
    if not cleaned:
        return ""
    if len(cleaned) > _MAX_PUBLIC_TERM_LEN:
        raise ValueError(
            f"Privacy guard rejected {field_name}: term exceeds {_MAX_PUBLIC_TERM_LEN} characters"
        )
    if _PRIVATE_QUERY_PATTERN.search(cleaned):
        raise ValueError(
            f"Privacy guard rejected {field_name}: local paths, PDF references, or multi-line text are forbidden"
        )
    return cleaned


def build_public_queries(
    course_title: str,
    aliases: Sequence[str] = (),
    module_codes: Sequence[str] = (),
) -> List[str]:
    """Build deduplicated public search queries using ONLY configured public metadata.

    Never accepts arbitrary PDF text or local file paths.
    """
    raw_terms: List[Tuple[str, str]] = [("course_title", course_title)]
    for alias in aliases:
        raw_terms.append(("aliases", alias))
    for code in module_codes:
        raw_terms.append(("module_codes", code))

    seen: set[str] = set()
    queries: List[str] = []
    for field_name, raw in raw_terms:
        cleaned = _validate_public_term(raw, field_name)
        if not cleaned:
            continue
        key = cleaned.casefold()
        if key not in seen:
            seen.add(key)
            queries.append(cleaned)
    return queries


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _estimate_pdf_pages(path: Path) -> int:
    """Best-effort stdlib PDF page count estimate."""
    try:
        data = path.read_bytes()
    except OSError:
        return 0
    # Match `/Type /Page` but not `/Type /Pages`
    count = len(re.findall(rb"/Type\s*/Page(?![sA-Za-z])", data))
    return count


def scan_pdfs(
    pdf_dir: Optional[Path],
    previous_pdfs: Mapping[str, Mapping[str, Any]],
) -> Tuple[Dict[str, Dict[str, Any]], int, int]:
    """Scan pdf_dir for PDFs and detect changes by SHA-256 + file size.

    Returns (updated_pdf_map, pdfs_checked, pdfs_changed).
    """
    if pdf_dir is None or not pdf_dir.exists() or not pdf_dir.is_dir():
        preserved = {k: dict(v) for k, v in previous_pdfs.items()}
        return preserved, 0, 0

    pdf_root = pdf_dir.resolve()
    current_files = sorted(
        (p for p in pdf_root.rglob("*") if p.is_file() and p.suffix.lower() == ".pdf"),
        key=lambda p: p.relative_to(pdf_root).as_posix(),
    )

    updated: Dict[str, Dict[str, Any]] = {}
    pdfs_checked = 0
    pdfs_changed = 0

    for pdf_path in current_files:
        rel = pdf_path.relative_to(pdf_root).as_posix()
        pdfs_checked += 1
        st = pdf_path.stat()
        size = int(st.st_size)
        mtime = round(float(st.st_mtime), 3)
        sha256 = _sha256_file(pdf_path)

        prev = previous_pdfs.get(rel)
        if (
            prev is not None
            and prev.get("sha256") == sha256
            and prev.get("size") == size
        ):
            status = "unchanged"
            pages = int(prev.get("pages") or 0) or _estimate_pdf_pages(pdf_path)
        else:
            status = "added" if prev is None else "modified"
            pages = _estimate_pdf_pages(pdf_path)
            pdfs_changed += 1

        updated[rel] = {
            "sha256": sha256,
            "size": size,
            "mtime": mtime,
            "pages": pages,
            "status": status,
        }

    # Track removed PDFs if any previously existed
    for rel, prev in previous_pdfs.items():
        if rel not in updated:
            entry = dict(prev)
            if entry.get("status") != "removed":
                pdfs_changed += 1
            entry["status"] = "removed"
            updated[rel] = entry

    return updated, pdfs_checked, pdfs_changed


def _forum_dedup_key(record: Mapping[str, Any]) -> Tuple[str, str]:
    url = normalize_url(str(record.get("normalized_url") or record.get("url") or ""))
    term = normalize_exam_term(
        str(record.get("normalized_exam_term") or record.get("exam_term") or "unknown")
    )
    return (url, term)


def _canonical_forum_record(record: Mapping[str, Any]) -> Dict[str, Any]:
    url = str(record.get("url") or "").strip()
    norm_url = normalize_url(url)
    raw_term = str(record.get("exam_term") or "unknown").strip() or "unknown"
    norm_term = normalize_exam_term(raw_term)
    tier = normalize_evidence_tier(str(record.get("evidence_tier") or "recollection"))
    out: Dict[str, Any] = {
        "url": url or norm_url,
        "normalized_url": norm_url,
        "exam_term": raw_term if norm_term != "unknown" else "unknown",
        "normalized_exam_term": norm_term,
        "title": str(record.get("title") or "").strip(),
        "summary": str(record.get("summary") or "").strip(),
        "evidence_tier": tier,
    }
    if "source" in record and record["source"]:
        out["source"] = str(record["source"]).strip()
    if "topics" in record and isinstance(record["topics"], list):
        out["topics"] = [str(t).strip() for t in record["topics"] if str(t).strip()]
    return out


def merge_forum_records(
    existing: Sequence[Mapping[str, Any]],
    incoming: Sequence[Mapping[str, Any]],
) -> Tuple[List[Dict[str, Any]], int, int]:
    """Merge forum records deduplicated by (normalized_url, normalized_exam_term).

    Respects the non-downgrade guard on evidence_tier.
    Returns (merged_records, forum_new, forum_updated).
    """
    merged: List[Dict[str, Any]] = []
    by_key: Dict[Tuple[str, str], int] = {}

    for rec in existing:
        canon = _canonical_forum_record(rec)
        key = (canon["normalized_url"], canon["normalized_exam_term"])
        if key not in by_key:
            by_key[key] = len(merged)
            merged.append(canon)

    forum_new = 0
    forum_updated = 0

    for rec in incoming:
        canon = _canonical_forum_record(rec)
        key = (canon["normalized_url"], canon["normalized_exam_term"])
        if not key[0]:
            continue
        if key not in by_key:
            by_key[key] = len(merged)
            merged.append(canon)
            forum_new += 1
            continue

        idx = by_key[key]
        prev = merged[idx]
        prev_rank = EVIDENCE_RANK[prev["evidence_tier"]]
        new_rank = EVIDENCE_RANK[canon["evidence_tier"]]

        # Non-downgrade guard: never silently downgrade official/recollection to a lower tier
        if new_rank < prev_rank:
            continue

        candidate = dict(prev)
        for field in ("title", "summary", "source", "topics", "evidence_tier"):
            if field in canon and canon[field]:
                candidate[field] = canon[field]

        if candidate != prev:
            merged[idx] = candidate
            forum_updated += 1

    return merged, forum_new, forum_updated


def _canonical_practice_item(item: Mapping[str, Any]) -> Dict[str, Any]:
    tier = normalize_evidence_tier(str(item.get("evidence_tier") or "prediction"))
    raw_term = str(item.get("exam_term") or "unknown").strip() or "unknown"
    norm_term = normalize_exam_term(raw_term)
    out: Dict[str, Any] = {
        "evidence_tier": tier,
        "exam_term": raw_term if norm_term != "unknown" else "unknown",
        "format": str(item.get("format") or "short-answer").strip(),
        "priority": str(item.get("priority") or "medium").strip().lower(),
        "source_ref": str(item.get("source_ref") or "").strip(),
        "rationale": str(item.get("rationale") or "").strip(),
        "question": str(item.get("question") or "").strip(),
        "answer": str(item.get("answer") or "").strip(),
    }
    if item.get("id"):
        out["id"] = str(item["id"]).strip()
    return out


def _practice_item_key(item: Mapping[str, Any]) -> str:
    if item.get("id"):
        return f"id:{str(item['id']).strip().casefold()}"
    q = re.sub(r"\s+", " ", str(item.get("question") or "").strip()).casefold()
    ref = normalize_url(str(item.get("source_ref") or "")) or str(item.get("source_ref") or "").strip().casefold()
    return f"q:{q}|ref:{ref}"


def merge_practice_items(
    existing: Sequence[Mapping[str, Any]],
    incoming: Sequence[Mapping[str, Any]],
) -> List[Dict[str, Any]]:
    """Merge practice items while enforcing the non-downgrade guard.

    Never silently replaces or downgrades a verified `official` or `recollection`
    item with a `prediction` (or any lower tier).
    """
    merged: List[Dict[str, Any]] = []
    by_key: Dict[str, int] = {}

    for item in existing:
        canon = _canonical_practice_item(item)
        key = _practice_item_key(canon)
        if key not in by_key:
            by_key[key] = len(merged)
            merged.append(canon)

    for item in incoming:
        canon = _canonical_practice_item(item)
        key = _practice_item_key(canon)
        if key not in by_key:
            by_key[key] = len(merged)
            merged.append(canon)
            continue

        idx = by_key[key]
        prev = merged[idx]
        prev_rank = EVIDENCE_RANK[prev["evidence_tier"]]
        new_rank = EVIDENCE_RANK[canon["evidence_tier"]]

        # Non-downgrade guard: never replace/downgrade verified official or recollection with lower tier
        if new_rank < prev_rank:
            continue

        merged[idx] = canon

    return merged


def create_empty_snapshot(
    course_id: str,
    course_title: str,
    aliases: Sequence[str] = (),
    module_codes: Sequence[str] = (),
    checked_at: Optional[str] = None,
) -> Dict[str, Any]:
    """Create a fresh Schema v1 exam-prep.json structure."""
    return {
        "schema_version": SCHEMA_VERSION,
        "course_id": course_id,
        "course_title": course_title,
        "aliases": list(aliases),
        "module_codes": list(module_codes),
        "last_checked": checked_at or utc_now_iso(),
        "pdfs": {},
        "forum_records": [],
        "practice_items": [],
        "update_log": [],
    }


def load_snapshot(snapshot_path: Path) -> Optional[Dict[str, Any]]:
    """Load an existing exam-prep.json snapshot if it exists."""
    if not snapshot_path.is_file():
        return None
    data = json.loads(snapshot_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Invalid exam-prep snapshot (expected JSON object): {snapshot_path}")
    version = data.get("schema_version")
    if version != SCHEMA_VERSION:
        raise ValueError(f"Unsupported exam-prep schema_version {version!r}; expected {SCHEMA_VERSION}")
    return data


def save_snapshot(snapshot_path: Path, state: Mapping[str, Any]) -> None:
    """Persist exam-prep.json cleanly with UTF-8 encoding and trailing newline."""
    snapshot_path.parent.mkdir(parents=True, exist_ok=True)
    snapshot_path.write_text(
        json.dumps(state, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def _load_course_metadata(course_dir: Path) -> Dict[str, Any]:
    course_json = course_dir / "course.json"
    if not course_json.is_file():
        return {}
    raw = json.loads(course_json.read_text(encoding="utf-8"))
    meta = raw.get("course") if isinstance(raw, dict) else {}
    return meta if isinstance(meta, dict) else {}


ForumFetcher = Callable[[List[str]], Mapping[str, Any]]


def update_exam_prep(
    course_dir: Path,
    *,
    snapshot_path: Optional[Path] = None,
    pdf_dir: Optional[Path] = None,
    offline: bool = False,
    forum_fetcher: Optional[ForumFetcher] = None,
    incoming_forum_records: Optional[Sequence[Mapping[str, Any]]] = None,
    incoming_practice_items: Optional[Sequence[Mapping[str, Any]]] = None,
    course_id: Optional[str] = None,
    course_title: Optional[str] = None,
    aliases: Optional[Sequence[str]] = None,
    module_codes: Optional[Sequence[str]] = None,
    checked_at: Optional[str] = None,
) -> Dict[str, Any]:
    """Run an incremental exam-prep update and persist Schema v1 exam-prep.json.

    - Scans PDFs (SHA-256 + size) and only flags changed/new/removed files.
    - Builds public-only queries via `build_public_queries` (privacy guard).
    - Deduplicates forum records by `(normalized_url, normalized_exam_term)`.
    - Enforces non-downgrade guard on `official` / `recollection` items.
    - Retains last verified snapshot without data loss when offline or blocked.
    """
    course_dir = Path(course_dir)
    resolved_snapshot = Path(snapshot_path) if snapshot_path else course_dir / "exam-prep.json"
    timestamp = checked_at or utc_now_iso()

    existing = load_snapshot(resolved_snapshot)
    course_meta = _load_course_metadata(course_dir)

    resolved_id = (
        course_id
        or (existing.get("course_id") if existing else None)
        or str(course_meta.get("id") or course_meta.get("code") or course_dir.name)
    )
    resolved_title = (
        course_title
        or (existing.get("course_title") if existing else None)
        or str(course_meta.get("title") or resolved_id)
    )
    resolved_aliases = list(
        aliases
        if aliases is not None
        else (
            existing.get("aliases")
            if existing and existing.get("aliases") is not None
            else course_meta.get("aliases") or []
        )
    )
    resolved_codes = list(
        module_codes
        if module_codes is not None
        else (
            existing.get("module_codes")
            if existing and existing.get("module_codes") is not None
            else course_meta.get("module_codes")
            or ([course_meta["code"]] if course_meta.get("code") else [])
        )
    )

    state = (
        dict(existing)
        if existing is not None
        else create_empty_snapshot(
            resolved_id,
            resolved_title,
            aliases=resolved_aliases,
            module_codes=resolved_codes,
            checked_at=timestamp,
        )
    )
    state["schema_version"] = SCHEMA_VERSION
    state["course_id"] = resolved_id
    state["course_title"] = resolved_title
    state["aliases"] = resolved_aliases
    state["module_codes"] = resolved_codes

    # Privacy guard: validate and construct public-only queries from configured metadata
    queries = build_public_queries(resolved_title, resolved_aliases, resolved_codes)

    # 1. Incremental PDF scan
    resolved_pdf_dir = Path(pdf_dir) if pdf_dir is not None else (
        course_dir / "pdfs" if (course_dir / "pdfs").is_dir() else None
    )
    updated_pdfs, pdfs_checked, pdfs_changed = scan_pdfs(
        resolved_pdf_dir, state.get("pdfs") or {}
    )
    state["pdfs"] = updated_pdfs

    # 2. Forum & practice item updates (with offline / blocked snapshot retention)
    forum_new = 0
    forum_updated = 0
    forum_no_hit = 0
    forum_blocked = 0
    effective_offline = bool(offline)

    fetched_records: List[Mapping[str, Any]] = []
    fetched_practice: List[Mapping[str, Any]] = []

    if effective_offline:
        # Offline mode: skip remote lookups and retain verified snapshot intact
        pass
    elif forum_fetcher is not None:
        result = forum_fetcher(queries)
        if isinstance(result, Mapping):
            if result.get("offline"):
                effective_offline = True
            forum_no_hit += int(result.get("no_hit") or 0)
            forum_blocked += int(result.get("blocked") or 0)
            if not effective_offline and not result.get("blocked_all"):
                fetched_records.extend(result.get("forum_records") or [])
                fetched_practice.extend(result.get("practice_items") or [])
    else:
        if incoming_forum_records:
            fetched_records.extend(incoming_forum_records)
        if incoming_practice_items:
            fetched_practice.extend(incoming_practice_items)

    if not effective_offline:
        if fetched_records:
            merged_forum, forum_new, forum_updated = merge_forum_records(
                state.get("forum_records") or [], fetched_records
            )
            state["forum_records"] = merged_forum
        if fetched_practice:
            state["practice_items"] = merge_practice_items(
                state.get("practice_items") or [], fetched_practice
            )

    summary_parts = [
        f"PDFs checked: {pdfs_checked} ({pdfs_changed} changed)",
        f"Forum: +{forum_new} new, {forum_updated} updated",
    ]
    if forum_no_hit:
        summary_parts.append(f"{forum_no_hit} no-hit")
    if forum_blocked:
        summary_parts.append(f"{forum_blocked} blocked (retained verified snapshot)")
    if effective_offline:
        summary_parts.append("offline mode (retained verified snapshot)")

    log_entry = {
        "checked_at": timestamp,
        "pdfs_checked": pdfs_checked,
        "pdfs_changed": pdfs_changed,
        "forum_new": forum_new,
        "forum_updated": forum_updated,
        "forum_no_hit": forum_no_hit,
        "forum_blocked": forum_blocked,
        "offline": effective_offline,
        "summary": "; ".join(summary_parts),
    }

    update_log = list(state.get("update_log") or [])
    update_log.append(log_entry)
    state["update_log"] = update_log
    state["last_checked"] = timestamp

    save_snapshot(resolved_snapshot, state)
    return state
