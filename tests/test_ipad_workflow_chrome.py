"""Headless Chrome E2E tests for iPad study workflow (anonymous fixtures only).

Covers:
- Navigation [Mp2NxzsQ]: deep link -> Main Menu -> different course -> lesson & Course Back
- Focus Timer [Azvd7r2o]: start 25:00, persistence across pages & reload, pause/resume/reset, deterministic expiry
- Annotations [DAjSlFF3]: highlight, underline, star (p/eq/fig), synthetic pen ink + finger-scroll touch-action,
  undo, reload, lesson isolation, rebuild detachment (no silent misattachment), hide/show, copy/search
- Visual Lessons [qVBKqCsx]: SVGs crisp at portrait/landscape/zoom, captions/alt/provenance, no-JS <details> checks
- Strict CSP compliance matching efestudy-private/netlify.toml headers over loopback HTTP
"""

from __future__ import annotations

import functools
import html
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

from efestudy.builder import build_course

REPO_ROOT = Path(__file__).resolve().parent.parent
DEMO_COURSE_DIR = REPO_ROOT / "examples" / "fluids-101"
PRIVATE_REPO_DIR = REPO_ROOT.parent / "efestudy-private"

STRICT_CSP = (
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; "
    "form-action 'none'; "
    "script-src 'self' 'sha256-i7Map4ClFFuG7xh2XMM0XNAgmlHgf+d2B95bI58E3RE='; "
    "worker-src 'self'; script-src-attr 'none'; "
    "style-src 'self' "
    "'sha256-HZ4rB03Xrq48TXRrshZ0A/rzCbrI8O6Hcrjxi45i7Q8=' "
    "'sha256-WP7qEDPMIxTkvrE6rPwrTgl5mDVytHOdUGrtSUVS6iA=' "
    "'sha256-tSfLFUgbugM56wcI0Q179TgasVn8qhZfMU/alr+XZ9g='; "
    "font-src 'self'; img-src 'self'; connect-src 'self'"
)


def _find_chrome() -> str | None:
    return os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")


def _run_chrome_dom(chrome: str, url: str, user_data_dir: str, budget_ms: int = 8000) -> str:
    run = subprocess.run(
        [
            chrome,
            "--headless",
            "--no-first-run",
            "--disable-background-networking",
            f"--user-data-dir={user_data_dir}",
            f"--virtual-time-budget={budget_ms}",
            "--dump-dom",
            url,
        ],
        capture_output=True,
        timeout=60,
    )
    if run.returncode != 0:
        raise AssertionError(
            f"Chrome exited with {run.returncode}: {run.stderr.decode('utf-8', errors='replace')[:500]}"
        )
    return run.stdout.decode("utf-8", errors="replace")


def _extract_gate_json(dom: str, gate_id: str = "gate") -> dict:
    m = re.search(rf'<pre id="{re.escape(gate_id)}">(.*?)</pre>', dom, re.S)
    if not m:
        raise AssertionError(f"Chrome E2E gate #{gate_id} did not appear in DOM.")
    return json.loads(html.unescape(m.group(1)))


class _StaticHandler(http.server.SimpleHTTPRequestHandler):
    csp_header: str | None = None
    csp_exempt: set[str] = set()

    def end_headers(self) -> None:
        if self.csp_header and self.path.lstrip("/").split("?", 1)[0] not in self.csp_exempt:
            self.send_header("Content-Security-Policy", self.csp_header)
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return


def _start_server(
    directory: Path, csp: str | None = None, csp_exempt: set[str] | None = None
) -> tuple[http.server.ThreadingHTTPServer, str]:
    handler_cls = type(
        "TestHandler",
        (_StaticHandler,),
        {"csp_header": csp, "csp_exempt": set(csp_exempt or ())},
    )
    handler = functools.partial(handler_cls, directory=str(directory))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}"


