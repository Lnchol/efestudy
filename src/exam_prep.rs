//! Incremental exam-prep update engine for efestudy (Schema v1).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::json::{self, JsonValue};
use crate::sha256;
use crate::urls::{percent_decode_strict, urlsplit};

pub const SCHEMA_VERSION: i64 = 1;
pub const EVIDENCE_TIERS: [&str; 3] = ["official", "recollection", "prediction"];
const MAX_PUBLIC_TERM_LEN: usize = 120;

const TRACKING_QUERY_PARAMS: &[&str] = &[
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
];

pub fn evidence_rank(tier: &str) -> Option<u8> {
    match tier {
        "prediction" => Some(1),
        "recollection" => Some(2),
        "official" => Some(3),
        _ => None,
    }
}

pub fn utc_now_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    format_unix_utc(secs)
}

fn format_unix_utc(secs: i64) -> String {
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    // Howard Hinnant's civil-from-days algorithm
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if m <= 2 { 1 } else { 0 };

    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        year, m, d, hour, minute, second
    )
}

pub fn normalize_evidence_tier(tier: Option<&str>) -> Result<String, String> {
    let cleaned = tier.unwrap_or("prediction").trim().to_ascii_lowercase();
    if evidence_rank(&cleaned).is_some() {
        Ok(cleaned)
    } else {
        Err(format!(
            "Unsupported evidence_tier {:?}; expected one of: {}",
            tier.unwrap_or(""),
            EVIDENCE_TIERS.join(", ")
        ))
    }
}

fn url_encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn parse_qsl_keep_blank(query: &str) -> Vec<(String, String)> {
    if query.is_empty() {
        return Vec::new();
    }
    let mut pairs = Vec::new();
    for part in query.split('&') {
        if part.is_empty() {
            continue;
        }
        let (raw_k, raw_v) = match part.split_once('=') {
            Some((k, v)) => (k, v),
            None => (part, ""),
        };
        let k_plus = raw_k.replace('+', " ");
        let v_plus = raw_v.replace('+', " ");
        let k = percent_decode_strict(&k_plus).unwrap_or(k_plus);
        let v = percent_decode_strict(&v_plus).unwrap_or(v_plus);
        pairs.push((k, v));
    }
    pairs
}

fn collapse_slashes(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    let mut prev_slash = false;
    for ch in path.chars() {
        if ch == '/' {
            if !prev_slash {
                out.push('/');
            }
            prev_slash = true;
        } else {
            out.push(ch);
            prev_slash = false;
        }
    }
    out.trim_end_matches('/').to_string()
}

pub fn normalize_url(url: &str) -> String {
    let raw = url.trim();
    if raw.is_empty() {
        return String::new();
    }
    let parts = urlsplit(raw);
    let scheme = if parts.scheme.is_empty() {
        "https".to_string()
    } else {
        parts.scheme.to_ascii_lowercase()
    };

    let hostname = parts.hostname().unwrap_or_default();
    let port_opt = if let Some((_, p_str)) = parts.netloc.rsplit_once(':') {
        if !parts.netloc.ends_with(']') {
            p_str.parse::<u16>().ok()
        } else {
            None
        }
    } else {
        None
    };

    let port = match (scheme.as_str(), port_opt) {
        ("http", Some(80)) | ("https", Some(443)) => None,
        (_, p) => p,
    };

    let netloc = match port {
        Some(p) if !hostname.is_empty() => format!("{}:{}", hostname, p),
        _ => hostname,
    };

    let path = collapse_slashes(&parts.path);
    let mut kept_query: Vec<(String, String)> = parse_qsl_keep_blank(&parts.query)
        .into_iter()
        .filter_map(|(k, v)| {
            let kl = k.to_ascii_lowercase();
            if kl.starts_with("utm_") || TRACKING_QUERY_PARAMS.contains(&kl.as_str()) {
                None
            } else {
                Some((kl, v))
            }
        })
        .collect();
    kept_query.sort();

    let query_str = kept_query
        .into_iter()
        .map(|(k, v)| format!("{}={}", url_encode_component(&k), url_encode_component(&v)))
        .collect::<Vec<_>>()
        .join("&");

    let mut out = format!("{}://{}", scheme, netloc);
    if !path.is_empty() {
        if !path.starts_with('/') {
            out.push('/');
        }
        out.push_str(&path);
    }
    if !query_str.is_empty() {
        out.push('?');
        out.push_str(&query_str);
    }
    out
}

