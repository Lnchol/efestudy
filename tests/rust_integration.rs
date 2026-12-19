use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use efestudy::cli;
use efestudy::serve;
use efestudy::validator;

fn make_temp_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "efestudy_int_{}_{}_{}",
        label,
        std::process::id(),
        nanos
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn assert_strict_csp(dist_dir: &Path) {
    for entry in fs::read_dir(dist_dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) == Some("html") {
            let html = fs::read_to_string(&path).unwrap();
            let lower = html.to_ascii_lowercase();
            assert!(
                !lower.contains("<script>"),
                "Found inline <script> in {}",
                path.display()
            );
            assert!(
                !lower.contains("<style>") && !lower.contains("<style "),
                "Found inline <style> in {}",
                path.display()
            );
            assert!(
                !lower.contains("style=\""),
                "Found inline style=\"...\" in {}",
                path.display()
            );
            assert!(
                !lower.contains("onclick=\""),
                "Found inline onclick=\"...\" in {}",
                path.display()
            );
        }
    }
}

#[test]
fn cli_init_build_validate_roundtrip() {
    let base = make_temp_dir("init_build");
    let course_dir = base.join("starter");
    let dist_dir = base.join("dist");

    let rc_init = cli::run(&[
        "efestudy".to_string(),
        "init".to_string(),
        course_dir.to_string_lossy().into_owned(),
        "--title".to_string(),
        "Thermo Dynamics 101".to_string(),
    ]);
    assert_eq!(rc_init, 0);
    assert!(course_dir.join("course.json").is_file());
    assert!(course_dir.join("00_Fundamentals_Primer.md").is_file());
    assert!(course_dir.join("L1_Study_Report.md").is_file());
    assert!(course_dir.join("L1_Slides.md").is_file());
    assert!(course_dir.join("L1_Exam_Questions.md").is_file());
    let course_config = course_dir.join("course.json");
    let mut config = efestudy::json::parse(&fs::read_to_string(&course_config).unwrap()).unwrap();
    config.as_object_mut().unwrap().insert(
        "id".into(),
        efestudy::json::JsonValue::String("thermo-class".into()),
    );
    fs::write(course_config, efestudy::json::to_string_pretty(&config)).unwrap();

    let rc_build = cli::run(&[
        "efestudy".to_string(),
        "build".to_string(),
        course_dir.to_string_lossy().into_owned(),
        "-o".to_string(),
        dist_dir.to_string_lossy().into_owned(),
    ]);
    assert_eq!(rc_build, 0);
    assert!(dist_dir.join("index.html").is_file());
    assert!(dist_dir.join("00_Fundamentals_Primer.html").is_file());
    assert!(dist_dir.join("L1_Study_Report.html").is_file());
    assert!(dist_dir.join("L1_Slides.html").is_file());
    assert!(dist_dir.join("L1_Exam_Questions.html").is_file());
    assert!(dist_dir.join("manifest.json").is_file());
    for page in ["index.html", "L1_Study_Report.html", "L1_Slides.html"] {
        let html = fs::read_to_string(dist_dir.join(page)).unwrap();
        assert!(html.contains("data-course-id=\"thermo-class\""), "{page}");
    }

    let search_js = fs::read_to_string(dist_dir.join("assets").join("search-index.js")).unwrap();
    assert!(search_js.starts_with("window.EFESTUDY_INDEX = "));
    assert_strict_csp(&dist_dir);

    let rc_val = cli::run(&[
        "efestudy".to_string(),
        "validate".to_string(),
        dist_dir.to_string_lossy().into_owned(),
    ]);
    assert_eq!(rc_val, 0);

    let (ok, errors) = validator::validate_dist(&dist_dir);
    assert!(ok, "Expected 0 validation errors, got: {:?}", errors);

    let _ = fs::remove_dir_all(&base);
}

