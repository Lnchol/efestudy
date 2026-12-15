//! URL policy shared by Markdown rendering and final HTML validation.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitResult {
    pub scheme: String,
    pub netloc: String,
    pub path: String,
    pub query: String,
    pub fragment: String,
}

impl SplitResult {
    pub fn hostname(&self) -> Option<String> {
        if self.netloc.is_empty() {
            return None;
        }
        let hostport = match self.netloc.rsplit_once('@') {
            Some((_, hp)) => hp,
            None => &self.netloc,
        };
        if hostport.starts_with('[') {
            let end = hostport.find(']')?;
            let host = &hostport[1..end];
            if host.is_empty() {
                None
            } else {
                Some(host.to_ascii_lowercase())
            }
        } else {
            let host = match hostport.split_once(':') {
                Some((h, _)) => h,
                None => hostport,
            };
            if host.is_empty() {
                None
            } else {
                Some(host.to_ascii_lowercase())
            }
        }
    }
}

pub(crate) fn is_windows_device_name(segment: &str) -> bool {
    let lower = segment.to_ascii_lowercase();
    let base = match lower.split_once('.') {
        Some((b, _)) => b,
        None => lower.as_str(),
    };
    matches!(
        base,
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

fn has_bad_url_chars(value: &str) -> bool {
    let bytes = value.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b <= 0x1f || b == 0x7f || matches!(b, b'\\' | b'<' | b'>' | b'"') {
            return true;
        }
        if b == b'%' {
            if i + 2 >= bytes.len()
                || !bytes[i + 1].is_ascii_hexdigit()
                || !bytes[i + 2].is_ascii_hexdigit()
            {
                return true;
            }
        }
    }
    false
}

pub(crate) fn percent_decode_strict(s: &str) -> Result<String, ()> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| ())?;
            let val = u8::from_str_radix(hex, 16).map_err(|_| ())?;
            out.push(val);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| ())
}

fn is_scheme_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.')
}

pub fn urlsplit(value: &str) -> SplitResult {
    let (before_frag, fragment) = match value.split_once('#') {
        Some((l, r)) => (l, r.to_string()),
        None => (value, String::new()),
    };
    let (before_query, query) = match before_frag.split_once('?') {
        Some((l, r)) => (l, r.to_string()),
        None => (before_frag, String::new()),
    };

    let mut scheme = String::new();
    let mut rest = before_query;

    if let Some(colon_idx) = before_query.find(':') {
        let candidate = &before_query[..colon_idx];
        let bytes = candidate.as_bytes();
        if !bytes.is_empty()
            && bytes[0].is_ascii_alphabetic()
            && bytes[1..].iter().all(|&b| is_scheme_char(b))
        {
            scheme = candidate.to_ascii_lowercase();
            rest = &before_query[colon_idx + 1..];
        }
    }

    let (netloc, path) = if let Some(after_slashes) = rest.strip_prefix("//") {
        match after_slashes.find('/') {
            Some(idx) => (
                after_slashes[..idx].to_string(),
                after_slashes[idx..].to_string(),
            ),
            None => (after_slashes.to_string(), String::new()),
        }
    } else {
        (String::new(), rest.to_string())
    };

    SplitResult {
        scheme,
        netloc,
        path,
        query,
        fragment,
    }
}

fn validate_http_netloc(netloc: &str) -> bool {
    if netloc.is_empty() || netloc.contains('@') || netloc.chars().any(|c| c.is_whitespace()) {
        return false;
    }
    if netloc.ends_with(':') {
        return false;
    }
    if netloc.starts_with('[') {
        let Some(end) = netloc.find(']') else {
            return false;
        };
        let host = &netloc[1..end];
        if host.is_empty() {
            return false;
        }
        let after = &netloc[end + 1..];
        if after.is_empty() {
            return true;
        }
        let Some(port_str) = after.strip_prefix(':') else {
            return false;
        };
        return !port_str.is_empty() && port_str.parse::<u16>().is_ok();
    }
    match netloc.split_once(':') {
        Some((host, port_str)) => {
            !host.is_empty() && !port_str.is_empty() && port_str.parse::<u16>().is_ok()
        }
        None => !netloc.is_empty(),
    }
}

pub fn extract_scheme(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts = urlsplit(trimmed);
    if parts.scheme.is_empty() {
        None
    } else {
        Some(parts.scheme)
    }
}

