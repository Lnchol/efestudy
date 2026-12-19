//! Slide-deck Markdown compiler for efestudy interactive HTML5 decks.
//!
//! Pure Rust `std` — zero external dependencies.

use std::collections::BTreeMap;

use crate::json::JsonValue;
use crate::markdown_engine::{
    html_escape, html_escape_no_quote, render_figure_directive, render_inline,
    render_source_directive, split_outside_math, strip_html_tags, strip_markdown_plain,
    MarkdownRenderer,
};
use crate::sha256::sha256_hex;

pub const ANNOTATION_HEAD_ASSETS: &str = "\
  <link rel=\"stylesheet\" href=\"assets/annotations.css\">\n\
  <script defer src=\"assets/annotations.js\"></script>";

pub const BRAND_LOGO_SVG: &str = "\
<svg class=\"brand-mark\" viewBox=\"0 0 28 28\" width=\"26\" height=\"26\" aria-hidden=\"true\" focusable=\"false\">\
<rect class=\"brand-tile\" x=\"1.5\" y=\"1.5\" width=\"25\" height=\"25\" rx=\"7\"></rect>\
<path class=\"brand-page\" d=\"M5.5 8.5C8.6 7.5 11.6 7.9 14 9.7C16.4 7.9 19.4 7.5 22.5 8.5V19.6C19.5 18.6 16.5 19.0 14 20.7C11.5 19.0 8.5 18.6 5.5 19.6Z\"></path>\
<line class=\"brand-spine\" x1=\"14\" y1=\"9.7\" x2=\"14\" y2=\"20.7\"></line>\
<path class=\"brand-curve\" d=\"M8.5 16.6C10.5 16.6 11.4 11.6 14 11.6C16.6 11.6 17.4 15.2 19.5 11.4\"></path>\
<circle class=\"brand-node\" cx=\"19.7\" cy=\"11.1\" r=\"2.1\"></circle>\
</svg>";

pub const BRAND_LOCKUP_HTML: &str = "\
<svg class=\"brand-mark\" viewBox=\"0 0 28 28\" width=\"26\" height=\"26\" aria-hidden=\"true\" focusable=\"false\">\
<rect class=\"brand-tile\" x=\"1.5\" y=\"1.5\" width=\"25\" height=\"25\" rx=\"7\"></rect>\
<path class=\"brand-page\" d=\"M5.5 8.5C8.6 7.5 11.6 7.9 14 9.7C16.4 7.9 19.4 7.5 22.5 8.5V19.6C19.5 18.6 16.5 19.0 14 20.7C11.5 19.0 8.5 18.6 5.5 19.6Z\"></path>\
<line class=\"brand-spine\" x1=\"14\" y1=\"9.7\" x2=\"14\" y2=\"20.7\"></line>\
<path class=\"brand-curve\" d=\"M8.5 16.6C10.5 16.6 11.4 11.6 14 11.6C16.6 11.6 17.4 15.2 19.5 11.4\"></path>\
<circle class=\"brand-node\" cx=\"19.7\" cy=\"11.1\" r=\"2.1\"></circle>\
</svg><span class=\"brand-wordmark\">efe<span class=\"brand-wordmark-study\">study</span></span>";

pub const MENU_TOGGLE_BTN_HTML: &str = "\
<button type=\"button\" id=\"main-menu-btn\" class=\"menu-toggle-btn\" aria-expanded=\"false\" aria-controls=\"main-menu-drawer\" aria-label=\"Open main menu\">\
<svg class=\"menu-toggle-icon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" focusable=\"false\">\
<path d=\"M2.5 4h11M2.5 8h11M2.5 12h7.5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\"></path>\
</svg><span>Menu</span></button>";

pub fn slugify_id(value: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in value.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn content_hash(text: &str) -> String {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let digest = sha256_hex(normalized.as_bytes());
    digest.chars().take(16).collect()
}

pub const STUDY_HEAD_ASSETS: &str = "\
  <link rel=\"stylesheet\" href=\"assets/fonts/fonts.css\">\n\
  <link rel=\"stylesheet\" href=\"assets/theme.css\">\n\
  <link rel=\"stylesheet\" href=\"assets/focus-timer.css\">\n\
  <script defer src=\"assets/search.js\"></script>\n\
  <script defer src=\"assets/focus-timer.js\"></script>";

pub const MATH_HEAD_ASSETS: &str = "\
  <link rel=\"stylesheet\" href=\"assets/katex/katex.min.css\">\n\
  <script defer src=\"assets/katex/katex.min.js\"></script>\n\
  <script defer src=\"assets/katex/contrib/auto-render.min.js\"></script>";

pub fn math_head_assets(content: &str) -> &'static str {
    if content.contains('$') || content.contains(r"\[") || content.contains(r"\(") {
        MATH_HEAD_ASSETS
    } else {
        ""
    }
}