#[test]
fn cli_build_and_validate_fluids_101_public_demo() {
    let base = make_temp_dir("fluids_demo");
    let dist_dir = base.join("dist");
    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let demo_dir = repo_root.join("examples").join("fluids-101");

    let rc_build = cli::run(&[
        "efestudy".to_string(),
        "build".to_string(),
        demo_dir.to_string_lossy().into_owned(),
        "-o".to_string(),
        dist_dir.to_string_lossy().into_owned(),
    ]);
    assert_eq!(rc_build, 0);
    assert_strict_csp(&dist_dir);

    let manifest = fs::read_to_string(dist_dir.join("manifest.json")).unwrap();
    assert!(manifest.contains("\"public-demo\""));
    for entry in fs::read_dir(&dist_dir).unwrap() {
        let page = entry.unwrap().path();
        if page.extension().is_some_and(|ext| ext == "html") {
            let html = fs::read_to_string(&page).unwrap();
            assert!(!html.contains("deploy-preview"), "{}", page.display());
            assert_eq!(html.matches("id=\"theme-toggle\"").count(), 1);
            let drawer = html.split_once("id=\"main-menu-drawer\"").unwrap().1;
            let drawer = drawer.split_once("</aside>").unwrap().0;
            assert!(drawer.contains("id=\"theme-toggle\""));
            if html.contains("id=\"print-btn\"") {
                assert!(drawer.contains("id=\"print-btn\""));
            }
            for asset in ["annotations.js", "annotations.css", "search.js"] {
                let reference = format!("\"assets/{asset}\"");
                assert_eq!(html.matches(&reference).count(), 1, "{}", page.display());
            }
        }
    }
    assert!(validator::validate_dist_with_mode(&dist_dir, true).0);

    let rc_val = cli::run(&[
        "efestudy".to_string(),
        "validate".to_string(),
        dist_dir.to_string_lossy().into_owned(),
    ]);
    assert_eq!(rc_val, 0);

    fs::write(dist_dir.join("extra.txt"), "unexpected").unwrap();
    assert!(!validator::validate_dist_with_mode(&dist_dir, true).0);
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn cli_update_offline_creates_and_retains_snapshot() {
    let base = make_temp_dir("update_offline");
    let course_dir = base.join("course");
    fs::create_dir_all(&course_dir).unwrap();
    fs::write(
        course_dir.join("course.json"),
        r#"{"title":"Fluids Demo","code":"FL-101","lectures":[]}"#,
    )
    .unwrap();
    let snap_path = course_dir.join("exam-prep.json");

    let rc = cli::run(&[
        "efestudy".to_string(),
        "update".to_string(),
        course_dir.to_string_lossy().into_owned(),
        "--offline".to_string(),
        "--snapshot".to_string(),
        snap_path.to_string_lossy().into_owned(),
    ]);
    assert_eq!(rc, 0);
    assert!(snap_path.is_file());
    let text = fs::read_to_string(&snap_path).unwrap();
    assert!(text.contains("\"schema_version\": 1"));
    assert!(text.contains("offline mode"));

    let _ = fs::remove_dir_all(&base);
}

#[test]
fn serve_loopback_returns_200_and_blocks_traversal() {
    let base = make_temp_dir("serve_http");
    fs::write(base.join("index.html"), "<!DOCTYPE html><h1>Serve OK</h1>").unwrap();

    // Reserve an ephemeral loopback port
    let probe = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = probe.local_addr().unwrap().port();
    drop(probe);

    let serve_root = base.clone();
    thread::spawn(move || {
        let _ = serve::serve_dir(&serve_root, "127.0.0.1", port);
    });

    // Wait briefly for listener to bind
    let mut connected = None;
    for _ in 0..30 {
        if let Ok(s) = TcpStream::connect(("127.0.0.1", port)) {
            connected = Some(s);
            break;
        }
        thread::sleep(Duration::from_millis(25));
    }
    let mut stream = connected.expect("server did not start in time");
    stream
        .write_all(b"GET /index.html HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .unwrap();
    let mut resp = String::new();
    stream.read_to_string(&mut resp).unwrap();
    assert!(
        resp.starts_with("HTTP/1.1 200 OK"),
        "Expected 200 OK, got: {resp}"
    );
    assert!(resp.contains("Serve OK"));

    // Verify path traversal is denied (403 or 404)
    let mut stream2 = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream2
        .write_all(b"GET /../Cargo.toml HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .unwrap();
    let mut resp2 = String::new();
    stream2.read_to_string(&mut resp2).unwrap();
    assert!(
        resp2.starts_with("HTTP/1.1 403") || resp2.starts_with("HTTP/1.1 404"),
        "Expected 403/404 on traversal, got: {resp2}"
    );

    let _ = fs::remove_dir_all(&base);
}
