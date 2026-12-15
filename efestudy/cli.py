"""Command-line interface for efestudy (init, build, validate, serve, update).

Pure Python 3.10+ standard library — zero external dependencies.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import sys
from pathlib import Path
from typing import Optional, Sequence

from efestudy import __version__
from efestudy.builder import build_course, init_course
from efestudy.exam_prep import update_exam_prep
from efestudy.validator import validate_dist


def _cmd_init(args: argparse.Namespace) -> int:
    target_dir = Path(args.target_dir)
    try:
        init_course(target_dir, args.title)
    except Exception as exc:
        print(f"Error initializing course: {exc}", file=sys.stderr)
        return 1
    print(f"Initialized efestudy course '{args.title}' in {target_dir.resolve()}")
    print("Next steps:")
    print(f"  py -3 efestudy.py build {target_dir}")
    print(f"  py -3 efestudy.py validate {target_dir / 'dist'}")
    return 0


def _cmd_build(args: argparse.Namespace) -> int:
    course_dir = Path(args.course_dir)
    out_dir = Path(args.out) if args.out else course_dir / "dist"
    templates_dir = Path(args.templates) if args.templates else None
    try:
        summary = build_course(
            course_dir, out_dir, templates_dir=templates_dir, trust_html_slides=args.trust_html_slides
        )
    except Exception as exc:
        print(f"Build failed: {exc}", file=sys.stderr)
        return 1
    print(f"Output audience: {summary['audience']}")
    print(f"Built {len(summary['pages'])} HTML pages -> {summary['out_dir']}")
    for page in summary["pages"]:
        print(f"  - {page}")
    print(
        f"Copied {len(summary['assets'])} assets, {len(summary['figures'])} figures; "
        f"indexed {summary['search_records']} search entries."
    )
    return 0


def _cmd_validate(args: argparse.Namespace) -> int:
    dist_dir = Path(args.dist_dir)
    ok, errors = validate_dist(dist_dir)
    if ok:
        print(f"VALIDATION PASSED: {dist_dir.resolve()} (0 errors)")
        return 0
    print(f"VALIDATION FAILED: {dist_dir.resolve()} ({len(errors)} error(s))", file=sys.stderr)
    for err in errors:
        print(f"  - {err}", file=sys.stderr)
    return 1


def _cmd_serve(args: argparse.Namespace) -> int:
    dist_dir = Path(args.dist_dir).resolve()
    if not dist_dir.is_dir():
        print(f"Error: directory does not exist: {dist_dir}", file=sys.stderr)
        return 1

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(dist_dir))
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://{args.host}:{args.port}/"
    print(f"Serving {dist_dir} at {url} (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()
    return 0


def _cmd_update(args: argparse.Namespace) -> int:
    course_dir = Path(args.course_dir)
    snapshot_path = Path(args.snapshot) if args.snapshot else course_dir / "exam-prep.json"
    pdf_dir = Path(args.pdf_dir) if args.pdf_dir else None
    try:
        state = update_exam_prep(
            course_dir,
            snapshot_path=snapshot_path,
            pdf_dir=pdf_dir,
            offline=args.offline,
        )
    except Exception as exc:
        print(f"Exam-prep update failed: {exc}", file=sys.stderr)
        return 1
    latest = state["update_log"][-1] if state.get("update_log") else {}
    print(f"Updated exam-prep snapshot: {snapshot_path.resolve()}")
    print(f"  {latest.get('summary', 'Done')}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="efestudy",
        description="Zero-dependency static HTML5 study-pack generator for STEM courses.",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    subparsers = parser.add_subparsers(dest="command", required=True)

    p_init = subparsers.add_parser("init", help="Scaffold a new starter course directory")
    p_init.add_argument("target_dir", help="Target directory for the new course")
    p_init.add_argument("--title", default="STEM Course Study Pack", help="Course title")
    p_init.set_defaults(func=_cmd_init)

    p_build = subparsers.add_parser("build", help="Build static HTML5 study pack from course.json")
    p_build.add_argument("course_dir", help="Path to course directory containing course.json")
    p_build.add_argument("-o", "--out", help="Output dist directory (default: <course_dir>/dist)")
    p_build.add_argument("--templates", help="Optional custom templates directory")
    p_build.add_argument(
        "--trust-html-slides", action="store_true",
        help="Copy reviewed .html/.htm slide decks verbatim, including active content",
    )
    p_build.set_defaults(func=_cmd_build)

    p_val = subparsers.add_parser("validate", help="Validate links, tags, math parity, and assets in dist")
    p_val.add_argument("dist_dir", help="Path to built dist directory")
    p_val.set_defaults(func=_cmd_validate)

    p_serve = subparsers.add_parser("serve", help="Serve a built dist directory over local HTTP")
    p_serve.add_argument("dist_dir", help="Path to built dist directory")
    p_serve.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    p_serve.add_argument("--port", type=int, default=8000, help="Bind port (default: 8000)")
    p_serve.set_defaults(func=_cmd_serve)

    p_update = subparsers.add_parser(
        "update", help="Run incremental exam-prep update (PDF hashing, dedup, snapshot retention)"
    )
    p_update.add_argument("course_dir", help="Path to course directory")
    p_update.add_argument(
        "--offline", action="store_true", help="Skip remote lookups and retain last verified snapshot"
    )
    p_update.add_argument(
        "--snapshot", help="Path to exam-prep.json snapshot (default: <course_dir>/exam-prep.json)"
    )
    p_update.add_argument(
        "--pdf-dir", help="Optional directory of course PDFs to hash and check for changes"
    )
    p_update.set_defaults(func=_cmd_update)

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))