pub const DECK_HEAD_ASSETS: &str = "\
  <link rel=\"stylesheet\" href=\"assets/deck.css\">\n\
  <script defer src=\"assets/deck.js\"></script>";

pub const SEARCH_MODAL_HTML: &str = "\
  <div id=\"search-modal\" class=\"search-modal\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Search course\" hidden>\n\
    <div class=\"search-dialog\">\n\
      <div class=\"search-header\">\n\
        <input type=\"search\" id=\"search-input\" placeholder=\"Search reports, slides, and exam Q&amp;A…\" autocomplete=\"off\" aria-label=\"Search course\">\n\
        <button type=\"button\" id=\"search-close-btn\" aria-label=\"Close search\">&times;</button>\n\
      </div>\n\
      <div id=\"search-results\" class=\"search-results\" role=\"listbox\"></div>\n\
    </div>\n\
  </div>";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlideSearchRecord {
    pub record_type: String,
    pub lecture_id: String,
    pub slide_index: usize,
    pub title: String,
    pub url: String,
    pub snippet: String,
    pub text: String,
}

impl SlideSearchRecord {
    pub fn to_json(&self) -> JsonValue {
        let mut map = BTreeMap::new();
        map.insert("type".to_string(), JsonValue::String(self.record_type.clone()));
        map.insert(
            "lecture_id".to_string(),
            JsonValue::String(self.lecture_id.clone()),
        );
        map.insert(
            "slide_index".to_string(),
            JsonValue::Number(self.slide_index as f64),
        );
        map.insert("title".to_string(), JsonValue::String(self.title.clone()));
        map.insert("url".to_string(), JsonValue::String(self.url.clone()));
        map.insert("snippet".to_string(), JsonValue::String(self.snippet.clone()));
        map.insert("text".to_string(), JsonValue::String(self.text.clone()));
        JsonValue::Object(map)
    }
}

/// Split slide Markdown on standalone `---` lines outside fenced code & SVG blocks.
pub fn split_slides(md_text: &str) -> Vec<Vec<String>> {
    let mut slides: Vec<Vec<String>> = Vec::new();
    let mut current: Vec<String> = Vec::new();
    let mut in_code = false;
    let mut in_svg = false;

    for line in md_text.lines() {
        let st = line.trim();
        if st.starts_with("```") {
            in_code = !in_code;
            current.push(line.to_string());
            continue;
        }
        if !in_code {
            if st.contains("<svg") && !st.contains("</svg>") {
                in_svg = true;
            }
            if in_svg {
                current.push(line.to_string());
                if st.contains("</svg>") {
                    in_svg = false;
                }
                continue;
            }
            if st == "---" {
                if current.iter().any(|l| !l.trim().is_empty()) {
                    slides.push(current);
                }
                current = Vec::new();
                continue;
            }
        }
        current.push(line.to_string());
    }

    if current.iter().any(|l| !l.trim().is_empty()) {
        slides.push(current);
    }
    slides
}

fn is_single_line_slide_directive(st: &str) -> bool {
    let lower = st.to_ascii_lowercase();
    for prefix in [":::figure", ":::widget", ":::kicker", ":::quiz", ":::source"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if prefix == ":::figure" && (rest.starts_with("[source]") || rest.starts_with("[illustrative]")) {
                return true;
            }
            if rest.is_empty() || rest.chars().next().is_some_and(|c| c.is_whitespace()) {
                return true;
            }
        }
    }
    false
}

fn collect_directive_block(lines: &[String], start: usize) -> (Vec<String>, usize) {
    let mut inner = Vec::new();
    let mut depth = 1usize;
    let mut i = start;
    let n = lines.len();
    while i < n {
        let st = lines[i].trim();
        if st == ":::" {
            depth -= 1;
            if depth == 0 {
                return (inner, i + 1);
            }
            inner.push(lines[i].clone());
        } else if st.starts_with(":::") && !is_single_line_slide_directive(st) {
            depth += 1;
            inner.push(lines[i].clone());
        } else {
            inner.push(lines[i].clone());
        }
        i += 1;
    }
    (inner, i)
}

