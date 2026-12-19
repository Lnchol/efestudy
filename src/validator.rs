//! Static HTML5 output validator for efestudy dist directories.
//!
//! Pure Rust `std` — zero external dependencies.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::json::{self, JsonValue};
use crate::output;
use crate::urls::{parse_link, parse_sibling_course_link};

pub const REQUIRED_ASSETS: &[&str] = &[
    "assets/search-index.js",
    "assets/search.js",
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
];

/// Extract links, assets and fragment targets for callers assembling multiple packs.
pub fn page_references(html: &str) -> (Vec<(String, String)>, HashSet<String>) {
    let mut parser = DistAuditParser::new(true);
    parser.feed(html);
    (parser.refs, parser.anchors)
}

struct DistAuditParser {
    public_demo: bool,
    refs: Vec<(String, String)>,
    anchors: HashSet<String>,
    slides: usize,
    svg_depth: isize,
    svg_underflow: bool,
    section_depth: isize,
    section_underflow: bool,
    skip_text_depth: usize,
    visible_text_chunks: Vec<String>,
}

impl DistAuditParser {
    fn new(public_demo: bool) -> Self {
        Self {
            public_demo,
            refs: Vec::new(),
            anchors: HashSet::new(),
            slides: 0,
            svg_depth: 0,
            svg_underflow: false,
            section_depth: 0,
            section_underflow: false,
            skip_text_depth: 0,
            visible_text_chunks: Vec::new(),
        }
    }

    fn feed(&mut self, html: &str) {
        let bytes = html.as_bytes();
        let n = bytes.len();
        let mut i = 0;

        while i < n {
            if bytes[i] == b'<' {
                if html[i..].starts_with("<!--") {
                    if let Some(end) = html[i + 4..].find("-->") {
                        i += 4 + end + 3;
                        continue;
                    } else {
                        break;
                    }
                }
                if html[i..].starts_with("<!") || html[i..].starts_with("<?") {
                    if let Some(end) = find_tag_end(html, i + 2) {
                        i = end + 1;
                        continue;
                    } else {
                        break;
                    }
                }
                if i + 1 < n && bytes[i + 1] == b'/' {
                    if let Some(end) = html[i + 2..].find('>') {
                        let tag_name = html[i + 2..i + 2 + end].trim().to_ascii_lowercase();
                        self.handle_end_tag(&tag_name);
                        i += 2 + end + 1;
                        continue;
                    } else {
                        break;
                    }
                }
                if let Some(end) = find_tag_end(html, i + 1) {
                    let raw_inside = &html[i + 1..end];
                    let self_closing = raw_inside.trim_end().ends_with('/');
                    let trimmed_inside = if self_closing {
                        raw_inside.trim_end().strip_suffix('/').unwrap_or(raw_inside).trim()
                    } else {
                        raw_inside.trim()
                    };
                    if let Some((tag_name, attrs)) = parse_tag_and_attrs(trimmed_inside) {
                        if self_closing {
                            self.record_attrs(&tag_name, &attrs);
                        } else {
                            self.handle_start_tag(&tag_name, &attrs);
                        }
                    }
                    i = end + 1;
                    continue;
                } else {
                    break;
                }
            } else {
                let next_lt = html[i..].find('<').map(|p| i + p).unwrap_or(n);
                if self.skip_text_depth == 0 && next_lt > i {
                    self.visible_text_chunks
                        .push(decode_html_entities(&html[i..next_lt]));
                }
                i = next_lt;
            }
        }
    }

