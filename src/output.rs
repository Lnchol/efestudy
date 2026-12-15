//! Static pack boundaries, public input approval and reproducible inventory.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::json::{self, JsonValue};
use crate::sha256;
use crate::urls::is_windows_device_name;

pub const PUBLIC: &str = "public-demo";
pub const PRIVATE: &str = "private";
pub const MANIFEST: &str = "manifest.json";

const IMAGES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg"];
const STATIC_EXTS: &[&str] = &["css", "js", "woff", "woff2", "ttf"];
const FONT_EXTS: &[&str] = &["ttf", "woff", "woff2"];

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

pub fn repo_root() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors() {
            if anc.join("efestudy").join("public-demo.sha256").is_file()
                || anc.join("Cargo.toml").is_file()
            {
                return anc.to_path_buf();
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for anc in cwd.ancestors() {
            if anc.join("efestudy").join("public-demo.sha256").is_file()
                || anc.join("Cargo.toml").is_file()
            {
                return anc.to_path_buf();
            }
        }
        return cwd;
    }
    PathBuf::from(".")
}

fn check_node_metadata(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Failed to stat {}: {}", path.display(), e))?;
    if meta.file_type().is_symlink() {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("<unknown>");
        return Err(format!("Linked path is forbidden: {}", name));
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("<unknown>");
            return Err(format!("Linked path is forbidden: {}", name));
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.is_file() && meta.nlink() > 1 {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("<unknown>");
            return Err(format!("Hard-linked file is forbidden: {}", name));
        }
    }
    Ok(meta)
}

pub fn checked_path(path: &Path) -> Result<PathBuf, String> {
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| format!("Failed to get cwd: {}", e))?
            .join(path)
    };

    for comp in abs.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Parent traversal in build path".to_string());
        }
    }

    let ancestors: Vec<&Path> = abs.ancestors().collect();
    let mut deepest_existing: Option<PathBuf> = None;
    let mut missing_tail: Vec<std::ffi::OsString> = Vec::new();

    for anc in ancestors.into_iter().rev() {
        match fs::symlink_metadata(anc) {
            Ok(_) => {
                check_node_metadata(anc)?;
                deepest_existing = Some(anc.to_path_buf());
                missing_tail.clear();
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if let Some(name) = anc.file_name() {
                    missing_tail.push(name.to_os_string());
                }
            }
            Err(e) => {
                return Err(format!("Failed to inspect {}: {}", anc.display(), e));
            }
        }
    }

    if let Some(existing) = deepest_existing {
        let mut resolved = fs::canonicalize(&existing)
            .map_err(|e| format!("Failed to canonicalize {}: {}", existing.display(), e))?;
        for part in missing_tail {
            resolved.push(part);
        }
        Ok(resolved)
    } else {
        Ok(abs)
    }
}

pub fn safe_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.contains('\\') || name.contains(':') || name.starts_with('/') {
        return Err(format!("Unsafe relative path: {:?}", name));
    }
    for part in name.split('/') {
        if part.is_empty()
            || part.starts_with('.')
            || part.ends_with(' ')
            || part.ends_with('.')
            || is_windows_device_name(part)
        {
            return Err(format!("Unsafe relative path: {:?}", name));
        }
    }
    Ok(())
}

pub fn source(root: &Path, name: &str, suffixes: &[&str]) -> Result<PathBuf, String> {
    safe_name(name)?;
    let canon_root = checked_path(root)?;
    let path = checked_path(&canon_root.join(name))?;
    if !path.starts_with(&canon_root) {
        return Err(format!("Unexpected course source: {}", name));
    }
    let ext_with_dot = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e.to_ascii_lowercase()))
        .unwrap_or_default();
    if !suffixes
        .iter()
        .any(|s| s.eq_ignore_ascii_case(&ext_with_dot))
    {
        return Err(format!("Unexpected course source: {}", name));
    }
    if path.exists() && !path.is_file() {
        return Err(format!("Expected regular file: {}", name));
    }
    Ok(path)
}

