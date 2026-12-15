//! Pure-std RFC 8259 JSON parser and serializer.

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq)]
pub enum JsonValue {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<JsonValue>),
    Object(BTreeMap<String, JsonValue>),
}

impl JsonValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            JsonValue::String(s) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            JsonValue::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            JsonValue::Number(n) => Some(*n),
            _ => None,
        }
    }

    pub fn as_i64(&self) -> Option<i64> {
        match self {
            JsonValue::Number(n) => {
                if n.is_finite()
                    && n.fract() == 0.0
                    && *n >= -9223372036854775808.0
                    && *n < 9223372036854775808.0
                {
                    Some(*n as i64)
                } else {
                    None
                }
            }
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[JsonValue]> {
        match self {
            JsonValue::Array(a) => Some(a.as_slice()),
            _ => None,
        }
    }

    pub fn as_object(&self) -> Option<&BTreeMap<String, JsonValue>> {
        match self {
            JsonValue::Object(m) => Some(m),
            _ => None,
        }
    }

    pub fn as_object_mut(&mut self) -> Option<&mut BTreeMap<String, JsonValue>> {
        match self {
            JsonValue::Object(m) => Some(m),
            _ => None,
        }
    }

    pub fn get(&self, key: &str) -> Option<&JsonValue> {
        match self {
            JsonValue::Object(m) => m.get(key),
            _ => None,
        }
    }
}

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn new(input: &'a str) -> Self {
        let stripped = input.strip_prefix('\u{feff}').unwrap_or(input);
        Self {
            bytes: stripped.as_bytes(),
            pos: 0,
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn next_byte(&mut self) -> Option<u8> {
        let b = self.peek()?;
        self.pos += 1;
        Some(b)
    }

    fn skip_ws(&mut self) {
        while let Some(b) = self.peek() {
            match b {
                b' ' | b'\t' | b'\n' | b'\r' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn parse_value(&mut self) -> Result<JsonValue, String> {
        self.skip_ws();
        let b = self
            .peek()
            .ok_or_else(|| "Unexpected end of JSON input".to_string())?;
        match b {
            b'n' => self.parse_null(),
            b't' | b'f' => self.parse_bool(),
            b'"' => self.parse_string().map(JsonValue::String),
            b'[' => self.parse_array(),
            b'{' => self.parse_object(),
            b'-' | b'0'..=b'9' => self.parse_number(),
            _ => Err(format!("Unexpected character '{}' at byte {}", b as char, self.pos)),
        }
    }

    fn expect_literal(&mut self, lit: &[u8]) -> Result<(), String> {
        if self.bytes[self.pos..].starts_with(lit) {
            self.pos += lit.len();
            Ok(())
        } else {
            Err(format!("Invalid literal at byte {}", self.pos))
        }
    }

    fn parse_null(&mut self) -> Result<JsonValue, String> {
        self.expect_literal(b"null")?;
        Ok(JsonValue::Null)
    }

    fn parse_bool(&mut self) -> Result<JsonValue, String> {
        if self.peek() == Some(b't') {
            self.expect_literal(b"true")?;
            Ok(JsonValue::Bool(true))
        } else {
            self.expect_literal(b"false")?;
            Ok(JsonValue::Bool(false))
        }
    }

    fn parse_hex4(&mut self) -> Result<u16, String> {
        if self.pos + 4 > self.bytes.len() {
            return Err("Incomplete \\uXXXX escape".to_string());
        }
        let s = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4])
            .map_err(|_| "Invalid UTF-8 in \\uXXXX escape".to_string())?;
        let val = u16::from_str_radix(s, 16)
            .map_err(|_| format!("Invalid hex escape \\u{}", s))?;
        self.pos += 4;
        Ok(val)
    }

    fn parse_string(&mut self) -> Result<String, String> {
        if self.next_byte() != Some(b'"') {
            return Err("Expected '\"'".to_string());
        }
        let mut out = String::new();
        loop {
            let start = self.pos;
            while let Some(b) = self.peek() {
                if b == b'"' || b == b'\\' || b < 0x20 {
                    break;
                }
                self.pos += 1;
            }
            if self.pos > start {
                let slice = std::str::from_utf8(&self.bytes[start..self.pos])
                    .map_err(|_| "Invalid UTF-8 in JSON string".to_string())?;
                out.push_str(slice);
            }
            let b = self
                .next_byte()
                .ok_or_else(|| "Unterminated JSON string".to_string())?;
            if b == b'"' {
                return Ok(out);
            }
            if b < 0x20 {
                return Err(format!("Unescaped control character 0x{:02x} in string", b));
            }
            // b == b'\\'
            let esc = self
                .next_byte()
                .ok_or_else(|| "Unterminated escape in JSON string".to_string())?;
            match esc {
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                b'/' => out.push('/'),
                b'b' => out.push('\u{0008}'),
                b'f' => out.push('\u{000c}'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' => {
                    let code1 = self.parse_hex4()?;
                    if (0xD800..=0xDBFF).contains(&code1) {
                        if self.next_byte() != Some(b'\\') || self.next_byte() != Some(b'u') {
                            return Err("Expected low surrogate after high surrogate".to_string());
                        }
                        let code2 = self.parse_hex4()?;
                        if !(0xDC00..=0xDFFF).contains(&code2) {
                            return Err("Invalid low surrogate in \\uXXXX pair".to_string());
                        }
                        let cp = 0x10000
                            + (((code1 as u32 - 0xD800) << 10) | (code2 as u32 - 0xDC00));
                        let ch = char::from_u32(cp)
                            .ok_or_else(|| "Invalid Unicode codepoint".to_string())?;
                        out.push(ch);
                    } else if (0xDC00..=0xDFFF).contains(&code1) {
                        return Err("Unexpected lone low surrogate".to_string());
                    } else {
                        let ch = char::from_u32(code1 as u32)
                            .ok_or_else(|| "Invalid Unicode codepoint".to_string())?;
                        out.push(ch);
                    }
                }
                _ => return Err(format!("Invalid JSON escape \\{}", esc as char)),
            }
        }
    }

    fn parse_number(&mut self) -> Result<JsonValue, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => {
                self.pos += 1;
            }
            Some(b'1'..=b'9') => {
                self.pos += 1;
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(format!("Invalid JSON number at byte {}", start)),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(format!("Invalid fraction in JSON number at byte {}", start));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(format!("Invalid exponent in JSON number at byte {}", start));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        let s = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "Invalid UTF-8 in number".to_string())?;
        let num: f64 = s
            .parse()
            .map_err(|_| format!("Failed to parse number '{}'", s))?;
        if !num.is_finite() {
            return Err(format!("Non-finite JSON number '{}'", s));
        }
        Ok(JsonValue::Number(num))
    }

    fn parse_array(&mut self) -> Result<JsonValue, String> {
        self.pos += 1; // '['
        self.skip_ws();
        let mut items = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(JsonValue::Array(items));
        }
        loop {
            items.push(self.parse_value()?);
            self.skip_ws();
            match self.next_byte() {
                Some(b',') => continue,
                Some(b']') => return Ok(JsonValue::Array(items)),
                Some(c) => {
                    return Err(format!(
                        "Expected ',' or ']' in array, found '{}' at byte {}",
                        c as char,
                        self.pos - 1
                    ))
                }
                None => return Err("Unterminated JSON array".to_string()),
            }
        }
    }

    fn parse_object(&mut self) -> Result<JsonValue, String> {
        self.pos += 1; // '{'
        self.skip_ws();
        let mut map = BTreeMap::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(JsonValue::Object(map));
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return Err(format!("Expected string key at byte {}", self.pos));
            }
            let key = self.parse_string()?;
            self.skip_ws();
            if self.next_byte() != Some(b':') {
                return Err(format!("Expected ':' after object key at byte {}", self.pos));
            }
            let val = self.parse_value()?;
            map.insert(key, val);
            self.skip_ws();
            match self.next_byte() {
                Some(b',') => continue,
                Some(b'}') => return Ok(JsonValue::Object(map)),
                Some(c) => {
                    return Err(format!(
                        "Expected ',' or '}}' in object, found '{}' at byte {}",
                        c as char,
                        self.pos - 1
                    ))
                }
                None => return Err("Unterminated JSON object".to_string()),
            }
        }
    }
}

