"""Run offline browser smoke checks only after the public manifest passes."""

import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from efestudy import output
from efestudy.validator import validate_dist


def browser_checks(root):
    chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
    if not chrome:
        raise ValueError("Headless Chrome required. Set CHROME_BIN to the browser executable.")
    with tempfile.TemporaryDirectory() as tmp:
        # Instrument a disposable copy. The sealed pack must remain byte-identical.
        site = Path(tmp) / "site"
        shutil.copytree(root, site)
        pages = sorted(p.name for p in site.glob("*.html"))
        probe = Path(__file__).with_name("probe.js").read_text(encoding="utf-8")
        policy = """<meta http-equiv="Content-Security-Policy"
            content="default-src file: 'unsafe-inline'; connect-src 'none'; base-uri 'none'">"""
        for name in pages:
            page = site / name
            text = page.read_text(encoding="utf-8")
            if "<head>" not in text:
                raise ValueError(f"{name}: missing expected <head> for offline browser check")
            instrumented = text.replace("<head>", "<head>" + policy, 1)
            instrumented = instrumented.replace("</head>", f"<script>{probe}</script></head>", 1)
            page.write_text(instrumented, encoding="utf-8")

        runner = site / "runner.html"
        runner.write_text("""<!doctype html><body><script>
          const pending = new Map(), errors = [];
          addEventListener('message', e => {
            if (!pending.has(e.source) || !Array.isArray(e.data)) return;
            const key = pending.get(e.source);
            pending.delete(e.source);
            for (const error of e.data) errors.push(key + ': ' + error);
            if (!pending.size) {
              const result = document.createElement('pre');
              result.id = 'gate';
              result.textContent = JSON.stringify(errors);
              document.body.append(result);
            }
          });
          for (const page of PAGES) for (const [width,height] of [[390,844],[820,1180]]) {
            const frame = document.createElement('iframe');
            frame.width = width;
            frame.height = height;
            frame.src = page + '?width=' + width;
            document.body.append(frame);
            pending.set(frame.contentWindow, page + ' at ' + width + 'px');
          }
        </script>""".replace("PAGES", json.dumps(pages)), encoding="utf-8")
        run = subprocess.run([
            chrome, "--headless", "--no-first-run", "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND", f"--user-data-dir={tmp}/profile",
            "--virtual-time-budget=5000", "--dump-dom", runner.as_uri(),
        ], capture_output=True, timeout=60)
        result = re.search(r'<pre id="gate">(.*?)</pre>', run.stdout.decode("utf-8"), re.S)
        if run.returncode or not result:
            raise ValueError("Offline Chrome probe did not complete. Check browser startup and page scripts.")
        return json.loads(html.unescape(result[1]))


def main(root):
    ok, errors = validate_dist(root, public_demo=True)
    if ok:
        errors = browser_checks(root)
    if errors:
        raise ValueError("\n".join(errors))
    print("Public demo passed inventory, links, offline search, mobile layout and accessibility checks.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python -m checks.public_release DIST")
    try:
        main(Path(sys.argv[1]))
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        sys.exit(f"Public release check failed: {exc}")
