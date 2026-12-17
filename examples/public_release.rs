use efestudy::{
    json::{self, JsonValue},
    output, validator,
};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn probe(dist: &Path) -> Result<()> {
    // Refuse private or changed packs before starting a browser.
    let (ok, errors) = validator::validate_dist_with_mode(dist, true);
    if !ok {
        return Err(errors.join("\n").into());
    }
    let dir = env::temp_dir().join(format!(
        "efestudy-check-{}-{}",
        std::process::id(),
        SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos()
    ));
    fs::create_dir(&dir)?;
    let tmp = Scratch(dir);
    let site = tmp.0.join("site");
    let mut pages = Vec::new();
    for (name, src) in output::inventory(dist)? {
        let dst = site.join(&name);
        fs::create_dir_all(dst.parent().unwrap())?;
        fs::copy(src, dst)?;
        if name.ends_with(".html") {
            pages.push(JsonValue::String(name));
        }
    }
    output::verify(
        &output::repo_root(),
        &output::inventory(&site)?,
        Some(output::PUBLIC),
    )?;
    let policy = r#"<meta http-equiv="Content-Security-Policy" content="default-src file: 'unsafe-inline'; connect-src 'none'; base-uri 'none'">"#;
    let script = format!(
        "<script>{}</script></head>",
        include_str!("../checks/probe.js")
    );
    for page in &pages {
        let file = site.join(page.as_str().unwrap());
        let html = fs::read_to_string(&file)?;
        if !html.contains("<head>") || !html.contains("</head>") {
            return Err("Missing head in demo page".into());
        }
        fs::write(
            file,
            html.replacen("<head>", &format!("<head>{policy}"), 1)
                .replacen("</head>", &script, 1),
        )?;
    }
    let runner = site.join("runner.html");
    let names = json::to_string_compact(&JsonValue::Array(pages)).replace('<', "\\u003c");
    fs::write(
        &runner,
        include_str!("../checks/runner.html").replace("PAGES", &names),
    )?;
    let log = tmp.0.join("dom.txt");
    let chrome = env::var_os("CHROME_BIN").unwrap_or_else(|| "google-chrome".into());
    let mut child = Command::new(chrome)
        .args([
            "--headless",
            "--no-first-run",
            "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND",
            "--virtual-time-budget=5000",
            "--dump-dom",
        ])
        .arg(format!(
            "--user-data-dir={}",
            tmp.0.join("profile").display()
        ))
        .arg(runner)
        .stdout(Stdio::from(fs::File::create(&log)?))
        .stderr(Stdio::null())
        .spawn()?;
    let start = Instant::now();
    while child.try_wait()?.is_none() {
        if start.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Offline Chrome check timed out".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    if !child.wait()?.success() {
        return Err("Chrome failed".into());
    }
    let dom = fs::read_to_string(log)?;
    let report = dom
        .split_once("<pre id=\"gate\">")
        .and_then(|(_, s)| s.split_once("</pre>"))
        .ok_or("Missing offline browser results")?
        .0;
    if report != "[]" {
        return Err(format!("Offline browser failures: {report}").into());
    }
    Ok(())
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.len() != 1 {
        return Err("Usage: cargo run --example public_release -- DIST".into());
    }
    probe(Path::new(&args[0]))?;
    println!("Public inventory, links and offline browser checks passed.");
    Ok(())
}
