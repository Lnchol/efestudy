//! Command-line interface for efestudy (init, build, validate, serve, update).
//!
//! Pure Rust `std` — zero external dependencies.

use std::path::{Path, PathBuf};

use crate::builder::{build_course, init_course};
use crate::exam_prep::{update_exam_prep, ExamPrepOptions};
use crate::serve::serve_dir;
use crate::validator::validate_dist;
use crate::VERSION;

fn print_main_help() {
    println!(
        "usage: efestudy [-h] [--version] {{init,build,validate,serve,update}} ...\n\n\
         Zero-dependency static HTML5 study-pack generator for STEM courses.\n\n\
         positional arguments:\n\
           {{init,build,validate,serve,update}}\n\
             init                Scaffold a new starter course directory\n\
             build               Build static HTML5 study pack from course.json\n\
             validate            Validate links, tags, math parity, and assets in dist\n\
             serve               Serve a built dist directory over local HTTP\n\
             update              Run incremental exam-prep update (PDF hashing, dedup, snapshot retention)\n\n\
         options:\n\
           -h, --help            show this help message and exit\n\
           --version             show program's version number and exit"
    );
}

fn print_subcommand_help(cmd: &str) {
    match cmd {
        "init" => println!(
            "usage: efestudy init [-h] [--title TITLE] target_dir\n\n\
             Scaffold a new starter course directory\n\n\
             positional arguments:\n\
               target_dir     Target directory for the new course\n\n\
             options:\n\
               -h, --help     show this help message and exit\n\
               --title TITLE  Course title (default: STEM Course Study Pack)"
        ),
        "build" => println!(
            "usage: efestudy build [-h] [-o OUT] [--templates TEMPLATES] [--trust-html-slides] course_dir\n\n\
             Build static HTML5 study pack from course.json\n\n\
             positional arguments:\n\
               course_dir           Path to course directory containing course.json\n\n\
             options:\n\
               -h, --help           show this help message and exit\n\
               -o OUT, --out OUT    Output dist directory (default: <course_dir>/dist)\n\
               --templates DIR      Optional custom templates directory\n\
               --trust-html-slides  Copy reviewed .html/.htm slide decks verbatim"
        ),
        "validate" => println!(
            "usage: efestudy validate [-h] dist_dir\n\n\
             Validate links, tags, math parity, and assets in dist\n\n\
             positional arguments:\n\
               dist_dir    Path to built dist directory\n\n\
             options:\n\
               -h, --help  show this help message and exit"
        ),
        "serve" => println!(
            "usage: efestudy serve [-h] [--host HOST] [--port PORT] dist_dir\n\n\
             Serve a built dist directory over local HTTP\n\n\
             positional arguments:\n\
               dist_dir     Path to built dist directory\n\n\
             options:\n\
               -h, --help   show this help message and exit\n\
               --host HOST  Bind host (default: 127.0.0.1)\n\
               --port PORT  Bind port (default: 8000)"
        ),
        "update" => println!(
            "usage: efestudy update [-h] [--offline] [--snapshot SNAPSHOT] [--pdf-dir PDF_DIR] course_dir\n\n\
             Run incremental exam-prep update (PDF hashing, dedup, snapshot retention)\n\n\
             positional arguments:\n\
               course_dir           Path to course directory\n\n\
             options:\n\
               -h, --help           show this help message and exit\n\
               --offline            Skip remote lookups and retain last verified snapshot\n\
               --snapshot SNAPSHOT  Path to exam-prep.json snapshot (default: <course_dir>/exam-prep.json)\n\
               --pdf-dir PDF_DIR    Optional directory of course PDFs to hash and check for changes"
        ),
        _ => print_main_help(),
    }
}

fn take_opt_value(args: &[String], i: &mut usize, flag: &str) -> Result<String, String> {
    if let Some((_, val)) = args[*i].split_once('=') {
        return Ok(val.to_string());
    }
    if *i + 1 >= args.len() {
        return Err(format!("argument {flag}: expected one argument"));
    }
    *i += 1;
    Ok(args[*i].clone())
}