fn walk_inventory(
    root: &Path,
    folder: &Path,
    files: &mut BTreeMap<String, PathBuf>,
) -> Result<(), String> {
    let mut entries: Vec<PathBuf> = fs::read_dir(folder)
        .map_err(|e| format!("Failed to read {}: {}", folder.display(), e))?
        .filter_map(|res| res.ok().map(|e| e.path()))
        .collect();
    entries.sort();

    for item in entries {
        let name = item
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| format!("Invalid UTF-8 filename in {}", folder.display()))?;
        safe_name(name)?;
        let meta = check_node_metadata(&item)?;
        let resolved = fs::canonicalize(&item)
            .map_err(|e| format!("Failed to canonicalize {}: {}", item.display(), e))?;
        if !resolved.starts_with(root) {
            return Err(format!("Path outside root: {}", name));
        }
        if meta.is_dir() {
            walk_inventory(root, &resolved, files)?;
        } else if meta.is_file() {
            let rel = resolved
                .strip_prefix(root)
                .map_err(|_| format!("Path outside root: {}", name))?;
            let rel_posix = rel
                .iter()
                .map(|c| c.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            files.insert(rel_posix, resolved);
        } else {
            return Err(format!("Unexpected file type: {}", name));
        }
    }
    Ok(())
}

pub fn inventory(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut files = BTreeMap::new();
    let canon_root = checked_path(root)?;
    if canon_root.exists() {
        walk_inventory(&canon_root, &canon_root, &mut files)?;
    }
    Ok(files)
}

fn is_license_or_legal(filename: &str) -> bool {
    let base = filename.strip_suffix(".txt").unwrap_or(filename);
    base == "LICENSE"
        || base == "LEGAL"
        || base.ends_with("-LICENSE")
        || base.ends_with(".LICENSE")
        || base.ends_with("-LEGAL")
        || base.ends_with(".LEGAL")
}

pub fn check_asset(name: &str, figures: bool) -> Result<(), String> {
    let path = Path::new(name);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if figures {
        if matches!(ext.as_str(), "html" | "htm" | "xhtml") {
            return Err(format!("HTML is not a figure: {}", name));
        }
        if !IMAGES.contains(&ext.as_str()) {
            return Err(format!("Unexpected figure: {}", name));
        }
    } else {
        let lower = name.to_ascii_lowercase();
        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if lower.starts_with("img/")
            || lower == "search-index.js"
            || (!STATIC_EXTS.contains(&ext.as_str()) && !is_license_or_legal(file_name))
        {
            return Err(format!("Unexpected template asset: {}", name));
        }
    }
    Ok(())
}

pub fn destination(root: &Path, name: &str) -> Result<PathBuf, String> {
    safe_name(name)?;
    let canon_root = checked_path(root)?;
    let target = checked_path(&canon_root.join(name))?;
    if !target.starts_with(&canon_root) || target.exists() {
        return Err(format!("Unsafe or duplicate destination: {}", name));
    }
    Ok(target)
}

pub fn copy_assets(root: &Path, dest: &Path, figures: bool) -> Result<Vec<String>, String> {
    let files = inventory(root)?;
    let mut copied = Vec::with_capacity(files.len());
    for (name, item) in &files {
        check_asset(name, figures)?;
        let target = destination(dest, name)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create {}: {}", parent.display(), e))?;
        }
        fs::copy(item, &target)
            .map_err(|e| format!("Failed to copy {} to {}: {}", item.display(), target.display(), e))?;
        copied.push(name.clone());
    }
    Ok(copied)
}

pub fn digest(path: &Path) -> Result<String, String> {
    sha256::sha256_file(path)
}

pub fn approved_digest(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if FONT_EXTS.contains(&ext.as_str()) {
        return digest(path);
    }
    let bytes =
        fs::read(path).map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
    let mut normalized = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
            normalized.push(b'\n');
            i += 2;
        } else {
            normalized.push(bytes[i]);
            i += 1;
        }
    }
    Ok(sha256::sha256_hex(&normalized))
}

pub fn public_inputs(repo_root: &Path) -> Result<BTreeMap<String, String>, String> {
    let policy_path = checked_path(&repo_root.join("efestudy").join("public-demo.sha256"))?;
    let text = fs::read_to_string(&policy_path)
        .map_err(|e| format!("Failed to read {}: {}", policy_path.display(), e))?;
    let mut map = BTreeMap::new();
    for line in text.lines() {
        if line.is_empty() {
            continue;
        }
        let (checksum, name) = line
            .split_once("  ")
            .ok_or_else(|| format!("Malformed checksum line in {}", policy_path.display()))?;
        map.insert(name.to_string(), checksum.to_string());
    }
    Ok(map)
}