fn collapse_ws_lower(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

pub fn normalize_exam_term(term: Option<&str>) -> String {
    let raw = collapse_ws_lower(term.unwrap_or(""));
    if raw.is_empty() || matches!(raw.as_str(), "unknown" | "n/a" | "none" | "tbd" | "?") {
        return "unknown".to_string();
    }

    // Winter term patterns: ws, wise, winter, winter semester
    let ws_rest = raw
        .strip_prefix("winter semester")
        .or_else(|| raw.strip_prefix("winter"))
        .or_else(|| raw.strip_prefix("wise"))
        .or_else(|| raw.strip_prefix("ws"));
    if let Some(rest) = ws_rest {
        let trimmed = rest.trim();
        let (y1, y2) = if let Some((a, b)) = trimmed.split_once('/') {
            (a.trim(), Some(b.trim()))
        } else if let Some((a, b)) = trimmed.split_once('-') {
            (a.trim(), Some(b.trim()))
        } else {
            (trimmed, None)
        };
        if (2..=4).contains(&y1.len()) && y1.bytes().all(|b| b.is_ascii_digit()) {
            let full_y1 = if y1.len() == 2 {
                format!("20{}", y1)
            } else {
                y1.to_string()
            };
            if let Some(y2_str) = y2 {
                if (2..=4).contains(&y2_str.len()) && y2_str.bytes().all(|b| b.is_ascii_digit()) {
                    let y2_short = &y2_str[y2_str.len() - 2..];
                    return format!("ws{}/{}", full_y1, y2_short);
                }
            } else {
                return format!("ws{}", full_y1);
            }
        }
    }

    // Summer term patterns: ss, sose, summer, summer semester
    let ss_rest = raw
        .strip_prefix("summer semester")
        .or_else(|| raw.strip_prefix("summer"))
        .or_else(|| raw.strip_prefix("sose"))
        .or_else(|| raw.strip_prefix("ss"));
    if let Some(rest) = ss_rest {
        let trimmed = rest.trim();
        if (2..=4).contains(&trimmed.len()) && trimmed.bytes().all(|b| b.is_ascii_digit()) {
            let full_year = if trimmed.len() == 2 {
                format!("20{}", trimmed)
            } else {
                trimmed.to_string()
            };
            return format!("ss{}", full_year);
        }
    }

    raw
}

fn contains_private_query_pattern(s: &str) -> bool {
    let bytes = s.as_bytes();
    let len = bytes.len();
    for i in 0..len {
        let b = bytes[i];
        if b == b'\r' || b == b'\n' {
            return true;
        }
        if b.eq_ignore_ascii_case(&b'f')
            && i + 8 <= len
            && bytes[i..i + 8].eq_ignore_ascii_case(b"file:///")
        {
            return true;
        }
        if b.is_ascii_alphabetic()
            && i + 2 < len
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'/' || bytes[i + 2] == b'\\')
        {
            return true;
        }
        if b == b'/' {
            if i + 7 <= len && bytes[i..i + 7].eq_ignore_ascii_case(b"/users/") {
                return true;
            }
            if i + 6 <= len && bytes[i..i + 6].eq_ignore_ascii_case(b"/home/") {
                return true;
            }
        }
        if b == b'.' && i + 4 <= len && bytes[i..i + 4].eq_ignore_ascii_case(b".pdf") {
            let next = bytes.get(i + 4).copied();
            let is_word = matches!(next, Some(c) if c.is_ascii_alphanumeric() || c == b'_');
            if !is_word {
                return true;
            }
        }
    }
    false
}

fn validate_public_term(term: &str, field_name: &str) -> Result<String, String> {
    let cleaned = term.trim();
    if cleaned.is_empty() {
        return Ok(String::new());
    }
    if cleaned.chars().count() > MAX_PUBLIC_TERM_LEN {
        return Err(format!(
            "Privacy guard rejected {}: term exceeds {} characters",
            field_name, MAX_PUBLIC_TERM_LEN
        ));
    }
    if contains_private_query_pattern(cleaned) {
        return Err(format!(
            "Privacy guard rejected {}: local paths, PDF references, or multi-line text are forbidden",
            field_name
        ));
    }
    Ok(cleaned.to_string())
}

