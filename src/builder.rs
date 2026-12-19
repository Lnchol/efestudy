//! Course builder and project scaffolder for efestudy.
//!
//! Pure Rust `std` — zero external dependencies.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use crate::json::{self, JsonValue};
use crate::markdown_engine::{
    extract_document_header, html_escape, map_figure_src, prepare_markdown_for_search,
    render_inline, render_markdown, strip_markdown_plain, TocItem,
};
use crate::output;
use crate::qa_parser::render_qa_markdown;
use crate::search_indexer::write_search_index;
use crate::slides_compiler::{
    compile_slides_markdown_for_course, content_hash, math_head_assets, slugify_id,
    ANNOTATION_HEAD_ASSETS, BRAND_LOCKUP_HTML, BRAND_LOGO_SVG, MENU_TOGGLE_BTN_HTML,
    SEARCH_MODAL_HTML, STUDY_HEAD_ASSETS,
};
use crate::urls::{parse_link, parse_sibling_course_link};

fn report_head_assets() -> String {
    format!(
        "{STUDY_HEAD_ASSETS}\n  <link rel=\"stylesheet\" href=\"assets/report.css\">\n  <script defer src=\"assets/report.js\"></script>"
    )
}

#[derive(Debug, Clone)]
pub struct BuildSummary {
    pub out_dir: String,
    pub audience: String,
    pub pages: Vec<String>,
    pub search_records: usize,
    pub figures: Vec<String>,
    pub assets: Vec<String>,
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

fn json_str<'a>(obj: &'a BTreeMap<String, JsonValue>, key: &str) -> &'a str {
    obj.get(key).and_then(|v| v.as_str()).unwrap_or("")
}

fn json_str_owned(obj: &BTreeMap<String, JsonValue>, key: &str) -> String {
    match obj.get(key) {
        Some(JsonValue::String(s)) => s.clone(),
        Some(JsonValue::Number(n)) => {
            if n.fract() == 0.0 {
                format!("{}", *n as i64)
            } else {
                n.to_string()
            }
        }
        Some(JsonValue::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

fn decode_basic_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        if let Some(semi) = after.find(';') {
            let ent = &after[..semi];
            let decoded = match ent {
                "amp" => Some("&".to_string()),
                "lt" => Some("<".to_string()),
                "gt" => Some(">".to_string()),
                "quot" => Some("\"".to_string()),
                "apos" | "#39" | "#x27" => Some("'".to_string()),
                "nbsp" => Some(" ".to_string()),
                "mdash" => Some("—".to_string()),
                "ndash" => Some("–".to_string()),
                "middot" => Some("·".to_string()),
                "rarr" => Some("→".to_string()),
                "larr" => Some("←".to_string()),
                _ if ent.starts_with('#') => {
                    let num_opt = if let Some(hex) = ent.strip_prefix("#x").or_else(|| ent.strip_prefix("#X")) {
                        u32::from_str_radix(hex, 16).ok()
                    } else {
                        ent[1..].parse::<u32>().ok()
                    };
                    num_opt.and_then(char::from_u32).map(|c| c.to_string())
                }
                _ => None,
            };
            if let Some(rep) = decoded {
                out.push_str(&rep);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    out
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

fn parse_tag_attrs(inside: &str) -> Option<(String, Vec<(String, String)>)> {
    let trimmed = inside.trim();
    if trimmed.is_empty() {
        return None;
    }
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'/' {
        i += 1;
    }
    let tag = trimmed[..i].to_ascii_lowercase();
    let mut attrs = Vec::new();
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b'/' {
            break;
        }
        let kstart = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' && bytes[i] != b'/' {
            i += 1;
        }
        let key = trimmed[kstart..i].to_ascii_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let val = if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let vstart = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                let raw = &trimmed[vstart..i];
                if i < bytes.len() {
                    i += 1;
                }
                decode_basic_entities(raw)
            } else {
                let vstart = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                decode_basic_entities(&trimmed[vstart..i])
            }
        } else {
            String::new()
        };
        if !key.is_empty() {
            attrs.push((key, val));
        }
    }
    Some((tag, attrs))
}

fn attr_get<'a>(attrs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    attrs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// Extract slide titles and text chunks from passthrough HTML slide decks for search.
fn extract_slide_html_slides(html: &str) -> Vec<(String, Vec<String>)> {
    let mut slides: Vec<(String, Vec<String>)> = Vec::new();
    let mut in_slide = false;
    let mut slide_depth: usize = 0;
    let mut skip_depth: usize = 0;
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
                    let tag = html[i + 2..i + 2 + end].trim().to_ascii_lowercase();
                    if (tag == "script" || tag == "style") && skip_depth > 0 {
                        skip_depth -= 1;
                    } else if in_slide && tag == "section" {
                        slide_depth = slide_depth.saturating_sub(1);
                        if slide_depth == 0 {
                            in_slide = false;
                        }
                    }
                    i += 2 + end + 1;
                    continue;
                } else {
                    break;
                }
            }
            if let Some(end) = find_tag_end(html, i + 1) {
                let raw_inside = &html[i + 1..end];
                let self_closing = raw_inside.trim_end().ends_with('/');
                let trimmed_inside = raw_inside.trim_end().trim_end_matches('/').trim();
                if let Some((tag, attrs)) = parse_tag_attrs(trimmed_inside) {
                    if !self_closing {
                        if tag == "script" || tag == "style" {
                            skip_depth += 1;
                        } else if tag == "section" {
                            let has_slide = attr_get(&attrs, "class")
                                .map(|c| c.split_whitespace().any(|w| w == "slide"))
                                .unwrap_or(false);
                            if has_slide {
                                in_slide = true;
                                slide_depth = 1;
                                let title = attr_get(&attrs, "data-title")
                                    .filter(|s| !s.is_empty())
                                    .map(str::to_string)
                                    .unwrap_or_else(|| format!("Slide {}", slides.len() + 1));
                                slides.push((title, Vec::new()));
                            } else if in_slide {
                                slide_depth += 1;
                            }
                        }
                    }
                }
                i = end + 1;
                continue;
            }
        }
        let next_lt = html[i..].find('<').map(|p| i + p).unwrap_or(n);
        if in_slide && skip_depth == 0 {
            let chunk = decode_basic_entities(&html[i..next_lt]);
            let stripped = chunk.trim();
            if !stripped.is_empty() {
                if let Some(last) = slides.last_mut() {
                    last.1.push(stripped.to_string());
                }
            }
        }
        i = if next_lt == i { i + 1 } else { next_lt };
    }
    slides
}

/// Extract element ids and slide anchors from a sibling HTML file.
fn extract_html_anchors(html: &str) -> HashSet<String> {
    let mut anchors = HashSet::new();
    let mut slide_count: usize = 0;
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
            if html[i..].starts_with("<!")
                || html[i..].starts_with("<?")
                || (i + 1 < n && bytes[i + 1] == b'/')
            {
                if let Some(end) = find_tag_end(html, i + 1) {
                    i = end + 1;
                    continue;
                } else {
                    break;
                }
            }
            if let Some(end) = find_tag_end(html, i + 1) {
                let raw_inside = &html[i + 1..end];
                let trimmed_inside = raw_inside.trim_end().trim_end_matches('/').trim();
                if let Some((tag, attrs)) = parse_tag_attrs(trimmed_inside) {
                    if let Some(id) = attr_get(&attrs, "id") {
                        if !id.is_empty() {
                            anchors.insert(id.to_string());
                        }
                    }
                    if tag == "section" {
                        let has_slide = attr_get(&attrs, "class")
                            .map(|c| c.split_whitespace().any(|w| w == "slide"))
                            .unwrap_or(false);
                        if has_slide {
                            slide_count += 1;
                            anchors.insert(slide_count.to_string());
                            anchors.insert(format!("slide-{slide_count}"));
                        }
                    }
                }
                i = end + 1;
                continue;
            }
        }
        i += 1;
    }
    anchors
}

fn normalize_tags(raw: Option<&JsonValue>) -> Vec<String> {
    let Some(arr) = raw.and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut tags = Vec::new();
    for item in arr {
        let text = match item {
            JsonValue::String(s) => s.trim().to_string(),
            JsonValue::Number(n) => n.to_string(),
            JsonValue::Bool(b) => b.to_string(),
            _ => continue,
        };
        let key = text.to_lowercase();
        if !text.is_empty() && seen.insert(key) {
            tags.push(text);
        }
    }
    tags
}

fn safe_study_href(href: &str) -> Option<String> {
    let cleaned = href.trim();
    if cleaned.is_empty() {
        return None;
    }
    let parts = parse_link(cleaned)?;
    if parts.path.to_ascii_lowercase().ends_with(".pdf") {
        return None;
    }
    Some(cleaned.to_string())
}