pub fn parse(input: &str) -> Result<JsonValue, String> {
    let mut parser = Parser::new(input);
    let val = parser.parse_value()?;
    parser.skip_ws();
    if parser.pos != parser.bytes.len() {
        return Err(format!("Trailing data at byte {}", parser.pos));
    }
    Ok(val)
}

fn push_escaped_str(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn push_number(out: &mut String, n: f64) {
    if !n.is_finite() {
        out.push_str("null");
        return;
    }
    if n == 0.0 {
        out.push('0');
        return;
    }
    if n.fract() == 0.0 && n >= -9223372036854775808.0 && n < 9223372036854775808.0 {
        out.push_str(&format!("{}", n as i64));
    } else {
        out.push_str(&format!("{}", n));
    }
}

fn write_compact(out: &mut String, val: &JsonValue) {
    match val {
        JsonValue::Null => out.push_str("null"),
        JsonValue::Bool(true) => out.push_str("true"),
        JsonValue::Bool(false) => out.push_str("false"),
        JsonValue::Number(n) => push_number(out, *n),
        JsonValue::String(s) => push_escaped_str(out, s),
        JsonValue::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_compact(out, item);
            }
            out.push(']');
        }
        JsonValue::Object(map) => {
            out.push('{');
            for (i, (k, v)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_escaped_str(out, k);
                out.push(':');
                write_compact(out, v);
            }
            out.push('}');
        }
    }
}