pub fn build_public_queries(
    course_title: &str,
    aliases: &[String],
    module_codes: &[String],
) -> Result<Vec<String>, String> {
    let mut raw_terms: Vec<(&str, &str)> = vec![("course_title", course_title)];
    for alias in aliases {
        raw_terms.push(("aliases", alias.as_str()));
    }
    for code in module_codes {
        raw_terms.push(("module_codes", code.as_str()));
    }

    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut queries = Vec::new();
    for (field_name, raw) in raw_terms {
        let cleaned = validate_public_term(raw, field_name)?;
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_lowercase();
        if seen.insert(key) {
            queries.push(cleaned);
        }
    }
    Ok(queries)
}

fn estimate_pdf_pages(path: &Path) -> usize {
    let Ok(data) = fs::read(path) else {
        return 0;
    };
    let mut count = 0usize;
    let mut i = 0;
    while i + 10 <= data.len() {
        if &data[i..i + 5] == b"/Type" {
            let mut j = i + 5;
            while j < data.len() && data[j].is_ascii_whitespace() {
                j += 1;
            }
            if j + 5 <= data.len() && &data[j..j + 5] == b"/Page" {
                let next = data.get(j + 5).copied();
                if !matches!(next, Some(b's') | Some(b'A'..=b'Z') | Some(b'a'..=b'z')) {
                    count += 1;
                }
            }
        }
        i += 1;
    }
    count
}

fn collect_pdfs_recursive(
    root: &Path,
    dir: &Path,
    out: &mut Vec<(String, PathBuf)>,
) -> Result<(), String> {
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read {}: {}", dir.display(), e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_pdfs_recursive(root, &path, out)?;
        } else if path.is_file() {
            let is_pdf = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);
            if is_pdf {
                if let Ok(rel) = path.strip_prefix(root) {
                    let rel_posix = rel
                        .iter()
                        .map(|c| c.to_string_lossy().into_owned())
                        .collect::<Vec<_>>()
                        .join("/");
                    out.push((rel_posix, path));
                }
            }
        }
    }
    Ok(())
}

pub fn scan_pdfs(
    pdf_dir: Option<&Path>,
    previous_pdfs: &BTreeMap<String, JsonValue>,
) -> Result<(BTreeMap<String, JsonValue>, usize, usize), String> {
    let Some(dir) = pdf_dir else {
        return Ok((previous_pdfs.clone(), 0, 0));
    };
    if !dir.exists() || !dir.is_dir() {
        return Ok((previous_pdfs.clone(), 0, 0));
    }

    let pdf_root = fs::canonicalize(dir)
        .map_err(|e| format!("Failed to resolve {}: {}", dir.display(), e))?;
    let mut current_files = Vec::new();
    collect_pdfs_recursive(&pdf_root, &pdf_root, &mut current_files)?;
    current_files.sort_by(|a, b| a.0.cmp(&b.0));

    let mut updated = BTreeMap::new();
    let mut pdfs_checked = 0usize;
    let mut pdfs_changed = 0usize;

    for (rel, pdf_path) in current_files {
        pdfs_checked += 1;
        let meta = fs::metadata(&pdf_path)
            .map_err(|e| format!("Failed to stat {}: {}", pdf_path.display(), e))?;
        let size = meta.len() as i64;
        let mtime_secs = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| (d.as_secs_f64() * 1000.0).round() / 1000.0)
            .unwrap_or(0.0);
        let hash = sha256::sha256_file(&pdf_path)?;

        let prev = previous_pdfs.get(&rel);
        let unchanged = prev.map_or(false, |p| {
            p.get("sha256").and_then(|v| v.as_str()) == Some(hash.as_str())
                && p.get("size").and_then(|v| v.as_i64()) == Some(size)
        });

        let (status, pages) = if unchanged {
            let prev_pages = prev
                .and_then(|p| p.get("pages"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0) as usize;
            let p = if prev_pages > 0 {
                prev_pages
            } else {
                estimate_pdf_pages(&pdf_path)
            };
            ("unchanged", p)
        } else {
            let st = if prev.is_none() { "added" } else { "modified" };
            pdfs_changed += 1;
            (st, estimate_pdf_pages(&pdf_path))
        };

        let mut entry = BTreeMap::new();
        entry.insert("sha256".to_string(), JsonValue::String(hash));
        entry.insert("size".to_string(), JsonValue::Number(size as f64));
        entry.insert("mtime".to_string(), JsonValue::Number(mtime_secs));
        entry.insert("pages".to_string(), JsonValue::Number(pages as f64));
        entry.insert("status".to_string(), JsonValue::String(status.to_string()));
        updated.insert(rel, JsonValue::Object(entry));
    }

    for (rel, prev) in previous_pdfs {
        if !updated.contains_key(rel) {
            let mut entry = prev.as_object().cloned().unwrap_or_default();
            if entry.get("status").and_then(|v| v.as_str()) != Some("removed") {
                pdfs_changed += 1;
            }
            entry.insert("status".to_string(), JsonValue::String("removed".to_string()));
            updated.insert(rel.clone(), JsonValue::Object(entry));
        }
    }

    Ok((updated, pdfs_checked, pdfs_changed))
}