fn render_study_context(item_meta: Option<&BTreeMap<String, JsonValue>>) -> String {
    let Some(meta) = item_meta else {
        return String::new();
    };
    let tags = normalize_tags(meta.get("tags"));
    let prereqs: &[JsonValue] = meta
        .get("prerequisites")
        .and_then(|v| v.as_array())
        .unwrap_or(&[]);
    let sources: &[JsonValue] = meta
        .get("sources")
        .and_then(|v| v.as_array())
        .unwrap_or(&[]);

    if tags.is_empty() && prereqs.is_empty() && sources.is_empty() {
        return String::new();
    }

    let mut blocks: Vec<String> = Vec::new();
    if !tags.is_empty() {
        let tag_items: String = tags
            .iter()
            .map(|t| format!("<li class=\"topic-tag\">{}</li>", html_escape(t)))
            .collect();
        blocks.push(format!(
            "          <ul class=\"topic-tags\" aria-label=\"Topic tags\">{tag_items}</ul>"
        ));
    }

    let mut rows: Vec<String> = Vec::new();
    if !prereqs.is_empty() {
        let mut p_items: Vec<String> = Vec::new();
        for entry in prereqs {
            if let Some(s) = entry.as_str() {
                let text = s.trim();
                if !text.is_empty() {
                    p_items.push(format!("<li><span>{}</span></li>", render_inline(text)));
                }
            } else if let Some(obj) = entry.as_object() {
                let label = json_str_owned(obj, "label").trim().to_string();
                if label.is_empty() {
                    continue;
                }
                let href = safe_study_href(&json_str_owned(obj, "href"));
                let note = json_str_owned(obj, "note").trim().to_string();
                let note_html = if note.is_empty() {
                    String::new()
                } else {
                    format!(
                        " <span class=\"context-note\">&mdash; {}</span>",
                        render_inline(&note)
                    )
                };
                if let Some(h) = href {
                    p_items.push(format!(
                        "<li><a href=\"{}\">{}</a>{note_html}</li>",
                        html_escape(&h),
                        render_inline(&label)
                    ));
                } else {
                    p_items.push(format!(
                        "<li><span>{}</span>{note_html}</li>",
                        render_inline(&label)
                    ));
                }
            }
        }
        if !p_items.is_empty() {
            rows.push(format!(
                "            <div class=\"context-row\">\n\
                 \x20             <dt>Prerequisites</dt>\n\
                 \x20             <dd><ul class=\"context-items\">{}</ul></dd>\n\
                 \x20           </div>",
                p_items.join("")
            ));
        }
    }

    if !sources.is_empty() {
        let mut s_items: Vec<String> = Vec::new();
        for entry in sources {
            if let Some(s) = entry.as_str() {
                let text = s.trim();
                if !text.is_empty() {
                    s_items.push(format!(
                        "<li><span class=\"provenance-chip\">Source</span> <span>{}</span></li>",
                        render_inline(text)
                    ));
                }
            } else if let Some(obj) = entry.as_object() {
                let label = json_str_owned(obj, "label").trim().to_string();
                let status = json_str_owned(obj, "status").trim().to_ascii_lowercase();
                let href = safe_study_href(&json_str_owned(obj, "href"));
                let note = json_str_owned(obj, "note").trim().to_string();
                if label.is_empty() && note.is_empty() {
                    continue;
                }
                let note_html = if note.is_empty() {
                    String::new()
                } else {
                    format!(
                        " <span class=\"context-note\">&mdash; {}</span>",
                        render_inline(&note)
                    )
                };
                let is_missing = matches!(
                    status.as_str(),
                    "missing" | "none" | "not-supplied" | "not supplied" | "unavailable" | "unverified"
                ) || (href.is_none() && status != "verified");
                if is_missing {
                    let text_part = if label.is_empty() {
                        String::new()
                    } else {
                        format!("<span>{}</span>", render_inline(&label))
                    };
                    s_items.push(format!(
                        "<li class=\"provenance-is-missing\"><span class=\"provenance-chip provenance-missing\">Not supplied</span> {text_part}{note_html}</li>"
                    ));
                } else if let Some(h) = href {
                    let link_label = if label.is_empty() { h.as_str() } else { label.as_str() };
                    s_items.push(format!(
                        "<li><span class=\"provenance-chip provenance-verified\">Verified</span> <a href=\"{}\">{}</a>{note_html}</li>",
                        html_escape(&h),
                        render_inline(link_label)
                    ));
                } else {
                    s_items.push(format!(
                        "<li><span class=\"provenance-chip provenance-verified\">Verified</span> <span>{}</span>{note_html}</li>",
                        render_inline(&label)
                    ));
                }
            }
        }
        if !s_items.is_empty() {
            rows.push(format!(
                "            <div class=\"context-row\">\n\
                 \x20             <dt>Sources</dt>\n\
                 \x20             <dd><ul class=\"context-items\">{}</ul></dd>\n\
                 \x20           </div>",
                s_items.join("")
            ));
        }
    }

    if !rows.is_empty() {
        blocks.push(format!(
            "          <dl class=\"context-list\">\n{}\n          </dl>",
            rows.join("\n")
        ));
    }

    if blocks.is_empty() {
        return String::new();
    }
    format!(
        "        <div class=\"study-context\" aria-label=\"Study context\">\n{}\n        </div>",
        blocks.join("\n")
    )
}

struct ResolvedXref {
    course: String,
    title: String,
    relation: String,
    href: Option<String>,
}

fn resolve_cross_course_entries(
    raw_entries: Option<&JsonValue>,
    bundle_root: Option<&Path>,
    audience: &str,
    anchor_cache: &mut HashMap<PathBuf, HashSet<String>>,
) -> Vec<ResolvedXref> {
    let Some(arr) = raw_entries.and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut resolved = Vec::new();
    for entry in arr {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let course = json_str_owned(obj, "course").trim().to_string();
        let title = json_str_owned(obj, "title").trim().to_string();
        let relation = json_str_owned(obj, "relation").trim().to_string();
        if course.is_empty() && title.is_empty() {
            continue;
        }

        let mut raw_href = json_str_owned(obj, "href").trim().to_string();
        if raw_href.is_empty() {
            let slug_raw = json_str_owned(obj, "course_slug").trim().to_string();
            let target_raw = {
                let t = json_str_owned(obj, "target").trim().to_string();
                if t.is_empty() {
                    json_str_owned(obj, "page").trim().to_string()
                } else {
                    t
                }
            };
            if !slug_raw.is_empty() && !target_raw.is_empty() {
                raw_href = format!("../{slug_raw}/{target_raw}");
            }
        }

        let parsed = if raw_href.is_empty() {
            None
        } else {
            parse_sibling_course_link(&raw_href)
        };
        let mut live_href: Option<String> = None;
        if let (Some((slug, page, frag)), Some(broot)) = (parsed, bundle_root) {
            if audience == output::PRIVATE {
                if let Ok(sibling_dir) = output::checked_path(&broot.join(&slug)) {
                    if let Ok(target_file) = output::checked_path(&sibling_dir.join(&page)) {
                        if target_file.starts_with(&sibling_dir) && target_file.is_file() {
                            let frag_ok = if frag.is_empty() {
                                true
                            } else {
                                if !anchor_cache.contains_key(&target_file) {
                                    if let Ok(content) = fs::read_to_string(&target_file) {
                                        anchor_cache
                                            .insert(target_file.clone(), extract_html_anchors(&content));
                                    }
                                }
                                anchor_cache
                                    .get(&target_file)
                                    .map(|set| set.contains(&frag))
                                    .unwrap_or(false)
                            };
                            if frag_ok {
                                let suffix = if frag.is_empty() {
                                    String::new()
                                } else {
                                    format!("#{frag}")
                                };
                                live_href = Some(format!("../{slug}/{page}{suffix}"));
                            }
                        }
                    }
                }
            }
        }

        resolved.push(ResolvedXref {
            course: if course.is_empty() {
                "Companion course".to_string()
            } else {
                course.clone()
            },
            title: if title.is_empty() { course } else { title },
            relation,
            href: live_href,
        });
    }
    resolved
}

fn render_cross_course_cards(resolved: &[ResolvedXref]) -> String {
    let mut cards = Vec::with_capacity(resolved.len());
    for item in resolved {
        let course_html = format!("<span class=\"xref-course\">{}</span>", html_escape(&item.course));
        let title_html = format!("<span class=\"xref-title\">{}</span>", render_inline(&item.title));
        let rel_html = if item.relation.is_empty() {
            String::new()
        } else {
            format!(
                "<span class=\"xref-relation\">{}</span>",
                render_inline(&item.relation)
            )
        };
        if let Some(href) = &item.href {
            cards.push(format!(
                "          <a class=\"xref-card xref-live\" href=\"{}\">{course_html}{title_html}{rel_html}<span class=\"xref-status\">Open companion course &rarr;</span></a>",
                html_escape(href)
            ));
        } else {
            cards.push(format!(
                "          <div class=\"xref-card xref-standalone\">{course_html}{title_html}{rel_html}<span class=\"xref-status\">Companion course &middot; Not bundled in this standalone pack</span></div>"
            ));
        }
    }
    cards.join("\n")
}

fn render_related_nav(
    item_meta: Option<&BTreeMap<String, JsonValue>>,
    bundle_root: Option<&Path>,
    audience: &str,
    anchor_cache: &mut HashMap<PathBuf, HashSet<String>>,
) -> String {
    let Some(meta) = item_meta else {
        return String::new();
    };
    let related_list: &[JsonValue] = meta
        .get("related")
        .and_then(|v| v.as_array())
        .unwrap_or(&[]);
    let cross_resolved =
        resolve_cross_course_entries(meta.get("cross_course"), bundle_root, audience, anchor_cache);

    let mut sections: Vec<String> = Vec::new();
    if !related_list.is_empty() {
        let mut rel_items = Vec::new();
        for entry in related_list {
            let Some(obj) = entry.as_object() else {
                continue;
            };
            let label = json_str_owned(obj, "label").trim().to_string();
            if label.is_empty() {
                continue;
            }
            let href = safe_study_href(&json_str_owned(obj, "href"));
            let note = json_str_owned(obj, "note").trim().to_string();
            let note_html = if note.is_empty() {
                String::new()
            } else {
                format!(
                    "<span class=\"related-note\">{}</span>",
                    render_inline(&note)
                )
            };
            if let Some(h) = href {
                rel_items.push(format!(
                    "          <li><a class=\"related-link\" href=\"{}\"><span class=\"related-label\">{}</span>{note_html}</a></li>",
                    html_escape(&h),
                    render_inline(&label)
                ));
            } else {
                rel_items.push(format!(
                    "          <li><div class=\"related-link related-inert\"><span class=\"related-label\">{}</span>{note_html}</div></li>",
                    render_inline(&label)
                ));
            }
        }
        if !rel_items.is_empty() {
            sections.push(format!(
                "        <div class=\"related-group\">\n\
                 \x20         <div class=\"related-heading\">Related in This Course</div>\n\
                 \x20         <ul class=\"related-list\">\n{}\n          </ul>\n\
                 \x20       </div>",
                rel_items.join("\n")
            ));
        }
    }

    if !cross_resolved.is_empty() {
        sections.push(format!(
            "        <div class=\"related-group\">\n\
             \x20         <div class=\"related-heading\">Cross-Course Connections</div>\n\
             \x20         <div class=\"xref-grid\">\n{}\n          </div>\n\
             \x20       </div>",
            render_cross_course_cards(&cross_resolved)
        ));
    }

    if sections.is_empty() {
        return String::new();
    }
    format!(
        "      <nav class=\"related-nav\" aria-label=\"Related topics and cross-course links\">\n{}\n      </nav>",
        sections.join("\n")
    )
}

struct NavPrimer {
    title: String,
    output: String,
}

struct NavLecture {
    id: String,
    title: String,
    report_out: String,
    slides_out: String,
    qa_out: String,
}

struct CourseNavMenu {
    course_title: String,
    course_code: String,
    primer: Option<NavPrimer>,
    lectures: Vec<NavLecture>,
}