fn strip_directive<'a>(st: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = st.strip_prefix(prefix)?;
    if rest.starts_with(char::is_whitespace) {
        let arg = rest.trim();
        if !arg.is_empty() {
            return Some(arg);
        }
    }
    None
}

fn strip_optional_directive<'a>(st: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = st.strip_prefix(prefix)?;
    if rest.is_empty() || rest.starts_with(char::is_whitespace) {
        Some(rest.trim())
    } else {
        None
    }
}

fn parse_slide_figure(st: &str) -> Option<(Option<&'static str>, &str)> {
    let lower = st.to_ascii_lowercase();
    if !lower.starts_with(":::figure") {
        return None;
    }
    let rest = &st[9..];
    if lower[9..].starts_with("[source]") {
        let after = &rest[8..];
        if after.starts_with(char::is_whitespace) && !after.trim().is_empty() {
            return Some((Some("source"), after.trim()));
        }
        return None;
    }
    if lower[9..].starts_with("[illustrative]") {
        let after = &rest[14..];
        if after.starts_with(char::is_whitespace) && !after.trim().is_empty() {
            return Some((Some("illustrative"), after.trim()));
        }
        return None;
    }
    if rest.starts_with(char::is_whitespace) && !rest.trim().is_empty() {
        return Some((None, rest.trim()));
    }
    None
}

