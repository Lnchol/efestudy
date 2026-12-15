//! Oral-exam Q&A Markdown parser and interactive drill-card renderer.
//!
//! Pure Rust `std` — zero external dependencies.

use std::collections::BTreeMap;

use crate::json::JsonValue;
use crate::markdown_engine::{
    html_escape, html_escape_no_quote, make_slug, render_inline, strip_markdown_plain,
};

pub fn tier_label(tier_num: &str) -> String {
    match tier_num {
        "1" => "Tier 1 · What Is This?".to_string(),
        "2" => "Tier 2 · How Did We Achieve This?".to_string(),
        "3" => "Tier 3 · Why Did We Write This?".to_string(),
        other => format!("Tier {other}"),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QaCardRecord {
    pub id: String,
    pub slug: String,
    pub tier_slug: String,
    pub tier_heading: String,
    pub num: usize,
    pub tier: String,
    pub title: String,
    pub prompt: String,
    pub spoken: String,
    pub equations: String,
    pub trap: String,
    pub snippet: String,
    pub text: String,
}

impl QaCardRecord {
    pub fn to_json(&self) -> JsonValue {
        let mut map = BTreeMap::new();
        map.insert("id".to_string(), JsonValue::String(self.id.clone()));
        map.insert("slug".to_string(), JsonValue::String(self.slug.clone()));
        map.insert("tier_slug".to_string(), JsonValue::String(self.tier_slug.clone()));
        map.insert(
            "tier_heading".to_string(),
            JsonValue::String(self.tier_heading.clone()),
        );
        map.insert("num".to_string(), JsonValue::Number(self.num as f64));
        map.insert("tier".to_string(), JsonValue::String(self.tier.clone()));
        map.insert("title".to_string(), JsonValue::String(self.title.clone()));
        map.insert("prompt".to_string(), JsonValue::String(self.prompt.clone()));
        map.insert("spoken".to_string(), JsonValue::String(self.spoken.clone()));
        map.insert("equations".to_string(), JsonValue::String(self.equations.clone()));
        map.insert("trap".to_string(), JsonValue::String(self.trap.clone()));
        map.insert("snippet".to_string(), JsonValue::String(self.snippet.clone()));
        map.insert("text".to_string(), JsonValue::String(self.text.clone()));
        JsonValue::Object(map)
    }
}

struct ParsedQuestion {
    num: usize,
    qa_id: String,
    #[allow(dead_code)]
    tier: String,
    title: String,
    prompt: Vec<String>,
    spoken: Vec<String>,
    equations: Vec<String>,
    trap: Vec<String>,
}

struct ParsedTier {
    num: String,
    heading: String,
    questions: Vec<ParsedQuestion>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FieldKind {
    Prompt,
    Spoken,
    Equations,
    Trap,
}

fn parse_tier_heading(stripped: &str) -> Option<(String, String)> {
    let after_hashes = stripped.strip_prefix("##")?;
    if !after_hashes.starts_with(char::is_whitespace) {
        return None;
    }
    let heading = after_hashes.trim();
    let lower = heading.to_ascii_lowercase();
    let after_tier = lower.strip_prefix("tier")?;
    if !after_tier.starts_with(char::is_whitespace) {
        return None;
    }
    let num_part = after_tier.trim_start();
    let digits_len = num_part.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digits_len == 0 {
        return None;
    }
    let num = num_part[..digits_len].to_string();
    Some((num, heading.to_string()))
}

fn parse_question_heading(stripped: &str) -> Option<(usize, String)> {
    let after_hashes = stripped.strip_prefix("###")?;
    if !after_hashes.starts_with(char::is_whitespace) {
        return None;
    }
    let rest = after_hashes.trim_start();
    if !rest.starts_with('Q') && !rest.starts_with('q') {
        return None;
    }
    let after_q = &rest[1..];
    let digits_len = after_q.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digits_len == 0 {
        return None;
    }
    let q_num: usize = after_q[..digits_len].parse().ok()?;
    let tail = &after_q[digits_len..];
    let title = if let Some(first_ch) = tail.chars().next() {
        if matches!(first_ch, '.' | ':' | '-' | '–' | '—') {
            tail[first_ch.len_utf8()..].trim().to_string()
        } else if first_ch.is_whitespace() {
            tail.trim().to_string()
        } else {
            return None;
        }
    } else {
        return None;
    };
    Some((q_num, title))
}

fn strip_bullet_bold_label(stripped: &str) -> Option<(String, &str)> {
    let rest = stripped
        .strip_prefix('-')
        .or_else(|| stripped.strip_prefix('*'))?;
    let rest = rest.trim_start();
    let rest = rest.strip_prefix("**")?;
    let end_bold = rest.find("**")?;
    let label = &rest[..end_bold];
    let after_bold = &rest[end_bold + 2..];
    if let Some(colon_stripped) = label.strip_suffix(':') {
        return Some((colon_stripped.trim().to_ascii_lowercase(), after_bold.trim()));
    }
    if let Some(after_colon) = after_bold.strip_prefix(':') {
        return Some((label.trim().to_ascii_lowercase(), after_colon.trim()));
    }
    None
}

fn match_field_header(stripped: &str) -> Option<(FieldKind, &str)> {
    let (label, val) = strip_bullet_bold_label(stripped)?;
    if label == "question" {
        return Some((FieldKind::Prompt, val));
    }
    if label == "30-second spoken answer" {
        return Some((FieldKind::Spoken, val));
    }
    if label == "trap to avoid" {
        return Some((FieldKind::Trap, val));
    }
    if label == "key formula"
        || label == "core principle & formula"
        || label == "core principle and formula"
        || label == "key equation"
        || label == "key equations"
        || label == "key equations / numbers"
        || label == "key equation / numbers"
        || label == "key equations/numbers"
        || label == "key equation/numbers"
        || label == "key equations / number"
        || label == "key equation / number"
    {
        return Some((FieldKind::Equations, val));
    }
    None
}

fn strip_blockquote_prefix(s: &str) -> &str {
    if let Some(after) = s.strip_prefix('>') {
        after.strip_prefix(' ').unwrap_or(after)
    } else {
        s
    }
}

fn strip_bullet_prefix(s: &str) -> Option<&str> {
    let rest = s.strip_prefix('-').or_else(|| s.strip_prefix('*'))?;
    if rest.starts_with(char::is_whitespace) {
        Some(rest.trim_start())
    } else {
        None
    }
}

fn parse_qa_structure(md_text: &str, lecture_id: &str) -> Vec<ParsedTier> {
    let mut tiers: Vec<ParsedTier> = Vec::new();
    let mut current_tier_idx: Option<usize> = None;
    let mut current_q_idx: Option<usize> = None;
    let mut current_field: Option<FieldKind> = None;

    for line in md_text.lines() {
        let stripped = line.trim();

        if let Some((num, heading)) = parse_tier_heading(stripped) {
            tiers.push(ParsedTier {
                num,
                heading,
                questions: Vec::new(),
            });
            current_tier_idx = Some(tiers.len() - 1);
            current_q_idx = None;
            current_field = None;
            continue;
        }

        if let Some((q_num, title)) = parse_question_heading(stripped) {
            if current_tier_idx.is_none() {
                tiers.push(ParsedTier {
                    num: "1".to_string(),
                    heading: "Tier 1".to_string(),
                    questions: Vec::new(),
                });
                current_tier_idx = Some(tiers.len() - 1);
            }
            let t_idx = current_tier_idx.unwrap();
            let tier_num = tiers[t_idx].num.clone();
            tiers[t_idx].questions.push(ParsedQuestion {
                num: q_num,
                qa_id: format!("{lecture_id}-Q{q_num}"),
                tier: tier_num,
                title,
                prompt: Vec::new(),
                spoken: Vec::new(),
                equations: Vec::new(),
                trap: Vec::new(),
            });
            current_q_idx = Some(tiers[t_idx].questions.len() - 1);
            current_field = None;
            continue;
        }

        let (t_idx, q_idx) = match (current_tier_idx, current_q_idx) {
            (Some(t), Some(q)) => (t, q),
            _ => continue,
        };

        if stripped.is_empty() || stripped == "---" {
            continue;
        }

        let q = &mut tiers[t_idx].questions[q_idx];
        if let Some((kind, val)) = match_field_header(stripped) {
            current_field = Some(kind);
            match kind {
                FieldKind::Prompt => {
                    if !val.is_empty() {
                        q.prompt.push(val.to_string());
                    }
                }
                FieldKind::Spoken => {
                    let cleaned = strip_blockquote_prefix(val);
                    if !cleaned.is_empty() {
                        q.spoken.push(cleaned.to_string());
                    }
                }
                FieldKind::Equations => {
                    if !val.is_empty() {
                        q.equations.push(val.to_string());
                    }
                }
                FieldKind::Trap => {
                    if !val.is_empty() {
                        q.trap.push(val.to_string());
                    }
                }
            }
        } else {
            match current_field {
                Some(FieldKind::Spoken) => {
                    let cleaned = strip_blockquote_prefix(stripped);
                    if !cleaned.is_empty() {
                        q.spoken.push(cleaned.to_string());
                    }
                }
                Some(FieldKind::Equations) => q.equations.push(stripped.to_string()),
                Some(FieldKind::Trap) => q.trap.push(stripped.to_string()),
                Some(FieldKind::Prompt) => q.prompt.push(stripped.to_string()),
                None => {}
            }
        }
    }

    tiers
}

fn format_field_items(items: &[String]) -> String {
    if items.is_empty() {
        return "<p></p>".to_string();
    }
    let bullet_items: Vec<&str> = items.iter().filter_map(|x| strip_bullet_prefix(x)).collect();
    if bullet_items.len() == items.len() {
        let lis: String = bullet_items
            .iter()
            .map(|b| format!("<li>{}</li>", render_inline(b)))
            .collect();
        return format!("<ul>{lis}</ul>");
    }
    let mut parts = Vec::with_capacity(items.len());
    for x in items {
        if x.starts_with("$$") && x.ends_with("$$") && x.len() > 4 {
            let tex = x[2..x.len() - 2].trim();
            parts.push(format!(
                "<div class=\"eq-block\">$${}$$</div>",
                html_escape_no_quote(tex)
            ));
        } else if let Some(b) = strip_bullet_prefix(x) {
            parts.push(format!("<p>&bull; {}</p>", render_inline(b)));
        } else {
            parts.push(format!("<p>{}</p>", render_inline(x)));
        }
    }
    parts.join("\n")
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

/// Render Q&A Markdown into interactive drill-card HTML and structured card records.
pub fn render_qa_markdown(md_text: &str, lecture_id: &str) -> (String, Vec<QaCardRecord>) {
    let tiers = parse_qa_structure(md_text, lecture_id);
    let total_qs: usize = tiers.iter().map(|t| t.questions.len()).sum();
    let mut tier_counts: BTreeMap<String, usize> = BTreeMap::new();
    tier_counts.insert("1".to_string(), 0);
    tier_counts.insert("2".to_string(), 0);
    tier_counts.insert("3".to_string(), 0);
    for t in &tiers {
        *tier_counts.entry(t.num.clone()).or_insert(0) += t.questions.len();
    }

    let c1 = tier_counts.get("1").copied().unwrap_or(0);
    let c2 = tier_counts.get("2").copied().unwrap_or(0);
    let c3 = tier_counts.get("3").copied().unwrap_or(0);

    let toolbar_html = format!(
        "      <div class=\"qa-toolbar\" role=\"region\" aria-label=\"Question filters and progress\">\n\
        \x20       <div class=\"tier-filters\">\n\
        \x20         <button type=\"button\" class=\"tier-btn active\" data-tier=\"all\">All ({total_qs})</button>\n\
        \x20         <button type=\"button\" class=\"tier-btn\" data-tier=\"1\">What Is This? ({c1})</button>\n\
        \x20         <button type=\"button\" class=\"tier-btn\" data-tier=\"2\">How Did We Achieve This? ({c2})</button>\n\
        \x20         <button type=\"button\" class=\"tier-btn\" data-tier=\"3\">Why Did We Write This? ({c3})</button>\n\
        \x20       </div>\n\
        \x20       <div class=\"qa-toolbar-right\">\n\
        \x20         <button type=\"button\" id=\"unmastered-btn\" class=\"tool-btn\">Unmastered Only</button>\n\
        \x20         <button type=\"button\" id=\"shuffle-btn\" class=\"tool-btn\">Shuffle Oral Drill</button>\n\
        \x20         <button type=\"button\" id=\"reveal-all-btn\" class=\"tool-btn\">Reveal All</button>\n\
        \x20         <span id=\"mastery-counter\">0 / {total_qs} mastered</span>\n\
        \x20       </div>\n\
        \x20     </div>\n\
        \x20     <div id=\"shuffle-banner\" class=\"shuffle-banner\" hidden></div>"
    );

    let mut used_slugs: BTreeMap<String, usize> = BTreeMap::new();
    let mut sections_html = vec![toolbar_html];
    let mut card_records = Vec::new();

    for tier in &tiers {
        let tnum = &tier.num;
        let t_slug = make_slug(&tier.heading, &mut used_slugs);
        sections_html.push(format!(
            "<h2 id=\"{t_slug}\">{}</h2>",
            render_inline(&tier.heading)
        ));

        for q in &tier.questions {
            let q_slug = make_slug(&format!("q{}", q.num), &mut used_slugs);
            let q_heading_text = format!("Q{}. {}", q.num, q.title);

            let prompt_text = q.prompt.join(" ");
            let prompt_html = if !prompt_text.is_empty() {
                format!(
                    "        <p class=\"muted\">{}</p>\n",
                    render_inline(&prompt_text)
                )
            } else {
                String::new()
            };

            let spoken_text = q.spoken.join(" ");
            let eq_html = format_field_items(&q.equations);
            let trap_text = q.trap.join(" ");

            let t_label = html_escape(&tier_label(tnum));
            let qa_id_esc = html_escape(&q.qa_id);
            let tnum_esc = html_escape(tnum);

            let card_html = format!(
                "      <article class=\"qa-card\" data-tier=\"{tnum_esc}\" data-qa-id=\"{qa_id_esc}\">\n\
                \x20       <div class=\"qa-card-head\">\n\
                \x20         <span class=\"tier-pill tier-{tnum_esc}\">{t_label}</span>\n\
                \x20         <span class=\"mono muted\">{qa_id_esc}</span>\n\
                \x20       </div>\n\
                \x20       <h3 id=\"{q_slug}\" class=\"qa-question\">{}</h3>\n\
                {prompt_html}        <div class=\"qa-actions\">\n\
                \x20         <button type=\"button\" class=\"qa-reveal-btn\" aria-expanded=\"false\">Show Model Answer</button>\n\
                \x20       </div>\n\
                \x20       <div class=\"qa-body\">\n\
                \x20         <div class=\"box-fund\">\n\
                \x20           <span class=\"box-title\">30-Second Spoken Answer</span>\n\
                \x20           <p>{}</p>\n\
                \x20         </div>\n\
                \x20         <div class=\"box-note\">\n\
                \x20           <span class=\"box-title\">Core Principle &amp; Formula</span>\n\
                \x20           {eq_html}\n\
                \x20         </div>\n\
                \x20         <div class=\"box-trap\">\n\
                \x20           <span class=\"box-title\">Trap to Avoid</span>\n\
                \x20           <p>{}</p>\n\
                \x20         </div>\n\
                \x20         <label class=\"mastery-check\"><input type=\"checkbox\"> Mastered</label>\n\
                \x20       </div>\n\
                \x20     </article>",
                render_inline(&q_heading_text),
                render_inline(&spoken_text),
                render_inline(&trap_text),
            );
            sections_html.push(card_html);

            let plain_title = strip_markdown_plain(&q_heading_text);
            let plain_prompt = strip_markdown_plain(&prompt_text);
            let plain_spoken = strip_markdown_plain(&spoken_text);
            let plain_eq = strip_markdown_plain(&q.equations.join(" "));
            let plain_trap = strip_markdown_plain(&trap_text);
            let combined_text = [
                plain_title.as_str(),
                plain_prompt.as_str(),
                plain_spoken.as_str(),
                plain_eq.as_str(),
                plain_trap.as_str(),
            ]
            .iter()
            .filter(|s| !s.is_empty())
            .copied()
            .collect::<Vec<&str>>()
            .join(" ");

            let snippet_src = if !plain_prompt.is_empty() {
                &plain_prompt
            } else if !plain_spoken.is_empty() {
                &plain_spoken
            } else {
                &plain_eq
            };
            let snippet = truncate_snippet(snippet_src, 180);

            card_records.push(QaCardRecord {
                id: q.qa_id.clone(),
                slug: q_slug,
                tier_slug: t_slug.clone(),
                tier_heading: strip_markdown_plain(&tier.heading),
                num: q.num,
                tier: tnum.clone(),
                title: plain_title,
                prompt: plain_prompt,
                spoken: plain_spoken,
                equations: plain_eq,
                trap: plain_trap,
                snippet,
                text: combined_text,
            });
        }
    }

    (sections_html.join("\n"), card_records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_qa_parser_tiers_and_cards() {
        let md = "\
## Tier 1 · What Is This?

### Q1. Reynolds Number
- **Question:** What does $Re$ measure?
- **30-Second Spoken Answer:** > Ratio of inertial to viscous forces.
- **Core Principle & Formula:** $$Re = \\frac{\\rho u L}{\\mu}$$
- **Trap to Avoid:** Forgetting kinematic viscosity $\\nu = \\mu / \\rho$.
";
        let (html, records) = render_qa_markdown(md, "L1");
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].id, "L1-Q1");
        assert_eq!(records[0].tier, "1");
        assert!(html.contains("data-qa-id=\"L1-Q1\""));
        assert!(html.contains("Show Model Answer"));
        assert!(html.contains("All (1)"));
        assert!(html.contains("What Is This? (1)"));
    }
}