fn str_field(map: &BTreeMap<String, JsonValue>, key: &str) -> String {
    map.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn canonical_forum_record(rec: &BTreeMap<String, JsonValue>) -> Result<BTreeMap<String, JsonValue>, String> {
    let url = str_field(rec, "url");
    let norm_url = normalize_url(&url);
    let raw_term_str = str_field(rec, "exam_term");
    let raw_term = if raw_term_str.is_empty() {
        "unknown".to_string()
    } else {
        raw_term_str
    };
    let norm_term = normalize_exam_term(Some(&raw_term));
    let tier_str = str_field(rec, "evidence_tier");
    let tier = normalize_evidence_tier(if tier_str.is_empty() {
        Some("recollection")
    } else {
        Some(tier_str.as_str())
    })?;

    let mut out = BTreeMap::new();
    out.insert(
        "url".to_string(),
        JsonValue::String(if url.is_empty() { norm_url.clone() } else { url }),
    );
    out.insert("normalized_url".to_string(), JsonValue::String(norm_url));
    out.insert(
        "exam_term".to_string(),
        JsonValue::String(if norm_term != "unknown" {
            raw_term
        } else {
            "unknown".to_string()
        }),
    );
    out.insert("normalized_exam_term".to_string(), JsonValue::String(norm_term));
    out.insert("title".to_string(), JsonValue::String(str_field(rec, "title")));
    out.insert("summary".to_string(), JsonValue::String(str_field(rec, "summary")));
    out.insert("evidence_tier".to_string(), JsonValue::String(tier));

    let source = str_field(rec, "source");
    if !source.is_empty() {
        out.insert("source".to_string(), JsonValue::String(source));
    }
    if let Some(topics) = rec.get("topics").and_then(|v| v.as_array()) {
        let cleaned: Vec<JsonValue> = topics
            .iter()
            .filter_map(|t| t.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .map(JsonValue::String)
            .collect();
        out.insert("topics".to_string(), JsonValue::Array(cleaned));
    }
    Ok(out)
}

pub fn merge_forum_records(
    existing: &[JsonValue],
    incoming: &[JsonValue],
) -> Result<(Vec<JsonValue>, usize, usize), String> {
    let mut merged: Vec<BTreeMap<String, JsonValue>> = Vec::new();
    let mut by_key: BTreeMap<(String, String), usize> = BTreeMap::new();

    for rec in existing {
        if let Some(obj) = rec.as_object() {
            let canon = canonical_forum_record(obj)?;
            let key = (
                str_field(&canon, "normalized_url"),
                str_field(&canon, "normalized_exam_term"),
            );
            if !by_key.contains_key(&key) {
                by_key.insert(key, merged.len());
                merged.push(canon);
            }
        }
    }

    let mut forum_new = 0usize;
    let mut forum_updated = 0usize;

    for rec in incoming {
        let Some(obj) = rec.as_object() else {
            continue;
        };
        let canon = canonical_forum_record(obj)?;
        let key = (
            str_field(&canon, "normalized_url"),
            str_field(&canon, "normalized_exam_term"),
        );
        if key.0.is_empty() {
            continue;
        }
        if let Some(&idx) = by_key.get(&key) {
            let prev = &merged[idx];
            let prev_rank = evidence_rank(&str_field(prev, "evidence_tier")).unwrap_or(1);
            let new_rank = evidence_rank(&str_field(&canon, "evidence_tier")).unwrap_or(1);
            if new_rank < prev_rank {
                continue;
            }
            let mut candidate = prev.clone();
            for field in ["title", "summary", "source", "topics", "evidence_tier"] {
                if let Some(val) = canon.get(field) {
                    let non_empty = match val {
                        JsonValue::String(s) => !s.is_empty(),
                        JsonValue::Array(a) => !a.is_empty(),
                        _ => false,
                    };
                    if non_empty {
                        candidate.insert(field.to_string(), val.clone());
                    }
                }
            }
            if candidate != *prev {
                merged[idx] = candidate;
                forum_updated += 1;
            }
        } else {
            by_key.insert(key, merged.len());
            merged.push(canon);
            forum_new += 1;
        }
    }

    Ok((
        merged.into_iter().map(JsonValue::Object).collect(),
        forum_new,
        forum_updated,
    ))
}

fn canonical_practice_item(item: &BTreeMap<String, JsonValue>) -> Result<BTreeMap<String, JsonValue>, String> {
    let tier_str = str_field(item, "evidence_tier");
    let tier = normalize_evidence_tier(if tier_str.is_empty() {
        Some("prediction")
    } else {
        Some(tier_str.as_str())
    })?;
    let raw_term_str = str_field(item, "exam_term");
    let raw_term = if raw_term_str.is_empty() {
        "unknown".to_string()
    } else {
        raw_term_str
    };
    let norm_term = normalize_exam_term(Some(&raw_term));

    let fmt = str_field(item, "format");
    let prio = str_field(item, "priority").to_ascii_lowercase();

    let mut out = BTreeMap::new();
    out.insert("evidence_tier".to_string(), JsonValue::String(tier));
    out.insert(
        "exam_term".to_string(),
        JsonValue::String(if norm_term != "unknown" {
            raw_term
        } else {
            "unknown".to_string()
        }),
    );
    out.insert(
        "format".to_string(),
        JsonValue::String(if fmt.is_empty() {
            "short-answer".to_string()
        } else {
            fmt
        }),
    );
    out.insert(
        "priority".to_string(),
        JsonValue::String(if prio.is_empty() {
            "medium".to_string()
        } else {
            prio
        }),
    );
    out.insert("source_ref".to_string(), JsonValue::String(str_field(item, "source_ref")));
    out.insert("rationale".to_string(), JsonValue::String(str_field(item, "rationale")));
    out.insert("question".to_string(), JsonValue::String(str_field(item, "question")));
    out.insert("answer".to_string(), JsonValue::String(str_field(item, "answer")));

    let id = str_field(item, "id");
    if !id.is_empty() {
        out.insert("id".to_string(), JsonValue::String(id));
    }
    Ok(out)
}

fn practice_item_key(item: &BTreeMap<String, JsonValue>) -> String {
    let id = str_field(item, "id");
    if !id.is_empty() {
        return format!("id:{}", id.to_lowercase());
    }
    let q = collapse_ws_lower(&str_field(item, "question"));
    let raw_ref = str_field(item, "source_ref");
    let norm_ref = normalize_url(&raw_ref);
    let r = if norm_ref.is_empty() {
        raw_ref.to_lowercase()
    } else {
        norm_ref
    };
    format!("q:{}|ref:{}", q, r)
}

pub fn merge_practice_items(
    existing: &[JsonValue],
    incoming: &[JsonValue],
) -> Result<Vec<JsonValue>, String> {
    let mut merged: Vec<BTreeMap<String, JsonValue>> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();

    for item in existing {
        if let Some(obj) = item.as_object() {
            let canon = canonical_practice_item(obj)?;
            let key = practice_item_key(&canon);
            if !by_key.contains_key(&key) {
                by_key.insert(key, merged.len());
                merged.push(canon);
            }
        }
    }

    for item in incoming {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let canon = canonical_practice_item(obj)?;
        let key = practice_item_key(&canon);
        if let Some(&idx) = by_key.get(&key) {
            let prev = &merged[idx];
            let prev_rank = evidence_rank(&str_field(prev, "evidence_tier")).unwrap_or(1);
            let new_rank = evidence_rank(&str_field(&canon, "evidence_tier")).unwrap_or(1);
            if new_rank < prev_rank {
                continue;
            }
            merged[idx] = canon;
        } else {
            by_key.insert(key, merged.len());
            merged.push(canon);
        }
    }

    Ok(merged.into_iter().map(JsonValue::Object).collect())
}

pub fn create_empty_snapshot(
    course_id: &str,
    course_title: &str,
    aliases: &[String],
    module_codes: &[String],
    checked_at: Option<&str>,
) -> JsonValue {
    let mut map = BTreeMap::new();
    map.insert("schema_version".to_string(), JsonValue::Number(SCHEMA_VERSION as f64));
    map.insert("course_id".to_string(), JsonValue::String(course_id.to_string()));
    map.insert(
        "course_title".to_string(),
        JsonValue::String(course_title.to_string()),
    );
    map.insert(
        "aliases".to_string(),
        JsonValue::Array(aliases.iter().cloned().map(JsonValue::String).collect()),
    );
    map.insert(
        "module_codes".to_string(),
        JsonValue::Array(module_codes.iter().cloned().map(JsonValue::String).collect()),
    );
    map.insert(
        "last_checked".to_string(),
        JsonValue::String(checked_at.map(str::to_string).unwrap_or_else(utc_now_iso)),
    );
    map.insert("pdfs".to_string(), JsonValue::Object(BTreeMap::new()));
    map.insert("forum_records".to_string(), JsonValue::Array(Vec::new()));
    map.insert("practice_items".to_string(), JsonValue::Array(Vec::new()));
    map.insert("update_log".to_string(), JsonValue::Array(Vec::new()));
    JsonValue::Object(map)
}

pub fn load_snapshot(snapshot_path: &Path) -> Result<Option<JsonValue>, String> {
    if !snapshot_path.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(snapshot_path)
        .map_err(|e| format!("Failed to read {}: {}", snapshot_path.display(), e))?;
    let val = json::parse(&text)?;
    let Some(obj) = val.as_object() else {
        return Err(format!(
            "Invalid exam-prep snapshot (expected JSON object): {}",
            snapshot_path.display()
        ));
    };
    let version = obj.get("schema_version").and_then(|v| v.as_i64());
    if version != Some(SCHEMA_VERSION) {
        return Err(format!(
            "Unsupported exam-prep schema_version {:?}; expected {}",
            version, SCHEMA_VERSION
        ));
    }
    Ok(Some(val))
}

pub fn save_snapshot(snapshot_path: &Path, state: &JsonValue) -> Result<(), String> {
    if let Some(parent) = snapshot_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create {}: {}", parent.display(), e))?;
    }
    let mut text = json::to_string_pretty(state);
    text.push('\n');
    fs::write(snapshot_path, text.as_bytes())
        .map_err(|e| format!("Failed to write {}: {}", snapshot_path.display(), e))
}

pub struct ExamPrepOptions<'a> {
    pub snapshot_path: Option<&'a Path>,
    pub pdf_dir: Option<&'a Path>,
    pub offline: bool,
    pub incoming_forum_records: &'a [JsonValue],
    pub incoming_practice_items: &'a [JsonValue],
    pub course_id: Option<&'a str>,
    pub course_title: Option<&'a str>,
    pub aliases: Option<&'a [String]>,
    pub module_codes: Option<&'a [String]>,
    pub checked_at: Option<&'a str>,
}

