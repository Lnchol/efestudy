//! Multi-threaded HTTP/1.1 static file server for built study packs.

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::thread;

pub fn content_type_for(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "json" => "application/json; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode_path(raw: &str) -> Result<String, u16> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(400);
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| 400u16)?;
            let val = u8::from_str_radix(hex, 16).map_err(|_| 400u16)?;
            if val == 0 {
                return Err(403);
            }
            out.push(val);
            i += 3;
        } else {
            if bytes[i] == 0 {
                return Err(403);
            }
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| 400u16)
}

pub fn resolve_request_path(root: &Path, url_path: &str) -> Result<PathBuf, u16> {
    let canonical_root = fs::canonicalize(root).map_err(|_| 404u16)?;
    let path_only = url_path
        .split('#')
        .next()
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("");
    let decoded = percent_decode_path(path_only)?;
    if decoded.contains('\\') {
        return Err(403);
    }

    let mut candidate = canonical_root.clone();
    for seg in decoded.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(403);
        }
        if seg.contains(':') {
            return Err(403);
        }
        candidate.push(seg);
    }

    // Ensure no ParentDir components exist
    for comp in candidate.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(403);
        }
    }

    let meta = fs::symlink_metadata(&candidate).map_err(|_| 404u16)?;
    if meta.file_type().is_symlink() {
        return Err(403);
    }

    let target = if meta.is_dir() {
        let index = candidate.join("index.html");
        let idx_meta = fs::symlink_metadata(&index).map_err(|_| 404u16)?;
        if idx_meta.file_type().is_symlink() || !idx_meta.is_file() {
            return Err(403);
        }
        index
    } else if meta.is_file() {
        candidate
    } else {
        return Err(404);
    };

    let resolved = fs::canonicalize(&target).map_err(|_| 404u16)?;
    if !resolved.starts_with(&canonical_root) {
        return Err(403);
    }
    Ok(resolved)
}

fn status_reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        500 => "Internal Server Error",
        _ => "Error",
    }
}

fn send_error(stream: &mut TcpStream, code: u16) {
    let reason = status_reason(code);
    let body = format!("{} {}\n", code, reason);
    let resp = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        code,
        reason,
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn handle_client(mut stream: TcpStream, root: &Path) {
    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }

    // Drain headers up to blank line
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if line == "\r\n" || line == "\n" {
                    break;
                }
            }
        }
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");

    if method != "GET" && method != "HEAD" {
        send_error(&mut stream, 405);
        return;
    }

    let file_path = match resolve_request_path(root, target) {
        Ok(p) => p,
        Err(code) => {
            send_error(&mut stream, code);
            return;
        }
    };

    let Ok(mut file) = File::open(&file_path) else {
        send_error(&mut stream, 404);
        return;
    };
    let Ok(meta) = file.metadata() else {
        send_error(&mut stream, 500);
        return;
    };
    let len = meta.len();
    let ctype = content_type_for(&file_path);

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
        ctype, len
    );
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }

    if method == "GET" {
        let mut buf = [0u8; 32768];
        loop {
            match file.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if stream.write_all(&buf[..n]).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    }
    let _ = stream.flush();
}

pub fn serve_dir(dist_dir: &Path, host: &str, port: u16) -> Result<(), String> {
    if !dist_dir.is_dir() {
        return Err(format!("Not a directory: {}", dist_dir.display()));
    }
    let root = Arc::new(
        fs::canonicalize(dist_dir)
            .map_err(|e| format!("Failed to resolve {}: {}", dist_dir.display(), e))?,
    );
    let addr = format!("{}:{}", host, port);
    let listener =
        TcpListener::bind(&addr).map_err(|e| format!("Failed to bind {}: {}", addr, e))?;

    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let root_ref = Arc::clone(&root);
                thread::spawn(move || {
                    handle_client(stream, &root_ref);
                });
            }
            Err(_) => continue,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("efestudy_serve_{}_{}", name, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolves_files_and_rejects_traversal() {
        let dir = make_temp_dir("resolve");
        fs::create_dir_all(dir.join("assets")).unwrap();
        fs::write(dir.join("index.html"), "<h1>Hi</h1>").unwrap();
        fs::write(dir.join("assets").join("app.js"), "console.log(1);").unwrap();

        let p1 = resolve_request_path(&dir, "/").unwrap();
        assert!(p1.ends_with("index.html"));

        let p2 = resolve_request_path(&dir, "/assets/app.js?v=1").unwrap();
        assert!(p2.ends_with("app.js"));
        assert_eq!(content_type_for(&p2), "application/javascript; charset=utf-8");

        assert_eq!(resolve_request_path(&dir, "/../secret.txt"), Err(403));
        assert_eq!(resolve_request_path(&dir, "/%2e%2e/secret.txt"), Err(403));
        assert_eq!(resolve_request_path(&dir, "/missing.html"), Err(404));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn content_types_cover_pack_assets() {
        assert_eq!(content_type_for(Path::new("a.html")), "text/html; charset=utf-8");
        assert_eq!(content_type_for(Path::new("a.css")), "text/css; charset=utf-8");
        assert_eq!(content_type_for(Path::new("a.woff2")), "font/woff2");
        assert_eq!(content_type_for(Path::new("a.svg")), "image/svg+xml");
        assert_eq!(content_type_for(Path::new("a.json")), "application/json; charset=utf-8");
    }
}