fn render_main_menu_drawer(nav: &CourseNavMenu, current_page: &str) -> String {
    let course_title = if nav.course_title.is_empty() {
        "Course Study Hub"
    } else {
        nav.course_title.as_str()
    };
    let code_html = if nav.course_code.is_empty() {
        String::new()
    } else {
        format!(
            "\n          <span class=\"main-menu-code\">{}</span>",
            html_escape(&nav.course_code)
        )
    };

    let hub_current = if current_page == "index.html" {
        " is-current\" aria-current=\"page"
    } else {
        ""
    };

    let primer_html = if let Some(ref p) = nav.primer {
        let p_cur = if current_page == p.output {
            " is-current\" aria-current=\"page"
        } else {
            ""
        };
        format!(
            "      <section class=\"main-menu-section\" aria-label=\"Fundamentals primer\">\n\
             \x20       <h2 class=\"main-menu-section-title\">Start Here</h2>\n\
             \x20       <a href=\"{}\" class=\"main-menu-primer-link{p_cur}\"><span class=\"main-menu-badge main-menu-badge--teal\">00</span><span>{}</span></a>\n\
             \x20     </section>\n",
            html_escape(&p.output),
            html_escape(&p.title)
        )
    } else {
        String::new()
    };

    let mut lec_items = Vec::with_capacity(nav.lectures.len());
    for (idx, lec) in nav.lectures.iter().enumerate() {
        let mut modes: Vec<String> = Vec::new();
        for (href, label, cls) in [
            (&lec.report_out, "Report", ""),
            (&lec.slides_out, "Slides", " main-menu-mode--slides"),
            (&lec.qa_out, "Exam Q&amp;A", " main-menu-mode--qa"),
        ] {
            if !href.is_empty() {
                let cur = if current_page == href {
                    " is-current\" aria-current=\"page"
                } else {
                    ""
                };
                modes.push(format!(
                    "<a href=\"{}\" class=\"main-menu-mode{cls}{cur}\">{label}</a>",
                    html_escape(href)
                ));
            }
        }
        let modes_html = modes.join("");
        let accent_idx = idx % 4;
        lec_items.push(format!(
            "          <li class=\"main-menu-lecture\" data-accent-idx=\"{accent_idx}\">\n\
             \x20           <div class=\"main-menu-lecture-head\">\n\
             \x20             <span class=\"main-menu-badge\">{}</span>\n\
             \x20             <span class=\"main-menu-lecture-title\">{}</span>\n\
             \x20           </div>\n\
             \x20           <div class=\"main-menu-modes\">{modes_html}</div>\n\
             \x20         </li>",
            html_escape(&lec.id),
            html_escape(&lec.title)
        ));
    }

    let lectures_html = if lec_items.is_empty() {
        String::new()
    } else {
        format!(
            "      <section class=\"main-menu-section\" aria-label=\"Course lectures\">\n\
             \x20       <h2 class=\"main-menu-section-title\">Lectures</h2>\n\
             \x20       <ul class=\"main-menu-lectures\">\n{}\n        </ul>\n\
             \x20     </section>\n",
            lec_items.join("\n")
        )
    };

    format!(
        "  <div id=\"main-menu-backdrop\" class=\"main-menu-backdrop\" hidden></div>\n\
         \x20 <aside id=\"main-menu-drawer\" class=\"main-menu-drawer\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Course main menu\" hidden>\n\
         \x20   <div class=\"main-menu-header\">\n\
         \x20     <div class=\"main-menu-brand\">\n\
         \x20       <a class=\"brand-link\" href=\"index.html\" aria-label=\"efestudy course hub\">{BRAND_LOCKUP_HTML}</a>\n\
         \x20       <div class=\"main-menu-course\">{}</div>{code_html}\n\
         \x20     </div>\n\
         \x20     <button type=\"button\" id=\"main-menu-close-btn\" class=\"main-menu-close\" aria-label=\"Close main menu\">Close</button>\n\
         \x20   </div>\n\
         \x20   <nav class=\"main-menu-body\" aria-label=\"Course navigation\">\n\
         \x20     <div class=\"main-menu-quick\">\n\
         \x20       <a href=\"index.html\" class=\"main-menu-quick-link{hub_current}\">Course Hub</a>\n\
         \x20       <a href=\"index.html#study-progress\" class=\"main-menu-quick-link\">Progress</a>\n\
         \x20       <button type=\"button\" id=\"main-menu-search-btn\" class=\"main-menu-quick-link main-menu-search-trigger\">Search</button>\n\
         \x20     </div>\n\
         {primer_html}{lectures_html}\x20   </nav>\n\
         \x20 </aside>",
        html_escape(course_title)
    )
}

fn build_topbar(
    doc_kind: &str,
    short_title: &str,
    lec_id: Option<&str>,
    available_tabs: &BTreeMap<String, String>,
) -> String {
    let mut tabs: Vec<String> = Vec::new();
    if lec_id.is_none() {
        tabs.push("<a href=\"00_Fundamentals_Primer.html\" class=\"mode-tab active\" aria-current=\"page\">Primer</a>".to_string());
        tabs.push("<a href=\"index.html\" class=\"mode-tab\">efestudy</a>".to_string());
        if let Some(first) = available_tabs.get("first_lecture") {
            tabs.push(format!(
                "<a href=\"{}\" class=\"mode-tab\">Lecture 1 &rarr;</a>",
                html_escape(first)
            ));
        }
    } else {
        for (key, label) in [("report", "Report"), ("slides", "Slides"), ("qa", "Exam Q&amp;A")] {
            if let Some(href) = available_tabs.get(key) {
                let active = if doc_kind == key {
                    " class=\"mode-tab active\" aria-current=\"page\""
                } else {
                    " class=\"mode-tab\""
                };
                tabs.push(format!(
                    "<a href=\"{}\"{active}>{label}</a>",
                    html_escape(href)
                ));
            }
        }
    }

    let tabs_html = tabs.join("");
    format!(
        "  <header class=\"report-topbar\">\n\
         \x20   <div class=\"topbar-left\">\n\
         \x20     {MENU_TOGGLE_BTN_HTML}\n\
         \x20     <a href=\"index.html\" class=\"brand-link\" aria-label=\"efestudy course hub\">{BRAND_LOGO_SVG}</a>\n\
         \x20     <a href=\"index.html\" class=\"back-link\">&larr; efestudy</a>\n\
         \x20     <span class=\"topbar-title\">{}</span>\n\
         \x20   </div>\n\
         \x20   <div class=\"topbar-right\">\n\
         \x20     <nav class=\"mode-tabs\" aria-label=\"View mode\">\n\
         \x20       {tabs_html}\n\
         \x20     </nav>\n\
         \x20     <button type=\"button\" id=\"search-open-btn\" aria-label=\"Search course\">Search</button>\n\
         \x20     <button type=\"button\" id=\"toc-mobile-btn\" aria-expanded=\"false\" aria-controls=\"report-toc\">Contents</button>\n\
         \x20     <button type=\"button\" id=\"theme-toggle\" aria-pressed=\"false\">Dark Mode</button>\n\
         \x20     <button type=\"button\" id=\"print-btn\">Print / PDF</button>\n\
         \x20   </div>\n\
         \x20 </header>",
        html_escape(short_title)
    )
}

fn build_toc_html(toc_items: &[TocItem]) -> String {
    let mut lis = Vec::with_capacity(toc_items.len());
    for item in toc_items {
        let cls = if item.level == 3 {
            " class=\"toc-sub\""
        } else {
            ""
        };
        lis.push(format!(
            "        <li><a href=\"#{}\"{cls}>{}</a></li>",
            html_escape(&item.id),
            html_escape(&item.text)
        ));
    }
    format!(
        "    <aside id=\"report-toc\" class=\"report-toc\" aria-label=\"Table of contents\">\n\
         \x20     <div class=\"toc-heading\">Contents</div>\n\
         \x20     <ul>\n{}\n      </ul>\n\
         \x20   </aside>",
        lis.join("\n")
    )
}

fn format_page_title(short_title: &str, course_meta: &BTreeMap<String, JsonValue>) -> String {
    let code = json_str(course_meta, "code").trim();
    let title = json_str(course_meta, "title").trim();
    let suffix = if !code.is_empty() { code } else { title };
    if suffix.is_empty() {
        short_title.to_string()
    } else {
        format!("{short_title} — {suffix}")
    }
}

fn extract_section_search_records(
    md_body: &str,
    toc_entries: &[TocItem],
    page_filename: &str,
    doc_title: &str,
    lecture_id: &str,
    doc_type: &str,
) -> Vec<BTreeMap<String, JsonValue>> {
    let mut records = Vec::new();
    let plain_full = strip_markdown_plain(&prepare_markdown_for_search(md_body));
    if toc_entries.is_empty() {
        let snippet = truncate_chars(&plain_full, 180);
        let mut map = BTreeMap::new();
        map.insert("type".to_string(), JsonValue::String(doc_type.to_string()));
        map.insert("lecture_id".to_string(), JsonValue::String(lecture_id.to_string()));
        map.insert("title".to_string(), JsonValue::String(doc_title.to_string()));
        map.insert("url".to_string(), JsonValue::String(page_filename.to_string()));
        map.insert("snippet".to_string(), JsonValue::String(snippet));
        map.insert("text".to_string(), JsonValue::String(plain_full));
        records.push(map);
        return records;
    }

    let lines: Vec<&str> = md_body.lines().collect();
    let mut heading_positions: Vec<(usize, String)> = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        let st = line.trim();
        let after = if let Some(rest) = st.strip_prefix("###") {
            rest
        } else if let Some(rest) = st.strip_prefix("##") {
            rest
        } else {
            continue;
        };
        if after.starts_with(char::is_whitespace) && !after.trim().is_empty() {
            heading_positions.push((idx, strip_markdown_plain(after.trim())));
        }
    }

    for (i, item) in toc_entries.iter().enumerate() {
        let mut section_text = item.text.clone();
        if i < heading_positions.len() {
            let start_line = heading_positions[i].0 + 1;
            let end_line = if i + 1 < heading_positions.len() {
                heading_positions[i + 1].0
            } else {
                lines.len()
            };
            if start_line <= end_line && end_line <= lines.len() {
                let chunk = prepare_markdown_for_search(&lines[start_line..end_line].join("\n"));
                let plain_chunk = strip_markdown_plain(&chunk);
                if !plain_chunk.is_empty() {
                    section_text = format!("{} — {plain_chunk}", item.text);
                }
            }
        }
        let snippet = truncate_chars(&section_text, 180);
        let mut map = BTreeMap::new();
        map.insert("type".to_string(), JsonValue::String(doc_type.to_string()));
        map.insert("lecture_id".to_string(), JsonValue::String(lecture_id.to_string()));
        map.insert(
            "title".to_string(),
            JsonValue::String(format!("{doc_title} · {}", item.text)),
        );
        map.insert(
            "url".to_string(),
            JsonValue::String(format!("{page_filename}#{}", item.id)),
        );
        map.insert("snippet".to_string(), JsonValue::String(snippet));
        map.insert("text".to_string(), JsonValue::String(section_text));
        records.push(map);
    }
    records
}