fn push_indent(out: &mut String, depth: usize) {
    for _ in 0..depth {
        out.push_str("  ");
    }
}

fn write_pretty(out: &mut String, val: &JsonValue, depth: usize) {
    match val {
        JsonValue::Null => out.push_str("null"),
        JsonValue::Bool(true) => out.push_str("true"),
        JsonValue::Bool(false) => out.push_str("false"),
        JsonValue::Number(n) => push_number(out, *n),
        JsonValue::String(s) => push_escaped_str(out, s),
        JsonValue::Array(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push_str("[\n");
            for (i, item) in items.iter().enumerate() {
                push_indent(out, depth + 1);
                write_pretty(out, item, depth + 1);
                if i + 1 < items.len() {
                    out.push(',');
                }
                out.push('\n');
            }
            push_indent(out, depth);
            out.push(']');
        }
        JsonValue::Object(map) => {
            if map.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push_str("{\n");
            let len = map.len();
            for (i, (k, v)) in map.iter().enumerate() {
                push_indent(out, depth + 1);
                push_escaped_str(out, k);
                out.push_str(": ");
                write_pretty(out, v, depth + 1);
                if i + 1 < len {
                    out.push(',');
                }
                out.push('\n');
            }
            push_indent(out, depth);
            out.push('}');
        }
    }
}

pub fn to_string_compact(val: &JsonValue) -> String {
    let mut out = String::new();
    write_compact(&mut out, val);
    out
}

pub fn to_string_pretty(val: &JsonValue) -> String {
    let mut out = String::new();
    write_pretty(&mut out, val, 0);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_bom_and_primitives() {
        let v = parse("\u{feff} {\"a\": null, \"b\": true, \"c\": -42, \"d\": 3.5e1} ").unwrap();
        assert_eq!(v.get("a"), Some(&JsonValue::Null));
        assert_eq!(v.get("b").and_then(|x| x.as_bool()), Some(true));
        assert_eq!(v.get("c").and_then(|x| x.as_i64()), Some(-42));
        assert_eq!(v.get("d").and_then(|x| x.as_f64()), Some(35.0));
    }

    #[test]
    fn parses_surrogate_pairs_and_escapes() {
        let v = parse(r#""\uD83D\uDE80\n\t\"\\""#).unwrap();
        assert_eq!(v.as_str(), Some("🚀\n\t\"\\"));
    }

    #[test]
    fn rejects_invalid_json() {
        assert!(parse("").is_err());
        assert!(parse("[1,]").is_err());
        assert!(parse("01").is_err());
        assert!(parse(r#""\uD800""#).is_err());
        assert!(parse("true false").is_err());
    }

    #[test]
    fn pretty_matches_python_sorted_indent2() {
        let mut inner = BTreeMap::new();
        inner.insert("z".to_string(), JsonValue::Number(1.0));
        inner.insert("a".to_string(), JsonValue::Array(vec![JsonValue::Bool(false)]));
        let mut root = BTreeMap::new();
        root.insert("empty".to_string(), JsonValue::Object(BTreeMap::new()));
        root.insert("data".to_string(), JsonValue::Object(inner));
        let val = JsonValue::Object(root);
        let expected = "{\n  \"data\": {\n    \"a\": [\n      false\n    ],\n    \"z\": 1\n  },\n  \"empty\": {}\n}";
        assert_eq!(to_string_pretty(&val), expected);
    }
}