    fn record_attrs(&mut self, tag: &str, attrs: &[(String, Option<String>)]) {
        let get_attr = |name: &str| -> Option<&str> {
            attrs
                .iter()
                .find(|(k, _)| k == name)
                .and_then(|(_, v)| v.as_deref())
        };

        if !self.public_demo {
            if matches!(tag, "a" | "link" | "area") {
                if let Some(href) = get_attr("href") {
                    if !href.is_empty() {
                        self.refs.push(("link".to_string(), href.to_string()));
                    }
                }
            }
            if matches!(
                tag,
                "script" | "img" | "source" | "iframe" | "embed" | "audio" | "video"
            ) {
                if let Some(src) = get_attr("src") {
                    if !src.is_empty() {
                        self.refs.push(("asset".to_string(), src.to_string()));
                    }
                }
            }
            return;
        }

        if let Some(id) = get_attr("id") {
            if !id.is_empty() {
                self.anchors.insert(id.to_string());
            }
        }
        if tag == "section" {
            if let Some(cls) = get_attr("class") {
                if cls.split_whitespace().any(|c| c == "slide") {
                    self.slides += 1;
                    self.anchors.insert(self.slides.to_string());
                    self.anchors.insert(format!("slide-{}", self.slides));
                }
            }
        }
        for attr in ["href", "src", "poster", "xlink:href", "srcset", "imagesrcset"] {
            if let Some((_, val_opt)) = attrs.iter().find(|(k, _)| k == attr) {
                let val = val_opt.as_deref().unwrap_or("");
                let kind = if matches!(tag, "a" | "area") && attr == "href" {
                    "link".to_string()
                } else {
                    format!("{tag}.{attr}")
                };
                self.refs.push((kind, val.to_string()));
            }
        }
        if tag == "object" {
            if let Some((_, val_opt)) = attrs.iter().find(|(k, _)| k == "data") {
                self.refs.push((
                    "object.data".to_string(),
                    val_opt.as_deref().unwrap_or("").to_string(),
                ));
            }
        }
    }

    fn handle_start_tag(&mut self, tag: &str, attrs: &[(String, Option<String>)]) {
        self.record_attrs(tag, attrs);
        match tag {
            "code" | "pre" | "script" | "style" => self.skip_text_depth += 1,
            "svg" => self.svg_depth += 1,
            "section" => self.section_depth += 1,
            _ => {}
        }
    }

    fn handle_end_tag(&mut self, tag: &str) {
        match tag {
            "code" | "pre" | "script" | "style" => {
                if self.skip_text_depth > 0 {
                    self.skip_text_depth -= 1;
                }
            }
            "svg" => {
                self.svg_depth -= 1;
                if self.svg_depth < 0 {
                    self.svg_underflow = true;
                }
            }
            "section" => {
                self.section_depth -= 1;
                if self.section_depth < 0 {
                    self.section_underflow = true;
                }
            }
            _ => {}
        }
    }
}

fn find_tag_end(html: &str, start: usize) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut i = start;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
        } else if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b'>' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn parse_tag_and_attrs(inside: &str) -> Option<(String, Vec<(String, Option<String>)>)> {
    let bytes = inside.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    let name_start = i;
    while i < n && !bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i == name_start {
        return None;
    }
    let tag_name = inside[name_start..i].to_ascii_lowercase();
    let mut attrs = Vec::new();

    while i < n {
        while i < n && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= n {
            break;
        }
        let k_start = i;
        while i < n && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' {
            i += 1;
        }
        let key = inside[k_start..i].to_ascii_lowercase();
        while i < n && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut val = None;
        if i < n && bytes[i] == b'=' {
            i += 1;
            while i < n && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < n && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let v_start = i;
                while i < n && bytes[i] != q {
                    i += 1;
                }
                val = Some(decode_html_entities(&inside[v_start..i]));
                if i < n {
                    i += 1;
                }
            } else {
                let v_start = i;
                while i < n && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                val = Some(decode_html_entities(&inside[v_start..i]));
            }
        }
        if !key.is_empty() {
            attrs.push((key, val));
        }
    }

    Some((tag_name, attrs))
}