#[allow(clippy::too_many_arguments)]
fn render_report_page(
    md_path: &Path,
    out_path: &Path,
    lec_id: Option<&str>,
    kicker: &str,
    short_title: &str,
    course_meta: &BTreeMap<String, JsonValue>,
    available_tabs: &BTreeMap<String, String>,
    item_meta: Option<&BTreeMap<String, JsonValue>>,
    bundle_root: Option<&Path>,
    audience: &str,
    anchor_cache: &mut HashMap<PathBuf, HashSet<String>>,
    course_slug: &str,
    nav_menu: &CourseNavMenu,
) -> Result<Vec<BTreeMap<String, JsonValue>>, String> {
    let md_text = fs::read_to_string(md_path)
        .map_err(|e| format!("Failed to read {}: {}", md_path.display(), e))?;
    let (mut doc_title, meta_lines, body_md) = extract_document_header(&md_text);
    if doc_title.is_empty() {
        doc_title = short_title.to_string();
    }
    let (mut body_html, toc_entries) = render_markdown(&body_md, "assets/img/");

    let recall_marker = "<h2 id=\"no-notes-recall\">";
    if let (Some(_), Some(last_toc)) = (lec_id, toc_entries.last()) {
        if last_toc.id == "no-notes-recall" {
            if let Some(pos) = body_html.find(recall_marker) {
                let notes = &body_html[..pos];
                let recall = &body_html[pos + recall_marker.len()..];
                if !notes.trim().is_empty() {
                    body_html = format!(
                        "<p class=\"recall-entry\"><a href=\"#no-notes-recall\">Open recall-only view</a></p>\n\
                         <div id=\"study-notes\" class=\"study-notes\">{notes}</div>\n\
                         <section class=\"study-recall\" aria-labelledby=\"no-notes-recall\">\n\
                         {recall_marker}{recall}\n\
                         <p class=\"recall-return\"><a href=\"#study-notes\">Check with the lesson notes</a></p>\n\
                         </section>"
                    );
                }
            }
        }
    }

    let meta_html = if meta_lines.is_empty() {
        String::new()
    } else {
        let spans: Vec<String> = meta_lines
            .iter()
            .map(|line| format!("<span>{}</span>", render_inline(line)))
            .collect();
        format!(
            "        <div class=\"report-meta\">\n          {}\n        </div>",
            spans.join("\n          ")
        )
    };

    let context_html = render_study_context(item_meta);
    let related_html = render_related_nav(item_meta, bundle_root, audience, anchor_cache);
    let topbar = build_topbar("report", short_title, lec_id, available_tabs);
    let toc_html = build_toc_html(&toc_entries);
    let page_title = format_page_title(short_title, course_meta);
    let math_check = format!("{doc_title}{meta_html}{context_html}{body_html}{related_html}");
    let math_head = math_head_assets(&math_check);
    let report_head = report_head_assets();

    let course_fallback = if !course_slug.is_empty() {
        course_slug.to_string()
    } else {
        let id = json_str(course_meta, "id");
        if !id.is_empty() {
            id.to_string()
        } else {
            let t = json_str(course_meta, "title");
            if !t.is_empty() {
                t.to_string()
            } else {
                "course".to_string()
            }
        }
    };
    let resolved_course = slugify_id(&course_fallback, "course");
    let lesson_id = format!("{resolved_course}:{}:report", lec_id.unwrap_or("primer"));
    let content_digest = content_hash(&body_md);

    let filename = out_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("report.html");
    let menu_html = render_main_menu_drawer(nav_menu, filename);

    let page = format!(
        "<!DOCTYPE html>\n\
<html lang=\"en\">\n\
<head>\n\
  <meta charset=\"UTF-8\">\n\
  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n\
  <title>{}</title>\n\
{math_head}\n\
{report_head}\n\
{ANNOTATION_HEAD_ASSETS}\n\
</head>\n\
<body>\n\
{topbar}\n\
{menu_html}\n\
{SEARCH_MODAL_HTML}\n\
  <div class=\"report-shell\">\n\
{toc_html}\n\
    <main class=\"report-main\" data-page-kind=\"report\" data-course-id=\"{resolved_course}\" data-lesson-id=\"{}\" data-content-hash=\"{content_digest}\">\n\
      <header class=\"report-header\">\n\
        <span class=\"kicker\">{}</span>\n\
        <h1>{}</h1>\n\
{meta_html}\n\
{context_html}\n\
      </header>\n\
{body_html}\n\
{related_html}\n\
    </main>\n\
  </div>\n\
</body>\n\
</html>\n",
        html_escape(&page_title),
        html_escape(&lesson_id),
        html_escape(kicker),
        render_inline(&doc_title),
    );

    fs::write(out_path, page.as_bytes())
        .map_err(|e| format!("Failed to write {}: {}", out_path.display(), e))?;

    Ok(extract_section_search_records(
        &body_md,
        &toc_entries,
        filename,
        short_title,
        lec_id.unwrap_or("00"),
        if lec_id.is_none() { "primer" } else { "report" },
    ))
}

#[allow(clippy::too_many_arguments)]
fn render_qa_page(
    md_path: &Path,
    out_path: &Path,
    course_slug: &str,
    lec_id: &str,
    kicker: &str,
    short_title: &str,
    course_meta: &BTreeMap<String, JsonValue>,
    available_tabs: &BTreeMap<String, String>,
    nav_menu: &CourseNavMenu,
) -> Result<Vec<BTreeMap<String, JsonValue>>, String> {
    let md_text = fs::read_to_string(md_path)
        .map_err(|e| format!("Failed to read {}: {}", md_path.display(), e))?;
    let (mut doc_title, meta_lines, body_md) = extract_document_header(&md_text);
    if doc_title.is_empty() {
        doc_title = short_title.to_string();
    }

    let (body_html, card_records) = render_qa_markdown(&body_md, lec_id);

    let mut toc_entries: Vec<TocItem> = Vec::new();
    let mut seen_tiers: HashSet<String> = HashSet::new();
    for card in &card_records {
        if seen_tiers.insert(card.tier_slug.clone()) {
            toc_entries.push(TocItem {
                level: 2,
                id: card.tier_slug.clone(),
                text: card.tier_heading.clone(),
            });
        }
        toc_entries.push(TocItem {
            level: 3,
            id: card.slug.clone(),
            text: card.title.clone(),
        });
    }

    let meta_html = if meta_lines.is_empty() {
        String::new()
    } else {
        let spans: Vec<String> = meta_lines
            .iter()
            .map(|line| format!("<span>{}</span>", render_inline(line)))
            .collect();
        format!(
            "        <div class=\"report-meta\">\n          {}\n        </div>",
            spans.join("\n          ")
        )
    };

    let topbar = build_topbar("qa", short_title, Some(lec_id), available_tabs);
    let toc_html = build_toc_html(&toc_entries);
    let page_title = format_page_title(short_title, course_meta);
    let math_check = format!("{doc_title}{meta_html}{body_html}");
    let math_head = math_head_assets(&math_check);
    let report_head = report_head_assets();

    let filename = out_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("qa.html");
    let menu_html = render_main_menu_drawer(nav_menu, filename);

    let page = format!(
        "<!DOCTYPE html>\n\
<html lang=\"en\">\n\
<head>\n\
  <meta charset=\"UTF-8\">\n\
  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n\
  <title>{}</title>\n\
{math_head}\n\
{report_head}\n\
{ANNOTATION_HEAD_ASSETS}\n\
</head>\n\
<body>\n\
{topbar}\n\
{menu_html}\n\
{SEARCH_MODAL_HTML}\n\
  <div class=\"report-shell\">\n\
{toc_html}\n\
    <main class=\"report-main\" data-page-kind=\"qa\" data-progress-course=\"{course_slug}\">\n\
      <header class=\"report-header\">\n\
        <span class=\"kicker\">{}</span>\n\
        <h1>{}</h1>\n\
{meta_html}\n\
      </header>\n\
{body_html}\n\
    </main>\n\
  </div>\n\
</body>\n\
</html>\n",
        html_escape(&page_title),
        html_escape(kicker),
        render_inline(&doc_title),
    );

    fs::write(out_path, page.as_bytes())
        .map_err(|e| format!("Failed to write {}: {}", out_path.display(), e))?;

    let mut search_records = Vec::with_capacity(card_records.len());
    for card in card_records {
        let mut map = BTreeMap::new();
        map.insert("type".to_string(), JsonValue::String("qa".to_string()));
        map.insert("lecture_id".to_string(), JsonValue::String(lec_id.to_string()));
        map.insert("qa_id".to_string(), JsonValue::String(card.id));
        map.insert("tier".to_string(), JsonValue::String(card.tier));
        map.insert(
            "title".to_string(),
            JsonValue::String(format!("{lec_id} {}", card.title)),
        );
        map.insert(
            "url".to_string(),
            JsonValue::String(format!("{filename}#{}", card.slug)),
        );
        map.insert("snippet".to_string(), JsonValue::String(card.snippet));
        map.insert("text".to_string(), JsonValue::String(card.text));
        search_records.push(map);
    }
    Ok(search_records)
}

struct PrimerInfo {
    title: String,
    short_title: String,
    kicker: String,
    summary: String,
    output: String,
    tags: Vec<String>,
}

struct BuiltLecture {
    id: String,
    title: String,
    summary: String,
    thumbnail: String,
    report_out: String,
    slides_out: String,
    qa_out: String,
    tags: Vec<String>,
}