pub fn parse_link(value: &str) -> Option<SplitResult> {
    if value.is_empty() || value != value.trim() || has_bad_url_chars(value) {
        return None;
    }
    let parts = urlsplit(value);
    if parts.scheme == "http" || parts.scheme == "https" {
        if !validate_http_netloc(&parts.netloc) {
            return None;
        }
        return Some(parts);
    }
    if parts.scheme == "mailto" || parts.scheme == "tel" {
        if !parts.path.is_empty() && !parts.path.starts_with('/') && parts.netloc.is_empty() {
            return Some(parts);
        }
        return None;
    }
    if !parts.scheme.is_empty() || !parts.netloc.is_empty() {
        return None;
    }
    let path = percent_decode_strict(&parts.path).ok()?;
    if path.starts_with('/') {
        return None;
    }
    let first_seg = path.split('/').next().unwrap_or("");
    if first_seg.contains(':') || path.split('/').any(|s| s == "..") {
        return None;
    }
    if path
        .bytes()
        .any(|b| b <= 0x1f || b == 0x7f || b == b'\\')
    {
        return None;
    }
    Some(parts)
}

fn is_safe_slug(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

pub fn parse_sibling_course_link(value: &str) -> Option<(String, String, String)> {
    if value.is_empty() || value != value.trim() || has_bad_url_chars(value) {
        return None;
    }
    let parts = urlsplit(value);
    if !parts.scheme.is_empty() || !parts.netloc.is_empty() || !parts.query.is_empty() {
        return None;
    }
    if parts.path.contains('%') {
        return None;
    }
    let fragment = if parts.fragment.is_empty() {
        String::new()
    } else {
        percent_decode_strict(&parts.fragment).ok()?
    };
    if fragment
        .bytes()
        .any(|b| b <= 0x1f || b == 0x7f || b == b'\\')
    {
        return None;
    }
    let segments: Vec<&str> = parts.path.split('/').collect();
    if segments.len() != 3 || segments[0] != ".." {
        return None;
    }
    let slug = segments[1];
    let page = segments[2];
    if !is_safe_slug(slug) || slug.ends_with('.') || is_windows_device_name(slug) {
        return None;
    }
    if !page.ends_with(".html") || !is_safe_slug(page) || is_windows_device_name(page) {
        return None;
    }
    Some((slug.to_string(), page.to_string(), fragment))
}

pub fn is_safe_href(value: &str) -> bool {
    parse_link(value).is_some()
}

pub fn is_safe_src(value: &str) -> bool {
    match parse_link(value) {
        Some(parts) => matches!(parts.scheme.as_str(), "" | "http" | "https"),
        None => false,
    }
}

pub fn sanitize_url(value: &str) -> Option<String> {
    parse_link(value).map(|_| value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_safe_links() {
        assert!(is_safe_href("https://example.org/docs?a=1#sec"));
        assert!(is_safe_href("http://localhost:8080/index.html"));
        assert!(is_safe_href("mailto:student@example.edu"));
        assert!(is_safe_href("tel:+123456789"));
        assert!(is_safe_href("L1_Study_Report.html#eq-1"));
        assert!(is_safe_href("#section-2"));
        assert!(is_safe_src("assets/img/diag.svg"));
        assert!(!is_safe_src("mailto:student@example.edu"));
    }

    #[test]
    fn rejects_unsafe_links() {
        assert!(!is_safe_href(""));
        assert!(!is_safe_href(" https://example.org"));
        assert!(!is_safe_href("javascript:alert(1)"));
        assert!(!is_safe_href("data:text/html,<script>"));
        assert!(!is_safe_href("file:///etc/passwd"));
        assert!(!is_safe_href("https://user@example.org/"));
        assert!(!is_safe_href("https://example.org:/path"));
        assert!(!is_safe_href("../secret.html"));
        assert!(!is_safe_href("%2e%2e/secret.html"));
        assert!(!is_safe_href("/absolute/path.html"));
        assert!(!is_safe_href("C:drive.html"));
        assert!(!is_safe_href("bad\\path.html"));
        assert!(!is_safe_href("bad%zz.html"));
    }

    #[test]
    fn sibling_course_links() {
        assert_eq!(
            parse_sibling_course_link("../thermo-101/index.html#ch1"),
            Some((
                "thermo-101".to_string(),
                "index.html".to_string(),
                "ch1".to_string()
            ))
        );
        assert_eq!(parse_sibling_course_link("../con/index.html"), None);
        assert_eq!(parse_sibling_course_link("../thermo-101/notes.pdf"), None);
        assert_eq!(parse_sibling_course_link("../../etc/passwd.html"), None);
        assert_eq!(parse_sibling_course_link("../thermo-101/index.html?x=1"), None);
    }
}