fn decode_html_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let rest = &s[i..];
            if rest.starts_with("&amp;") {
                out.push('&');
                i += 5;
                continue;
            } else if rest.starts_with("&lt;") {
                out.push('<');
                i += 4;
                continue;
            } else if rest.starts_with("&gt;") {
                out.push('>');
                i += 4;
                continue;
            } else if rest.starts_with("&quot;") {
                out.push('"');
                i += 6;
                continue;
            } else if rest.starts_with("&#x27;") || rest.starts_with("&#X27;") {
                out.push('\'');
                i += 6;
                continue;
            } else if rest.starts_with("&#39;") {
                out.push('\'');
                i += 5;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn resolve_rel_path(source: &str, kind: &str, rel_target: &str) -> String {
    if rel_target.is_empty() {
        return source.to_string();
    }
    let decoded = percent_decode(rel_target);
    let base_parts: Vec<&str> = if kind == "search" {
        Vec::new()
    } else {
        match source.rsplit_once('/') {
            Some((dir, _)) => dir.split('/').filter(|p| !p.is_empty()).collect(),
            None => Vec::new(),
        }
    };
    let mut parts: Vec<&str> = base_parts;
    for seg in decoded.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            parts.pop();
        } else {
            parts.push(seg);
        }
    }
    parts.join("/")
}

fn check_math_parity(rel_name: &str, vis: &str, errors: &mut Vec<String>) {
    let disp_count = count_unescaped_double_dollar(vis);
    if disp_count % 2 != 0 {
        errors.push(format!(
            "{rel_name}: odd number of display '$$' delimiters ({disp_count})"
        ));
    }
    let vis_no_disp = strip_display_math_blocks(vis);
    let inline_count = count_unescaped_single_dollar(&vis_no_disp);
    if inline_count % 2 != 0 {
        errors.push(format!(
            "{rel_name}: odd number of inline '$' delimiters ({inline_count})"
        ));
    }
}

fn count_unescaped_double_dollar(s: &str) -> usize {
    let bytes = s.as_bytes();
    let mut count = 0;
    let mut i = 0;
    while i + 1 < bytes.len() {
        if bytes[i] == b'$' && bytes[i + 1] == b'$' && (i == 0 || bytes[i - 1] != b'\\') {
            count += 1;
            i += 2;
        } else {
            i += 1;
        }
    }
    count
}