#[allow(clippy::too_many_arguments)]
fn render_hub_page(
    out_path: &Path,
    course_meta: &BTreeMap<String, JsonValue>,
    course_slug: &str,
    primer_info: Option<&PrimerInfo>,
    built_lectures: &[BuiltLecture],
    out_dir: &Path,
    bundle_root: Option<&Path>,
    audience: &str,
    anchor_cache: &mut HashMap<PathBuf, HashSet<String>>,
    nav_menu: &CourseNavMenu,
) -> Result<(), String> {
    let course_title = {
        let t = json_str(course_meta, "title");
        if t.is_empty() { "Course Study Hub" } else { t }
    };
    let course_code = json_str(course_meta, "code").trim();
    let subtitle = {
        let s = json_str(course_meta, "subtitle");
        if s.is_empty() {
            "Interactive Study Pack · Reports, Slides & Oral Exam Drills"
        } else {
            s
        }
    };
    let exam_date = json_str(course_meta, "exam_date").trim();
    let updated_at = json_str(course_meta, "updated_at").trim();

    let countdown_html = if exam_date.is_empty() {
        String::new()
    } else {
        format!(
            "      <div id=\"exam-countdown\" class=\"exam-countdown\" data-exam-date=\"{}\">Exam Date: {}</div>",
            html_escape(exam_date),
            html_escape(exam_date)
        )
    };

    let mut checklist_items: Vec<String> = Vec::new();
    if let Some(p) = primer_info {
        checklist_items.push(format!(
            "        <label class=\"checklist-item\"><input type=\"checkbox\" class=\"study-check\" data-check-id=\"primer-read\"> <span>{}</span></label>",
            html_escape(&p.short_title)
        ));
    }
    for lec in built_lectures {
        for (suffix, out_val, label) in [
            ("report", &lec.report_out, "Report"),
            ("slides", &lec.slides_out, "Slides"),
            ("qa", &lec.qa_out, "Exam Q&A"),
        ] {
            if !out_val.is_empty() {
                let cid = format!("{}-{suffix}", lec.id);
                checklist_items.push(format!(
                    "        <label class=\"checklist-item\"><input type=\"checkbox\" class=\"study-check\" data-check-id=\"{}\"> <span>{} · {} ({label})</span></label>",
                    html_escape(&cid),
                    html_escape(&lec.id),
                    html_escape(&lec.title)
                ));
            }
        }
    }

    let checklist_html = format!(
        "    <section id=\"study-progress\" class=\"hub-progress\" aria-label=\"Study progress checklist\">\n\
         \x20     <div class=\"hub-section-head\">\n\
         \x20       <h2>Study Progress</h2>\n\
         \x20       <span id=\"checklist-progress\" role=\"status\"></span>\n\
         \x20       <div class=\"progress-actions\">\n\
         \x20         <button type=\"button\" id=\"export-progress-btn\" class=\"tool-btn\">Export Progress</button>\n\
         \x20         <button type=\"button\" id=\"reset-progress-btn\" class=\"tool-btn\">Reset</button>\n\
         \x20       </div>\n\
         \x20     </div>\n\
         \x20     <div class=\"checklist-grid\">\n{}\n      </div>\n\
         \x20   </section>",
        checklist_items.join("\n")
    );

    let primer_card_html = if let Some(p) = primer_info {
        let p_summary = if p.summary.is_empty() {
            "Ground-zero fundamentals, definitions, and core equations."
        } else {
            p.summary.as_str()
        };
        let p_kicker = if p.kicker.is_empty() {
            "Module 00 · Primer"
        } else {
            p.kicker.as_str()
        };
        let p_tags_html = if p.tags.is_empty() {
            String::new()
        } else {
            let items: String = p
                .tags
                .iter()
                .take(4)
                .map(|t| format!("<li>{}</li>", html_escape(t)))
                .collect();
            format!("\n          <ul class=\"card-tags\" aria-label=\"Topic tags\">{items}</ul>")
        };
        format!(
            "    <section id=\"primer\" class=\"hub-section\" aria-label=\"Fundamentals primer\">\n\
             \x20     <h2>Start Here · Fundamentals Primer</h2>\n\
             \x20     <article class=\"hub-card primer-card\">\n\
             \x20       <div class=\"card-body\">\n\
             \x20         <span class=\"kicker\">{}</span>\n\
             \x20         <h3>{}</h3>\n\
             \x20         <p>{}</p>{p_tags_html}\n\
             \x20         <div class=\"card-links\">\n\
             \x20           <a href=\"{}\" class=\"card-btn primary\">Open Primer &rarr;</a>\n\
             \x20         </div>\n\
             \x20       </div>\n\
             \x20     </article>\n\
             \x20   </section>",
            html_escape(p_kicker),
            html_escape(&p.title),
            html_escape(p_summary),
            html_escape(&p.output)
        )
    } else {
        String::new()
    };

    let mut lecture_cards = Vec::with_capacity(built_lectures.len());
    for lec in built_lectures {
        let ltags_html = if lec.tags.is_empty() {
            String::new()
        } else {
            let items: String = lec
                .tags
                .iter()
                .take(4)
                .map(|t| format!("<li>{}</li>", html_escape(t)))
                .collect();
            format!("\n          <ul class=\"card-tags\" aria-label=\"Topic tags\">{items}</ul>")
        };

        let mut thumb_html = String::new();
        if !lec.thumbnail.is_empty() {
            if let Ok(mapped) = map_figure_src(&lec.thumbnail) {
                if out_dir.join(&mapped).exists() {
                    thumb_html = format!(
                        "        <div class=\"card-thumb\"><img src=\"{}\" alt=\"{}\" loading=\"lazy\"></div>",
                        html_escape(&mapped),
                        html_escape(&lec.title)
                    );
                }
            }
        }
        if thumb_html.is_empty() {
            thumb_html = format!(
                "        <div class=\"card-thumb card-thumb-badge\"><span>{}</span></div>",
                html_escape(&lec.id)
            );
        }

        let mut links: Vec<String> = Vec::new();
        if !lec.report_out.is_empty() {
            links.push(format!(
                "<a href=\"{}\" class=\"card-btn primary card-btn-report\">Report</a>",
                html_escape(&lec.report_out)
            ));
        }
        if !lec.slides_out.is_empty() {
            links.push(format!(
                "<a href=\"{}\" class=\"card-btn card-btn-slides\">Slides</a>",
                html_escape(&lec.slides_out)
            ));
        }
        if !lec.qa_out.is_empty() {
            links.push(format!(
                "<a href=\"{}\" class=\"card-btn card-btn-qa\">Exam Q&amp;A</a>",
                html_escape(&lec.qa_out)
            ));
        }

        lecture_cards.push(format!(
            "      <article class=\"hub-card\">\n\
             {thumb_html}\n\
             \x20       <div class=\"card-body\">\n\
             \x20         <span class=\"kicker\">{}</span>\n\
             \x20         <h3>{}</h3>\n\
             \x20         <p>{}</p>{ltags_html}\n\
             \x20         <div class=\"card-links\">\n\
             \x20           {}\n\
             \x20         </div>\n\
             \x20       </div>\n\
             \x20     </article>",
            html_escape(&lec.id),
            html_escape(&lec.title),
            html_escape(&lec.summary),
            links.join(" ")
        ));
    }

    let course_xrefs = resolve_cross_course_entries(
        course_meta.get("cross_course"),
        bundle_root,
        audience,
        anchor_cache,
    );
    let cross_course_section = if course_xrefs.is_empty() {
        String::new()
    } else {
        format!(
            "    <section id=\"cross-course\" class=\"hub-section hub-cross-course\" aria-label=\"Cross-course connections\">\n\
             \x20     <h2>Cross-Course Connections</h2>\n\
             \x20     <div class=\"xref-grid\">\n{}\n      </div>\n\
             \x20   </section>",
            render_cross_course_cards(&course_xrefs)
        )
    };

    let mut nav_links: Vec<String> = Vec::new();
    if primer_info.is_some() {
        nav_links.push("<a href=\"#primer\">Primer</a>".to_string());
    }
    nav_links.push("<a href=\"#lectures\">Lectures</a>".to_string());
    if !course_xrefs.is_empty() {
        nav_links.push("<a href=\"#cross-course\">Connections</a>".to_string());
    }
    nav_links.push("<a href=\"#study-progress\">Progress</a>".to_string());
    let hub_nav_html = nav_links.join("\n        ");

    let mut hero_pills: Vec<String> = Vec::new();
    if primer_info.is_some() {
        hero_pills.push(
            "        <span class=\"hub-stat-pill hub-stat-pill--teal\">Fundamentals Primer</span>"
                .to_string(),
        );
    }
    let lec_count = built_lectures.len();
    let lec_word = if lec_count == 1 { "Lecture" } else { "Lectures" };
    hero_pills.push(format!(
        "        <span class=\"hub-stat-pill hub-stat-pill--cobalt\">{lec_count} {lec_word}</span>"
    ));
    if !countdown_html.is_empty() {
        hero_pills.push(countdown_html);
    }
    if !updated_at.is_empty() {
        hero_pills.push(format!(
            "        <span class=\"hub-stat-pill hub-stat-pill--updated\">Updated {}</span>",
            html_escape(updated_at)
        ));
    }
    let hero_meta_html = format!(
        "      <div class=\"hub-hero-meta\">\n{}\n      </div>",
        hero_pills.join("\n")
    );
    let menu_html = render_main_menu_drawer(nav_menu, "index.html");

    let code_badge = if course_code.is_empty() {
        String::new()
    } else {
        format!("<span class=\"kicker\">{}</span>\n", html_escape(course_code))
    };
    let page_title = if course_code.is_empty() {
        format!("efestudy · {course_title}")
    } else {
        format!("efestudy · {course_code} · {course_title}")
    };
    let lectures_joined = lecture_cards.join("\n");
    let math_check = format!(
        "{course_title}{subtitle}{primer_card_html}{lectures_joined}{cross_course_section}{checklist_html}"
    );
    let math_head = math_head_assets(&math_check);
    let report_head = report_head_assets();
    let hub_style = if out_dir.join("assets").join("hub.css").is_file() {
        "  <link rel=\"stylesheet\" href=\"assets/hub.css\">"
    } else {
        ""
    };
    let has_preview = ["deploy-preview.css", "deploy-preview.js", "deploy-preview-loader.js"]
        .iter()
        .all(|f| out_dir.join("assets").join(f).is_file());
    let preview_head = if has_preview {
        "  <script defer src=\"assets/deploy-preview-loader.js\"></script>"
    } else {
        ""
    };
    let preview_section = if has_preview {
        "    <section class=\"deploy-preview\" id=\"deploy-preview\" aria-labelledby=\"deploy-title\">\n\
         \x20     <div>\n\
         \x20       <h2 id=\"deploy-title\">Deployment preview</h2>\n\
         \x20       <p id=\"deployment-preview-description\">Try the button states locally. This preview does not publish the site.</p>\n\
         \x20     </div>\n\
         \x20     <div data-deploy-preview></div>\n\
         \x20   </section>"
    } else {
        ""
    };

    let hub_html = format!(
        "<!DOCTYPE html>\n\
<html lang=\"en\">\n\
<head>\n\
  <meta charset=\"UTF-8\">\n\
  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n\
  <title>{}</title>\n\
{math_head}\n\
{report_head}\n\
{ANNOTATION_HEAD_ASSETS}\n\
{hub_style}\n\
{preview_head}\n\
</head>\n\
<body class=\"hub-page\">\n\
  <header class=\"report-topbar\">\n\
    <div class=\"topbar-left\">\n\
      {MENU_TOGGLE_BTN_HTML}\n\
      <a class=\"brand-link\" href=\"index.html\" aria-label=\"efestudy course hub\">{BRAND_LOGO_SVG}</a>\n\
      <a class=\"hub-wordmark\" href=\"index.html\">efestudy</a>\n\
    </div>\n\
    <div class=\"topbar-right\">\n\
      <nav class=\"hub-main-nav\" aria-label=\"Course sections\">\n\
        {hub_nav_html}\n\
      </nav>\n\
      <button type=\"button\" id=\"search-open-btn\" aria-label=\"Search course\">Search</button>\n\
      <button type=\"button\" id=\"theme-toggle\" aria-pressed=\"false\">Dark Mode</button>\n\
    </div>\n\
  </header>\n\
{menu_html}\n\
{SEARCH_MODAL_HTML}\n\
  <main class=\"hub-main\" data-course-id=\"{course_slug}\">\n\
    <header class=\"hub-hero\">\n\
      {code_badge}<h1>{}</h1>\n\
      <p class=\"hub-subtitle\">{}</p>\n\
{hero_meta_html}\n\
    </header>\n\
{primer_card_html}\n\
    <section id=\"lectures\" class=\"hub-section\" aria-label=\"Lectures\">\n\
      <h2>Lectures</h2>\n\
      <div class=\"hub-grid\">\n\
{lectures_joined}\n\
      </div>\n\
    </section>\n\
{cross_course_section}\n\
{checklist_html}\n\
{preview_section}\n\
  </main>\n\
</body>\n\
</html>\n",
        html_escape(&page_title),
        html_escape(course_title),
        html_escape(subtitle),
    );

    fs::write(out_path, hub_html.as_bytes())
        .map_err(|e| format!("Failed to write {}: {}", out_path.display(), e))
}