fn render_slide_blocks(lines: &[String], is_top_level: bool) -> (String, String) {
    let mut out: Vec<String> = Vec::new();
    let mut slide_title = String::new();
    let mut md_buffer: Vec<String> = Vec::new();

    let flush_md = |buf: &mut Vec<String>, out: &mut Vec<String>| {
        if buf.is_empty() {
            return;
        }
        let chunk = buf.join("\n");
        buf.clear();
        if !chunk.trim().is_empty() {
            let mut renderer = MarkdownRenderer::new(false, "report-quiz", "");
            out.push(renderer.render(&chunk));
        }
    };

    let mut i = 0;
    let n = lines.len();
    while i < n {
        let line = &lines[i];
        let st = line.trim();

        // First `# Heading` in a slide sets data-title and renders <h2>
        if is_top_level && slide_title.is_empty() {
            if let Some(after_hash) = st.strip_prefix('#') {
                if after_hash.starts_with(char::is_whitespace) && !after_hash.trim().is_empty() {
                    flush_md(&mut md_buffer, &mut out);
                    let raw_heading = after_hash.trim();
                    slide_title = strip_markdown_plain(raw_heading);
                    out.push(format!("<h2>{}</h2>", render_inline(raw_heading)));
                    i += 1;
                    continue;
                }
            }
        }

        // :::kicker <text>
        if let Some(arg) = strip_directive(st, ":::kicker") {
            flush_md(&mut md_buffer, &mut out);
            out.push(format!("<span class=\"kicker\">{}</span>", render_inline(arg)));
            i += 1;
            continue;
        }

        // :::figure figures/x.svg | Caption
        if let Some((kind_opt, arg)) = parse_slide_figure(st) {
            flush_md(&mut md_buffer, &mut out);
            if let Ok(fig_html) = render_figure_directive(arg, "slide-fig", kind_opt, "") {
                out.push(fig_html);
            }
            i += 1;
            continue;
        }

        // :::source <label> | <href> [| <note>]
        if let Some(arg) = strip_directive(st, ":::source") {
            flush_md(&mut md_buffer, &mut out);
            out.push(render_source_directive(arg, ""));
            i += 1;
            continue;
        }

        // :::widget <name>
        if let Some(arg) = strip_directive(st, ":::widget") {
            if !arg.contains(char::is_whitespace) {
                flush_md(&mut md_buffer, &mut out);
                out.push(format!(
                    "<div class=\"sim-panel\" data-widget=\"{}\"></div>",
                    html_escape(arg)
                ));
                i += 1;
                continue;
            }
        }

        // :::quiz Question | Answer
        if let Some(arg) = strip_directive(st, ":::quiz") {
            flush_md(&mut md_buffer, &mut out);
            let parts = split_outside_math(arg, Some(1));
            let q_text = parts.first().map(|s| s.as_str()).unwrap_or("");
            let a_text = parts.get(1).map(|s| s.as_str()).unwrap_or("");
            out.push(format!(
                "<div class=\"quiz-card\">\
                <div class=\"quiz-q\">{}</div>\
                <button type=\"button\" class=\"reveal-btn\" aria-expanded=\"false\">Show Model Answer</button>\
                <div class=\"quiz-answer\">{}</div>\
                </div>",
                render_inline(q_text),
                render_inline(a_text)
            ));
            i += 1;
            continue;
        }

        // :::fund ... :::, :::trap ... :::, :::note ... :::
        let box_opt = strip_optional_directive(st, ":::fund")
            .map(|t| ("fund", t))
            .or_else(|| strip_optional_directive(st, ":::trap").map(|t| ("trap", t)))
            .or_else(|| strip_optional_directive(st, ":::note").map(|t| ("note", t)));
        if let Some((kind, box_title)) = box_opt {
            flush_md(&mut md_buffer, &mut out);
            let (inner_lines, next_i) = collect_directive_block(lines, i + 1);
            i = next_i;
            let (inner_html, _) = render_slide_blocks(&inner_lines, false);
            let title_html = if !box_title.is_empty() {
                format!("<span class=\"box-title\">{}</span>\n", render_inline(box_title))
            } else {
                String::new()
            };
            out.push(format!("<div class=\"box-{kind}\">\n{title_html}{inner_html}\n</div>"));
            continue;
        }

        // :::math ... :::
        if st == ":::math" || st.starts_with(":::math ") {
            flush_md(&mut md_buffer, &mut out);
            let inline_tail = st[7..].trim();
            let mut tex = if !inline_tail.is_empty() {
                i += 1;
                inline_tail.to_string()
            } else {
                let (inner_lines, next_i) = collect_directive_block(lines, i + 1);
                i = next_i;
                inner_lines.join("\n").trim().to_string()
            };
            if tex.starts_with("$$") && tex.ends_with("$$") && tex.len() >= 4 {
                tex = tex[2..tex.len() - 2].trim().to_string();
            }
            out.push(format!(
                "<div class=\"eq-block\">$${}$$</div>",
                html_escape_no_quote(&tex)
            ));
            continue;
        }

        // :::explain Summary ... :::
        if let Some(summary_raw) = strip_optional_directive(st, ":::explain") {
            flush_md(&mut md_buffer, &mut out);
            let summary = if summary_raw.is_empty() {
                "Details"
            } else {
                summary_raw
            };
            let (inner_lines, next_i) = collect_directive_block(lines, i + 1);
            i = next_i;
            let (inner_html, _) = render_slide_blocks(&inner_lines, false);
            out.push(format!(
                "<details class=\"explain\"><summary>{}</summary><div class=\"explain-body\">\n{}\n</div></details>",
                render_inline(summary),
                inner_html
            ));
            continue;
        }

        // :::grid-2 ... ::col:: ... :::
        if st == ":::grid-2" {
            flush_md(&mut md_buffer, &mut out);
            let (inner_lines, next_i) = collect_directive_block(lines, i + 1);
            i = next_i;
            let mut cols: Vec<Vec<String>> = vec![Vec::new()];
            for il in inner_lines {
                if il.trim() == "::col::" {
                    cols.push(Vec::new());
                } else {
                    cols.last_mut().unwrap().push(il);
                }
            }
            let mut col_htmls = Vec::with_capacity(cols.len());
            for col in &cols {
                let (c_html, _) = render_slide_blocks(col, false);
                col_htmls.push(format!("<div class=\"grid-col\">\n{c_html}\n</div>"));
            }
            out.push(format!("<div class=\"grid-2\">\n{}\n</div>", col_htmls.join("\n")));
            continue;
        }

        md_buffer.push(line.clone());
        i += 1;
    }

    flush_md(&mut md_buffer, &mut out);
    (out.join("\n"), slide_title)
}