fn strip_display_math_blocks(s: &str) -> String {
    let bytes = s.as_bytes();
    let n = bytes.len();
    let mut out = String::with_capacity(n);
    let mut i = 0;
    while i < n {
        if i + 1 < n && bytes[i] == b'$' && bytes[i + 1] == b'$' && (i == 0 || bytes[i - 1] != b'\\')
        {
            let mut j = i + 2;
            let mut found = None;
            while j + 1 < n {
                if bytes[j] == b'$' && bytes[j + 1] == b'$' && bytes[j - 1] != b'\\' {
                    found = Some(j + 2);
                    break;
                }
                j += 1;
            }
            if let Some(end) = found {
                i = end;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn count_unescaped_single_dollar(s: &str) -> usize {
    let bytes = s.as_bytes();
    let mut count = 0;
    for i in 0..bytes.len() {
        if bytes[i] == b'$' && (i == 0 || bytes[i - 1] != b'\\') {
            count += 1;
        }
    }
    count
}

fn strip_css_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(pos) = rest.find("/*") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 2..];
        if let Some(end) = after.find("*/") {
            rest = &after[end + 2..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

fn extract_css_refs(css: &str) -> Vec<String> {
    let stripped = strip_css_comments(css);
    let lower = stripped.to_ascii_lowercase();
    let mut refs = Vec::new();
    let bytes = lower.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i..].starts_with(b"url(") {
            let mut j = i + 4;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            let quote = if j < bytes.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                let q = bytes[j];
                j += 1;
                Some(q)
            } else {
                None
            };
            let start = j;
            while j < bytes.len() {
                if let Some(q) = quote {
                    if bytes[j] == q {
                        break;
                    }
                } else if bytes[j] == b')' {
                    break;
                }
                j += 1;
            }
            let val = stripped[start..j].trim();
            if !val.is_empty() {
                refs.push(val.to_string());
            }
            i = j + 1;
            continue;
        }
        if bytes[i..].starts_with(b"@import") {
            let mut j = i + 7;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                let q = bytes[j];
                j += 1;
                let start = j;
                while j < bytes.len() && bytes[j] != q {
                    j += 1;
                }
                let val = stripped[start..j].trim();
                if !val.is_empty() {
                    refs.push(val.to_string());
                }
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }

    refs
}

#[allow(clippy::too_many_arguments)]
fn check_ref(
    source: &str,
    kind: &str,
    r: &str,
    public_demo: bool,
    checked_dir: &Path,
    files: &BTreeMap<String, PathBuf>,
    sibling_anchors: &mut BTreeMap<PathBuf, HashSet<String>>,
    fragments: &mut Vec<(String, String, String, String)>,
    errors: &mut Vec<String>,
) {
    let parts = match parse_link(r) {
        Some(p) => p,
        None => {
            if !public_demo && kind == "link" {
                if let Some((slug, page_name, fragment)) = parse_sibling_course_link(r) {
                    let parent = match checked_dir.parent() {
                        Some(p) => p,
                        None => {
                            errors.push(format!("{source}: unsafe cross-course reference {r:?}"));
                            return;
                        }
                    };
                    let sibling_dir = match output::checked_path(&parent.join(&slug)) {
                        Ok(d) => d,
                        Err(_) => {
                            errors.push(format!("{source}: unsafe cross-course reference {r:?}"));
                            return;
                        }
                    };
                    let sibling_file = match output::checked_path(&sibling_dir.join(&page_name)) {
                        Ok(f) => f,
                        Err(_) => {
                            errors.push(format!("{source}: unsafe cross-course reference {r:?}"));
                            return;
                        }
                    };
                    if !sibling_file.starts_with(&sibling_dir) || !sibling_file.is_file() {
                        errors.push(format!("{source}: broken cross-course reference {r:?}"));
                        return;
                    }
                    if !fragment.is_empty() {
                        if !sibling_anchors.contains_key(&sibling_file) {
                            if let Ok(sib_html) = fs::read_to_string(&sibling_file) {
                                let mut sp = DistAuditParser::new(true);
                                sp.feed(&sib_html);
                                sibling_anchors.insert(sibling_file.clone(), sp.anchors);
                            }
                        }
                        let has_frag = sibling_anchors
                            .get(&sibling_file)
                            .is_some_and(|a| a.contains(&fragment));
                        if !has_frag {
                            errors.push(format!(
                                "{source}: missing fragment in cross-course reference {r:?}"
                            ));
                        }
                    }
                    return;
                }
            }
            errors.push(format!("{source}: unsupported or malformed reference {r:?}"));
            return;
        }
    };

    if !parts.scheme.is_empty() {
        if public_demo && kind != "link" {
            errors.push(format!("{source}: {kind} must be local: {r:?}"));
        }
        return;
    }

    let target = resolve_rel_path(source, kind, &parts.path);
    if kind == "search" && !target.ends_with(".html") {
        errors.push(format!("{source}: invalid search destination {r:?}"));
    } else if !files.contains_key(&target) {
        errors.push(format!("{source}: broken local reference {r:?}"));
    } else if public_demo && !parts.fragment.is_empty() && target.ends_with(".html") {
        fragments.push((
            source.to_string(),
            r.to_string(),
            target,
            percent_decode(&parts.fragment),
        ));
    }
}

/// Validate a built efestudy dist directory.
pub fn validate_dist(dist_dir: &Path) -> (bool, Vec<String>) {
    validate_dist_with_mode(dist_dir, false)
}

/// Validate a built efestudy dist directory with optional `public_demo` checks.
pub fn validate_dist_with_mode(dist_dir: &Path, public_demo: bool) -> (bool, Vec<String>) {
    let checked_dir = match output::checked_path(dist_dir) {
        Ok(p) => p,
        Err(e) => return (false, vec![e]),
    };
    let files = match output::inventory(&checked_dir) {
        Ok(f) => f,
        Err(e) => return (false, vec![e]),
    };

    if !checked_dir.exists() || !checked_dir.is_dir() {
        return (
            false,
            vec![format!(
                "Distribution directory does not exist: {}",
                checked_dir.display()
            )],
        );
    }

    let mut errors: Vec<String> = Vec::new();
    let repo_root = output::repo_root();
    let expected_audience = if public_demo {
        Some(output::PUBLIC)
    } else {
        None
    };
    if let Err(e) = output::verify(&repo_root, &files, expected_audience) {
        if public_demo {
            return (false, vec![format!("Public demo inventory: {e}")]);
        }
        errors.push(e);
    }

    // 1. Verify required core assets exist
    for rel_asset in REQUIRED_ASSETS {
        let asset_path = checked_dir.join(rel_asset);
        if !asset_path.is_file() {
            errors.push(format!("Missing required asset: {rel_asset}"));
        }
    }

    // 2. Validate assets/search-index.js syntax & JSON payload
    let mut search_urls: Vec<String> = Vec::new();
    let search_idx_path = checked_dir.join("assets").join("search-index.js");
    if search_idx_path.is_file() {
        match fs::read_to_string(&search_idx_path) {
            Ok(raw) => {
                let raw_idx = raw.trim();
                let prefix = "window.EFESTUDY_INDEX = ";
                if !raw_idx.starts_with(prefix) || !raw_idx.ends_with(';') {
                    errors.push(
                        "assets/search-index.js must start with 'window.EFESTUDY_INDEX = ' and end with ';'"
                            .to_string(),
                    );
                } else {
                    let json_body = raw_idx[prefix.len()..raw_idx.len() - 1].trim();
                    match json::parse(json_body) {
                        Ok(JsonValue::Array(records)) => {
                            if public_demo {
                                for (i, record) in records.iter().enumerate() {
                                    let url = record
                                        .as_object()
                                        .and_then(|o| o.get("url"))
                                        .and_then(|v| v.as_str());
                                    match url {
                                        Some(u) if !u.is_empty() => search_urls.push(u.to_string()),
                                        _ => errors.push(format!(
                                            "assets/search-index.js: missing URL at record {i}"
                                        )),
                                    }
                                }
                            }
                        }
                        Ok(_) => errors.push(
                            "assets/search-index.js JSON payload must be a list".to_string(),
                        ),
                        Err(e) => errors.push(format!(
                            "assets/search-index.js contains invalid JSON: {e}"
                        )),
                    }
                }
            }
            Err(e) => errors.push(format!("Failed to read assets/search-index.js: {e}")),
        }
    }

    // 3. Audit all HTML files
    let html_files: Vec<(&String, &PathBuf)> = files
        .iter()
        .filter(|(name, _)| name.ends_with(".html"))
        .collect();
    if html_files.is_empty() {
        errors.push(format!("No .html files found in {}", checked_dir.display()));
    }

    let mut anchors: BTreeMap<String, HashSet<String>> = BTreeMap::new();
    let mut fragments: Vec<(String, String, String, String)> = Vec::new();
    let mut sibling_anchors: BTreeMap<PathBuf, HashSet<String>> = BTreeMap::new();

    for (rel_name, html_path) in html_files {
        let raw_html = match fs::read_to_string(html_path) {
            Ok(s) => s,
            Err(e) => {
                errors.push(format!("{rel_name}: failed to read: {e}"));
                continue;
            }
        };

        let mut parser = DistAuditParser::new(public_demo);
        parser.feed(&raw_html);

        anchors.insert(rel_name.clone(), parser.anchors);
        for (kind, r) in &parser.refs {
            if kind.ends_with("srcset") {
                for candidate in r.split(',') {
                    let first = candidate.split_whitespace().next().unwrap_or("");
                    check_ref(
                        rel_name,
                        kind,
                        first,
                        public_demo,
                        &checked_dir,
                        &files,
                        &mut sibling_anchors,
                        &mut fragments,
                        &mut errors,
                    );
                }
            } else {
                check_ref(
                    rel_name,
                    kind,
                    r,
                    public_demo,
                    &checked_dir,
                    &files,
                    &mut sibling_anchors,
                    &mut fragments,
                    &mut errors,
                );
            }
        }

        if parser.svg_underflow || parser.svg_depth != 0 {
            errors.push(format!(
                "{rel_name}: unbalanced <svg> tags (final depth={})",
                parser.svg_depth
            ));
        }
        if parser.section_underflow || parser.section_depth != 0 {
            errors.push(format!(
                "{rel_name}: unbalanced <section> tags (final depth={})",
                parser.section_depth
            ));
        }

        let vis = parser.visible_text_chunks.join("\n");
        check_math_parity(rel_name, &vis, &mut errors);
    }

    for url in &search_urls {
        check_ref(
            "assets/search-index.js",
            "search",
            url,
            public_demo,
            &checked_dir,
            &files,
            &mut sibling_anchors,
            &mut fragments,
            &mut errors,
        );
    }

    if public_demo {
        for (name, path) in &files {
            if name.ends_with(".css") {
                if let Ok(css) = fs::read_to_string(path) {
                    for r in extract_css_refs(&css) {
                        check_ref(
                            name,
                            "stylesheet asset",
                            &r,
                            public_demo,
                            &checked_dir,
                            &files,
                            &mut sibling_anchors,
                            &mut fragments,
                            &mut errors,
                        );
                    }
                }
            }
        }
    }

    for (source, r, target, fragment) in fragments {
        let has_frag = anchors.get(&target).is_some_and(|a| a.contains(&fragment));
        if !has_frag {
            errors.push(format!("{source}: missing fragment in {r:?}"));
        }
    }

    (errors.is_empty(), errors)
}

#[cfg(test)]
mod tests {
    #[test]
    fn css_references_after_unicode() {
        assert_eq!(
            super::extract_css_refs("a{content:'▸';background:url(é.svg)} @import '层.css';"),
            ["é.svg", "层.css"]
        );
    }

    use super::*;

    #[test]
    fn test_math_parity_skips_code_and_script() {
        let html = "<!DOCTYPE html><html><body>\
            <p>Inline $a + b$ and $$c + d$$.</p>\
            <code>$unclosed</code>\
            <script>var x = '$';</script>\
            </body></html>";
        let mut p = DistAuditParser::new(false);
        p.feed(html);
        let vis = p.visible_text_chunks.join("\n");
        let mut errs = Vec::new();
        check_math_parity("index.html", &vis, &mut errs);
        assert!(errs.is_empty(), "unexpected errors: {errs:?}");
    }

    #[test]
    fn test_math_parity_detects_odd_dollar() {
        let html = "<p>Broken $a + b math</p>";
        let mut p = DistAuditParser::new(false);
        p.feed(html);
        let vis = p.visible_text_chunks.join("\n");
        let mut errs = Vec::new();
        check_math_parity("index.html", &vis, &mut errs);
        assert_eq!(errs.len(), 1);
        assert!(errs[0].contains("odd number of inline '$'"));
    }

    #[test]
    fn test_section_and_svg_balance() {
        let html = "<section class=\"slide\"><svg></svg></section>";
        let mut p = DistAuditParser::new(true);
        p.feed(html);
        assert_eq!(p.section_depth, 0);
        assert!(!p.section_underflow);
        assert_eq!(p.svg_depth, 0);
        assert!(!p.svg_underflow);
        assert!(p.anchors.contains("1"));
        assert!(p.anchors.contains("slide-1"));
    }
}