fn check_page_name(name: &str) -> Result<(), String> {
    let parts = parse_link(name);
    match parts {
        Some(p) if p.scheme.is_empty() && p.path == name && !name.contains('/') && !name.contains('%') => {}
        _ => return Err(format!("Expected a local page filename: {:?}", name)),
    }
    output::safe_name(name)?;
    if !name.ends_with(".html") {
        return Err("Expected a local page ending in .html".to_string());
    }
    Ok(())
}

fn slide_source(
    course_dir: &Path,
    lecture: &BTreeMap<String, JsonValue>,
    trust_html: bool,
) -> Result<Option<PathBuf>, String> {
    let lecture_id = {
        let s = json_str(lecture, "id");
        if s.is_empty() { "L1" } else { s }
    };
    let explicit = lecture.get("slides").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    let source = if let Some(raw_slides) = explicit {
        output::source(course_dir, raw_slides, &[".md", ".html", ".htm"])?
    } else {
        let md_src = output::source(course_dir, &format!("{lecture_id}_Slides.md"), &[".md"])?;
        if md_src.exists() {
            md_src
        } else {
            output::source(course_dir, &format!("{lecture_id}_Slides.html"), &[".html"])?
        }
    };
    if !source.exists() {
        if let Some(name) = explicit {
            return Err(format!("Missing slides source for {lecture_id}: {name}"));
        }
        return Ok(None);
    }
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| format!(".{}", s.to_ascii_lowercase()))
        .unwrap_or_default();
    if !matches!(ext.as_str(), ".md" | ".html" | ".htm") {
        let fname = source.file_name().and_then(|n| n.to_str()).unwrap_or("");
        return Err(format!("Unsupported slide format: {fname}"));
    }
    if ext != ".md" && !trust_html {
        let fname = source.file_name().and_then(|n| n.to_str()).unwrap_or("");
        return Err(format!(
            "HTML slides require --trust-html-slides after review: {fname}"
        ));
    }
    Ok(Some(source))
}

struct PackResult {
    pages: Vec<String>,
    search_records: usize,
    figures: Vec<String>,
    assets: Vec<String>,
}