fn cmd_init(args: &[String]) -> i32 {
    let mut target_dir: Option<String> = None;
    let mut title = "STEM Course Study Pack".to_string();
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "-h" || a == "--help" {
            print_subcommand_help("init");
            return 0;
        } else if a == "--title" || a.starts_with("--title=") {
            match take_opt_value(args, &mut i, "--title") {
                Ok(v) => title = v,
                Err(e) => {
                    eprintln!("efestudy init: error: {e}");
                    return 2;
                }
            }
        } else if a.starts_with('-') {
            eprintln!("efestudy init: error: unrecognized argument: {a}");
            return 2;
        } else if target_dir.is_none() {
            target_dir = Some(a.to_string());
        } else {
            eprintln!("efestudy init: error: unexpected positional argument: {a}");
            return 2;
        }
        i += 1;
    }

    let Some(target) = target_dir else {
        eprintln!("efestudy init: error: the following arguments are required: target_dir");
        return 2;
    };

    let target_path = PathBuf::from(&target);
    if let Err(e) = init_course(&target_path, &title) {
        eprintln!("Error initializing course: {e}");
        return 1;
    }
    let resolved = std::fs::canonicalize(&target_path).unwrap_or_else(|_| target_path.clone());
    println!("Initialized efestudy course '{title}' in {}", resolved.display());
    println!("Next steps:");
    println!("  efestudy build {target}");
    println!("  efestudy validate {}", target_path.join("dist").display());
    0
}

fn cmd_build(args: &[String]) -> i32 {
    let mut course_dir: Option<String> = None;
    let mut out: Option<String> = None;
    let mut templates: Option<String> = None;
    let mut trust_html_slides = false;
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "-h" || a == "--help" {
            print_subcommand_help("build");
            return 0;
        } else if a == "-o" || a == "--out" || a.starts_with("--out=") {
            match take_opt_value(args, &mut i, "--out") {
                Ok(v) => out = Some(v),
                Err(e) => {
                    eprintln!("efestudy build: error: {e}");
                    return 2;
                }
            }
        } else if a == "--templates" || a.starts_with("--templates=") {
            match take_opt_value(args, &mut i, "--templates") {
                Ok(v) => templates = Some(v),
                Err(e) => {
                    eprintln!("efestudy build: error: {e}");
                    return 2;
                }
            }
        } else if a == "--trust-html-slides" {
            trust_html_slides = true;
        } else if a.starts_with('-') {
            eprintln!("efestudy build: error: unrecognized argument: {a}");
            return 2;
        } else if course_dir.is_none() {
            course_dir = Some(a.to_string());
        } else {
            eprintln!("efestudy build: error: unexpected positional argument: {a}");
            return 2;
        }
        i += 1;
    }

    let Some(cdir) = course_dir else {
        eprintln!("efestudy build: error: the following arguments are required: course_dir");
        return 2;
    };

    let course_path = PathBuf::from(&cdir);
    let out_path = out
        .map(PathBuf::from)
        .unwrap_or_else(|| course_path.join("dist"));
    let templates_path = templates.map(PathBuf::from);

    match build_course(
        &course_path,
        &out_path,
        templates_path.as_deref(),
        trust_html_slides,
    ) {
        Ok(summary) => {
            println!("Output audience: {}", summary.audience);
            println!(
                "Built {} HTML pages -> {}",
                summary.pages.len(),
                summary.out_dir
            );
            for page in &summary.pages {
                println!("  - {page}");
            }
            println!(
                "Copied {} assets, {} figures; indexed {} search entries.",
                summary.assets.len(),
                summary.figures.len(),
                summary.search_records
            );
            0
        }
        Err(e) => {
            eprintln!("Build failed: {e}");
            1
        }
    }
}

fn cmd_validate(args: &[String]) -> i32 {
    let mut dist_dir: Option<String> = None;
    for a in args {
        if a == "-h" || a == "--help" {
            print_subcommand_help("validate");
            return 0;
        } else if a.starts_with('-') {
            eprintln!("efestudy validate: error: unrecognized argument: {a}");
            return 2;
        } else if dist_dir.is_none() {
            dist_dir = Some(a.clone());
        } else {
            eprintln!("efestudy validate: error: unexpected positional argument: {a}");
            return 2;
        }
    }

    let Some(dir) = dist_dir else {
        eprintln!("efestudy validate: error: the following arguments are required: dist_dir");
        return 2;
    };

    let dist_path = PathBuf::from(&dir);
    let resolved = std::fs::canonicalize(&dist_path).unwrap_or_else(|_| dist_path.clone());
    let (ok, errors) = validate_dist(&dist_path);
    if ok {
        println!("VALIDATION PASSED: {} (0 errors)", resolved.display());
        0
    } else {
        eprintln!(
            "VALIDATION FAILED: {} ({} error(s))",
            resolved.display(),
            errors.len()
        );
        for err in &errors {
            eprintln!("  - {err}");
        }
        1
    }
}