impl<'a> Default for ExamPrepOptions<'a> {
    fn default() -> Self {
        Self {
            snapshot_path: None,
            pdf_dir: None,
            offline: false,
            incoming_forum_records: &[],
            incoming_practice_items: &[],
            course_id: None,
            course_title: None,
            aliases: None,
            module_codes: None,
            checked_at: None,
        }
    }
}

fn load_course_metadata(course_dir: &Path) -> BTreeMap<String, JsonValue> {
    let course_json = course_dir.join("course.json");
    if !course_json.is_file() {
        return BTreeMap::new();
    }
    let Ok(text) = fs::read_to_string(&course_json) else {
        return BTreeMap::new();
    };
    let Ok(val) = json::parse(&text) else {
        return BTreeMap::new();
    };
    val.get("course")
        .and_then(|c| c.as_object())
        .cloned()
        .unwrap_or_default()
}

pub fn update_exam_prep(course_dir: &Path, opts: ExamPrepOptions<'_>) -> Result<JsonValue, String> {
    let resolved_snapshot: PathBuf = opts
        .snapshot_path
        .map(Path::to_path_buf)
        .unwrap_or_else(|| course_dir.join("exam-prep.json"));
    let timestamp = opts
        .checked_at
        .map(str::to_string)
        .unwrap_or_else(utc_now_iso);

    let existing = load_snapshot(&resolved_snapshot)?;
    let course_meta = load_course_metadata(course_dir);

    let resolved_id = opts
        .course_id
        .map(str::to_string)
        .or_else(|| {
            existing
                .as_ref()
                .and_then(|e| e.get("course_id"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .or_else(|| {
            course_meta
                .get("id")
                .or_else(|| course_meta.get("code"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| {
            course_dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("course")
                .to_string()
        });

    let resolved_title = opts
        .course_title
        .map(str::to_string)
        .or_else(|| {
            existing
                .as_ref()
                .and_then(|e| e.get("course_title"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .or_else(|| {
            course_meta
                .get("title")
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| resolved_id.clone());

    let extract_str_vec = |val: Option<&JsonValue>| -> Vec<String> {
        val.and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };

    let resolved_aliases: Vec<String> = if let Some(a) = opts.aliases {
        a.to_vec()
    } else if let Some(arr) = existing.as_ref().and_then(|e| e.get("aliases")) {
        extract_str_vec(Some(arr))
    } else {
        extract_str_vec(course_meta.get("aliases"))
    };

    let resolved_codes: Vec<String> = if let Some(c) = opts.module_codes {
        c.to_vec()
    } else if let Some(arr) = existing.as_ref().and_then(|e| e.get("module_codes")) {
        extract_str_vec(Some(arr))
    } else if let Some(arr) = course_meta.get("module_codes") {
        extract_str_vec(Some(arr))
    } else if let Some(code) = course_meta.get("code").and_then(|v| v.as_str()) {
        vec![code.to_string()]
    } else {
        Vec::new()
    };

    let mut state_map = match existing {
        Some(JsonValue::Object(m)) => m,
        _ => match create_empty_snapshot(
            &resolved_id,
            &resolved_title,
            &resolved_aliases,
            &resolved_codes,
            Some(&timestamp),
        ) {
            JsonValue::Object(m) => m,
            _ => BTreeMap::new(),
        },
    };

    state_map.insert("schema_version".to_string(), JsonValue::Number(SCHEMA_VERSION as f64));
    state_map.insert("course_id".to_string(), JsonValue::String(resolved_id));
    state_map.insert("course_title".to_string(), JsonValue::String(resolved_title.clone()));
    state_map.insert(
        "aliases".to_string(),
        JsonValue::Array(resolved_aliases.iter().cloned().map(JsonValue::String).collect()),
    );
    state_map.insert(
        "module_codes".to_string(),
        JsonValue::Array(resolved_codes.iter().cloned().map(JsonValue::String).collect()),
    );

    // Privacy guard
    let _queries = build_public_queries(&resolved_title, &resolved_aliases, &resolved_codes)?;

    let default_pdf_dir = course_dir.join("pdfs");
    let resolved_pdf_dir = match opts.pdf_dir {
        Some(p) => Some(p),
        None if default_pdf_dir.is_dir() => Some(default_pdf_dir.as_path()),
        None => None,
    };
    let prev_pdfs = state_map
        .get("pdfs")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let (updated_pdfs, pdfs_checked, pdfs_changed) = scan_pdfs(resolved_pdf_dir, &prev_pdfs)?;
    state_map.insert("pdfs".to_string(), JsonValue::Object(updated_pdfs));

    let mut forum_new = 0usize;
    let mut forum_updated = 0usize;
    let forum_no_hit = 0usize;
    let forum_blocked = 0usize;
    let effective_offline = opts.offline;

    if !effective_offline {
        if !opts.incoming_forum_records.is_empty() {
            let existing_forum = state_map
                .get("forum_records")
                .and_then(|v| v.as_array())
                .map(|a| a.to_vec())
                .unwrap_or_default();
            let (merged_forum, f_new, f_upd) =
                merge_forum_records(&existing_forum, opts.incoming_forum_records)?;
            forum_new = f_new;
            forum_updated = f_upd;
            state_map.insert("forum_records".to_string(), JsonValue::Array(merged_forum));
        }
        if !opts.incoming_practice_items.is_empty() {
            let existing_practice = state_map
                .get("practice_items")
                .and_then(|v| v.as_array())
                .map(|a| a.to_vec())
                .unwrap_or_default();
            let merged_practice =
                merge_practice_items(&existing_practice, opts.incoming_practice_items)?;
            state_map.insert("practice_items".to_string(), JsonValue::Array(merged_practice));
        }
    }

    let mut summary_parts = vec![
        format!("PDFs checked: {} ({} changed)", pdfs_checked, pdfs_changed),
        format!("Forum: +{} new, {} updated", forum_new, forum_updated),
    ];
    if effective_offline {
        summary_parts.push("offline mode (retained verified snapshot)".to_string());
    }

    let mut log_entry = BTreeMap::new();
    log_entry.insert("checked_at".to_string(), JsonValue::String(timestamp.clone()));
    log_entry.insert("pdfs_checked".to_string(), JsonValue::Number(pdfs_checked as f64));
    log_entry.insert("pdfs_changed".to_string(), JsonValue::Number(pdfs_changed as f64));
    log_entry.insert("forum_new".to_string(), JsonValue::Number(forum_new as f64));
    log_entry.insert("forum_updated".to_string(), JsonValue::Number(forum_updated as f64));
    log_entry.insert("forum_no_hit".to_string(), JsonValue::Number(forum_no_hit as f64));
    log_entry.insert("forum_blocked".to_string(), JsonValue::Number(forum_blocked as f64));
    log_entry.insert("offline".to_string(), JsonValue::Bool(effective_offline));
    log_entry.insert("summary".to_string(), JsonValue::String(summary_parts.join("; ")));

    let mut update_log = state_map
        .get("update_log")
        .and_then(|v| v.as_array())
        .map(|a| a.to_vec())
        .unwrap_or_default();
    update_log.push(JsonValue::Object(log_entry));
    state_map.insert("update_log".to_string(), JsonValue::Array(update_log));
    state_map.insert("last_checked".to_string(), JsonValue::String(timestamp));

    let state = JsonValue::Object(state_map);
    save_snapshot(&resolved_snapshot, &state)?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_urls_and_preserves_valueless_keys() {
        assert_eq!(
            normalize_url("HTTPS://Example.COM:443/forum/thread/?utm_source=x&flag&b=2&a=1#top"),
            "https://example.com/forum/thread?a=1&b=2&flag="
        );
        assert_eq!(
            normalize_url("http://example.com:80/a//b/"),
            "http://example.com/a/b"
        );
    }

    #[test]
    fn normalizes_exam_terms() {
        assert_eq!(normalize_exam_term(Some("WS 2024/25")), "ws2024/25");
        assert_eq!(normalize_exam_term(Some("WiSe 24-25")), "ws2024/25");
        assert_eq!(normalize_exam_term(Some("Summer 2025")), "ss2025");
        assert_eq!(normalize_exam_term(Some("TBD")), "unknown");
    }

    #[test]
    fn privacy_guard_blocks_local_paths_and_pdfs() {
        assert!(build_public_queries("Fluid Mechanics", &[], &[]).is_ok());
        assert!(build_public_queries("C:\\Users\\alice\\notes", &[], &[]).is_err());
        assert!(build_public_queries("lecture.pdf", &[], &[]).is_err());
    }

    #[test]
    fn non_downgrade_guard_on_forum_and_practice() {
        let existing_forum = vec![json::parse(
            r#"{"url":"https://forum.example/t/1","exam_term":"WS 24/25","title":"Official","evidence_tier":"official"}"#,
        )
        .unwrap()];
        let incoming_forum = vec![json::parse(
            r#"{"url":"https://forum.example/t/1/","exam_term":"ws2024/25","title":"Guess","evidence_tier":"prediction"}"#,
        )
        .unwrap()];
        let (merged, f_new, f_upd) = merge_forum_records(&existing_forum, &incoming_forum).unwrap();
        assert_eq!(f_new, 0);
        assert_eq!(f_upd, 0);
        assert_eq!(merged[0].get("evidence_tier").and_then(|v| v.as_str()), Some("official"));
    }
}