pub fn check_demo(repo_root: &Path, templates: &Path) -> Result<(), String> {
    let canon_root = checked_path(repo_root)?;
    let expected_templates = checked_path(&canon_root.join("templates"))?;
    let canon_templates = checked_path(templates)?;
    if canon_templates != expected_templates {
        return Err("Public demo requires bundled templates".to_string());
    }

    let approved = public_inputs(&canon_root)?;
    let demo_figures = canon_root.join("examples").join("fluids-101").join("figures");
    for folder in [canon_templates.join("assets"), demo_figures] {
        for path in inventory(&folder)?.values() {
            let rel = path
                .strip_prefix(&canon_root)
                .map_err(|_| format!("Unexpected public asset: {}", path.display()))?;
            let rel_posix = rel
                .iter()
                .map(|c| c.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if !approved.contains_key(&rel_posix) {
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                return Err(format!("Unexpected public asset: {}", name));
            }
        }
    }

    for (name, expected) in &approved {
        safe_name(name)?;
        let path = checked_path(&canon_root.join(name))?;
        if !path.is_file() || approved_digest(&path)? != *expected {
            return Err(format!(
                "Unapproved public input or private metadata: {}",
                name
            ));
        }
    }
    Ok(())
}

pub fn contains_private_marker(bytes: &[u8]) -> bool {
    let len = bytes.len();
    let mut i = 0;
    while i < len {
        let b = bytes[i].to_ascii_lowercase();
        // file:///
        if b == b'f'
            && i + 8 <= len
            && bytes[i..i + 8].eq_ignore_ascii_case(b"file:///")
        {
            return true;
        }
        // [a-z]:[\\/]+users[\\/]+
        if b.is_ascii_lowercase() && i + 2 < len && bytes[i + 1] == b':' {
            let mut j = i + 2;
            while j < len && (bytes[j] == b'/' || bytes[j] == b'\\') {
                j += 1;
            }
            if j > i + 2
                && j + 5 < len
                && bytes[j..j + 5].eq_ignore_ascii_case(b"users")
                && (bytes[j + 5] == b'/' || bytes[j + 5] == b'\\')
            {
                return true;
            }
        }
        // /(?:users|home)/
        if b == b'/' {
            if i + 7 <= len && bytes[i..i + 7].eq_ignore_ascii_case(b"/users/") {
                return true;
            }
            if i + 6 <= len && bytes[i..i + 6].eq_ignore_ascii_case(b"/home/") {
                return true;
            }
        }
        // <metadata\b or <meta\s+name=["']author["']
        if b == b'<' {
            if i + 9 <= len && bytes[i..i + 9].eq_ignore_ascii_case(b"<metadata") {
                let next = bytes.get(i + 9).copied();
                let is_word = matches!(next, Some(c) if c.is_ascii_alphanumeric() || c == b'_');
                if !is_word {
                    return true;
                }
            }
            if i + 5 < len && bytes[i..i + 5].eq_ignore_ascii_case(b"<meta") {
                let mut j = i + 5;
                while j < len && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j > i + 5
                    && j + 13 <= len
                    && bytes[j..j + 5].eq_ignore_ascii_case(b"name=")
                {
                    let quote = bytes[j + 5];
                    if (quote == b'"' || quote == b'\'')
                        && bytes[j + 6..j + 12].eq_ignore_ascii_case(b"author")
                        && bytes[j + 12] == quote
                    {
                        return true;
                    }
                }
            }
        }
        i += 1;
    }
    false
}

pub fn manifest(
    repo_root: &Path,
    files: &BTreeMap<String, PathBuf>,
    audience: &str,
) -> Result<JsonValue, String> {
    if audience != PUBLIC && audience != PRIVATE {
        return Err("Unknown output audience".to_string());
    }
    if !files.contains_key("index.html") || !files.contains_key("assets/search-index.js") {
        return Err("Incomplete pack: missing index or search data".to_string());
    }
    for name in files.keys() {
        if let Some(rest) = name.strip_prefix("assets/img/") {
            check_asset(rest, true)?;
        } else if let Some(rest) = name.strip_prefix("assets/") {
            if name != "assets/search-index.js" {
                check_asset(rest, false)?;
            }
        } else if name != "assets/search-index.js" && (name.contains('/') || !name.ends_with(".html"))
        {
            return Err(format!("Unexpected output: {}", name));
        }
    }

    let mut hashes = BTreeMap::new();
    for (name, path) in files {
        hashes.insert(name.clone(), JsonValue::String(digest(path)?));
    }

    if audience == PUBLIC {
        let mut allowed: BTreeSet<String> = BTreeSet::new();
        allowed.insert("index.html".to_string());
        allowed.insert("assets/search-index.js".to_string());

        for (name, checksum) in public_inputs(repo_root)? {
            let asset = if let Some(rest) = name.strip_prefix("templates/") {
                rest.to_string()
            } else if name.contains("/figures/") {
                let fname = Path::new(&name)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("");
                format!("assets/img/{}", fname)
            } else if name.ends_with(".md") {
                let stem = Path::new(&name)
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .unwrap_or("");
                allowed.insert(format!("{}.html", stem));
                continue;
            } else {
                continue;
            };
            allowed.insert(asset.clone());
            let Some(file_path) = files.get(&asset) else {
                return Err(format!("Unapproved public asset: {}", asset));
            };
            if approved_digest(file_path)? != checksum {
                return Err(format!("Unapproved public asset: {}", asset));
            }
        }

        let file_keys: BTreeSet<String> = files.keys().cloned().collect();
        if allowed != file_keys {
            let diff: Vec<String> = allowed.symmetric_difference(&file_keys).cloned().collect();
            return Err(format!("Unexpected or missing public files: {:?}", diff));
        }

        for (name, path) in files {
            if name.ends_with(".html")
                || name.ends_with(".svg")
                || name.ends_with(".js")
                || name.ends_with(".css")
            {
                let bytes = fs::read(path)
                    .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
                if contains_private_marker(&bytes) {
                    return Err(format!("Possible private metadata in {}", name));
                }
            }
        }
    }

    let mut root_obj = BTreeMap::new();
    root_obj.insert("audience".to_string(), JsonValue::String(audience.to_string()));
    root_obj.insert("sha256".to_string(), JsonValue::Object(hashes));
    Ok(JsonValue::Object(root_obj))
}

pub fn seal(
    repo_root: &Path,
    root: &Path,
    audience: &str,
    expected: &[String],
) -> Result<(), String> {
    let files = inventory(root)?;
    let lower_set: BTreeSet<String> = expected.iter().map(|s| s.to_ascii_lowercase()).collect();
    if lower_set.len() != expected.len() {
        return Err("Duplicate output filename".to_string());
    }
    let expected_set: BTreeSet<String> = expected.iter().cloned().collect();
    let file_keys: BTreeSet<String> = files.keys().cloned().collect();
    if file_keys != expected_set {
        let diff: Vec<String> = file_keys.symmetric_difference(&expected_set).cloned().collect();
        return Err(format!("Unexpected or missing output: {:?}", diff));
    }

    let data = manifest(repo_root, &files, audience)?;
    let dest = destination(root, MANIFEST)?;
    let mut text = json::to_string_pretty(&data);
    text.push('\n');
    fs::write(&dest, text.as_bytes())
        .map_err(|e| format!("Failed to write {}: {}", dest.display(), e))?;
    Ok(())
}

pub fn verify(
    repo_root: &Path,
    files: &BTreeMap<String, PathBuf>,
    audience: Option<&str>,
) -> Result<(), String> {
    let Some(manifest_path) = files.get(MANIFEST) else {
        return Err(
            "Missing manifest.json. Use a fresh output directory for legacy builds.".to_string(),
        );
    };
    let text = fs::read_to_string(manifest_path)
        .map_err(|e| format!("Failed to read {}: {}", manifest_path.display(), e))?;
    let saved = json::parse(&text)?;
    let Some(saved_obj) = saved.as_object() else {
        return Err("Invalid manifest or incompatible output audience".to_string());
    };
    let saved_aud = saved_obj
        .get("audience")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Invalid manifest or incompatible output audience".to_string())?;
    if let Some(req_aud) = audience {
        if saved_aud != req_aud {
            return Err("Invalid manifest or incompatible output audience".to_string());
        }
    }

    let mut payload = BTreeMap::new();
    for (k, v) in files {
        if k != MANIFEST {
            payload.insert(k.clone(), v.clone());
        }
    }

    let recorded = saved_obj
        .get("sha256")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            "Unexpected or missing files. Preserve stale output and use a fresh directory."
                .to_string()
        })?;
    let recorded_keys: BTreeSet<&String> = recorded.keys().collect();
    let payload_keys: BTreeSet<&String> = payload.keys().collect();
    if recorded_keys != payload_keys {
        return Err(
            "Unexpected or missing files. Preserve stale output and use a fresh directory."
                .to_string(),
        );
    }

    let recomputed = manifest(repo_root, &payload, saved_aud)?;
    if saved != recomputed {
        return Err(
            "Stale, unexpected or modified output. Preserve it and build to a fresh directory."
                .to_string(),
        );
    }
    Ok(())
}

