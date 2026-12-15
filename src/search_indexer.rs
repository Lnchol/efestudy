//! Client-side search index writer (100% `file://` offline safe).
//!
//! Pure Rust `std` — zero external dependencies.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::Path;

use crate::json::{self, JsonValue};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchRecord {
    pub record_type: String,
    pub lecture_id: String,
    pub title: String,
    pub url: String,
    pub snippet: String,
    pub text: String,
}

impl SearchRecord {
    pub fn to_json(&self) -> JsonValue {
        let mut map = BTreeMap::new();
        map.insert("type".to_string(), JsonValue::String(self.record_type.clone()));
        map.insert(
            "lecture_id".to_string(),
            JsonValue::String(self.lecture_id.clone()),
        );
        map.insert("title".to_string(), JsonValue::String(self.title.clone()));
        map.insert("url".to_string(), JsonValue::String(self.url.clone()));
        map.insert("snippet".to_string(), JsonValue::String(self.snippet.clone()));
        map.insert("text".to_string(), JsonValue::String(self.text.clone()));
        JsonValue::Object(map)
    }
}

/// Serialize search records to a JS global (`window.EFESTUDY_INDEX`) safe for offline `file://` loading.
pub fn render_search_index_js(records: &[JsonValue]) -> String {
    let arr = JsonValue::Array(records.to_vec());
    let payload = json::to_string_compact(&arr);
    // Prevent accidental </script> breakout while staying 100% valid JSON
    let safe_payload = payload.replace("</", r"<\/");
    format!("window.EFESTUDY_INDEX = {safe_payload};\n")
}

/// Write search records to `out_path` as `window.EFESTUDY_INDEX = ...;`.
pub fn write_search_index(records: &[JsonValue], out_path: &Path) -> io::Result<()> {
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let content = render_search_index_js(records);
    fs::write(out_path, content.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_render_search_index_js_escapes_script_close() {
        let rec = SearchRecord {
            record_type: "report".to_string(),
            lecture_id: "L1".to_string(),
            title: "Bernoulli".to_string(),
            url: "L1_Study_Report.html#intro".to_string(),
            snippet: "Energy </script> equation".to_string(),
            text: "Energy </script> equation".to_string(),
        };
        let js = render_search_index_js(&[rec.to_json()]);
        assert!(js.starts_with("window.EFESTUDY_INDEX = "));
        assert!(js.ends_with(";\n"));
        assert!(!js.contains("</script>"));
        assert!(js.contains(r"<\/script>"));
    }
}