fn strip_quiz_answers(body_html: &str) -> String {
    let marker = "<div class=\"quiz-answer\">";
    let mut out = String::with_capacity(body_html.len());
    let mut rest = body_html;
    while let Some(pos) = rest.find(marker) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + marker.len()..];
        if let Some(end) = after.find("</div>") {
            rest = &after[end + 6..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

fn truncate_snippet(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{collected}…")
    } else {
        collected
    }
}

/// Compile slide Markdown into a complete HTML5 slide deck and search records.
pub fn compile_slides_markdown(
    md_text: &str,
    lecture_id: &str,
    lecture_title: &str,
    course_title: &str,
    course_code: &str,
) -> (String, Vec<SlideSearchRecord>) {
    compile_slides_markdown_with_menu(
        md_text,
        lecture_id,
        lecture_title,
        course_title,
        course_code,
        "",
    )
}

/// Compile slide Markdown with an injected course main-menu drawer.
pub fn compile_slides_markdown_with_menu(
    md_text: &str,
    lecture_id: &str,
    lecture_title: &str,
    course_title: &str,
    course_code: &str,
    menu_html: &str,
) -> (String, Vec<SlideSearchRecord>) {
    let lec_id = if lecture_id.is_empty() { "L1" } else { lecture_id };
    let report = format!("{lec_id}_Study_Report.html");
    compile_slides_markdown_for_course(
        md_text,
        lecture_id,
        lecture_title,
        course_title,
        course_code,
        None,
        menu_html,
        Some(&report),
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn compile_slides_markdown_for_course(
    md_text: &str,
    lecture_id: &str,
    lecture_title: &str,
    course_title: &str,
    course_code: &str,
    course_id: Option<&str>,
    menu_html: &str,
    report_href: Option<&str>,
) -> (String, Vec<SlideSearchRecord>) {
    let lec_id = if lecture_id.is_empty() { "L1" } else { lecture_id };
    let lec_title = if lecture_title.is_empty() {
        lec_id
    } else {
        lecture_title
    };
    let mut page_title = format!("{lec_title} — Slides");
    let code_trim = course_code.trim();
    if !code_trim.is_empty() {
        page_title = format!("{page_title} · {code_trim}");
    } else if !course_title.is_empty() {
        page_title = format!("{page_title} · {course_title}");
    }

    let mut raw_slides = split_slides(md_text);
    if raw_slides.is_empty() {
        raw_slides = vec![vec![format!("# {lec_title}")]];
    }

    let total = raw_slides.len();
    let mut section_chunks: Vec<String> = Vec::with_capacity(total);
    let mut slide_records: Vec<SlideSearchRecord> = Vec::with_capacity(total);

    for (idx_zero, slide_lines) in raw_slides.iter().enumerate() {
        let idx = idx_zero + 1;
        let (body_html, mut slide_title) = render_slide_blocks(slide_lines, true);
        if slide_title.is_empty() {
            for sl in slide_lines {
                let st = sl.trim();
                if let Some(after) = st.strip_prefix("##") {
                    if after.starts_with(char::is_whitespace) && !after.trim().is_empty() {
                        slide_title = strip_markdown_plain(after.trim());
                        break;
                    }
                }
            }
        }
        if slide_title.is_empty() {
            slide_title = format!("Slide {idx}");
        }

        let active_cls = if idx == 1 { " active" } else { "" };
        section_chunks.push(format!(
            "    <section class=\"slide{active_cls}\" data-title=\"{}\">\n{body_html}\n    </section>",
            html_escape(&slide_title)
        ));

        let search_html = strip_quiz_answers(&body_html);
        let plain_body = strip_markdown_plain(&strip_html_tags(&search_html));
        let snippet = truncate_snippet(&plain_body, 180);
        slide_records.push(SlideSearchRecord {
            record_type: "slide".to_string(),
            lecture_id: lec_id.to_string(),
            slide_index: idx,
            title: format!("{lec_id} Slide {idx}: {slide_title}"),
            url: format!("{lec_id}_Slides.html#{idx}"),
            snippet,
            text: plain_body,
        });
    }

    let report_link = report_href.map(|href| {
        format!("\n      <a href=\"{}\" class=\"back-link\">Report</a>", html_escape(href))
    }).unwrap_or_default();
    let slides_html = section_chunks.join("\n");
    let math_check_src = format!("{lec_title}{slides_html}");
    let math_head = math_head_assets(&math_check_src);
    let course_seed = if !course_title.is_empty() {
        course_title
    } else if !code_trim.is_empty() {
        code_trim
    } else {
        "course"
    };
    let resolved_course = slugify_id(course_seed, "course");
    let course_id = course_id.unwrap_or(&resolved_course);
    let lesson_id = format!("{resolved_course}:{lec_id}:slides");
    let slide_digest = content_hash(md_text);

    let full_html = format!(
        "<!DOCTYPE html>\n\
<html lang=\"en\">\n\
<head>\n\
  <meta charset=\"UTF-8\">\n\
  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n\
  <title>{}</title>\n\
{STUDY_HEAD_ASSETS}\n\
{math_head}\n\
{DECK_HEAD_ASSETS}\n\
{ANNOTATION_HEAD_ASSETS}\n\
</head>\n\
<body class=\"deck-page\">\n\
  <header class=\"topbar\">\n\
    <div class=\"topbar-left\">\n\
      {MENU_TOGGLE_BTN_HTML}\n\
      <a href=\"index.html\" class=\"brand-link\" aria-label=\"efestudy course hub\">{BRAND_LOGO_SVG}</a>\n\
      <a href=\"index.html\" class=\"back-link\">&larr; efestudy</a>{report_link}\n\
      <span class=\"deck-title\">{}</span>\n\
    </div>\n\
    <div class=\"topbar-right\">\n\
      <button type=\"button\" id=\"search-open-btn\" aria-label=\"Search course\">Search</button>\n\
      <button type=\"button\" id=\"theme-toggle\" aria-pressed=\"false\">Dark Mode</button>\n\
      <span id=\"slide-counter\" aria-live=\"polite\">1 / {total}</span>\n\
      <button type=\"button\" id=\"grid-btn\" aria-expanded=\"false\" aria-controls=\"slide-grid-overlay\">Grid</button>\n\
      <button type=\"button\" id=\"toc-btn\" aria-expanded=\"false\" aria-controls=\"toc-drawer\">Contents</button>\n\
    </div>\n\
    <div class=\"progress-track\"><div id=\"progress-fill\"></div></div>\n\
  </header>\n\
{menu_html}\n\
  <aside id=\"toc-drawer\" class=\"toc-drawer\" aria-label=\"Slide contents\" hidden></aside>\n\
{SEARCH_MODAL_HTML}\n\
\n\
  <main class=\"deck\" data-page-kind=\"slides\" data-course-id=\"{course_id}\" data-lesson-id=\"{}\" data-content-hash=\"{slide_digest}\">\n\
{slides_html}\n\
  </main>\n\
\n\
  <footer class=\"controls\">\n\
    <button type=\"button\" id=\"prev-btn\">&larr; Previous</button>\n\
    <span class=\"key-hint\">&larr; / &rarr; &middot; M menu &middot; T contents &middot; G grid &middot; Ctrl+K search</span>\n\
    <button type=\"button\" id=\"next-btn\">Next &rarr;</button>\n\
  </footer>\n\
</body>\n\
</html>\n",
        html_escape(&page_title),
        html_escape(lec_title),
        html_escape(&lesson_id),
    );

    (full_html, slide_records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compile_slides_and_hide_quiz_answers() {
        let md = "\
# Slide One
:::kicker Intro
:::quiz What is $Re$? | Secret answer
---
# Slide Two
:::grid-2
Left column
::col::
Right column
:::
";
        let (html, records) = compile_slides_markdown(md, "L1", "Flow", "Fluids 101", "FL101");
        assert_eq!(records.len(), 2);
        assert!(html.contains("<section class=\"slide active\" data-title=\"Slide One\">"));
        assert!(html.contains("<section class=\"slide\" data-title=\"Slide Two\">"));
        assert!(html.contains("grid-2"));
        assert!(html.contains("katex.min.js"));
        assert!(!html.contains("<script>\n"));
        assert!(!records[0].text.contains("Secret answer"));
        assert!(records[0].text.contains("What is"));
    }

    #[test]
    fn test_compile_slides_with_menu_emits_logo_and_menu_drawer() {
        let menu = "<aside id=\"main-menu-drawer\" hidden><a href=\"index.html\">Hub</a></aside>";
        let (html, _) = compile_slides_markdown_with_menu(
            "# Slide One\nHello",
            "L1",
            "Flow",
            "Fluids 101",
            "FL101",
            menu,
        );
        assert!(html.contains("class=\"brand-mark\""));
        assert!(html.contains("id=\"main-menu-btn\""));
        assert!(html.contains("id=\"main-menu-drawer\""));
        assert_eq!(html.matches("<svg").count(), html.matches("</svg>").count());
        assert!(!html.to_ascii_lowercase().contains("style=\""));
        assert!(!html.to_ascii_lowercase().contains("<script>"));
    }
}