pub fn atomic_stage_build<F>(
    out: &Path,
    audience: &str,
    repo_root: &Path,
    build_fn: F,
) -> Result<(), String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let parent = out.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create {}: {}", parent.display(), e))?;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let tmp_dir = parent.join(format!(".efestudy-{}-{}", pid, nanos));
    let fresh = tmp_dir.join("pack");
    fs::create_dir_all(&fresh)
        .map_err(|e| format!("Failed to create staging dir {}: {}", fresh.display(), e))?;

    let build_res = (|| -> Result<(), String> {
        build_fn(&fresh)?;
        let fresh_files = inventory(&fresh)?;
        verify(repo_root, &fresh_files, Some(audience))?;
        checked_path(out)?;

        if !out.exists() {
            fs::rename(&fresh, out)
                .map_err(|e| format!("Failed to move staged build to {}: {}", out.display(), e))?;
            return Ok(());
        }

        let has_entries = fs::read_dir(out)
            .map_err(|e| format!("Failed to inspect {}: {}", out.display(), e))?
            .next()
            .is_some();
        if has_entries {
            let existing_files = inventory(out)?;
            verify(repo_root, &existing_files, Some(audience))?;
        }

        let backup = parent.join(format!(".efestudy-{}-{}.previous", pid, nanos));
        if backup.exists() {
            return Err("Backup destination already exists".to_string());
        }
        fs::rename(out, &backup)
            .map_err(|e| format!("Failed to backup {}: {}", out.display(), e))?;
        if let Err(e) = fs::rename(&fresh, out) {
            let _ = fs::rename(&backup, out);
            return Err(format!("Failed to install staged build: {}", e));
        }
        let _ = fs::remove_dir_all(&backup);
        Ok(())
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    build_res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_name_rejects_unsafe_paths() {
        assert!(safe_name("assets/report.css").is_ok());
        assert!(safe_name("index.html").is_ok());
        assert!(safe_name("").is_err());
        assert!(safe_name("../x.html").is_err());
        assert!(safe_name(".hidden").is_err());
        assert!(safe_name("con.html").is_err());
        assert!(safe_name("dir\\file.txt").is_err());
        assert!(safe_name("C:file.txt").is_err());
        assert!(safe_name("trailing.").is_err());
    }

    #[test]
    fn detects_private_markers() {
        assert!(contains_private_marker(b"href=\"file:///C:/docs\""));
        assert!(contains_private_marker(b"C:\\Users\\alice\\notes"));
        assert!(contains_private_marker(b"/home/bob/course"));
        assert!(contains_private_marker(b"<metadata>secret</metadata>"));
        assert!(contains_private_marker(b"<meta name=\"author\" content=\"x\">"));
        assert!(!contains_private_marker(b"<meta name=\"viewport\" content=\"width=device-width\">"));
    }

    #[test]
    fn seal_and_verify_private_pack() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("efestudy_out_test_{}", nanos));
        fs::create_dir_all(dir.join("assets")).unwrap();
        fs::write(dir.join("index.html"), "<html></html>").unwrap();
        fs::write(dir.join("assets").join("search-index.js"), "window.SEARCH=[];").unwrap();

        let expected = vec![
            "index.html".to_string(),
            "assets/search-index.js".to_string(),
        ];
        let root = repo_root();
        seal(&root, &dir, PRIVATE, &expected).unwrap();
        let files = inventory(&dir).unwrap();
        verify(&root, &files, Some(PRIVATE)).unwrap();

        // Tampering should fail verify
        fs::write(dir.join("index.html"), "<html>tampered</html>").unwrap();
        let files2 = inventory(&dir).unwrap();
        assert!(verify(&root, &files2, Some(PRIVATE)).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