fn build_pack(
    course_dir: &Path,
    out_dir: &Path,
    templates_dir: &Path,
    trust_html_slides: bool,
    bundle_root: Option<&Path>,
    audience: &str,
) -> Result<PackResult, String> {
    let config_path = output::source(course_dir, "course.json", &[".json"])?;
    if !config_path.exists() {
        return Err(format!("Missing course.json in {}", course_dir.display()));
    }

    let config_text = fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read {}: {}", config_path.display(), e))?;
    let course_val = json::parse(&config_text)?;
    let course_meta = course_val
        .as_object()
        .ok_or_else(|| "course.json must be a JSON object".to_string())?;

    let slug_seed = {
        let id = json_str(course_meta, "id");
        if !id.is_empty() {
            id.to_string()
        } else {
            let t = json_str(course_meta, "title");
            if !t.is_empty() {
                t.to_string()
            } else {
                course_dir
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("course")
                    .to_string()
            }
        }
    };
    let course_slug = slugify_id(&slug_seed, "course");
    let mut anchor_cache: HashMap<PathBuf, HashSet<String>> = HashMap::new();

    let lectures_cfg: Vec<&BTreeMap<String, JsonValue>> = course_meta
        .get("lectures")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| v.as_object()).collect())
        .unwrap_or_default();

    for lec in &lectures_cfg {
        let lid = {
            let s = json_str(lec, "id");
            if s.is_empty() { "L1" } else { s }
        };
        check_page_name(&format!("{lid}_Study_Report.html"))?;
    }

    let primer_raw = course_meta.get("primer");
    let mut primer_cfg_owned: Option<BTreeMap<String, JsonValue>> = None;
    if let Some(pv) = primer_raw {
        if let Some(obj) = pv.as_object() {
            if let Some(out_name) = obj.get("output").and_then(|v| v.as_str()) {
                check_page_name(out_name)?;
            }
            primer_cfg_owned = Some(obj.clone());
        } else if let Some(s) = pv.as_str() {
            if !s.is_empty() {
                let mut m = BTreeMap::new();
                m.insert("file".to_string(), JsonValue::String(s.to_string()));
                primer_cfg_owned = Some(m);
            }
        }
    }

    let mut slide_sources: Vec<Option<PathBuf>> = Vec::with_capacity(lectures_cfg.len());
    for lec in &lectures_cfg {
        slide_sources.push(slide_source(course_dir, lec, trust_html_slides)?);
    }

    let copied_assets = output::copy_assets(
        &templates_dir.join("assets"),
        &out_dir.join("assets"),
        false,
    )?;
    if copied_assets.is_empty() {
        return Err("Missing or empty template assets directory".to_string());
    }
    let copied_figures = output::copy_assets(
        &course_dir.join("figures"),
        &out_dir.join("assets").join("img"),
        true,
    )?;

    let mut search_records: Vec<JsonValue> = Vec::new();
    let mut built_pages: Vec<String> = Vec::new();

    let course_title = json_str(course_meta, "title");
    let course_code = json_str(course_meta, "code");

    // Pre-compute course navigation model for the persistent Main Menu on every page
    let nav_primer = if let Some(ref pcfg) = primer_cfg_owned {
        let p_file_name = {
            let s = json_str(pcfg, "file");
            if s.is_empty() { "00_Fundamentals_Primer.md" } else { s }
        };
        let p_file = output::source(course_dir, p_file_name, &[".md"])?;
        if p_file.exists() {
            let p_out_name = {
                let s = json_str(pcfg, "output");
                if s.is_empty() { "00_Fundamentals_Primer.html" } else { s }
            };
            let p_title = {
                let s = json_str(pcfg, "title");
                if s.is_empty() { "Fundamentals Primer" } else { s }
            };
            Some(NavPrimer {
                title: p_title.to_string(),
                output: p_out_name.to_string(),
            })
        } else {
            None
        }
    } else {
        None
    };

    let mut nav_lectures: Vec<NavLecture> = Vec::with_capacity(lectures_cfg.len());
    for (lec, slides_src_opt) in lectures_cfg.iter().zip(slide_sources.iter()) {
        let lec_id = {
            let s = json_str(lec, "id");
            if s.is_empty() { "L1" } else { s }
        };
        let lec_title = {
            let s = json_str(lec, "title");
            if s.is_empty() { lec_id } else { s }
        };
        let report_name = {
            let s = json_str(lec, "report");
            if s.is_empty() { format!("{lec_id}_Study_Report.md") } else { s.to_string() }
        };
        let qa_name = {
            let s = json_str(lec, "qa");
            if s.is_empty() { format!("{lec_id}_Exam_Questions.md") } else { s.to_string() }
        };
        let report_src = output::source(course_dir, &report_name, &[".md"])?;
        let qa_src = output::source(course_dir, &qa_name, &[".md"])?;
        nav_lectures.push(NavLecture {
            id: lec_id.to_string(),
            title: lec_title.to_string(),
            report_out: if report_src.exists() { format!("{lec_id}_Study_Report.html") } else { String::new() },
            slides_out: if slides_src_opt.is_some() { format!("{lec_id}_Slides.html") } else { String::new() },
            qa_out: if qa_src.exists() { format!("{lec_id}_Exam_Questions.html") } else { String::new() },
        });
    }

    let nav_menu = CourseNavMenu {
        course_title: course_title.to_string(),
        course_code: course_code.trim().to_string(),
        primer: nav_primer,
        lectures: nav_lectures,
    };
    let first_lecture_href = nav_menu.lectures.iter().find_map(|lecture| {
        [&lecture.report_out, &lecture.slides_out, &lecture.qa_out]
            .into_iter()
            .find(|href| !href.is_empty())
    });

    // 3. Build Primer (if defined)
    let mut primer_info: Option<PrimerInfo> = None;
    if let Some(ref pcfg) = primer_cfg_owned {
        let p_file_name = {
            let s = json_str(pcfg, "file");
            if s.is_empty() { "00_Fundamentals_Primer.md" } else { s }
        };
        let p_file = output::source(course_dir, p_file_name, &[".md"])?;
        if p_file.exists() {
            let p_out_name = {
                let s = json_str(pcfg, "output");
                if s.is_empty() { "00_Fundamentals_Primer.html" } else { s }
            };
            let p_title = {
                let s = json_str(pcfg, "title");
                if s.is_empty() { "Fundamentals Primer" } else { s }
            };
            let p_short = {
                let s = json_str(pcfg, "short_title");
                if s.is_empty() {
                    format!("00 — {p_title}")
                } else {
                    s.to_string()
                }
            };
            let p_kicker = {
                let s = json_str(pcfg, "kicker");
                if s.is_empty() { "Module 00 · Ground-Zero Primer" } else { s }
            };
            let mut p_tabs = BTreeMap::new();
            if let Some(href) = first_lecture_href {
                p_tabs.insert("first_lecture".to_string(), href.clone());
            }
            let p_tags = normalize_tags(pcfg.get("tags"));
            let dest = output::destination(out_dir, p_out_name)?;
            let mut recs = render_report_page(
                &p_file,
                &dest,
                None,
                p_kicker,
                &p_short,
                course_meta,
                &p_tabs,
                Some(pcfg),
                bundle_root,
                audience,
                &mut anchor_cache,
                &course_slug,
                &nav_menu,
            )?;
            if !p_tags.is_empty() {
                let tags_val = JsonValue::Array(p_tags.iter().cloned().map(JsonValue::String).collect());
                for rec in &mut recs {
                    rec.insert("tags".to_string(), tags_val.clone());
                }
            }
            for rec in recs {
                search_records.push(JsonValue::Object(rec));
            }
            built_pages.push(p_out_name.to_string());
            primer_info = Some(PrimerInfo {
                title: p_title.to_string(),
                short_title: p_short,
                kicker: p_kicker.to_string(),
                summary: json_str(pcfg, "summary").to_string(),
                output: p_out_name.to_string(),
                tags: p_tags,
            });
        }
    }

    // 4. Build Lectures (Report, Slides, Q&A)
    let mut built_lectures: Vec<BuiltLecture> = Vec::with_capacity(lectures_cfg.len());

    for (lec, slides_src_opt) in lectures_cfg.iter().zip(slide_sources.into_iter()) {
        let lec_id = {
            let s = json_str(lec, "id");
            if s.is_empty() { "L1" } else { s }
        };
        let lec_title = {
            let s = json_str(lec, "title");
            if s.is_empty() { lec_id } else { s }
        };
        let lec_short = {
            let s = json_str(lec, "short_title");
            if s.is_empty() {
                format!("{lec_id} — {lec_title}")
            } else {
                s.to_string()
            }
        };
        let lec_tags = normalize_tags(lec.get("tags"));
        let tags_val_opt = if lec_tags.is_empty() {
            None
        } else {
            Some(JsonValue::Array(
                lec_tags.iter().cloned().map(JsonValue::String).collect(),
            ))
        };

        let report_name = {
            let s = json_str(lec, "report");
            if s.is_empty() {
                format!("{lec_id}_Study_Report.md")
            } else {
                s.to_string()
            }
        };
        let qa_name = {
            let s = json_str(lec, "qa");
            if s.is_empty() {
                format!("{lec_id}_Exam_Questions.md")
            } else {
                s.to_string()
            }
        };

        let report_src = output::source(course_dir, &report_name, &[".md"])?;
        let qa_src = output::source(course_dir, &qa_name, &[".md"])?;

        let report_out = if report_src.exists() {
            format!("{lec_id}_Study_Report.html")
        } else {
            String::new()
        };
        let slides_out = if slides_src_opt.is_some() {
            format!("{lec_id}_Slides.html")
        } else {
            String::new()
        };
        let qa_out = if qa_src.exists() {
            format!("{lec_id}_Exam_Questions.html")
        } else {
            String::new()
        };

        let mut available_tabs = BTreeMap::new();
        if !report_out.is_empty() {
            available_tabs.insert("report".to_string(), report_out.clone());
        }
        if !slides_out.is_empty() {
            available_tabs.insert("slides".to_string(), slides_out.clone());
        }
        if !qa_out.is_empty() {
            available_tabs.insert("qa".to_string(), qa_out.clone());
        }

        if !report_out.is_empty() {
            let kicker = {
                let s = json_str(lec, "kicker");
                if s.is_empty() {
                    format!("{lec_id} · Study Report")
                } else {
                    s.to_string()
                }
            };
            let dest = output::destination(out_dir, &report_out)?;
            let mut recs = render_report_page(
                &report_src,
                &dest,
                Some(lec_id),
                &kicker,
                &lec_short,
                course_meta,
                &available_tabs,
                Some(lec),
                bundle_root,
                audience,
                &mut anchor_cache,
                &course_slug,
                &nav_menu,
            )?;
            if let Some(ref tv) = tags_val_opt {
                for rec in &mut recs {
                    rec.insert("tags".to_string(), tv.clone());
                }
            }
            for rec in recs {
                search_records.push(JsonValue::Object(rec));
            }
            built_pages.push(report_out.clone());
        }

        if !qa_out.is_empty() {
            let qa_kicker = {
                let s = json_str(lec, "qa_kicker");
                if s.is_empty() {
                    format!("Oral Exam Drill · {lec_id}")
                } else {
                    s.to_string()
                }
            };
            let qa_short = {
                let s = json_str(lec, "qa_short_title");
                if s.is_empty() {
                    format!("{lec_id} — Oral Exam Q&A")
                } else {
                    s.to_string()
                }
            };
            let dest = output::destination(out_dir, &qa_out)?;
            let mut recs = render_qa_page(
                &qa_src,
                &dest,
                &course_slug,
                lec_id,
                &qa_kicker,
                &qa_short,
                course_meta,
                &available_tabs,
                &nav_menu,
            )?;
            if let Some(ref tv) = tags_val_opt {
                for rec in &mut recs {
                    rec.insert("tags".to_string(), tv.clone());
                }
            }
            for rec in recs {
                search_records.push(JsonValue::Object(rec));
            }
            built_pages.push(qa_out.clone());
        }

        if let Some(slides_src) = slides_src_opt {
            let dest = output::destination(out_dir, &slides_out)?;
            let is_md = slides_src
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false);
            if is_md {
                let md_text = fs::read_to_string(&slides_src)
                    .map_err(|e| format!("Failed to read {}: {}", slides_src.display(), e))?;
                let slide_menu_html = render_main_menu_drawer(&nav_menu, &slides_out);
                let (slide_html, slide_recs) = compile_slides_markdown_for_course(
                    &md_text,
                    lec_id,
                    lec_title,
                    course_title,
                    course_code,
                    Some(&course_slug),
                    &slide_menu_html,
                    Some(report_out.as_str()).filter(|href| !href.is_empty()),
                );
                fs::write(&dest, slide_html.as_bytes())
                    .map_err(|e| format!("Failed to write {}: {}", dest.display(), e))?;
                for rec in slide_recs {
                    let mut val = rec.to_json();
                    if let (Some(ref tv), Some(obj)) = (&tags_val_opt, val.as_object_mut()) {
                        obj.insert("tags".to_string(), tv.clone());
                    }
                    search_records.push(val);
                }
            } else {
                fs::copy(&slides_src, &dest).map_err(|e| {
                    format!(
                        "Failed to copy {} to {}: {}",
                        slides_src.display(),
                        dest.display(),
                        e
                    )
                })?;
                let raw_html = fs::read_to_string(&dest)
                    .map_err(|e| format!("Failed to read {}: {}", dest.display(), e))?;
                let indexed = extract_slide_html_slides(&raw_html);
                for (i0, (stitle, chunks)) in indexed.into_iter().enumerate() {
                    let idx = i0 + 1;
                    let plain = chunks.join(" ");
                    let snippet = truncate_chars(&plain, 180);
                    let mut map = BTreeMap::new();
                    map.insert("type".to_string(), JsonValue::String("slide".to_string()));
                    map.insert("lecture_id".to_string(), JsonValue::String(lec_id.to_string()));
                    map.insert("slide_index".to_string(), JsonValue::Number(idx as f64));
                    map.insert(
                        "title".to_string(),
                        JsonValue::String(format!("{lec_id} Slide {idx}: {stitle}")),
                    );
                    map.insert(
                        "url".to_string(),
                        JsonValue::String(format!("{slides_out}#{idx}")),
                    );
                    map.insert("snippet".to_string(), JsonValue::String(snippet));
                    map.insert("text".to_string(), JsonValue::String(plain));
                    if let Some(ref tv) = tags_val_opt {
                        map.insert("tags".to_string(), tv.clone());
                    }
                    search_records.push(JsonValue::Object(map));
                }
            }
            built_pages.push(slides_out.clone());
        }

        built_lectures.push(BuiltLecture {
            id: lec_id.to_string(),
            title: lec_title.to_string(),
            summary: json_str(lec, "summary").to_string(),
            thumbnail: json_str(lec, "thumbnail").to_string(),
            report_out,
            slides_out,
            qa_out,
            tags: lec_tags,
        });
    }

    // 5. Build Hub index.html
    let index_dest = output::destination(out_dir, "index.html")?;
    render_hub_page(
        &index_dest,
        course_meta,
        &course_slug,
        primer_info.as_ref(),
        &built_lectures,
        out_dir,
        bundle_root,
        audience,
        &mut anchor_cache,
        &nav_menu,
    )?;
    built_pages.insert(0, "index.html".to_string());

    // 6. Write client-side search index
    let search_dest = output::destination(out_dir, "assets/search-index.js")?;
    write_search_index(&search_records, &search_dest)
        .map_err(|e| format!("Failed to write {}: {}", search_dest.display(), e))?;

    Ok(PackResult {
        pages: built_pages,
        search_records: search_records.len(),
        figures: copied_figures,
        assets: copied_assets,
    })
}

/// Build a complete static HTML5 study pack from a course directory.
pub fn build_course(
    course_dir: &Path,
    out_dir: &Path,
    templates_dir: Option<&Path>,
    trust_html_slides: bool,
) -> Result<BuildSummary, String> {
    let repo_root = output::checked_path(&output::repo_root())?;
    let course_dir = output::checked_path(course_dir)?;
    let out_dir = output::checked_path(out_dir)?;
    let default_templates = repo_root.join("templates");
    let templates_dir = output::checked_path(templates_dir.unwrap_or(&default_templates))?;

    if course_dir.starts_with(&out_dir)
        || templates_dir.starts_with(&out_dir)
        || out_dir.starts_with(&templates_dir)
        || out_dir.starts_with(course_dir.join("figures"))
    {
        return Err("Output overlaps course or template sources".to_string());
    }

    let demo_dir = output::checked_path(&repo_root.join("examples").join("fluids-101")).ok();
    let audience = if demo_dir.as_deref() == Some(course_dir.as_path()) {
        output::PUBLIC
    } else {
        output::PRIVATE
    };

    if audience == output::PRIVATE {
        if let Ok(repo_dist) = output::checked_path(&repo_root.join("dist")) {
            if out_dir.starts_with(&repo_dist) {
                return Err("The repository dist directory is reserved for the public demo".to_string());
            }
        }
    }

    if audience == output::PUBLIC {
        output::check_demo(&repo_root, &templates_dir)?;
    }

    let bundle_root = if audience == output::PRIVATE {
        out_dir.parent().map(Path::to_path_buf)
    } else {
        None
    };

    let mut summary_opt: Option<PackResult> = None;
    output::atomic_stage_build(&out_dir, audience, &repo_root, |fresh| {
        let pack = build_pack(
            &course_dir,
            fresh,
            &templates_dir,
            trust_html_slides,
            bundle_root.as_deref(),
            audience,
        )?;
        let mut expected: Vec<String> = Vec::new();
        expected.extend(pack.pages.iter().cloned());
        expected.push("assets/search-index.js".to_string());
        for a in &pack.assets {
            expected.push(format!("assets/{a}"));
        }
        for f in &pack.figures {
            expected.push(format!("assets/img/{f}"));
        }
        output::seal(&repo_root, fresh, audience, &expected)?;
        summary_opt = Some(pack);
        Ok(())
    })?;

    let pack = summary_opt.ok_or_else(|| "Build staging produced no summary".to_string())?;
    Ok(BuildSummary {
        out_dir: out_dir.display().to_string(),
        audience: audience.to_string(),
        pages: pack.pages,
        search_records: pack.search_records,
        figures: pack.figures,
        assets: pack.assets,
    })
}

