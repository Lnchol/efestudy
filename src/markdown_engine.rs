//! Math-safe Markdown rendering engine with custom STEM directives.
//!
//! Pure Rust `std` — zero external dependencies.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use crate::urls::parse_link;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TocItem {
    pub level: usize,
    pub id: String,
    pub text: String,
}

/// Escape HTML special characters including quotes (`&`, `<`, `>`, `"`, `'`).
pub fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#x27;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Escape HTML text entities without escaping quotes (`&`, `<`, `>`).
pub fn html_escape_no_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Unescape common HTML entities in URLs before URL validation.
fn html_unescape(s: &str) -> String {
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

/// Strip HTML tags from a string, replacing them with spaces or empty string cleanly.
pub fn strip_html_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        if ch == '<' {
            in_tag = true;
            out.push(' ');
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag {
            out.push(ch);
        }
    }
    collapse_whitespace(&out)
}

fn collapse_whitespace(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_ws = true;
    for ch in s.chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

/// Convert Markdown/LaTeX-flavored text into clean plain text for TOC/search.
pub fn strip_markdown_plain(text: &str) -> String {
    // 1. [label](url) -> label
    let mut s = strip_md_links(text);
    // 2. $$...$$ or $...$ -> inner
    s = strip_math_delims(&s);
    // 3. `code` -> code
    s = strip_paired_delim(&s, '`');
    // 4. ***...***, **...**, *...* -> inner
    s = strip_emphasis_plain(&s);
    // 5. \mathrm{...}, \text{...}, \operatorname{...}, \mathbf{...}, \mathcal{...} -> inner
    s = strip_latex_text_commands(&s);
    // 6. \cmd -> ""
    s = strip_latex_commands(&s);
    // 7. { and } -> ""
    s = s.replace(['{', '}'], "");
    collapse_whitespace(&s)
}

fn strip_md_links(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();
    let mut i = 0;
    while i < n {
        if chars[i] == '[' {
            if let Some(close_br) = find_char(&chars, i + 1, ']') {
                if close_br + 1 < n && chars[close_br + 1] == '(' {
                    if let Some(close_par) = find_char(&chars, close_br + 2, ')') {
                        for &c in &chars[i + 1..close_br] {
                            out.push(c);
                        }
                        i = close_par + 1;
                        continue;
                    }
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn find_char(chars: &[char], start: usize, target: char) -> Option<usize> {
    let mut i = start;
    while i < chars.len() {
        if chars[i] == target {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn strip_math_delims(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n {
        if bytes[i] == b'$' {
            let is_double = i + 1 < n && bytes[i + 1] == b'$';
            let start = i + if is_double { 2 } else { 1 };
            let mut j = start;
            let mut found = None;
            while j < n {
                if bytes[j] == b'$' {
                    if is_double && j + 1 < n && bytes[j + 1] == b'$' {
                        found = Some((j, j + 2));
                        break;
                    } else if !is_double {
                        found = Some((j, j + 1));
                        break;
                    }
                }
                j += 1;
            }
            if let Some((end_inner, next_i)) = found {
                if end_inner > start {
                    out.push_str(&text[start..end_inner]);
                    i = next_i;
                    continue;
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn strip_paired_delim(text: &str, delim: char) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();
    let mut i = 0;
    while i < n {
        if chars[i] == delim {
            if let Some(end) = find_char(&chars, i + 1, delim) {
                if end > i + 1 {
                    for &c in &chars[i + 1..end] {
                        out.push(c);
                    }
                    i = end + 1;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn strip_emphasis_plain(text: &str) -> String {
    let mut s = text.to_string();
    for count in [3, 2, 1] {
        let marker: String = "*".repeat(count);
        let mut out = String::with_capacity(s.len());
        let mut rest = s.as_str();
        while let Some(pos) = rest.find(&marker) {
            out.push_str(&rest[..pos]);
            let after_open = &rest[pos + count..];
            if let Some(end_pos) = after_open.find(&marker) {
                if end_pos > 0 {
                    out.push_str(&after_open[..end_pos]);
                    rest = &after_open[end_pos + count..];
                    continue;
                }
            }
            out.push_str(&marker);
            rest = after_open;
        }
        out.push_str(rest);
        s = out;
    }
    s
}

fn strip_latex_text_commands(text: &str) -> String {
    let cmds = ["\\mathrm{", "\\text{", "\\operatorname{", "\\mathbf{", "\\mathcal{"];
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    let n = text.len();
    while i < n {
        let rest = &text[i..];
        let mut matched = false;
        for cmd in cmds {
            if rest.starts_with(cmd) {
                let after = &rest[cmd.len()..];
                if let Some(close) = after.find('}') {
                    if close > 0 {
                        out.push_str(&after[..close]);
                        i += cmd.len() + close + 1;
                        matched = true;
                        break;
                    }
                }
            }
        }
        if !matched {
            let ch = rest.chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn strip_latex_commands(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();
    let mut i = 0;
    while i < n {
        if chars[i] == '\\' && i + 1 < n && chars[i + 1].is_ascii_alphabetic() {
            i += 1;
            while i < n && chars[i].is_ascii_alphabetic() {
                i += 1;
            }
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Generate a deterministic URL anchor slug from a heading.
pub fn slugify(s: &str) -> String {
    let clean = strip_markdown_plain(s).to_lowercase();
    let mut out = String::with_capacity(clean.len());
    let mut prev_dash = true;
    for ch in clean.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "section".to_string()
    } else {
        out
    }
}

pub fn make_slug(text: &str, used: &mut BTreeMap<String, usize>) -> String {
    let clean = slugify(text);
    let count = used.get(&clean).copied().unwrap_or(0);
    used.insert(clean.clone(), count + 1);
    if count == 0 {
        clean
    } else {
        format!("{}-{}", clean, count + 1)
    }
}

/// Render inline Markdown while protecting `$...$`, `$$...$$`, and `` `...` `` spans.
pub fn render_inline(text: &str) -> String {
    render_inline_with_prefix(text, "")
}

pub fn render_inline_with_prefix(text: &str, fig_prefix: &str) -> String {
    let mut work = text.replace('\0', "\u{FFFD}");
    let mut placeholders: Vec<String> = Vec::new();

    let mut stash = |html_snip: String| -> String {
        let idx = placeholders.len();
        placeholders.push(html_snip);
        format!("\x00PH{idx}\x00")
    };

    // 1. Stash inline code `...`
    work = replace_inline_code(&work, &mut stash);

    // 2. Stash display math $$...$$ if present inline
    work = replace_inline_display_math(&work, &mut stash);

    // 3. Stash inline math $...$
    work = replace_inline_math(&work, &mut stash);

    // 4. Escape remaining HTML entities (quote=false)
    work = html_escape_no_quote(&work);

    // 5a. Inline images ![alt](src)
    work = replace_inline_images(&work, fig_prefix, &mut stash);

    // 5b. Markdown links [label](url)
    work = replace_inline_links(&work, &mut stash);

    // 6. Bold + italic ***...***
    work = replace_emphasis(&work, "***", "<strong><em>", "</em></strong>", false);
    // 7. Bold **...**
    work = replace_emphasis(&work, "**", "<strong>", "</strong>", false);
    // 8. Italic *...*
    work = replace_single_italic(&work);

    // 9. Explicit trailing two-space line break
    work = work.replace("  \n", "<br>\n");

    // 10. Restore stashed placeholders (up to 4 passes for nested spans)
    for _ in 0..4 {
        if !work.contains("\x00PH") {
            break;
        }
        work = restore_placeholders(&work, &placeholders);
    }

    work
}

fn replace_inline_code<F: FnMut(String) -> String>(text: &str, stash: &mut F) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find('`') {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        if let Some(end) = after.find('`') {
            if end > 0 {
                let inner = &after[..end];
                out.push_str(&stash(format!("<code>{}</code>", html_escape(inner))));
                rest = &after[end + 1..];
                continue;
            }
        }
        out.push('`');
        rest = after;
    }
    out.push_str(rest);
    out
}

fn is_escaped_at(s: &str, byte_idx: usize) -> bool {
    byte_idx > 0 && s.as_bytes()[byte_idx - 1] == b'\\'
}

fn replace_inline_display_math<F: FnMut(String) -> String>(text: &str, stash: &mut F) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n {
        if bytes[i] == b'$' && i + 1 < n && bytes[i + 1] == b'$' && !is_escaped_at(text, i) {
            let start = i + 2;
            let mut j = start;
            let mut found = None;
            while j + 1 < n {
                if bytes[j] == b'$' && bytes[j + 1] == b'$' && !is_escaped_at(text, j) {
                    if j > start {
                        found = Some(j);
                    }
                    break;
                }
                if bytes[j] == b'\n' {
                    break;
                }
                j += 1;
            }
            if let Some(end) = found {
                let inner = &text[start..end];
                out.push_str(&stash(format!("$${}$$", html_escape_no_quote(inner))));
                i = end + 2;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_inline_math<F: FnMut(String) -> String>(text: &str, stash: &mut F) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n {
        if bytes[i] == b'$' && !is_escaped_at(text, i) {
            let after = &text[i + 1..];
            if let Some(first_ch) = after.chars().next() {
                if !first_ch.is_whitespace() && first_ch != '$' {
                    let mut j = i + 1;
                    let mut found = None;
                    while j < n {
                        if bytes[j] == b'\n' {
                            break;
                        }
                        if bytes[j] == b'$' && !is_escaped_at(text, j) {
                            let prev_ch = text[..j].chars().next_back().unwrap();
                            if !prev_ch.is_whitespace() && j > i + 1 {
                                found = Some(j);
                                break;
                            } else {
                                break;
                            }
                        }
                        j += 1;
                    }
                    if let Some(end) = found {
                        let inner = &text[i + 1..end];
                        out.push_str(&stash(format!("${}$", html_escape_no_quote(inner))));
                        i = end + 1;
                        continue;
                    }
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_inline_images<F: FnMut(String) -> String>(
    text: &str,
    fig_prefix: &str,
    stash: &mut F,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    let bytes = text.as_bytes();
    let n = bytes.len();
    while i < n {
        if bytes[i] == b'!' && i + 1 < n && bytes[i + 1] == b'[' {
            if let Some(close_br) = text[i + 2..].find(']') {
                let br_end = i + 2 + close_br;
                if br_end + 1 < n && bytes[br_end + 1] == b'(' {
                    if let Some(close_par) = text[br_end + 2..].find(')') {
                        let par_end = br_end + 2 + close_par;
                        let alt = &text[i + 2..br_end];
                        let raw_url = html_unescape(&text[br_end + 2..par_end]);
                        if let Ok(mapped) = map_figure_src_with_prefix(&raw_url, fig_prefix) {
                            let img = format!(
                                "<img src=\"{}\" alt=\"{}\" loading=\"lazy\" decoding=\"async\">",
                                html_escape(&mapped),
                                html_escape(alt)
                            );
                            out.push_str(&stash(img));
                            i = par_end + 1;
                            continue;
                        }
                    }
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_inline_links<F: FnMut(String) -> String>(text: &str, stash: &mut F) -> String {
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    let bytes = text.as_bytes();
    let n = bytes.len();
    while i < n {
        if bytes[i] == b'[' {
            if let Some(close_br) = text[i + 1..].find(']') {
                let br_end = i + 1 + close_br;
                if close_br > 0 && br_end + 1 < n && bytes[br_end + 1] == b'(' {
                    if let Some(close_par) = text[br_end + 2..].find(')') {
                        if close_par > 0 {
                            let par_end = br_end + 2 + close_par;
                            let label = &text[i + 1..br_end];
                            let url = html_unescape(&text[br_end + 2..par_end]);
                            if parse_link(&url).is_some() {
                                let open_tag = stash(format!("<a href=\"{}\">", html_escape(&url)));
                                out.push_str(&open_tag);
                                out.push_str(label);
                                out.push_str("</a>");
                            } else {
                                out.push_str(label);
                            }
                            i = par_end + 1;
                            continue;
                        }
                    }
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_emphasis(
    text: &str,
    marker: &str,
    open_tag: &str,
    close_tag: &str,
    no_newline: bool,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let mlen = marker.len();
    while let Some(pos) = rest.find(marker) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + mlen..];
        if let Some(end) = after.find(marker) {
            let inner = &after[..end];
            if !inner.is_empty() && (!no_newline || !inner.contains('\n')) {
                out.push_str(open_tag);
                out.push_str(inner);
                out.push_str(close_tag);
                rest = &after[end + mlen..];
                continue;
            }
        }
        out.push_str(marker);
        rest = after;
    }
    out.push_str(rest);
    out
}

fn replace_single_italic(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n {
        if bytes[i] == b'*' && (i == 0 || bytes[i - 1] != b'*') && (i + 1 >= n || bytes[i + 1] != b'*') {
            let mut j = i + 1;
            let mut found = None;
            while j < n {
                if bytes[j] == b'\n' {
                    break;
                }
                if bytes[j] == b'*'
                    && (j + 1 >= n || bytes[j + 1] != b'*')
                    && bytes[j - 1] != b'*'
                {
                    if j > i + 1 {
                        found = Some(j);
                        break;
                    }
                }
                j += 1;
            }
            if let Some(end) = found {
                out.push_str("<em>");
                out.push_str(&text[i + 1..end]);
                out.push_str("</em>");
                i = end + 1;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn restore_placeholders(text: &str, placeholders: &[String]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find("\x00PH") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 3..];
        if let Some(end) = after.find('\x00') {
            if let Ok(idx) = after[..end].parse::<usize>() {
                if let Some(val) = placeholders.get(idx) {
                    out.push_str(val);
                    rest = &after[end + 1..];
                    continue;
                }
            }
        }
        out.push_str("\x00PH");
        rest = after;
    }
    out.push_str(rest);
    out
}

// ---------------------------------------------------------------------------
// Pipe Splitting, Tables, Callouts, and Directives
// ---------------------------------------------------------------------------

/// Split text on unescaped `|` only outside `$...$` math and `` `...` `` code.
pub fn split_outside_math(text: &str, maxsplit: Option<usize>) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    let mut buf = String::new();
    let mut in_code = false;
    let mut in_math = false;
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();
    let mut i = 0;
    let mut splits = 0usize;

    while i < n {
        let ch = chars[i];
        if ch == '\\' && i + 1 < n && chars[i + 1] == '|' {
            buf.push('|');
            i += 2;
            continue;
        }
        if ch == '`' && !in_math {
            in_code = !in_code;
            buf.push(ch);
            i += 1;
            continue;
        }
        if ch == '$' && !in_code {
            if i + 1 < n && chars[i + 1] == '$' {
                in_math = !in_math;
                buf.push_str("$$");
                i += 2;
                continue;
            }
            if i == 0 || chars[i - 1] != '\\' {
                in_math = !in_math;
            }
            buf.push(ch);
            i += 1;
            continue;
        }
        if ch == '|' && !in_code && !in_math && maxsplit.map_or(true, |m| splits < m) {
            parts.push(buf.trim().to_string());
            buf.clear();
            splits += 1;
            i += 1;
            continue;
        }
        buf.push(ch);
        i += 1;
    }
    parts.push(buf.trim().to_string());
    parts
}

pub fn classify_callout(text: &str) -> &'static str {
    let upper = text.to_uppercase();
    for k in ["WARNING", "TRAP", "CONTRADICTION", "NEVER", "CAUTION", "PITFALL", "DO NOT"] {
        if upper.contains(k) {
            return "box-trap";
        }
    }
    for k in ["ANALOGY", "INTUITION", "FUNDAMENTAL", "CORE PRINCIPLE"] {
        if upper.contains(k) {
            return "box-fund";
        }
    }
    "box-note"
}

fn is_table_sep(line: &str) -> bool {
    let s = line.trim();
    if !s.contains('|') {
        return false;
    }
    let trimmed = s.trim_matches('|');
    let cells: Vec<&str> = trimmed.split('|').map(|c| c.trim()).collect();
    if cells.is_empty() {
        return false;
    }
    cells.iter().all(|c| {
        let mut inner = *c;
        if inner.starts_with(':') {
            inner = &inner[1..];
        }
        if inner.ends_with(':') {
            inner = &inner[..inner.len() - 1];
        }
        inner.len() >= 2 && inner.chars().all(|ch| ch == '-')
    })
}

fn split_table_row(line: &str) -> Vec<String> {
    let mut s = line.trim();
    if s.starts_with('|') {
        s = &s[1..];
    }
    if s.ends_with('|') && !s.ends_with("\\|") {
        s = &s[..s.len() - 1];
    }
    split_outside_math(s, None)
}

fn is_numeric_cell(cell: &str) -> bool {
    let plain: String = cell
        .chars()
        .filter(|c| !matches!(c, '`' | '$' | '*' | '_'))
        .collect();
    let plain = plain.trim();
    if plain.is_empty() {
        return false;
    }
    let mut chars = plain.chars().peekable();
    if let Some(&first) = chars.peek() {
        if matches!(first, '~' | '±' | '+' | '-' | '<' | '>' | '≤' | '≥') {
            chars.next();
        }
    }
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            chars.next();
        } else {
            break;
        }
    }
    match chars.next() {
        Some(c) if c.is_ascii_digit() => {}
        _ => return false,
    }
    let rest: String = chars.collect();
    let units = [
        "kHz", "MHz", "Hz", "kPa", "MPa", "Pa", "mbar", "bar", "m/s", "mm", "cm", "ms", "°C",
        "px", "%", "m", "s", "K", "°",
    ];
    let mut body = rest.as_str();
    for u in units {
        if let Some(stripped) = body.strip_suffix(u) {
            body = stripped;
            break;
        }
    }
    body.chars().all(|c| {
        c.is_ascii_digit()
            || matches!(c, '.' | ',' | '–' | '-' | '/' | '×' | '^')
            || c.is_whitespace()
    })
}

fn render_table(headers: &[String], rows: &[Vec<String>], fig_prefix: &str) -> String {
    let ncols = headers.len();
    let mut col_is_num = Vec::with_capacity(ncols);
    for c in 0..ncols {
        let vals: Vec<&str> = rows
            .iter()
            .filter_map(|r| r.get(c).map(|s| s.as_str()))
            .filter(|s| !s.trim().is_empty())
            .collect();
        col_is_num.push(!vals.is_empty() && vals.iter().all(|v| is_numeric_cell(v)));
    }

    let mut thead_cells = Vec::with_capacity(ncols);
    for (idx, h) in headers.iter().enumerate() {
        let cls = if col_is_num[idx] { " class=\"num\"" } else { "" };
        thead_cells.push(format!("<th{}>{}</th>", cls, render_inline_with_prefix(h, fig_prefix)));
    }

    let mut tbody_rows = Vec::with_capacity(rows.len());
    for r in rows {
        let mut tds = Vec::with_capacity(ncols);
        for idx in 0..ncols {
            let val = r.get(idx).map(|s| s.as_str()).unwrap_or("");
            let cls = if col_is_num[idx] { " class=\"num\"" } else { "" };
            tds.push(format!("<td{}>{}</td>", cls, render_inline_with_prefix(val, fig_prefix)));
        }
        tbody_rows.push(format!("<tr>{}</tr>", tds.join("")));
    }

    format!(
        "<div class=\"table-wrap\" tabindex=\"0\" role=\"region\" aria-label=\"Data table\">\
        <table class=\"report-table\"><thead><tr>{}</tr></thead><tbody>{}</tbody></table></div>",
        thead_cells.join(""),
        tbody_rows.join("")
    )
}

pub fn map_figure_src(raw_path: &str) -> Result<String, String> {
    map_figure_src_with_prefix(raw_path, "")
}

pub fn map_figure_src_with_prefix(raw_path: &str, fig_prefix: &str) -> Result<String, String> {
    let cleaned = raw_path.trim().replace('\\', "/");
    let parts = parse_link(&cleaned).ok_or_else(|| "Figures must use local image paths".to_string())?;
    if !parts.scheme.is_empty()
        || parts.path.is_empty()
        || !parts.query.is_empty()
        || !parts.fragment.is_empty()
    {
        return Err("Figures must use local image paths".to_string());
    }
    let basename = Path::new(&cleaned)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Figures must use local image paths".to_string())?;
    if fig_prefix.is_empty() {
        Ok(format!("assets/img/{basename}"))
    } else if fig_prefix.ends_with('/') {
        Ok(format!("{fig_prefix}{basename}"))
    } else {
        Ok(format!("{fig_prefix}/{basename}"))
    }
}

fn figure_kind_label(kind: &str) -> Option<&'static str> {
    match kind {
        "source" => Some("Source figure"),
        "illustrative" => Some("Illustrative schematic"),
        _ => None,
    }
}

fn parse_figure_kind(token: &str) -> Option<&'static str> {
    let mut cleaned = token.trim().to_ascii_lowercase();
    if let Some(rest) = cleaned.strip_prefix("kind=") {
        cleaned = rest.trim().to_string();
    }
    match cleaned.as_str() {
        "source" => Some("source"),
        "illustrative" => Some("illustrative"),
        _ => None,
    }
}

pub fn render_figure_directive(
    arg: &str,
    fig_class: &str,
    fig_kind: Option<&str>,
    fig_prefix: &str,
) -> Result<String, String> {
    let parts = split_outside_math(arg, Some(3));
    let src_raw = parts.first().map(|s| s.trim()).unwrap_or("");
    let caption_raw = parts.get(1).map(|s| s.trim()).unwrap_or("");
    let mut alt_raw = "";
    let mut resolved_kind: Option<&'static str> = fig_kind.and_then(parse_figure_kind);

    if parts.len() >= 4 {
        alt_raw = parts[2].trim();
        if let Some(k) = parse_figure_kind(&parts[3]) {
            resolved_kind = Some(k);
        }
    } else if parts.len() == 3 {
        if let Some(k) = parse_figure_kind(&parts[2]) {
            resolved_kind = Some(k);
        } else {
            alt_raw = parts[2].trim();
        }
    }

    let src = map_figure_src_with_prefix(src_raw, fig_prefix)?;
    let alt_text = if !alt_raw.is_empty() {
        strip_markdown_plain(alt_raw)
    } else if !caption_raw.is_empty() {
        strip_markdown_plain(caption_raw)
    } else {
        Path::new(&src)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("figure")
            .replace('_', " ")
    };

    let cap_html = if !caption_raw.is_empty() {
        render_inline_with_prefix(caption_raw, fig_prefix)
    } else {
        html_escape(&alt_text)
    };

    let mut classes = fig_class.to_string();
    let mut kind_attr = String::new();
    let mut badge_html = String::new();
    if let Some(rk) = resolved_kind {
        classes = format!("{fig_class} fig-kind-{rk}");
        kind_attr = format!(" data-figure-kind=\"{rk}\"");
        let badge_label = figure_kind_label(rk).unwrap_or(rk);
        badge_html = format!(
            "<span class=\"fig-kind-badge fig-kind-badge-{rk}\">{}</span> ",
            html_escape(badge_label)
        );
    }

    Ok(format!(
        "<figure class=\"{}\"{}>\
        <img src=\"{}\" alt=\"{}\" loading=\"lazy\" decoding=\"async\">\
        <figcaption>{}{}</figcaption></figure>",
        html_escape(&classes),
        kind_attr,
        html_escape(&src),
        html_escape(&alt_text),
        badge_html,
        cap_html
    ))
}

fn evidence_tier_label(tier: &str) -> Option<&'static str> {
    match tier {
        "official" => Some("Official"),
        "recollection" => Some("Recollection"),
        "prediction" => Some("Prediction"),
        _ => None,
    }
}

pub fn render_evidence_directive(arg: &str, fig_prefix: &str) -> Result<String, String> {
    let parts = split_outside_math(arg, Some(3));
    let tier_raw = parts.first().map(|s| s.trim().to_ascii_lowercase()).unwrap_or_default();
    let tier_label = evidence_tier_label(&tier_raw).ok_or_else(|| {
        format!(
            "Unsupported evidence tier {:?}; expected one of: official, recollection, prediction",
            tier_raw
        )
    })?;

    let label_raw = parts.get(1).map(|s| s.trim()).unwrap_or("");
    let source_raw = parts.get(2).map(|s| s.trim()).unwrap_or("");
    let rationale_raw = parts.get(3).map(|s| s.trim()).unwrap_or("");

    let label_html = if !label_raw.is_empty() {
        format!(
            "<span class=\"evidence-label\">{}</span>",
            render_inline_with_prefix(label_raw, fig_prefix)
        )
    } else {
        String::new()
    };

    let source_html = if !source_raw.is_empty() {
        if let Some(parsed) = parse_link(source_raw) {
            let lower_path = parsed.path.to_ascii_lowercase();
            let is_safe_href = !lower_path.ends_with(".pdf")
                && (parsed.scheme == "http"
                    || parsed.scheme == "https"
                    || source_raw.starts_with('#')
                    || lower_path.ends_with(".html")
                    || lower_path.ends_with(".htm"));
            if is_safe_href {
                let rel_attr = if parsed.scheme == "http" || parsed.scheme == "https" {
                    " rel=\"noopener noreferrer\""
                } else {
                    ""
                };
                format!(
                    "<a class=\"evidence-source\" href=\"{}\"{}>{}</a>",
                    html_escape(source_raw),
                    rel_attr,
                    html_escape(source_raw)
                )
            } else {
                format!(
                    "<span class=\"evidence-source\">{}</span>",
                    render_inline_with_prefix(source_raw, fig_prefix)
                )
            }
        } else {
            format!(
                "<span class=\"evidence-source\">{}</span>",
                render_inline_with_prefix(source_raw, fig_prefix)
            )
        }
    } else {
        String::new()
    };

    let rationale_html = if !rationale_raw.is_empty() {
        format!(
            "<p class=\"evidence-rationale\">{}</p>",
            render_inline_with_prefix(rationale_raw, fig_prefix)
        )
    } else {
        String::new()
    };

    let mut head_parts = vec![format!(
        "<span class=\"evidence-badge evidence-badge-{tier_raw}\">{tier_label}</span>"
    )];
    if !label_html.is_empty() {
        head_parts.push(label_html);
    }
    if !source_html.is_empty() {
        head_parts.push(source_html);
    }

    Ok(format!(
        "<div class=\"evidence-callout evidence-tier-{tier_raw}\" data-evidence-tier=\"{tier_raw}\">\
        <div class=\"evidence-head\">{}</div>{}</div>",
        head_parts.join(" "),
        rationale_html
    ))
}

fn is_missing_source_token(s: &str) -> bool {
    matches!(
        s.to_ascii_lowercase().as_str(),
        "missing" | "none" | "not-supplied" | "not supplied" | "unavailable" | "unverified"
    )
}

pub fn render_source_directive(arg: &str, fig_prefix: &str) -> String {
    let parts = split_outside_math(arg, Some(2));
    let first = parts.first().map(|s| s.trim()).unwrap_or("");
    if first.is_empty() || is_missing_source_token(first) {
        let joined: Vec<&str> = parts
            .iter()
            .skip(1)
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .collect();
        let note = if joined.is_empty() {
            "Source slide or PDF page not supplied.".to_string()
        } else {
            joined.join(" — ")
        };
        return format!(
            "<p class=\"source-provenance provenance-is-missing\">\
            <span class=\"provenance-badge provenance-missing\">Source not supplied</span> \
            <span class=\"provenance-note\">{}</span></p>",
            render_inline_with_prefix(&note, fig_prefix)
        );
    }
    if parts.len() >= 2 {
        let second = parts[1].trim();
        let note = parts.get(2).map(|s| s.trim()).unwrap_or("");
        if is_missing_source_token(second) {
            let note_text = if note.is_empty() {
                "Source slide or PDF page not supplied."
            } else {
                note
            };
            return format!(
                "<p class=\"source-provenance provenance-is-missing\">\
                <span class=\"provenance-badge provenance-missing\">Source not supplied</span> \
                <span class=\"provenance-label\">{}</span> \
                <span class=\"provenance-note\">&mdash; {}</span></p>",
                render_inline_with_prefix(first, fig_prefix),
                render_inline_with_prefix(note_text, fig_prefix)
            );
        }
        let note_html = if !note.is_empty() {
            format!(
                " <span class=\"provenance-note\">&mdash; {}</span>",
                render_inline_with_prefix(note, fig_prefix)
            )
        } else {
            String::new()
        };
        if let Some(parsed) = parse_link(second) {
            if !parsed.path.to_ascii_lowercase().ends_with(".pdf") {
                return format!(
                    "<p class=\"source-provenance\">\
                    <span class=\"provenance-badge provenance-verified\">Source</span> \
                    <a href=\"{}\">{}</a>{}</p>",
                    html_escape(second),
                    render_inline_with_prefix(first, fig_prefix),
                    note_html
                );
            }
        }
        return format!(
            "<p class=\"source-provenance provenance-is-missing\">\
            <span class=\"provenance-badge provenance-missing\">Source link omitted</span> \
            <span class=\"provenance-label\">{}</span>{}</p>",
            render_inline_with_prefix(first, fig_prefix),
            note_html
        );
    }
    format!(
        "<p class=\"source-provenance\">\
        <span class=\"provenance-badge\">Source</span> \
        <span class=\"provenance-note\">{}</span></p>",
        render_inline_with_prefix(first, fig_prefix)
    )
}

fn is_inline_quiz_line(stripped: &str) -> bool {
    if let Some(rest) = stripped.strip_prefix(":::quiz") {
        if rest.chars().next().is_some_and(|c| c.is_whitespace()) {
            let tail = rest.trim();
            if !tail.is_empty() {
                return split_outside_math(tail, Some(1)).len() == 2;
            }
        }
    }
    false
}

fn split_quiz_lines(lines: &[String]) -> (String, String) {
    for (idx, line) in lines.iter().enumerate() {
        if line.trim() == "|" {
            let q = lines[..idx].join("\n").trim().to_string();
            let a = lines[idx + 1..].join("\n").trim().to_string();
            return (q, a);
        }
    }
    let combined = lines.join("\n").trim().to_string();
    let parts = split_outside_math(&combined, Some(1));
    let q_raw = parts.first().map(|s| s.trim().to_string()).unwrap_or_default();
    let a_raw = parts.get(1).map(|s| s.trim().to_string()).unwrap_or_default();
    (q_raw, a_raw)
}

fn is_single_line_directive(st: &str) -> bool {
    if is_inline_quiz_line(st) {
        return true;
    }
    let lower = st.to_ascii_lowercase();
    for prefix in [":::figure", ":::widget", ":::kicker", ":::source", ":::evidence"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if prefix == ":::figure" && rest.starts_with('[') {
                if rest.starts_with("[source]") || rest.starts_with("[illustrative]") {
                    return true;
                }
            }
            if rest.is_empty() || rest.chars().next().is_some_and(|c| c.is_whitespace()) {
                return true;
            }
        }
    }
    false
}

/// Extract leading H1 title, metadata lines before first `---` or `##`, and remaining body.
pub fn extract_document_header(md_text: &str) -> (String, Vec<String>, String) {
    let lines: Vec<&str> = md_text.lines().collect();
    let n = lines.len();
    let mut i = 0;
    while i < n && lines[i].trim().is_empty() {
        i += 1;
    }
    let mut title = String::new();
    let mut meta_lines = Vec::new();
    if i < n && lines[i].starts_with("# ") {
        title = lines[i][2..].trim().to_string();
        i += 1;
        while i < n && !lines[i].starts_with("## ") {
            let s = lines[i].trim();
            if s == "---" {
                i += 1;
                break;
            }
            if !s.is_empty() {
                meta_lines.push(s.to_string());
            }
            i += 1;
        }
        return (title, meta_lines, lines[i..].join("\n"));
    }
    (title, meta_lines, md_text.to_string())
}

/// Strip `:::source` directives and hidden `:::quiz` model answers before search indexing.
pub fn prepare_markdown_for_search(md: &str) -> String {
    let lines: Vec<&str> = md.lines().collect();
    let n = lines.len();
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;

    while i < n {
        let stripped = lines[i].trim();
        if stripped.starts_with(":::source")
            && stripped[9..].chars().next().map_or(true, |c| c.is_whitespace())
        {
            i += 1;
            continue;
        }
        if let Some(rest) = stripped.strip_prefix(":::quiz") {
            if rest.is_empty() || rest.chars().next().is_some_and(|c| c.is_whitespace()) {
                let tail = rest.trim();
                let inline_parts = if !tail.is_empty() {
                    split_outside_math(tail, Some(1))
                } else {
                    Vec::new()
                };
                if inline_parts.len() == 2 {
                    if !inline_parts[0].is_empty() {
                        out.push(inline_parts[0].clone());
                    }
                    i += 1;
                    continue;
                }
                let mut inner: Vec<String> = Vec::new();
                let mut depth = 1usize;
                i += 1;
                while i < n && depth > 0 {
                    let st = lines[i].trim();
                    if st == ":::" {
                        depth -= 1;
                        if depth == 0 {
                            i += 1;
                            break;
                        }
                        inner.push(lines[i].to_string());
                    } else if st.starts_with(":::") && !is_single_line_directive(st) {
                        depth += 1;
                        inner.push(lines[i].to_string());
                    } else {
                        inner.push(lines[i].to_string());
                    }
                    i += 1;
                }
                let mut combined = Vec::new();
                if !tail.is_empty() {
                    combined.push(tail.to_string());
                }
                combined.extend(inner);
                let (q_raw, _a_raw) = split_quiz_lines(&combined);
                if !q_raw.is_empty() {
                    out.push(q_raw);
                }
                continue;
            }
        }
        out.push(lines[i].to_string());
        i += 1;
    }

    out.join("\n")
}

// ---------------------------------------------------------------------------
// Block Markdown Renderer
// ---------------------------------------------------------------------------

pub struct MarkdownRenderer {
    pub collect_toc: bool,
    pub quiz_prefix: String,
    pub fig_prefix: String,
    quiz_counter: usize,
    sub_counter: usize,
    pub used_slugs: BTreeMap<String, usize>,
    pub toc: Vec<TocItem>,
}

impl MarkdownRenderer {
    pub fn new(collect_toc: bool, quiz_prefix: &str, fig_prefix: &str) -> Self {
        Self {
            collect_toc,
            quiz_prefix: quiz_prefix.to_string(),
            fig_prefix: fig_prefix.to_string(),
            quiz_counter: 0,
            sub_counter: 0,
            used_slugs: BTreeMap::new(),
            toc: Vec::new(),
        }
    }

    fn next_sub_prefix(&mut self) -> String {
        self.sub_counter += 1;
        format!("{}-s{}", self.quiz_prefix, self.sub_counter)
    }

    fn render_quiz_block(&mut self, q_raw: &str, a_raw: &str) -> String {
        self.quiz_counter += 1;
        let answer_id = format!("{}-answer-{}", self.quiz_prefix, self.quiz_counter);
        let q_html = if q_raw.contains('\n') {
            let pfx = self.next_sub_prefix();
            MarkdownRenderer::new(false, &pfx, &self.fig_prefix).render(q_raw)
        } else {
            format!("<p>{}</p>", render_inline_with_prefix(q_raw, &self.fig_prefix))
        };
        let a_html = if a_raw.contains('\n') {
            let pfx = self.next_sub_prefix();
            MarkdownRenderer::new(false, &pfx, &self.fig_prefix).render(a_raw)
        } else {
            format!("<p>{}</p>", render_inline_with_prefix(a_raw, &self.fig_prefix))
        };
        format!(
            "<div class=\"report-quiz\" data-report-quiz>\
            <div class=\"report-quiz-head\">\
            <span class=\"report-quiz-badge\">Exam Check</span>\
            <div class=\"report-quiz-question\">{q_html}</div>\
            </div>\
            <div class=\"report-quiz-actions\">\
            <button type=\"button\" class=\"report-quiz-btn\" aria-expanded=\"false\" aria-controls=\"{}\">Show model answer</button>\
            </div>\
            <div class=\"report-quiz-answer\" id=\"{}\" hidden>{a_html}</div>\
            </div>",
            html_escape(&answer_id),
            html_escape(&answer_id)
        )
    }

    pub fn render(&mut self, md_text: &str) -> String {
        let lines: Vec<&str> = md_text.lines().collect();
        let n = lines.len();
        let mut out: Vec<String> = Vec::new();
        let mut i = 0;

        while i < n {
            let line = lines[i];
            let stripped = line.trim();

            if stripped.is_empty() {
                i += 1;
                continue;
            }

            // :::figure[source|illustrative] ...
            if let Some((kind_opt, arg)) = parse_figure_line(stripped) {
                if let Ok(fig_html) = render_figure_directive(arg, "sci-fig", kind_opt, &self.fig_prefix) {
                    out.push(fig_html);
                }
                i += 1;
                continue;
            }

            // :::evidence ...
            if let Some(arg) = strip_directive_arg(stripped, ":::evidence") {
                if let Ok(ev_html) = render_evidence_directive(arg, &self.fig_prefix) {
                    out.push(ev_html);
                }
                i += 1;
                continue;
            }

            // :::quiz ...
            if let Some(tail_opt) = strip_optional_directive_arg(stripped, ":::quiz") {
                let tail = tail_opt.trim();
                let inline_parts = if !tail.is_empty() {
                    split_outside_math(tail, Some(1))
                } else {
                    Vec::new()
                };
                let (q_raw, a_raw) = if inline_parts.len() == 2 {
                    i += 1;
                    (inline_parts[0].clone(), inline_parts[1].clone())
                } else {
                    let (inner_lines, next_i) = self.collect_fenced_directive(&lines, i + 1);
                    i = next_i;
                    let mut combined = Vec::new();
                    if !tail.is_empty() {
                        combined.push(tail.to_string());
                    }
                    combined.extend(inner_lines);
                    split_quiz_lines(&combined)
                };
                out.push(self.render_quiz_block(&q_raw, &a_raw));
                continue;
            }

            // :::source ...
            if let Some(arg) = strip_directive_arg(stripped, ":::source") {
                out.push(render_source_directive(arg, &self.fig_prefix));
                i += 1;
                continue;
            }

            // :::widget <name>
            if let Some(arg) = strip_directive_arg(stripped, ":::widget") {
                if !arg.contains(char::is_whitespace) {
                    out.push(format!(
                        "<div class=\"sim-panel\" data-widget=\"{}\"></div>",
                        html_escape(arg)
                    ));
                    i += 1;
                    continue;
                }
            }

            // :::explain <Summary> ... :::
            if let Some(summary_raw) = strip_optional_directive_arg(stripped, ":::explain") {
                let summary = if summary_raw.trim().is_empty() {
                    "Details"
                } else {
                    summary_raw.trim()
                };
                let (inner_lines, next_i) = self.collect_fenced_directive(&lines, i + 1);
                i = next_i;
                let pfx = self.next_sub_prefix();
                let inner_html = MarkdownRenderer::new(false, &pfx, &self.fig_prefix)
                    .render(&inner_lines.join("\n"));
                out.push(format!(
                    "<details class=\"explain\"><summary>{}</summary><div class=\"explain-body\">\n{}\n</div></details>",
                    render_inline_with_prefix(summary, &self.fig_prefix),
                    inner_html
                ));
                continue;
            }

            // Callout directives :::warning / :::tip / :::note / :::key / :::example / :::fund / :::trap
            if let Some((box_cls, title_raw)) = parse_callout_directive(stripped) {
                let (inner_lines, next_i) = self.collect_fenced_directive(&lines, i + 1);
                i = next_i;
                let pfx = self.next_sub_prefix();
                let inner_html = MarkdownRenderer::new(false, &pfx, &self.fig_prefix)
                    .render(&inner_lines.join("\n"));
                let title_html = if !title_raw.is_empty() {
                    format!(
                        "<span class=\"box-title\">{}</span>\n",
                        render_inline_with_prefix(title_raw, &self.fig_prefix)
                    )
                } else {
                    String::new()
                };
                out.push(format!("<div class=\"{box_cls}\">\n{title_html}{inner_html}\n</div>"));
                continue;
            }

            // Horizontal rule --- or ***
            if is_hr_line(stripped) {
                out.push("<hr>".to_string());
                i += 1;
                continue;
            }

            // Headings #..####
            if let Some((level, raw_text)) = parse_heading_line(stripped) {
                let slug = make_slug(raw_text, &mut self.used_slugs);
                if self.collect_toc && (level == 2 || level == 3) {
                    self.toc.push(TocItem {
                        level,
                        id: slug.clone(),
                        text: strip_markdown_plain(raw_text),
                    });
                }
                out.push(format!(
                    "<h{level} id=\"{slug}\">{}</h{level}>",
                    render_inline_with_prefix(raw_text, &self.fig_prefix)
                ));
                i += 1;
                continue;
            }

            // Display math block $$...$$
            if stripped.starts_with("$$") {
                if stripped.ends_with("$$") && stripped.len() > 4 {
                    let tex = stripped[2..stripped.len() - 2].trim();
                    out.push(format!(
                        "<div class=\"eq-block\">$${}$$</div>",
                        html_escape_no_quote(tex)
                    ));
                    i += 1;
                    continue;
                }
                let mut math_lines = vec![stripped[2..].to_string()];
                i += 1;
                while i < n && !lines[i].trim().ends_with("$$") {
                    math_lines.push(lines[i].to_string());
                    i += 1;
                }
                if i < n {
                    let st = lines[i].trim();
                    let tail = &st[..st.len() - 2];
                    if !tail.is_empty() {
                        math_lines.push(tail.to_string());
                    }
                    i += 1;
                }
                let tex = math_lines.join("\n").trim().to_string();
                out.push(format!(
                    "<div class=\"eq-block\">$${}$$</div>",
                    html_escape_no_quote(&tex)
                ));
                continue;
            }

            // Fenced code block ```
            if let Some(lang) = stripped.strip_prefix("```") {
                let lang = lang.trim();
                let mut code_lines = Vec::new();
                i += 1;
                while i < n && !lines[i].trim().starts_with("```") {
                    code_lines.push(lines[i]);
                    i += 1;
                }
                if i < n {
                    i += 1;
                }
                let cls = if lang.is_empty() {
                    String::new()
                } else {
                    format!(" class=\"language-{}\"", html_escape(lang))
                };
                out.push(format!(
                    "<pre><code{cls}>{}</code></pre>",
                    html_escape(&code_lines.join("\n"))
                ));
                continue;
            }

            // Blockquote > ...
            if stripped.starts_with('>') {
                let mut bq_lines = Vec::new();
                while i < n && lines[i].trim().starts_with('>') {
                    let st = lines[i].trim();
                    let after = &st[1..];
                    let cleaned = after.strip_prefix(' ').unwrap_or(after);
                    bq_lines.push(cleaned);
                    i += 1;
                }
                let bq_raw = bq_lines.join("\n");
                let box_cls = classify_callout(&bq_raw);
                let inner_html = MarkdownRenderer::new(false, &self.quiz_prefix, &self.fig_prefix)
                    .render(&bq_raw);
                out.push(format!("<div class=\"{box_cls}\">{inner_html}</div>"));
                continue;
            }

            // GFM Table (math-safe)
            if stripped.contains('|') && i + 1 < n && is_table_sep(lines[i + 1]) {
                let headers = split_table_row(lines[i]);
                i += 2;
                let mut rows = Vec::new();
                while i < n {
                    let st = lines[i].trim();
                    if st.is_empty() || !st.contains('|') {
                        break;
                    }
                    rows.push(split_table_row(lines[i]));
                    i += 1;
                }
                out.push(render_table(&headers, &rows, &self.fig_prefix));
                continue;
            }

            // Lists (unordered -/* or ordered 1.)
            if parse_list_item(line).is_some() {
                let (list_html, next_i) = self.parse_list(&lines, i, None);
                i = next_i;
                out.push(list_html);
                continue;
            }

            // Paragraph
            let mut para_lines: Vec<&str> = Vec::new();
            while i < n {
                let cur = lines[i];
                let st = cur.trim();
                if st.is_empty()
                    || st.starts_with('#')
                    || st.starts_with('>')
                    || st.starts_with("$$")
                    || st.starts_with("```")
                    || st.starts_with(":::")
                    || is_hr_line(st)
                    || parse_list_item(cur).is_some()
                    || (st.contains('|') && i + 1 < n && is_table_sep(lines[i + 1]))
                {
                    break;
                }
                para_lines.push(st);
                i += 1;
            }
            if para_lines.is_empty() {
                para_lines.push(stripped);
                i += 1;
            }
            let para_text = para_lines.join(" ");
            out.push(format!(
                "<p>{}</p>",
                render_inline_with_prefix(&para_text, &self.fig_prefix)
            ));
        }

        out.join("\n")
    }

    fn collect_fenced_directive(&self, lines: &[&str], start: usize) -> (Vec<String>, usize) {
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
                inner.push(lines[i].to_string());
            } else if st.starts_with(":::") && !is_single_line_directive(st) {
                depth += 1;
                inner.push(lines[i].to_string());
            } else {
                inner.push(lines[i].to_string());
            }
            i += 1;
        }
        (inner, i)
    }

    fn parse_list(
        &mut self,
        lines: &[&str],
        start: usize,
        base_indent_opt: Option<usize>,
    ) -> (String, usize) {
        let n = lines.len();
        let first = parse_list_item(lines[start]).expect("valid list start");
        let base_indent = base_indent_opt.unwrap_or(first.indent);
        let is_ordered = first.is_ordered;
        let tag = if is_ordered { "ol" } else { "ul" };
        let mut items_html: Vec<String> = Vec::new();
        let mut i = start;

        while i < n {
            let line = lines[i];
            if line.trim().is_empty() {
                let mut j = i + 1;
                while j < n && lines[j].trim().is_empty() {
                    j += 1;
                }
                if j < n {
                    if let Some(nm) = parse_list_item(lines[j]) {
                        if nm.indent >= base_indent {
                            i = j;
                            continue;
                        }
                    }
                }
                break;
            }

            let m = match parse_list_item(line) {
                Some(m) => m,
                None => break,
            };
            if m.indent < base_indent {
                break;
            }
            if m.indent > base_indent {
                let (sub_html, next_i) = self.parse_list(lines, i, Some(m.indent));
                i = next_i;
                if let Some(last) = items_html.last_mut() {
                    if last.ends_with("</li>") {
                        last.truncate(last.len() - 5);
                        last.push('\n');
                        last.push_str(&sub_html);
                        last.push_str("</li>");
                    } else {
                        items_html.push(format!("<li>{sub_html}</li>"));
                    }
                } else {
                    items_html.push(format!("<li>{sub_html}</li>"));
                }
                continue;
            }
            if m.is_ordered != is_ordered {
                break;
            }

            let mut item_parts = vec![render_inline_with_prefix(m.text.trim(), &self.fig_prefix)];
            i += 1;

            while i < n {
                let cl = lines[i];
                let cst = cl.trim();
                if cst.is_empty() {
                    break;
                }
                let c_indent = cl.len() - cl.trim_start_matches(' ').len();
                if let Some(sub_m) = parse_list_item(cl) {
                    if sub_m.indent > base_indent {
                        let (sub_html, next_i) = self.parse_list(lines, i, Some(sub_m.indent));
                        i = next_i;
                        item_parts.push(sub_html);
                        continue;
                    }
                    break;
                }
                if c_indent > base_indent {
                    if cst.starts_with("$$") && cst.ends_with("$$") && cst.len() > 4 {
                        let tex = cst[2..cst.len() - 2].trim();
                        item_parts.push(format!(
                            "<div class=\"eq-block\">$${}$$</div>",
                            html_escape_no_quote(tex)
                        ));
                        i += 1;
                    } else if cst.starts_with("$$") {
                        let mut ml = vec![cst[2..].to_string()];
                        i += 1;
                        while i < n && !lines[i].trim().ends_with("$$") {
                            ml.push(lines[i].trim().to_string());
                            i += 1;
                        }
                        if i < n {
                            let st = lines[i].trim();
                            let tail = &st[..st.len() - 2];
                            if !tail.is_empty() {
                                ml.push(tail.to_string());
                            }
                            i += 1;
                        }
                        let tex = ml.join("\n").trim().to_string();
                        item_parts.push(format!(
                            "<div class=\"eq-block\">$${}$$</div>",
                            html_escape_no_quote(&tex)
                        ));
                    } else {
                        item_parts.push(format!(
                            "<p>{}</p>",
                            render_inline_with_prefix(cst, &self.fig_prefix)
                        ));
                        i += 1;
                    }
                } else {
                    break;
                }
            }

            items_html.push(format!("<li>{}</li>", item_parts.join("\n")));
        }

        (format!("<{tag}>\n{}\n</{tag}>", items_html.join("\n")), i)
    }
}

struct ListItem<'a> {
    indent: usize,
    is_ordered: bool,
    text: &'a str,
}

fn parse_list_item(line: &str) -> Option<ListItem<'_>> {
    let trimmed_ws = line.trim_start_matches(|c: char| c.is_whitespace());
    let indent = line.len() - trimmed_ws.len();
    if let Some(rest) = trimmed_ws.strip_prefix("- ").or_else(|| trimmed_ws.strip_prefix("* ")) {
        return Some(ListItem {
            indent,
            is_ordered: false,
            text: rest.trim_start(),
        });
    }
    let digits = trimmed_ws
        .bytes()
        .take_while(|b| b.is_ascii_digit())
        .count();
    if digits > 0 {
        let after_digits = &trimmed_ws[digits..];
        if let Some(rest) = after_digits.strip_prefix('.') {
            if rest.starts_with(char::is_whitespace) {
                return Some(ListItem {
                    indent,
                    is_ordered: true,
                    text: rest.trim_start(),
                });
            }
        }
    }
    None
}

fn parse_figure_line(stripped: &str) -> Option<(Option<&'static str>, &str)> {
    let lower = stripped.to_ascii_lowercase();
    if !lower.starts_with(":::figure") {
        return None;
    }
    let rest = &stripped[9..];
    if let Some(after_source) = rest.strip_prefix("[source]").or_else(|| {
        if rest.to_ascii_lowercase().starts_with("[source]") {
            Some(&rest[8..])
        } else {
            None
        }
    }) {
        if after_source.starts_with(char::is_whitespace) {
            let arg = after_source.trim();
            if !arg.is_empty() {
                return Some((Some("source"), arg));
            }
        }
        return None;
    }
    if let Some(after_ill) = rest.strip_prefix("[illustrative]").or_else(|| {
        if rest.to_ascii_lowercase().starts_with("[illustrative]") {
            Some(&rest[14..])
        } else {
            None
        }
    }) {
        if after_ill.starts_with(char::is_whitespace) {
            let arg = after_ill.trim();
            if !arg.is_empty() {
                return Some((Some("illustrative"), arg));
            }
        }
        return None;
    }
    if rest.starts_with(char::is_whitespace) {
        let arg = rest.trim();
        if !arg.is_empty() {
            return Some((None, arg));
        }
    }
    None
}

fn strip_directive_arg<'a>(stripped: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = stripped.strip_prefix(prefix)?;
    if rest.starts_with(char::is_whitespace) {
        let arg = rest.trim();
        if !arg.is_empty() {
            return Some(arg);
        }
    }
    None
}

fn strip_optional_directive_arg<'a>(stripped: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = stripped.strip_prefix(prefix)?;
    if rest.is_empty() || rest.starts_with(char::is_whitespace) {
        Some(rest.trim())
    } else {
        None
    }
}

fn parse_callout_directive(stripped: &str) -> Option<(&'static str, &str)> {
    let cases = [
        (":::warning", "box-trap"),
        (":::trap", "box-trap"),
        (":::tip", "box-fund"),
        (":::key", "box-fund"),
        (":::fund", "box-fund"),
        (":::note", "box-note"),
        (":::example", "box-note"),
    ];
    for (prefix, cls) in cases {
        if let Some(title) = strip_optional_directive_arg(stripped, prefix) {
            return Some((cls, title));
        }
    }
    None
}

fn is_hr_line(st: &str) -> bool {
    st.len() >= 3 && (st.chars().all(|c| c == '-') || st.chars().all(|c| c == '*'))
}

fn parse_heading_line(st: &str) -> Option<(usize, &str)> {
    let hashes = st.bytes().take_while(|&b| b == b'#').count();
    if (1..=4).contains(&hashes) {
        let rest = &st[hashes..];
        if rest.starts_with(char::is_whitespace) {
            return Some((hashes, rest.trim()));
        }
    }
    None
}

/// Render Markdown text into HTML and extract `(level, id, text)` TOC entries for h2/h3.
pub fn render_markdown(md: &str, fig_prefix: &str) -> (String, Vec<TocItem>) {
    let mut renderer = MarkdownRenderer::new(true, "report-quiz", fig_prefix);
    let html_body = renderer.render(md);
    (html_body, renderer.toc)
}

/// Helper to collect all `id="..."` attributes from rendered HTML (used by validator/tests).
pub fn extract_ids_naive(html: &str) -> HashSet<String> {
    let mut ids = HashSet::new();
    let mut rest = html;
    while let Some(pos) = rest.find("id=\"") {
        let after = &rest[pos + 4..];
        if let Some(end) = after.find('"') {
            ids.insert(after[..end].to_string());
            rest = &after[end + 1..];
        } else {
            break;
        }
    }
    ids
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_math_protected_from_emphasis_and_pipes() {
        let md = "Compute $a*b*c | d$ and **bold** text.";
        let (html, _) = render_markdown(md, "");
        assert!(html.contains("$a*b*c | d$"), "math must stay intact: {html}");
        assert!(html.contains("<strong>bold</strong>"), "bold outside math: {html}");
    }

    #[test]
    fn test_table_pipe_inside_math() {
        let md = "| Expr | Meaning |\n| --- | --- |\n| $|x| + 1$ | Magnitude |";
        let (html, _) = render_markdown(md, "");
        assert!(html.contains("<td>$|x| + 1$</td>"), "table pipe inside math: {html}");
        assert!(html.contains("<td>Magnitude</td>"));
    }

    #[test]
    fn test_quiz_inline_and_multiline() {
        let md = ":::quiz What is $P | V$? | Ideal gas $P V = n R T$.\n\n:::quiz\nMulti-line $a|b$\n|\nAnswer with **emphasis**.\n:::";
        let (html, _) = render_markdown(md, "");
        assert!(html.contains("Show model answer"));
        assert!(html.contains("aria-expanded=\"false\""));
        assert!(html.contains("hidden"));
        assert!(html.contains("$P | V$"));
        assert!(html.contains("<strong>emphasis</strong>"));
    }

    #[test]
    fn test_prepare_markdown_for_search_hides_answers() {
        let md = "Intro text\n:::quiz Visible question $x|y$ | Secret answer\n:::source Slide 1 | L1_Slides.html\n:::quiz\nQ line\n|\nHidden answer line\n:::";
        let prepared = prepare_markdown_for_search(md);
        assert!(prepared.contains("Intro text"));
        assert!(prepared.contains("Visible question $x|y$"));
        assert!(prepared.contains("Q line"));
        assert!(!prepared.contains("Secret answer"));
        assert!(!prepared.contains("Hidden answer line"));
        assert!(!prepared.contains("Slide 1"));
    }

    #[test]
    fn test_evidence_and_figure_directives() {
        let md = ":::figure[source] figures/pump.svg | Pump curve | source\n\n:::evidence official | Syllabus | https://example.com/course | Confirmed in syllabus.";
        let (html, _) = render_markdown(md, "../assets/img/");
        assert!(html.contains("src=\"../assets/img/pump.svg\""));
        assert!(html.contains("fig-kind-badge-source"));
        assert!(html.contains("evidence-tier-official"));
        assert!(html.contains("rel=\"noopener noreferrer\""));
    }

    #[test]
    fn test_headings_toc_and_slugs() {
        let md = "## Intro\n### Sub\n### Sub\n";
        let (html, toc) = render_markdown(md, "");
        assert_eq!(toc.len(), 3);
        assert_eq!(toc[0].id, "intro");
        assert_eq!(toc[1].id, "sub");
        assert_eq!(toc[2].id, "sub-2");
        assert!(html.contains("<h3 id=\"sub-2\">Sub</h3>"));
    }
}