fn cmd_serve(args: &[String]) -> i32 {
    let mut dist_dir: Option<String> = None;
    let mut host = "127.0.0.1".to_string();
    let mut port: u16 = 8000;
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "-h" || a == "--help" {
            print_subcommand_help("serve");
            return 0;
        } else if a == "--host" || a.starts_with("--host=") {
            match take_opt_value(args, &mut i, "--host") {
                Ok(v) => host = v,
                Err(e) => {
                    eprintln!("efestudy serve: error: {e}");
                    return 2;
                }
            }
        } else if a == "--port" || a.starts_with("--port=") {
            match take_opt_value(args, &mut i, "--port") {
                Ok(v) => match v.parse::<u16>() {
                    Ok(p) => port = p,
                    Err(_) => {
                        eprintln!("efestudy serve: error: invalid port value: {v}");
                        return 2;
                    }
                },
                Err(e) => {
                    eprintln!("efestudy serve: error: {e}");
                    return 2;
                }
            }
        } else if a.starts_with('-') {
            eprintln!("efestudy serve: error: unrecognized argument: {a}");
            return 2;
        } else if dist_dir.is_none() {
            dist_dir = Some(a.to_string());
        } else {
            eprintln!("efestudy serve: error: unexpected positional argument: {a}");
            return 2;
        }
        i += 1;
    }

    let Some(dir) = dist_dir else {
        eprintln!("efestudy serve: error: the following arguments are required: dist_dir");
        return 2;
    };

    let dist_path = Path::new(&dir);
    if !dist_path.is_dir() {
        eprintln!("Error: directory does not exist: {}", dist_path.display());
        return 1;
    }

    if let Err(e) = serve_dir(dist_path, &host, port) {
        eprintln!("Server error: {e}");
        return 1;
    }
    0
}

fn cmd_update(args: &[String]) -> i32 {
    let mut course_dir: Option<String> = None;
    let mut offline = false;
    let mut snapshot: Option<String> = None;
    let mut pdf_dir: Option<String> = None;
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "-h" || a == "--help" {
            print_subcommand_help("update");
            return 0;
        } else if a == "--offline" {
            offline = true;
        } else if a == "--snapshot" || a.starts_with("--snapshot=") {
            match take_opt_value(args, &mut i, "--snapshot") {
                Ok(v) => snapshot = Some(v),
                Err(e) => {
                    eprintln!("efestudy update: error: {e}");
                    return 2;
                }
            }
        } else if a == "--pdf-dir" || a.starts_with("--pdf-dir=") {
            match take_opt_value(args, &mut i, "--pdf-dir") {
                Ok(v) => pdf_dir = Some(v),
                Err(e) => {
                    eprintln!("efestudy update: error: {e}");
                    return 2;
                }
            }
        } else if a.starts_with('-') {
            eprintln!("efestudy update: error: unrecognized argument: {a}");
            return 2;
        } else if course_dir.is_none() {
            course_dir = Some(a.to_string());
        } else {
            eprintln!("efestudy update: error: unexpected positional argument: {a}");
            return 2;
        }
        i += 1;
    }

    let Some(cdir) = course_dir else {
        eprintln!("efestudy update: error: the following arguments are required: course_dir");
        return 2;
    };

    let course_path = PathBuf::from(&cdir);
    let snapshot_path = snapshot
        .map(PathBuf::from)
        .unwrap_or_else(|| course_path.join("exam-prep.json"));
    let pdf_path = pdf_dir.map(PathBuf::from);

    let opts = ExamPrepOptions {
        snapshot_path: Some(snapshot_path.as_path()),
        pdf_dir: pdf_path.as_deref(),
        offline,
        ..Default::default()
    };

    match update_exam_prep(&course_path, opts) {
        Ok(state) => {
            let summary = state
                .get("update_log")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.last())
                .and_then(|entry| entry.get("summary"))
                .and_then(|v| v.as_str())
                .unwrap_or("Done");
            let resolved =
                std::fs::canonicalize(&snapshot_path).unwrap_or_else(|_| snapshot_path.clone());
            println!("Updated exam-prep snapshot: {}", resolved.display());
            println!("  {summary}");
            0
        }
        Err(e) => {
            eprintln!("Exam-prep update failed: {e}");
            1
        }
    }
}

/// Entry point for CLI invocation (expects argv[0] to be program name).
pub fn run(args: &[String]) -> i32 {
    if args.len() <= 1 {
        print_main_help();
        return 2;
    }
    let first = args[1].as_str();
    match first {
        "-h" | "--help" => {
            print_main_help();
            0
        }
        "--version" | "-V" => {
            println!("efestudy {VERSION}");
            0
        }
        "init" => cmd_init(&args[2..]),
        "build" => cmd_build(&args[2..]),
        "validate" => cmd_validate(&args[2..]),
        "serve" => cmd_serve(&args[2..]),
        "update" => cmd_update(&args[2..]),
        other => {
            eprintln!("efestudy: error: unknown command '{other}' (expected init, build, validate, serve, or update)");
            2
        }
    }
}