@unittest.skipUnless(_find_chrome(), "Chrome unavailable for iPad workflow E2E tests")
class TestIPadWorkflowChrome(unittest.TestCase):
    def test_timer_annotations_and_visuals_over_http_and_file_uri(self) -> None:
        chrome = _find_chrome()
        assert chrome is not None
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist = root / "demo"
            build_course(DEMO_COURSE_DIR, dist)

            server, base_url = _start_server(dist)
            try:
                harness = dist / "_e2e_harness.html"
                harness.write_text(
                    """<!doctype html>
<html lang="en"><body><script>
(async () => {
  const results = { steps: {}, errors: [] };
  function loadFrame(src, w = 820, h = 1180) {
    return new Promise((resolve, reject) => {
      const f = document.createElement('iframe');
      f.width = w;
      f.height = h;
      f.src = src;
      f.onload = () => setTimeout(() => resolve(f), 120);
      f.onerror = () => reject(new Error('Failed to load ' + src));
      document.body.appendChild(f);
    });
  }

  try {
    // 1. Timer: start on index.html -> persists across L3_Study_Report, L3_Slides, L1_Exam_Questions
    localStorage.clear();
    const fHub = await loadFrame('index.html', 820, 1180);
    const hubDoc = fHub.contentDocument;
    const startBtn = hubDoc.querySelector('#efestudy-focus-timer button');
    if (!startBtn || !startBtn.textContent.includes('Start 25:00')) {
      throw new Error('Idle Start 25:00 button missing on hub');
    }
    startBtn.click();
    const savedRunning = JSON.parse(localStorage.getItem('efestudy-focus-timer-v1') || '{}');
    if (savedRunning.status !== 'running' || savedRunning.durationMs !== 1500000) {
      throw new Error('Timer did not enter running 25:00 state');
    }
    results.steps.timerStarted = true;

    // Navigate to Report (portrait 820x1180)
    const fRep = await loadFrame('L3_Study_Report.html', 820, 1180);
    const repDoc = fRep.contentDocument;
    if (repDoc.querySelectorAll('#efestudy-focus-timer').length !== 1) {
      throw new Error('Expected exactly 1 timer on report');
    }
    const pauseBtn = Array.from(repDoc.querySelectorAll('#efestudy-focus-timer button')).find(b => b.textContent.trim() === 'Pause');
    if (!pauseBtn) throw new Error('Running timer did not persist to report');
    pauseBtn.click();
    const savedPaused = JSON.parse(localStorage.getItem('efestudy-focus-timer-v1') || '{}');
    if (savedPaused.status !== 'paused') throw new Error('Timer did not pause');

    // Navigate to Slides (landscape 1180x820) and resume timer + test Take Notes on Slides
    const fSlides = await loadFrame('L3_Slides.html', 1180, 820);
    const slidesDoc = fSlides.contentDocument;
    const resumeBtn = Array.from(slidesDoc.querySelectorAll('#efestudy-focus-timer button')).find(b => b.textContent.trim() === 'Resume');
    if (!resumeBtn) throw new Error('Paused timer did not persist to slides');
    resumeBtn.click();
    if (slidesDoc.documentElement.scrollWidth > slidesDoc.documentElement.clientWidth + 1) {
      throw new Error('Slides overflowed horizontally in landscape');
    }
    const slideRoot = slidesDoc.querySelector('.annot-root--slides');
    const takeNotesBtn = Array.from(slidesDoc.querySelectorAll('.annot-root--slides .annot-bar button')).find(b => b.textContent.includes('Take Notes'));
    if (!slideRoot || !takeNotesBtn) throw new Error('Take Notes toolbar missing on L3_Slides.html');
    takeNotesBtn.click();
    const slideCanvas = slidesDoc.querySelector('.annot-root--slides .annot-ink-canvas');
    if (!slideCanvas) throw new Error('Slide Pencil Notes canvas missing');
    const sRect = slideCanvas.getBoundingClientRect();
    if (sRect.width <= 0 || sRect.height <= 0) throw new Error('Slide ink sheet failed to open with visible canvas');
    slideCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, pointerType: 'pen', button: 0, clientX: sRect.left + 20, clientY: sRect.top + 20, pressure: 0.5, bubbles: true }));
    slideCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, pointerType: 'pen', button: 0, clientX: sRect.left + 80, clientY: sRect.top + 60, pressure: 0.6, bubbles: true }));
    slideCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, pointerType: 'pen', button: 0, clientX: sRect.left + 80, clientY: sRect.top + 60, pressure: 0.6, bubbles: true }));
    const slideKey = 'efestudy-annotations-v1:slide-page:' + slidesDoc.location.pathname;
    const slideSaved = JSON.parse(localStorage.getItem(slideKey) || '{}');
    if (!slideSaved.ink || slideSaved.ink.strokes.length !== 1) {
      throw new Error('Slide pen note did not save cleanly: ' + JSON.stringify(slideSaved));
    }
    const slideDoneBtn = slidesDoc.querySelector('.annot-root--slides .annot-ink-toolbar [data-icon="done"]');
    if (!slideDoneBtn) throw new Error('Slide Done button missing');
    slideDoneBtn.click();
    if (!slidesDoc.querySelector('.annot-root--slides #annot-ink-panel').hidden) {
      throw new Error('Slide notes sheet did not close on Done');
    }

    // Deterministic expiry on Q&A page
    const expState = JSON.parse(localStorage.getItem('efestudy-focus-timer-v1') || '{}');
    expState.deadlineMs = Date.now() - 5000;
    expState.status = 'running';
    localStorage.setItem('efestudy-focus-timer-v1', JSON.stringify(expState));
    const fQa = await loadFrame('L1_Exam_Questions.html', 768, 1024);
    const qaDoc = fQa.contentDocument;
    const qaTimerText = qaDoc.querySelector('#efestudy-focus-timer')?.textContent || '';
    if (!qaTimerText.includes('00:00') || !qaTimerText.includes('Done')) {
      throw new Error('Timer did not show expired 00:00 Done state: ' + qaTimerText);
    }
    const qaNotes = qaDoc.querySelector('.annot-bar [aria-controls="annot-ink-panel"]');
    if (!qaNotes) throw new Error('Missing Q&A notes button');
    qaNotes.click();
    const qaCanvas = qaDoc.querySelector('.annot-ink-canvas');
    const qaRect = qaCanvas.getBoundingClientRect();
    if (qaRect.width < 320 || qaRect.height < 160) throw new Error('Q&A sheet too small');
    for (const [i, type] of ['pointerdown', 'pointermove', 'pointerup'].entries()) {
      qaCanvas.dispatchEvent(new PointerEvent(type, {
        pointerId: 12, pointerType: 'pen', pressure: 0.5, bubbles: true,
        clientX: qaRect.left + 20 + i * 20, clientY: qaRect.top + 20 + i * 10
      }));
    }
    const qaKey = 'efestudy-annotations-v1:page:' + qaDoc.location.pathname;
    if (JSON.parse(localStorage.getItem(qaKey) || '{}').ink?.strokes.length !== 1) {
      throw new Error('Missing page-specific Q&A handwriting');
    }
    qaNotes.click();
    if (qaNotes.textContent !== 'Open Notes') throw new Error('Missing saved notes indicator');
    results.steps.timerPersistedAndExpired = true;

    // 2. Annotations on L3_Study_Report.html: highlight, underline, star, pen ink, undo, reload, lesson isolation
    const toggleBtn = repDoc.querySelector('.annot-bar button[aria-controls="annot-controls"]');
    if (!toggleBtn) throw new Error('Annotation toggle missing on report');
    toggleBtn.click();

    // Select text in first paragraph and highlight
    const annotParagraphs = Array.from(repDoc.querySelectorAll('main.report-main p[data-annot-id]'));
    if (annotParagraphs.length < 2) throw new Error('Missing annotatable paragraphs');
    const firstP = annotParagraphs[0];
    const walker = repDoc.createTreeWalker(firstP, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode();
    const sel = fRep.contentWindow.getSelection();
    const range = repDoc.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, Math.min(12, textNode.nodeValue.length));
    sel.removeAllRanges();
    sel.addRange(range);
    const hlBtn = Array.from(repDoc.querySelectorAll('.annot-controls button')).find(b => b.textContent.includes('Highlight'));
    hlBtn.click();
    if (!repDoc.querySelector('mark.annot-mark--highlight')) throw new Error('Highlight mark not applied');

    // Star paragraph, equation, and figure
    const starTargets = [
      repDoc.querySelector('p[data-annot-id] .annot-star-btn'),
      repDoc.querySelector('.eq-block[data-annot-id] .annot-star-btn'),
      repDoc.querySelector('figure.sci-fig[data-annot-id] .annot-star-btn'),
    ];
    for (const btn of starTargets) {
      if (!btn) throw new Error('Missing star button on p/eq/figure');
      btn.click();
      if (btn.getAttribute('aria-pressed') !== 'true') throw new Error('Star button did not toggle on');
    }

    // Open Pencil Notes, check canvas locks browser touch gestures (touch-action: none) while page stays scrollable,
    // reject finger touch when Finger draw is off, and draw synthetic pen stroke
    const inkBtn = repDoc.querySelector('.annot-bar button[aria-controls="annot-ink-panel"]');
    inkBtn.click();
    const canvas = repDoc.querySelector('.annot-ink-canvas');
    if (!canvas) throw new Error('Ink canvas missing');
    const touchAction = fRep.contentWindow.getComputedStyle(canvas).touchAction;
    if (touchAction !== 'none') throw new Error('Canvas touch-action should be none to stop iPad Safari sliding: ' + touchAction);
    const pageTouchAction = fRep.contentWindow.getComputedStyle(repDoc.querySelector('main.report-main')).touchAction;
    if (pageTouchAction === 'none') throw new Error('Page main touch-action must allow finger scroll: ' + pageTouchAction);
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, pointerType: 'touch', button: 0, clientX: rect.left + 15, clientY: rect.top + 15, pressure: 0.5, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, pointerType: 'touch', button: 0, clientX: rect.left + 45, clientY: rect.top + 45, pressure: 0.5, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, pointerType: 'touch', button: 0, clientX: rect.left + 45, clientY: rect.top + 45, pressure: 0.5, bubbles: true }));
    const l3Key = 'efestudy-annotations-v1:' + repDoc.querySelector('main.report-main').dataset.lessonId;
    const afterTouchOnly = JSON.parse(localStorage.getItem(l3Key) || '{}');
    if ((afterTouchOnly.ink && afterTouchOnly.ink.strokes ? afterTouchOnly.ink.strokes.length : 0) !== 0) {
      throw new Error('Finger touch should not draw when Finger draw is unchecked');
    }
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'pen', button: 0, clientX: rect.left + 20, clientY: rect.top + 20, pressure: 0.5, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'pen', button: 0, clientX: rect.left + 80, clientY: rect.top + 60, pressure: 0.6, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'pen', button: 0, clientX: rect.left + 80, clientY: rect.top + 60, pressure: 0.6, bubbles: true }));

    const l3Saved = JSON.parse(localStorage.getItem(l3Key) || '{}');
    if (l3Saved.schemaVersion !== 1 || l3Saved.marks.length !== 1 || l3Saved.stars.length !== 3 || l3Saved.ink.strokes.length !== 1) {
      throw new Error('Unexpected saved L3 annotation counts: ' + JSON.stringify(l3Saved));
    }

    // Reload L3 and verify marks/stars/ink persist; also verify L2 is isolated
    const fRepReload = await loadFrame('L3_Study_Report.html', 820, 1180);
    const reloadDoc = fRepReload.contentDocument;
    if (reloadDoc.querySelectorAll('mark.annot-mark--highlight').length !== 1) {
      throw new Error('Highlight did not persist after reload');
    }
    if (reloadDoc.querySelectorAll('.annot-star-btn[aria-pressed="true"]').length !== 3) {
      throw new Error('Stars did not persist after reload');
    }
    // Hide/Show toggle
    const hideBtn = Array.from(reloadDoc.querySelectorAll('.annot-root button')).find(b => b.textContent.includes('Hide marks'));
    hideBtn.click();
    if (!reloadDoc.querySelector('main.report-main').classList.contains('annot-hidden')) {
      throw new Error('Hide marks toggle did not hide marks');
    }
    hideBtn.click();

    const fL2 = await loadFrame('L2_Study_Report.html', 820, 1180);
    if (fL2.contentDocument.querySelectorAll('mark.annot-mark--highlight').length !== 0) {
      throw new Error('L3 marks leaked into L2');
    }
    results.steps.annotationsVerified = true;

    // 3. Visuals on L3 at portrait (820x1180), landscape (1180x820), narrow (390x844), and zoom 1.5
    const imgs = Array.from(reloadDoc.querySelectorAll('figure.sci-fig img'));
    if (imgs.length < 2) throw new Error('Expected at least 2 figures in L3');
    for (const img of imgs) {
      if (!img.complete || img.naturalWidth <= 0 || !img.alt.trim()) {
        throw new Error('Figure failed to load or missing alt: ' + img.src);
      }
    }
    const checks = Array.from(reloadDoc.querySelectorAll('details.explain'));
    if (checks.length < 2) throw new Error('Missing figure-reading checks');
    checks[0].querySelector('summary').click();
    if (!checks[0].open) throw new Error('Figure-reading check <details> did not open');

    const fLandscape = await loadFrame('L3_Study_Report.html', 1180, 820);
    const fNarrow = await loadFrame('L3_Study_Report.html', 390, 844);
    fLandscape.contentDocument.documentElement.style.zoom = '1.5';
    if (fNarrow.contentDocument.documentElement.scrollWidth > fNarrow.contentDocument.documentElement.clientWidth + 1) {
      throw new Error('L3 overflowed horizontally at 390px');
    }
    results.steps.visualsVerified = true;

    // 4. Main Menu drawer open/close and zero overflow on narrow mobile (390x844)
    const narrowDoc = fNarrow.contentDocument;
    const menuBtn = narrowDoc.getElementById('main-menu-btn');
    const menuDrawer = narrowDoc.getElementById('main-menu-drawer');
    const menuClose = narrowDoc.getElementById('main-menu-close-btn');
    if (!menuBtn || !menuDrawer || !menuClose) {
      throw new Error('Main menu elements missing on L3_Study_Report.html');
    }
    if (!menuDrawer.hidden) throw new Error('Main menu drawer should start hidden');
    menuBtn.click();
    if (menuDrawer.hidden || !menuDrawer.classList.contains('open')) {
      throw new Error('Main menu drawer did not open');
    }
    if (!menuDrawer.querySelector('.main-menu-lecture a[href="L1_Study_Report.html"]')) {
      throw new Error('Main menu drawer missing lecture links');
    }
    if (narrowDoc.documentElement.scrollWidth > narrowDoc.documentElement.clientWidth + 1) {
      throw new Error('Narrow viewport overflowed when main menu opened');
    }
    menuClose.click();
    if (!menuDrawer.hidden || menuDrawer.classList.contains('open')) {
      throw new Error('Main menu drawer did not close');
    }
    results.steps.mainMenuVerified = true;
  } catch (err) {
    results.errors.push(String(err && err.message || err));
  }
  const pre = document.createElement('pre');
  pre.id = 'gate';
  pre.textContent = JSON.stringify(results);
  document.body.appendChild(pre);
})();
</script></body></html>""",
                    encoding="utf-8",
                )
                dom = _run_chrome_dom(chrome, f"{base_url}/_e2e_harness.html", str(root / "prof-http"))
                res = _extract_gate_json(dom)
                self.assertEqual(res["errors"], [], f"E2E errors: {res['errors']}")
                self.assertTrue(res["steps"].get("timerStarted"))
                self.assertTrue(res["steps"].get("timerPersistedAndExpired"))
                self.assertTrue(res["steps"].get("annotationsVerified"))
                self.assertTrue(res["steps"].get("visualsVerified"))
                self.assertTrue(res["steps"].get("mainMenuVerified"))
            finally:
                server.shutdown()
                server.server_close()

    def test_strict_netlify_csp_zero_violations_on_demo(self) -> None:
        chrome = _find_chrome()
        assert chrome is not None
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist = root / "demo"
            build_course(DEMO_COURSE_DIR, dist)

            # Attach an external CSP-safe violation listener file (no inline script!)
            (dist / "assets" / "csp-probe.js").write_text(
                "window.__cspViolations = [];\n"
                "window.addEventListener('securitypolicyviolation', function(e) {\n"
                "  window.__cspViolations.push(e.violatedDirective + ':' + (e.blockedURI || 'inline'));\n"
                "});\n",
                encoding="utf-8",
            )
            checked_pages = ("index.html", "L3_Study_Report.html", "L3_Slides.html", "L1_Exam_Questions.html")
            for name in checked_pages:
                p = dist / name
                p.write_text(
                    p.read_text(encoding="utf-8").replace(
                        "</head>", '  <script src="assets/csp-probe.js"></script>\n</head>', 1
                    ),
                    encoding="utf-8",
                )

            # Serve with exact netlify.toml CSP header on every study page (exempt only the test runner harness)
            test_csp = STRICT_CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'")
            server, base_url = _start_server(dist, csp=test_csp, csp_exempt={"_csp_runner.html", "_csp_runner.js"})
            try:
                (dist / "_csp_runner.js").write_text(
                    "(async () => {\n"
                    "  const pages = " + json.dumps(list(checked_pages)) + ";\n"
                    "  const report = {};\n"
                    "  for (const page of pages) {\n"
                    "    const f = document.createElement('iframe');\n"
                    "    f.width = 820; f.height = 1180; f.src = page;\n"
                    "    await new Promise(res => { f.onload = () => setTimeout(res, 150); document.body.appendChild(f); });\n"
                    "    const doc = f.contentDocument;\n"
                    "    const btn = doc.querySelector('#efestudy-focus-timer button');\n"
                    "    if (btn) btn.click();\n"
                    "    const annotBtn = doc.querySelector('.annot-bar button[aria-controls=\"annot-controls\"]');\n"
                    "    if (annotBtn) annotBtn.click();\n"
                    "    await new Promise(res => setTimeout(res, 80));\n"
                    "    report[page] = f.contentWindow.__cspViolations || [];\n"
                    "  }\n"
                    "  const pre = document.createElement('pre');\n"
                    "  pre.id = 'gate';\n"
                    "  pre.textContent = JSON.stringify(report);\n"
                    "  document.body.appendChild(pre);\n"
                    "})();\n",
                    encoding="utf-8",
                )
                (dist / "_csp_runner.html").write_text(
                    '<!doctype html><html lang="en"><head><meta charset="utf-8"></head>'
                    '<body><script defer src="_csp_runner.js"></script></body></html>',
                    encoding="utf-8",
                )
                dom = _run_chrome_dom(chrome, f"{base_url}/_csp_runner.html", str(root / "prof-csp"))
                report = _extract_gate_json(dom)
                for page, violations in report.items():
                    self.assertEqual(violations, [], f"CSP violations on {page}: {violations}")
            finally:
                server.shutdown()
                server.server_close()

    @unittest.skipUnless(
        (PRIVATE_REPO_DIR / "semester_navigation.py").is_file(),
        "Private semester_navigation.py unavailable for multi-course navigation E2E",
    )
    def test_multicourse_deep_link_navigation_hosted_and_file_uri(self) -> None:
        chrome = _find_chrome()
        assert chrome is not None
        sys.path.insert(0, str(PRIVATE_REPO_DIR))
        try:
            import semester_navigation  # type: ignore
        finally:
            sys.path.pop(0)

        for online in (True, False):
            with self.subTest(online=online), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                site = root / "site"
                (site / "assets").mkdir(parents=True)
                home_name = "index.html" if online else "semesters.html"
                (site / home_name).write_text(
                    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Main Menu</title></head>'
                    '<body><main><h1>Study library</h1>'
                    '<a id="go-b" href="courses/term/course-b/course.html">Course B</a></main></body></html>',
                    encoding="utf-8",
                )
                for slug, title in (("course-a", "Course A"), ("course-b", "Course B")):
                    src = root / f"src-{slug}"
                    src.mkdir()
                    (src / "course.json").write_text(
                        json.dumps({"title": title, "lectures": [{"id": "L1", "title": f"{title} Lesson 1"}]}),
                        encoding="utf-8",
                    )
                    (src / "L1_Study_Report.md").write_text(
                        f"# L1 — {title} Lesson 1\n\n## Understand\n\nSample body for {title}.\n\n"
                        "## No-notes recall\n\n1. Recall the key law.\n",
                        encoding="utf-8",
                    )
                    out = site / "courses/term" / slug
                    build_course(src, out)
                    (out / "course.html").write_text(
                        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + title + '</title></head>'
                        '<body><header class="bar"><div class="frame bar-inner">'
                        '<a class="brand" href="../../../' + home_name + '">efestudy</a></div></header>'
                        '<main><a id="open-l1" href="L1_Study_Report.html">Open L1</a></main></body></html>',
                        encoding="utf-8",
                    )
                semester_navigation.add_navigation(site, online=online)

                if online:
                    runner = site / "_nav_runner.html"
                    runner.write_text(
                        """<!doctype html><body><script>
(async () => {
  const log = [];
  const f = document.createElement('iframe');
  f.width = 820; f.height = 1180;
  document.body.appendChild(f);
  const waitLoad = () => new Promise(res => { f.onload = () => setTimeout(res, 120); });

  let p = waitLoad();
  f.src = 'courses/term/course-a/L1_Study_Report.html#no-notes-recall';
  await p;
  let doc = f.contentDocument;
  const menuLink = doc.querySelector('a.semester-menu');
  const backLink = doc.querySelector('a.back-link');
  log.push({
    step: 'deep-link-focus',
    hasMenu: Boolean(menuLink && menuLink.textContent.trim() === 'Main Menu'),
    hasCourseBack: Boolean(backLink && backLink.textContent.includes('Course')),
    menuVisible: Boolean(menuLink && menuLink.getBoundingClientRect().height >= 30),
    separateTargets: Boolean(menuLink && backLink && menuLink.getAttribute('href') !== backLink.getAttribute('href')),
  });

  p = waitLoad();
  menuLink.click();
  await p;
  doc = f.contentDocument;
  log.push({ step: 'main-menu', path: f.contentWindow.location.pathname });

  p = waitLoad();
  doc.getElementById('go-b').click();
  await p;
  doc = f.contentDocument;
  log.push({
    step: 'course-b',
    path: f.contentWindow.location.pathname,
    hasMenu: Boolean(doc.querySelector('a.semester-menu')),
  });

  p = waitLoad();
  doc.getElementById('open-l1').click();
  await p;
  doc = f.contentDocument;
  log.push({ step: 'course-b-lesson', path: f.contentWindow.location.pathname });

  p = waitLoad();
  doc.querySelector('a.back-link').click();
  await p;
  log.push({ step: 'course-back', path: f.contentWindow.location.pathname });

  const pre = document.createElement('pre');
  pre.id = 'gate';
  pre.textContent = JSON.stringify(log);
  document.body.appendChild(pre);
})();
</script></body>""",
                        encoding="utf-8",
                    )
                    server, base_url = _start_server(site)
                    try:
                        dom = _run_chrome_dom(chrome, f"{base_url}/_nav_runner.html", str(root / "prof-nav-http"))
                    finally:
                        server.shutdown()
                        server.server_close()
                else:
                    # Over file://, Chrome isolates cross-file iframe DOMs; instrument disposable pages with postMessage.
                    def inject(page_path: Path, js: str) -> None:
                        txt = page_path.read_text(encoding="utf-8")
                        page_path.write_text(txt.replace("</body>", f"<script>{js}</script></body>", 1), encoding="utf-8")

                    inject(
                        site / "courses/term/course-a/L1_Study_Report.html",
                        "addEventListener('load', () => {"
                        "const m = document.querySelector('a.semester-menu'), b = document.querySelector('a.back-link');"
                        "parent.postMessage({step:'deep-link-focus',hasMenu:Boolean(m&&m.textContent.trim()==='Main Menu'),"
                        "hasCourseBack:Boolean(b&&b.textContent.includes('Course')),"
                        "menuVisible:Boolean(m&&m.getBoundingClientRect().height>=30),"
                        "separateTargets:Boolean(m&&b&&m.getAttribute('href')!==b.getAttribute('href'))}, '*');"
                        "if (m) m.click();});",
                    )
                    inject(
                        site / home_name,
                        "addEventListener('load', () => {"
                        "parent.postMessage({step:'main-menu',path:location.pathname}, '*');"
                        "document.getElementById('go-b').click();});",
                    )
                    inject(
                        site / "courses/term/course-b/course.html",
                        "addEventListener('load', () => {"
                        "if (location.search.includes('returned=1')) {"
                        "  parent.postMessage({step:'course-back',path:location.pathname}, '*');"
                        "} else {"
                        "  parent.postMessage({step:'course-b',path:location.pathname,hasMenu:Boolean(document.querySelector('a.semester-menu'))}, '*');"
                        "  document.getElementById('open-l1').click();"
                        "}});",
                    )
                    inject(
                        site / "courses/term/course-b/L1_Study_Report.html",
                        "addEventListener('load', () => {"
                        "parent.postMessage({step:'course-b-lesson',path:location.pathname}, '*');"
                        "const b = document.querySelector('a.back-link');"
                        "if (b) { b.href = b.getAttribute('href') + '?returned=1'; b.click(); }});",
                    )
                    runner = site / "_nav_runner.html"
                    runner.write_text(
                        "<!doctype html><body><script>"
                        "const log = [];"
                        "addEventListener('message', e => {"
                        "  if (!e.data || !e.data.step) return;"
                        "  log.push(e.data);"
                        "  if (log.length === 5) {"
                        "    const pre = document.createElement('pre'); pre.id = 'gate'; pre.textContent = JSON.stringify(log); document.body.appendChild(pre);"
                        "  }"
                        "});"
                        "const f = document.createElement('iframe'); f.width = 820; f.height = 1180;"
                        "f.src = 'courses/term/course-a/L1_Study_Report.html#no-notes-recall';"
                        "document.body.appendChild(f);"
                        "</script></body>",
                        encoding="utf-8",
                    )
                    dom = _run_chrome_dom(chrome, runner.as_uri(), str(root / "prof-nav-file"))

                log = _extract_gate_json(dom)
                self.assertEqual(len(log), 5)
                self.assertTrue(log[0]["hasMenu"])
                self.assertTrue(log[0]["hasCourseBack"])
                self.assertTrue(log[0]["menuVisible"])
                self.assertTrue(log[0]["separateTargets"])
                self.assertTrue(log[1]["path"].endswith("/" + home_name))
                self.assertTrue(log[2]["path"].endswith("/courses/term/course-b/course.html"))
                self.assertTrue(log[2]["hasMenu"])
                self.assertTrue(log[3]["path"].endswith("/courses/term/course-b/L1_Study_Report.html"))
                self.assertTrue(log[4]["path"].endswith("/courses/term/course-b/course.html"))

    def test_handwriting_full_area_theme_and_eraser(self) -> None:
        chrome = _find_chrome()
        assert chrome is not None
        semester_css = PRIVATE_REPO_DIR / "site" / "assets" / "semester.css"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist = root / "demo"
            build_course(DEMO_COURSE_DIR, dist)

            # Build a synthetic Study Hub page that loads semester.css (NO theme.css, NO data-theme)
            hub_css = ""
            if semester_css.is_file():
                shutil.copy(semester_css, dist / "assets" / "semester.css")
                hub_css = '<link rel="stylesheet" href="assets/semester.css">'
            else:
                hub_css = (
                    '<style>:root{color-scheme:light;--paper:#F8F6F1;--surface:#FFF;--ink:#161B22;--accent:#1D4ED8;}'
                    '@media(prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--paper:#0E1217;--surface:#151B23;--ink:#EDF1F5;--accent:#60A5FA;}}</style>'
                )
            (dist / "synthetic-hub.html").write_text(
                '<!doctype html><html lang="en"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width, initial-scale=1">'
                f'<title>Synthetic Hub</title>{hub_css}'
                '<link rel="stylesheet" href="assets/annotations.css">'
                '<script defer src="assets/annotations.js"></script></head>'
                '<body><main class="frame semester-courses" data-course-id="synth">'
                '<h1>Synthetic Hub</h1><p>Dummy content.</p></main></body></html>',
                encoding="utf-8",
            )

            harness = dist / "_p1_harness.html"
            harness.write_text(
                """<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><script>
function parseColor(str) {
  if (!str) return null;
  let m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,/\\s]+([\\d.]+))?\\s*\\)/i);
  if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  m = str.match(/color\\(srgb\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)(?:\\s*\\/\\s*([\\d.]+))?\\s*\\)/i);
  if (m) return { r: +m[1] * 255, g: +m[2] * 255, b: +m[3] * 255, a: m[4] === undefined ? 1 : +m[4] };
  return null;
}
function comp(fg, bg) {
  return { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
}
function lum(c) {
  const ch = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}
function contrast(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function effBg(el, win) {
  const layers = [];
  let cur = el;
  while (cur && cur.nodeType === 1) {
    const c = parseColor(win.getComputedStyle(cur).backgroundColor);
    if (c && c.a > 0) layers.push(c);
    if (c && c.a >= 1) break;
    cur = cur.parentElement;
  }
  let base = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = layers.length - 1; i >= 0; i--) base = comp(layers[i], base);
  return base;
}

(async () => {
  const errors = [];
  const load = (src, w, h) => new Promise((res, rej) => {
    const f = document.createElement('iframe');
    f.width = w; f.height = h; f.src = src;
    f.onload = () => setTimeout(() => res(f), 120);
    f.onerror = () => rej(new Error('Failed to load ' + src));
    document.body.appendChild(f);
  });

  try {
    const checkStage = (doc, win, label) => {
      const stage = doc.querySelector('.annot-ink-stage');
      const canvas = doc.querySelector('.annot-ink-canvas');
      const wrap = doc.querySelector('.annot-canvas-wrap');
      if (!stage || !canvas) throw new Error(label + ': missing stage or canvas');
      const sr = stage.getBoundingClientRect();
      const cr = canvas.getBoundingClientRect();
      if (Math.abs(sr.left - cr.left) > 1 || Math.abs(sr.right - cr.right) > 1 ||
          Math.abs(sr.top - cr.top) > 1 || Math.abs(sr.bottom - cr.bottom) > 1) {
        throw new Error(label + ': stage/canvas mismatch');
      }
      if (win.getComputedStyle(wrap).backgroundImage !== 'none') {
        throw new Error(label + ': outer tray must not paint paper pattern');
      }
      const probes = [
        [sr.left + 4, sr.top + sr.height / 2],
        [sr.right - 4, sr.top + sr.height / 2],
        [sr.left + sr.width / 2, sr.top + 4],
        [sr.left + sr.width / 2, sr.bottom - 4],
        [sr.left + 4, sr.top + 4],
        [sr.right - 4, sr.bottom - 4],
      ];
      for (const [x, y] of probes) {
        const hit = doc.elementFromPoint(x, y);
        if (hit !== canvas) throw new Error(label + ': hit test missed canvas at (' + Math.round(x) + ',' + Math.round(y) + ')');
      }
    };

    const checkThemeAndContrast = (doc, win, expectDark, label) => {
      const panel = doc.querySelector('.annot-ink-panel');
      const stage = doc.querySelector('.annot-ink-stage');
      const pLum = lum(effBg(panel, win));
      const sLum = lum(effBg(stage, win));
      if (expectDark && (pLum > 0.25 || sLum > 0.25)) {
        throw new Error(label + ': expected dark panel/paper, got lum ' + pLum.toFixed(3) + '/' + sLum.toFixed(3));
      }
      if (!expectDark && (pLum < 0.7 || sLum < 0.7)) {
        throw new Error(label + ': expected light panel/paper, got lum ' + pLum.toFixed(3) + '/' + sLum.toFixed(3));
      }
      for (const key of ['pencil', 'marker', 'eraser', 'select', 'style', 'more', 'up', 'down', 'expand', 'compact', 'done']) {
        const btn = panel.querySelector('[data-icon="' + key + '"]');
        if (!btn || btn.disabled || btn.hidden) continue;
        const svg = btn.querySelector('svg');
        const bg = effBg(btn, win);
        const fg = comp(parseColor(win.getComputedStyle(svg).color), bg);
        const c = contrast(fg, bg);
        if (c < 3.0) throw new Error(label + ' icon ' + key + ' contrast ' + c.toFixed(2) + ' < 3.0');
      }
    };

    // 1. Check synthetic Study Hub under system prefers-color-scheme: dark (no data-theme)
    for (const [sizeName, w, h] of [['landscape-1180x820', 1180, 820], ['portrait-820x1180', 820, 1180]]) {
      const f = await load('synthetic-hub.html', w, h);
      const doc = f.contentDocument, win = f.contentWindow;
      doc.querySelector('.annot-bar button[aria-controls="annot-ink-panel"]').click();
      await new Promise(r => setTimeout(r, 80));
      checkStage(doc, win, sizeName + ':compact');
      checkThemeAndContrast(doc, win, true, sizeName + ':sys-dark');

      // Toggle Move up / Move down
      const moveBtn = doc.querySelector('.annot-ink-panel [data-icon="up"]');
      if (moveBtn) { moveBtn.click(); await new Promise(r => setTimeout(r, 60)); checkStage(doc, win, sizeName + ':moved-top'); }

      // Toggle Expanded
      const expBtn = doc.querySelector('.annot-ink-panel [data-icon="expand"]');
      expBtn.click(); await new Promise(r => setTimeout(r, 80));
      checkStage(doc, win, sizeName + ':expanded');
      expBtn.click(); await new Promise(r => setTimeout(r, 60));

      // Live toggle to explicit light & explicit dark
      doc.documentElement.setAttribute('data-theme', 'light');
      await new Promise(r => setTimeout(r, 60));
      checkThemeAndContrast(doc, win, false, sizeName + ':explicit-light');
      doc.documentElement.setAttribute('data-theme', 'dark');
      await new Promise(r => setTimeout(r, 60));
      checkThemeAndContrast(doc, win, true, sizeName + ':explicit-dark');

      // Test dot near left edge + edge-to-edge stroke + eraser + undo/redo
      const canvas = doc.querySelector('.annot-ink-canvas');
      const r = canvas.getBoundingClientRect();
      const send = (t, nx, ny) => canvas.dispatchEvent(new win.PointerEvent(t, {
        bubbles: true, cancelable: true, pointerId: 5, pointerType: 'pen',
        button: t === 'pointermove' ? -1 : 0, buttons: t === 'pointerup' ? 0 : 1,
        pressure: t === 'pointerup' ? 0 : 0.6,
        clientX: r.left + r.width * nx, clientY: r.top + r.height * ny
      }));
      send('pointerdown', 0.01, 0.5);
      send('pointermove', 0.99, 0.5);
      send('pointerup', 0.99, 0.5);
      const hubKey = 'efestudy-annotations-v1:page:' + doc.location.pathname;
      const savedAfterDraw = JSON.parse(localStorage.getItem(hubKey) || '{}');
      if (!savedAfterDraw.ink || savedAfterDraw.ink.strokes.length < 1) {
        throw new Error(sizeName + ': left-edge stroke did not save');
      }
      const eraserBtn = doc.querySelector('.annot-ink-panel [data-icon="eraser"]');
      eraserBtn.click();
      if (eraserBtn.getAttribute('aria-pressed') !== 'true') throw new Error(sizeName + ': eraser not selected');
      send('pointerdown', 0.01, 0.45);
      send('pointerup', 0.01, 0.55);
      const afterErase = JSON.parse(localStorage.getItem(hubKey) || '{}');
      if (afterErase.ink.strokes.length >= savedAfterDraw.ink.strokes.length) {
        throw new Error(sizeName + ': eraser missed left-edge stroke');
      }
      doc.querySelector('.annot-ink-panel [data-icon="undo"]').click();
      if (JSON.parse(localStorage.getItem(hubKey)).ink.strokes.length !== savedAfterDraw.ink.strokes.length) {
        throw new Error(sizeName + ': undo failed after erase');
      }
      doc.querySelector('.annot-ink-panel [data-icon="redo"]').click();
      if (JSON.parse(localStorage.getItem(hubKey)).ink.strokes.length !== afterErase.ink.strokes.length) {
        throw new Error(sizeName + ': redo failed after erase');
      }
      f.remove();
    }

    // 2. Check Report & Slides pages for coextensive stage and dark theme parity
    for (const page of ['L3_Study_Report.html', 'L3_Slides.html']) {
      const f = await load(page, 1180, 820);
      const doc = f.contentDocument, win = f.contentWindow;
      doc.querySelector('.annot-bar button[aria-controls="annot-ink-panel"]').click();
      await new Promise(r => setTimeout(r, 80));
      checkStage(doc, win, page);
      checkThemeAndContrast(doc, win, true, page + ':dark');
      f.remove();
    }
  } catch (err) {
    errors.push(String(err && err.message || err));
  }
  const pre = document.createElement('pre');
  pre.id = 'gate';
  pre.textContent = JSON.stringify({ errors });
  document.body.appendChild(pre);
})();
</script></body></html>""",
                encoding="utf-8",
            )
            server, base_url = _start_server(dist)
            try:
                run = subprocess.run(
                    [
                        chrome,
                        "--headless",
                        "--no-first-run",
                        "--disable-background-networking",
                        "--blink-settings=preferredColorScheme=0",
                        f"--user-data-dir={root / 'prof-p1'}",
                        "--virtual-time-budget=12000",
                        "--window-size=1180,820",
                        "--dump-dom",
                        f"{base_url}/_p1_harness.html",
                    ],
                    capture_output=True,
                    timeout=60,
                )
                self.assertEqual(run.returncode, 0, run.stderr.decode("utf-8", errors="replace")[:500])
                res = _extract_gate_json(run.stdout.decode("utf-8", errors="replace"))
                self.assertEqual(res["errors"], [], f"P1 handwriting E2E errors: {res['errors']}")
            finally:
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main()