/// Scaffold a generic, build-ready starter STEM course workspace.
pub fn init_course(target_dir: &Path, title: &str) -> Result<(), String> {
    let mut primer_obj = BTreeMap::new();
    primer_obj.insert("title".to_string(), JsonValue::String("Fundamentals Primer".to_string()));
    primer_obj.insert(
        "short_title".to_string(),
        JsonValue::String("00 — Fundamentals Primer".to_string()),
    );
    primer_obj.insert(
        "kicker".to_string(),
        JsonValue::String("Module 00 · Ground-Zero Primer".to_string()),
    );
    primer_obj.insert(
        "summary".to_string(),
        JsonValue::String("Core physical quantities, dimensional analysis, and governing equations.".to_string()),
    );
    primer_obj.insert(
        "file".to_string(),
        JsonValue::String("00_Fundamentals_Primer.md".to_string()),
    );
    primer_obj.insert(
        "output".to_string(),
        JsonValue::String("00_Fundamentals_Primer.html".to_string()),
    );

    let mut lec1 = BTreeMap::new();
    lec1.insert("id".to_string(), JsonValue::String("L1".to_string()));
    lec1.insert(
        "title".to_string(),
        JsonValue::String("Conservation Laws & Dynamic Response".to_string()),
    );
    lec1.insert(
        "short_title".to_string(),
        JsonValue::String("L1 — Conservation Laws & Dynamic Response".to_string()),
    );
    lec1.insert(
        "kicker".to_string(),
        JsonValue::String("Lecture 1 · Study Report".to_string()),
    );
    lec1.insert(
        "summary".to_string(),
        JsonValue::String("Mass, momentum, and energy balances plus linear system frequency response.".to_string()),
    );
    lec1.insert(
        "thumbnail".to_string(),
        JsonValue::String("figures/sample_diagram.svg".to_string()),
    );
    lec1.insert("report".to_string(), JsonValue::String("L1_Study_Report.md".to_string()));
    lec1.insert("slides".to_string(), JsonValue::String("L1_Slides.md".to_string()));
    lec1.insert("qa".to_string(), JsonValue::String("L1_Exam_Questions.md".to_string()));

    let mut course_obj = BTreeMap::new();
    course_obj.insert("title".to_string(), JsonValue::String(title.to_string()));
    course_obj.insert("code".to_string(), JsonValue::String("STEM-101".to_string()));
    course_obj.insert(
        "subtitle".to_string(),
        JsonValue::String("Interactive Study Reports, Slide Decks, and Oral Exam Drills".to_string()),
    );
    course_obj.insert("exam_date".to_string(), JsonValue::String("2026-07-15".to_string()));
    course_obj.insert("primer".to_string(), JsonValue::Object(primer_obj));
    course_obj.insert(
        "lectures".to_string(),
        JsonValue::Array(vec![JsonValue::Object(lec1)]),
    );

    let mut course_json = json::to_string_pretty(&JsonValue::Object(course_obj));
    course_json.push('\n');

    let sample_svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 260" role="img" aria-label="Control volume schematic">
  <rect width="640" height="260" rx="12" fill="#f8fafc" stroke="#cbd5e1"/>
  <rect x="200" y="65" width="240" height="130" rx="10" fill="#e0f2fe" stroke="#0284c7" stroke-width="2.5" stroke-dasharray="6 4"/>
  <line x1="70" y1="130" x2="192" y2="130" stroke="#0f172a" stroke-width="3"/>
  <polygon points="198,130 184,122 184,138" fill="#0f172a"/>
  <line x1="440" y1="130" x2="562" y2="130" stroke="#0f172a" stroke-width="3"/>
  <polygon points="568,130 554,122 554,138" fill="#0f172a"/>
  <text x="320" y="125" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="600" fill="#0c4a6e">Control Volume</text>
  <text x="320" y="152" text-anchor="middle" font-family="monospace" font-size="14" fill="#0369a1">dm/dt = m_in - m_out</text>
  <text x="125" y="114" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#334155">Inlet</text>
  <text x="505" y="114" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#334155">Outlet</text>
</svg>
"##;

    let primer_md = format!(
        r#"# {title} — Fundamentals Primer

Module 00 · Core Notation & Governing Principles

---

## 1. Dimensional Consistency

Every physical equation must balance dimensionally across all terms. For kinetic energy per unit volume:

$$q = \frac{{1}}{{2}} \rho u^2$$

| Quantity | Symbol | SI Unit |
| --- | --- | --- |
| Density | $\rho$ | $\mathrm{{kg/m^3}}$ |
| Velocity | $u$ | $\mathrm{{m/s}}$ |
| Dynamic pressure | $q$ | $\mathrm{{Pa}}$ |

> **Intuition:** Always check units before substituting numbers—dimensional analysis catches sign and scaling errors immediately.

:::figure figures/sample_diagram.svg | Control-volume schematic showing inlet and outlet fluxes.

:::explain Quick Dimensional Check
Since $[\rho] = \mathrm{{kg/m^3}}$ and $[u^2] = \mathrm{{m^2/s^2}}$, the product has units $\mathrm{{kg/(m \cdot s^2)}} = \mathrm{{N/m^2}} = \mathrm{{Pa}}$.
:::
"#
    );

    let report_md = r#"# L1 — Conservation Laws & Dynamic Response

Lecture 1 · Core Theory & Worked Summary

---

## 1. Control-Volume Conservation

For a fixed control volume with steady inlet and outlet streams, mass conservation requires $\dot{m}_{\mathrm{in}} = \dot{m}_{\mathrm{out}}$.

$$\frac{\mathrm{d}m_{\mathrm{CV}}}{\mathrm{d}t} = \sum \dot{m}_{\mathrm{in}} - \sum \dot{m}_{\mathrm{out}}$$

:::figure figures/sample_diagram.svg | Steady control-volume balance across an inlet and outlet boundary.

> **Warning:** Never confuse static pressure $p$ with stagnation pressure $p_0 = p + \frac{1}{2}\rho u^2$ in low-speed flow.

## 2. Interactive Exploration

:::widget pressure-mach

:::explain Derivation Step
Integrating the one-dimensional Euler equation along a steady, incompressible streamline yields $p + \frac{1}{2}\rho u^2 = \mathrm{const}$.
:::
"#;

    let slides_md = r#":::kicker Lecture 1 · Overview
# Conservation Laws & Dynamic Response

:::fund Core Idea
Track mass, momentum, and energy across a well-defined **control volume** before writing algebraic equations.
:::

:::figure figures/sample_diagram.svg | Control-volume boundary with inlet and outlet fluxes.

---

:::kicker Governing Equation
# Control-Volume Mass Balance

:::grid-2
- Identify the control surface clearly.
- Count every inflow and outflow port.
- Check steady-state assumptions ($\mathrm{d}/\mathrm{d}t = 0$).
::col::
:::math
\frac{\mathrm{d}m_{\mathrm{CV}}}{\mathrm{d}t} = \sum \dot{m}_{\mathrm{in}} - \sum \dot{m}_{\mathrm{out}}
:::
:::

:::trap Common Mistake
Forgetting density variations when Mach number exceeds $\mathrm{Ma} \approx 0.3$.
:::

---

:::kicker Active Recall
# Quick Concept Check

:::quiz When can density be treated as constant in internal or external gas flows? | Typically when $\mathrm{Ma} < 0.3$, where compressibility changes density by less than about $5\%$.

:::explain Why Ma = 0.3?
From isentropic stagnation relations, $\rho_0 / \rho = (1 + \frac{\gamma - 1}{2}\mathrm{Ma}^2)^{1/(\gamma - 1)} \approx 1.046$ at $\mathrm{Ma} = 0.3$ for $\gamma = 1.4$.
:::
"#;

    let qa_md = r#"# L1 — Oral Exam Questions

3-Tier Oral Drill · Active Recall Practice

---

## Tier 1 — What Is This?

### Q1. Control Volume vs. Control Mass
- **Question:** What is the difference between a control volume and a control mass?
- **30-Second Spoken Answer:**
  > A control mass follows a fixed collection of matter as it moves and deforms, whereas a control volume defines a fixed region in space across whose boundaries mass and energy can flow.
- **Core Principle & Formula:** $\frac{\mathrm{d}m_{\mathrm{CV}}}{\mathrm{d}t} = \sum \dot{m}_{\mathrm{in}} - \sum \dot{m}_{\mathrm{out}}$
- **Trap to Avoid:** Mixing Lagrangian particle tracking with Eulerian control-volume flux terms in the same equation.

## Tier 2 — How Did We Achieve This?

### Q2. Choosing the Incompressible Limit
- **Question:** How do we justify treating a gas flow as incompressible?
- **30-Second Spoken Answer:**
  > We compute the Mach number $\mathrm{Ma} = u / a$ and verify that $\mathrm{Ma} < 0.3$, which keeps isentropic density variations below roughly $5\%$.
- **Core Principle & Formula:** $\mathrm{Ma} = u / \sqrt{\gamma R T}$
- **Trap to Avoid:** Using incompressible Bernoulli's equation at transonic or supersonic speeds.

## Tier 3 — Why Did We Write This?

### Q3. Why Dimensional Analysis Comes First
- **Question:** Why verify dimensional homogeneity before evaluating numerical results?
- **30-Second Spoken Answer:**
  > Checking SI base units immediately exposes missing factors such as density or area conversions before they silently corrupt downstream plots and conclusions.
- **Core Principle & Formula:** $[q] = [\rho][u^2] = \mathrm{kg/(m\cdot s^2)} = \mathrm{Pa}$
- **Trap to Avoid:** Substituting gauge pressure in bar directly into formulas expecting Pascals.
"#;
    let files = [
        ("figures/sample_diagram.svg", sample_svg),
        ("00_Fundamentals_Primer.md", primer_md.as_str()),
        ("L1_Study_Report.md", report_md),
        ("L1_Slides.md", slides_md),
        ("L1_Exam_Questions.md", qa_md),
        ("course.json", course_json.as_str()),
    ];
    let target_dir = output::checked_path(target_dir)?;
    for (name, _) in files {
        let path = output::checked_path(&target_dir.join(name))?;
        match fs::symlink_metadata(&path) {
            Ok(_) => return Err(format!("Refusing to overwrite {}", path.display())),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Failed to inspect {}: {error}", path.display())),
        }
    }

    let figures_dir = target_dir.join("figures");
    fs::create_dir_all(&figures_dir)
        .map_err(|e| format!("Failed to create {}: {e}", figures_dir.display()))?;
    for (name, contents) in files {
        let path = target_dir.join(name);
        fs::File::create_new(&path)
            .and_then(|mut file| file.write_all(contents.as_bytes()))
            .map_err(|e| format!("Failed to create {}: {e}", path.display()))?;
    }

    Ok(())
}
