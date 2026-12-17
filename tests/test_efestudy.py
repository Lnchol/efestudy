"""Unit and integration tests for efestudy (stdlib unittest only)."""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from efestudy.builder import build_course, init_course
from efestudy.markdown_engine import render_inline, render_markdown
from efestudy.qa_parser import render_qa_markdown
from efestudy.slides_compiler import compile_slides_markdown
from efestudy.validator import validate_dist

REPO_ROOT = Path(__file__).resolve().parent.parent
DEMO_COURSE_DIR = REPO_ROOT / "examples" / "fluids-101"


class TestMarkdownEngine(unittest.TestCase):
    def test_links_keep_safe_destinations_and_inert_labels(self) -> None:
        for url in ("#part", "./notes.html#part", "notes/week%201.html", "https://example.org",
                    "HTTP://example.org:8080", "mailto:reader@example.org", "tel:123"):
            with self.subTest(url=url):
                self.assertEqual(render_inline(f"[Read]({url})"), f'<a href="{url}">Read</a>')
        self.assertEqual(render_inline("[**Read**](page.html?a=1&b=2)"),
                         '<a href="page.html?a=1&amp;b=2"><strong>Read</strong></a>')
        for url in ("custom:chapter", "//example.org", "/root", "file:///notes", "https://[",
                    "https://example.org:bad", "https:chapter", "bad%zz", "notes\tfile", "../outside"):
            with self.subTest(url=url):
                self.assertEqual(render_inline(f"[Read]({url})"), "Read")

    def test_markup_is_text_in_notes_and_slides(self) -> None:
        source = "<svg><title>Diagram</title></svg>\n\n[Read](custom:chapter) $x$"
        for result in (render_markdown(source)[0], compile_slides_markdown(source, {}, {})[0]):
            self.assertIn("&lt;svg&gt;", result)
            self.assertNotIn("<svg>", result)
            self.assertNotIn('href="custom:', result)
            self.assertIn("$x$", result)

    def test_figures_require_local_paths(self) -> None:
        for src in ("figures/plot.svg", "assets/img/plot.svg", "plot.svg"):
            result, _ = render_markdown(f":::figure {src} | Plot")
            self.assertIn('src="assets/img/plot.svg"', result)
        with self.assertRaisesRegex(ValueError, "local image"):
            render_markdown(":::figure https://example.org/plot.svg | Plot")

    def test_math_safe_gfm_table_with_pipes_in_math(self) -> None:
        md = (
            "| Metric | Formula |\n"
            "| --- | --- |\n"
            "| Max Angle Error | $\\max |\\Delta\\theta|$ |\n"
            "| Hysteresis | $\\max |V_{\\text{up}} - V_{\\text{down}}|$ |\n"
        )
        html_out, _ = render_markdown(md)
        self.assertIn('<table class="report-table">', html_out)
        self.assertIn("$\\max |\\Delta\\theta|$", html_out)
        self.assertIn("$\\max |V_{\\text{up}} - V_{\\text{down}}|$", html_out)
        # Ensure each data row has exactly 2 <td> cells (pipes inside $...$ did not split)
        self.assertEqual(html_out.count("<td>"), 4)

    def test_nested_bold_italic_and_math_protection(self) -> None:
        rendered = render_inline(
            "Use ***triple emphasis***, **bold with *italic* inside**, and $a*b*c$."
        )
        self.assertIn("<strong><em>triple emphasis</em></strong>", rendered)
        self.assertIn("<strong>bold with <em>italic</em> inside</strong>", rendered)
        self.assertIn("$a*b*c$", rendered)

    def test_custom_directives_figure_widget_explain(self) -> None:
        md = (
            ":::figure figures/diag_pressures.svg | Static tap vs Pitot nose\n\n"
            ":::widget pressure-mach\n\n"
            ":::explain Why tare before runs?\n"
            "Because $q \\propto U^2$.\n"
            ":::\n"
        )
        html_out, _ = render_markdown(md)
        self.assertIn('class="sci-fig"', html_out)
        self.assertIn('src="assets/img/diag_pressures.svg"', html_out)
        self.assertIn("Static tap vs Pitot nose", html_out)
        self.assertIn('data-widget="pressure-mach"', html_out)
        self.assertIn('<details class="explain"><summary>Why tare before runs?</summary>', html_out)
        self.assertIn("$q \\propto U^2$", html_out)

    def test_figure_directive_supports_explicit_alt_and_async_decoding(self) -> None:
        html_two, _ = render_markdown(":::figure figures/plot.svg | Short caption")
        self.assertIn('alt="Short caption"', html_two)
        self.assertIn('loading="lazy" decoding="async"', html_two)

        html_three, _ = render_markdown(
            ":::figure figures/plot.svg | Caption with $q = \\frac{1}{2}\\rho U^2$ | Accessible alt text for plot"
        )
        self.assertIn('alt="Accessible alt text for plot"', html_three)
        self.assertIn("Caption with $q = \\frac{1}{2}\\rho U^2$", html_three)
        self.assertIn('loading="lazy" decoding="async"', html_three)

    def test_source_directive_verified_missing_and_blocks_private_pdfs(self) -> None:
        md = (
            ":::source L1 Slides · Slide 3 | L1_Slides.html#slide-3 | Hysteresis $|V_{\\text{up}} - V_{\\text{down}}|$\n\n"
            ":::source missing | Original lecture PDF page numbers not supplied\n\n"
            ":::source Private Handout | file:///C:/Users/student/private.pdf | Should never link\n\n"
            ":::source Local PDF | lecture1.pdf\n\n"
            ":::explain Nested provenance\n"
            ":::source L1 Slides · Slide 4 | L1_Slides.html#slide-4\n"
            ":::\n"
        )
        html_out, _ = render_markdown(md)
        self.assertIn('href="L1_Slides.html#slide-3"', html_out)
        self.assertIn("provenance-verified", html_out)
        self.assertIn("$|V_{\\text{up}} - V_{\\text{down}}|$", html_out)
        self.assertIn("Source not supplied", html_out)
        self.assertIn("Original lecture PDF page numbers not supplied", html_out)
        self.assertNotIn("file:///", html_out)
        self.assertNotIn('href="lecture1.pdf"', html_out)
        self.assertIn("Source link omitted", html_out)
        self.assertIn('href="L1_Slides.html#slide-4"', html_out)

    def test_report_quiz_single_and_multiline_and_search_index_exclusion(self) -> None:
        md = (
            "# Pressure Basics\n\n"
            "## Quick Checks\n\n"
            ":::quiz What is $|\\Delta p|$ at stagnation? | SECRET_SINGLE_LINE_ANSWER_4821 $q = \\frac{1}{2}\\rho U^2$.\n\n"
            ":::quiz Multi-line check:\n"
            "State the incompressible threshold for $Ma$.\n"
            "|\n"
            "SECRET_MULTILINE_ANSWER_7392: $Ma < 0.30$ keeps density change below 5%.\n"
            ":::\n"
        )
        html_out, _ = render_markdown(md)
        self.assertEqual(html_out.count('class="report-quiz"'), 2)
        self.assertEqual(html_out.count('aria-expanded="false"'), 2)
        self.assertEqual(html_out.count(">Show model answer</button>"), 2)
        self.assertIn('class="report-quiz-answer" id="report-quiz-answer-1" hidden', html_out)
        self.assertIn('class="report-quiz-answer" id="report-quiz-answer-2" hidden', html_out)
        self.assertIn("$|\\Delta p|$", html_out)
        self.assertIn("SECRET_SINGLE_LINE_ANSWER_4821", html_out)
        self.assertIn("SECRET_MULTILINE_ANSWER_7392", html_out)

        # Verify built search-index.js excludes hidden model answers while preserving question text
        with tempfile.TemporaryDirectory() as tmp:
            course_dir = Path(tmp) / "course"
            out_dir = Path(tmp) / "dist"
            init_course(course_dir, "Quiz Search Test")
            (course_dir / "L1_Study_Report.md").write_text(md, encoding="utf-8")
            build_course(course_dir, out_dir)
            idx_text = (out_dir / "assets" / "search-index.js").read_text(encoding="utf-8")
            self.assertNotIn("SECRET_SINGLE_LINE_ANSWER_4821", idx_text)
            self.assertNotIn("SECRET_MULTILINE_ANSWER_7392", idx_text)
            self.assertIn("stagnation", idx_text)
            self.assertIn("incompressible threshold", idx_text)

    def test_evidence_directive_all_tiers_and_link_safety(self) -> None:
        md = (
            ":::evidence official | Mock Exam Q2 | L1_Slides.html#slide-2 | Directly tests $|\\Delta p|$ balance.\n\n"
            ":::evidence recollection | WS2024 Protocol | https://forum.example.org/t/123 | Reported as 10-point derivation.\n\n"
            ":::evidence prediction | High-yield topic | Lecture 3 PDF p. 14 | Emphasized across two problem sets.\n\n"
            ":::evidence official | Private PDF | file:///C:/Users/student/exam.pdf | Must not link local PDF.\n"
        )
        html_out, _ = render_markdown(md)
        self.assertIn('data-evidence-tier="official"', html_out)
        self.assertIn('data-evidence-tier="recollection"', html_out)
        self.assertIn('data-evidence-tier="prediction"', html_out)
        self.assertIn("evidence-badge-official", html_out)
        self.assertIn("evidence-badge-recollection", html_out)
        self.assertIn("evidence-badge-prediction", html_out)
        self.assertIn('href="L1_Slides.html#slide-2"', html_out)
        self.assertIn('href="https://forum.example.org/t/123" rel="noopener noreferrer"', html_out)
        self.assertIn('<span class="evidence-source">Lecture 3 PDF p. 14</span>', html_out)
        self.assertNotIn('href="file:///', html_out)
        with self.assertRaisesRegex(ValueError, "Unsupported evidence tier"):
            render_markdown(":::evidence rumor | Bad tier | ref | nope")

    def test_figure_kind_badges_source_and_illustrative(self) -> None:
        md = (
            ":::figure[source] figures/plot.svg | Measured $C_p(x)$ curve from Lecture 2 p. 9\n\n"
            ":::figure figures/schematic.svg | Control volume diagram | Alt for CV | illustrative\n\n"
            ":::figure figures/reused.svg | Reused graph | kind=source\n\n"
            ":::figure figures/plain.svg | Plain caption without kind\n"
        )
        html_out, _ = render_markdown(md)
        self.assertIn('data-figure-kind="source"', html_out)
        self.assertIn('class="fig-kind-badge fig-kind-badge-source">Source figure</span>', html_out)
        self.assertIn('data-figure-kind="illustrative"', html_out)
        self.assertIn('class="fig-kind-badge fig-kind-badge-illustrative">Illustrative schematic</span>', html_out)
        self.assertIn('alt="Alt for CV"', html_out)
        # Plain figure has no figure-kind badge
        self.assertEqual(html_out.count("fig-kind-badge-source"), 2)
        self.assertEqual(html_out.count("fig-kind-badge-illustrative"), 1)


class TestSlidesAndQAParsers(unittest.TestCase):
    def test_slides_quiz_and_directives(self) -> None:
        md = (
            ":::kicker Slide 1 · Check\n"
            "# Pitot Basics\n\n"
            ":::fund Key Law\n"
            "$q = \\frac{1}{2}\\rho U^2$\n"
            ":::\n\n"
            ":::quiz What is $|\\Delta p|$? | It is dynamic pressure $q$.\n"
            "---\n"
            "# Slide Two\n"
            ":::grid-2\n"
            "Left column\n"
            "::col::\n"
            "Right column\n"
            ":::\n"
        )
        html_out, records = compile_slides_markdown(
            md,
            lecture_meta={"id": "L1", "title": "Pitot"},
            course_meta={"title": "Demo"},
        )
        self.assertEqual(len(records), 2)
        self.assertIn('class="quiz-card"', html_out)
        self.assertIn("What is $|\\Delta p|$?", html_out)
        self.assertIn("It is dynamic pressure $q$.", html_out)
        self.assertIn("What is", records[0]["text"])
        self.assertNotIn("It is dynamic pressure", records[0]["text"])
        self.assertNotIn("It is dynamic pressure", records[0]["snippet"])
        self.assertIn('class="grid-2"', html_out)
        self.assertIn('class="box-fund"', html_out)

    def test_slides_figure_kind_badges_source_and_illustrative(self) -> None:
        md = (
            ":::kicker Slide 1 · Figures\n"
            "# Annotated Visuals\n\n"
            ":::figure[source] figures/measured.png | Source figure from lecture PDF\n\n"
            "---\n"
            "# Illustrative Diagram\n\n"
            ":::figure[illustrative] figures/schematic.svg | Concept schematic — not measured data\n"
        )
        html_out, records = compile_slides_markdown(
            md,
            lecture_meta={"id": "L1", "title": "Visuals"},
            course_meta={"title": "Demo"},
        )
        self.assertEqual(len(records), 2)
        self.assertIn("fig-kind-badge-source", html_out)
        self.assertIn("Source figure", html_out)
        self.assertIn("fig-kind-badge-illustrative", html_out)
        self.assertIn("Illustrative schematic", html_out)

    def test_qa_what_how_why_tier_counts(self) -> None:
        qa_text = (DEMO_COURSE_DIR / "L1_Exam_Questions.md").read_text(encoding="utf-8")
        html_out, cards = render_qa_markdown(qa_text, "L1")
        self.assertEqual(len(cards), 9)
        self.assertIn("All (9)", html_out)
        self.assertIn("What Is This? (3)", html_out)
        self.assertIn("How Did We Achieve This? (3)", html_out)
        self.assertIn("Why Did We Write This? (3)", html_out)

        qa_text_l2 = (DEMO_COURSE_DIR / "L2_Exam_Questions.md").read_text(encoding="utf-8")
        html_out_l2, cards_l2 = render_qa_markdown(qa_text_l2, "L2")
        self.assertEqual(len(cards_l2), 9)
        self.assertIn("All (9)", html_out_l2)
        self.assertIn("What Is This? (3)", html_out_l2)
        self.assertIn("How Did We Achieve This? (3)", html_out_l2)
        self.assertIn("Why Did We Write This? (3)", html_out_l2)


class TestEndToEndBuilds(unittest.TestCase):
    def test_slide_trust_does_not_authorize_html_in_figures(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            course = Path(tmp)
            (course / "course.json").write_text("{}")
            (course / "figures").mkdir()
            (course / "figures" / "notes.HTML").write_text("<p>Notes</p>")
            with self.assertRaisesRegex(ValueError, "HTML is not a figure"):
                build_course(course, course / "out", trust_html_slides=True)
            self.assertFalse((course / "out").exists())

    def test_output_urls_and_final_html_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            course = Path(tmp)
            out = course / "out"
            for config in ({"lectures": [{"id": "custom:chapter"}]},
                           {"primer": {"output": "//example.org"}}):
                (course / "course.json").write_text(json.dumps(config))
                with self.assertRaisesRegex(ValueError, "local page"):
                    build_course(course, out)
            build_course(DEMO_COURSE_DIR, out)
            (out / "sample.html").write_text('<a href="https://[">Reference</a>')
            ok, errors = validate_dist(out)
            self.assertFalse(ok)
            self.assertTrue(any("malformed reference" in error for error in errors))

    def test_html_decks_require_build_time_trust(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            course = Path(tmp)
            out = course / "out"
            deck = '<section class="slide" data-title="Example">Sample text</section>'
            for name in ("L1_Slides.html", "custom.htm", "other.txt"):
                (course / name).write_text(deck, encoding="utf-8")
            for name in (None, "custom.htm", "other.txt"):
                lecture = {"id": "L1", "slides": name}
                (course / "course.json").write_text(json.dumps({"lectures": [lecture]}))
                with self.assertRaises(ValueError):
                    build_course(course, out)
                self.assertFalse(out.exists())
            with self.assertRaises(ValueError):
                build_course(course, out, trust_html_slides=True)
            (course / "course.json").write_text(json.dumps({"lectures": [{"id": "L1"}]}))
            build_course(course, out, trust_html_slides=True)
            self.assertEqual((out / "L1_Slides.html").read_text(), deck)
            self.assertIn("Sample text", (out / "assets/search-index.js").read_text(encoding="utf-8"))
            (course / "L1_Slides.md").write_text("# Safe deck")
            build_course(course, out)
            self.assertIn("<h2>Safe deck</h2>", (out / "L1_Slides.html").read_text(encoding="utf-8"))

    def test_init_build_validate_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            course_dir = Path(tmp) / "starter-course"
            dist_dir = Path(tmp) / "starter-dist"

            init_course(course_dir, "Starter Engineering Course")
            self.assertTrue((course_dir / "course.json").is_file())

            summary = build_course(course_dir, dist_dir)
            self.assertIn("index.html", summary["pages"])
            self.assertGreaterEqual(summary["search_records"], 1)

            ok, errors = validate_dist(dist_dir)
            self.assertTrue(ok, f"Validation failed with errors: {errors}")
            self.assertEqual(errors, [])

    def test_build_and_validate_fluids_101_demo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "fluids-dist"
            summary = build_course(DEMO_COURSE_DIR, dist_dir)

            expected_pages = {
                "index.html",
                "00_Fundamentals_Primer.html",
                "L1_Study_Report.html",
                "L1_Slides.html",
                "L1_Exam_Questions.html",
                "L2_Study_Report.html",
                "L2_Slides.html",
                "L2_Exam_Questions.html",
                "L3_Study_Report.html",
                "L3_Slides.html",
            }
            for page in expected_pages:
                self.assertIn(page, summary["pages"])
                self.assertTrue((dist_dir / page).is_file(), f"Missing built page: {page}")
                html = (dist_dir / page).read_text(encoding="utf-8")
                self.assertIn('href="assets/fonts/fonts.css"', html)
                self.assertNotIn('src="assets/search-index.js"', html)
                self.assertNotRegex(html, r"fonts\.(?:googleapis|gstatic)\.com|cdn\.jsdelivr\.net")

            hub_html = (dist_dir / "index.html").read_text(encoding="utf-8")
            self.assertNotIn("hub-stat-pill--updated", hub_html)
            self.assertNotIn('src="assets/katex/katex.min.js"', hub_html)
            self.assertNotIn('src="assets/deploy-preview.js"', hub_html)
            self.assertIn('src="assets/deploy-preview-loader.js"', hub_html)
            self.assertFalse((dist_dir / "L3_Exam_Questions.html").exists())
            lesson_html = (dist_dir / "L3_Study_Report.html").read_text(encoding="utf-8")
            practice_html = (dist_dir / "L3_Slides.html").read_text(encoding="utf-8")
            self.assertIn('src="assets/katex/contrib/auto-render.min.js"', lesson_html)
            self.assertIn('href="L3_Slides.html#slide-1"', lesson_html)
            self.assertIn('href="L3_Study_Report.html#no-notes-recall"', practice_html)
            self.assertIn('class="reveal-btn" aria-expanded="false"', practice_html)
            self.assertIn('class="study-recall" aria-labelledby="no-notes-recall"', lesson_html)
            self.assertIn('href="#study-notes"', lesson_html)
            # Focus timer assets on all pages; handwriting on every course page
            for page_html in (hub_html, lesson_html, practice_html):
                self.assertIn('href="assets/focus-timer.css"', page_html)
                self.assertIn('src="assets/focus-timer.js"', page_html)
            self.assertIn('href="assets/annotations.css"', lesson_html)
            self.assertIn('src="assets/annotations.js"', lesson_html)
            self.assertIn('data-page-kind="report"', lesson_html)
            self.assertIn('data-lesson-id="experimental-fluid-mechanics-101:L3:report"', lesson_html)
            self.assertRegex(lesson_html, r'data-content-hash="[0-9a-f]{16}"')
            for page in dist_dir.glob("*.html"):
                source = page.read_text(encoding="utf-8")
                for asset in ("annotations.js", "annotations.css"):
                    self.assertEqual(source.count(f'"assets/{asset}"'), 1, page.name)
            # No Pomodoro instructions or printed timing labels in L3
            for banned in ("Pomodoro", "25 min", "15 min", "5 min", "10 min", "Break ("):
                self.assertNotIn(banned, lesson_html)
            # Visual-first pilot: reused schematic + original calibration graph + no-JS figure checks
            self.assertIn('src="assets/img/diag_pressures.svg"', lesson_html)
            self.assertIn('src="assets/img/diag_airspeed_calibration.svg"', lesson_html)
            self.assertIn("Figure-reading check:", lesson_html)
            self.assertGreaterEqual(lesson_html.count('<details class="explain"><summary>Figure-reading check:'), 2)
            oral_html = (dist_dir / "L1_Exam_Questions.html").read_text(encoding="utf-8")
            self.assertNotIn('class="study-recall"', oral_html)
            self.assertIn('data-page-kind="qa"', oral_html)
            self.assertIn('src="assets/focus-timer.js"', oral_html)

            # Brand SVG logo, main menu drawer, active state, and Hub anchor sections
            primer_html = (dist_dir / "00_Fundamentals_Primer.html").read_text(encoding="utf-8")
            l1_report_html = (dist_dir / "L1_Study_Report.html").read_text(encoding="utf-8")
            l1_slides_html = (dist_dir / "L1_Slides.html").read_text(encoding="utf-8")
            for sec_id in ('id="primer"', 'id="lectures"', 'id="cross-course"', 'id="study-progress"'):
                self.assertIn(sec_id, hub_html)
            for page_name, page_html in (
                ("index.html", hub_html),
                ("00_Fundamentals_Primer.html", primer_html),
                ("L1_Study_Report.html", l1_report_html),
                ("L1_Slides.html", l1_slides_html),
                ("L1_Exam_Questions.html", oral_html),
            ):
                self.assertIn('class="brand-mark"', page_html, page_name)
                self.assertIn('id="main-menu-btn"', page_html, page_name)
                self.assertIn('id="main-menu-drawer"', page_html, page_name)
                drawer = page_html.split('id="main-menu-drawer"', 1)[1].split("</aside>", 1)[0]
                self.assertIn(f'href="{page_name}"', drawer, page_name)
                self.assertIn('aria-current="page"', drawer, page_name)
                self.assertEqual(page_html.count("<svg"), page_html.count("</svg>"), page_name)

            for name in ("fonts/fonts.css", "katex/katex.min.css"):
                stylesheet = dist_dir / "assets" / name
                urls = re.findall(r"url\(['\"]?([^'\")]+)", stylesheet.read_text(encoding="utf-8"))
                self.assertTrue(urls)
                for url in urls:
                    self.assertTrue((stylesheet.parent / url).is_file(), url)

            # Verify search-index.js is valid JSON list with non-empty entries
            idx_path = dist_dir / "assets" / "search-index.js"
            raw_idx = idx_path.read_text(encoding="utf-8").strip()
            prefix = "window.EFESTUDY_INDEX = "
            self.assertTrue(raw_idx.startswith(prefix))
            self.assertTrue(raw_idx.endswith(";"))
            payload = json.loads(raw_idx[len(prefix) : -1])
            self.assertIsInstance(payload, list)
            self.assertGreater(len(payload), 10)
            matches = [
                item["url"] for item in payload if "fan-off reading has drifted" in item["text"].lower()
            ]
            self.assertEqual(matches, ["L3_Slides.html#1"])
            practice = next(item for item in payload if item["url"] == "L3_Slides.html#1")
            self.assertNotIn("corrected pressure", practice["snippet"])
            self.assertIn("Does the fan meet the target?", practice["text"])
            self.assertIn("Dimensional check", lesson_html)
            # Cross-check both speeds by scaling from the target pressure.
            target = 0.5 * 1.20 * 10**2
            worked_speed = 10 * math.sqrt(100 * (0.44 - 0.20) / target)
            run_speed = 10 * math.sqrt(100 * (0.80 - 0.26) / target)
            self.assertIn(rf"{worked_speed:.2f}\,\text{{m/s}}", lesson_html)
            answer = practice_html.split('<div class="quiz-answer">', 1)[1].split("</div>", 1)[0]
            for result in (f"{run_speed:.2f}", f"{0.26 + target / 100:.2f}", "Below target", "Common mistake"):
                self.assertIn(result, answer)
                self.assertNotIn(result, practice["text"])
            self.assertNotIn("9.49", raw_idx)
            self.assertEqual(raw_idx.count("\n"), 0)

            ok, errors = validate_dist(dist_dir)
            self.assertTrue(ok, f"Demo validation failed with errors: {errors}")
            self.assertEqual(errors, [])

    def test_provenance_tags_prerequisites_privacy_and_no_duplicate_nav_in_demo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "fluids-demo"
            build_course(DEMO_COURSE_DIR, dist_dir)

            ok, errors = validate_dist(dist_dir, public_demo=True)
            self.assertTrue(ok, f"Public demo validation failed: {errors}")

            hub_html = (dist_dir / "index.html").read_text(encoding="utf-8")
            self.assertNotIn("hub-stat-pill--updated", hub_html)
            l1_html = (dist_dir / "L1_Study_Report.html").read_text(encoding="utf-8")
            l2_html = (dist_dir / "L2_Study_Report.html").read_text(encoding="utf-8")
            l3_html = (dist_dir / "L3_Study_Report.html").read_text(encoding="utf-8")
            primer_html = (dist_dir / "00_Fundamentals_Primer.html").read_text(encoding="utf-8")

            # Verified slide provenance & explicit missing-provenance notices
            self.assertIn('href="L1_Slides.html#slide-3"', l1_html)
            self.assertIn('href="L2_Slides.html#slide-4"', l2_html)
            self.assertIn("Source not supplied", l1_html)
            self.assertIn("Source not supplied", l2_html)
            self.assertIn("Source not supplied", primer_html)
            self.assertIn("Not supplied", l3_html)
            self.assertIn("not supplied in this anonymized demo pack", l1_html.lower())

            # Topic tags & prerequisites rendered cleanly
            self.assertIn('<ul class="topic-tags"', l1_html)
            self.assertIn('<li class="topic-tag">pitot-static</li>', l1_html)
            self.assertIn('<ul class="card-tags"', hub_html)
            self.assertIn("00_Fundamentals_Primer.html#3-static-dynamic-and-total-pressure", l1_html)
            self.assertIn("Basic algebra and Newtonian mechanics", primer_html)

            # Standalone demo renders companion cross-course references without broken ../ hrefs
            self.assertIn("xref-card xref-standalone", hub_html)
            self.assertIn("xref-card xref-standalone", l1_html)
            self.assertIn("Thermodynamics 101", l1_html)
            self.assertNotIn("../thermo-101/", hub_html)
            self.assertNotIn("../thermo-101/", l1_html)
            self.assertNotIn("../signals-101/", l2_html)

            # No duplicate topbar mode tabs or sidebar TOC
            for page_html in (l1_html, l2_html, l3_html, primer_html):
                self.assertEqual(page_html.count('class="mode-tabs"'), 1)
                self.assertEqual(page_html.count('id="report-toc"'), 1)
                toc_block = page_html.split('<aside id="report-toc"', 1)[1].split("</aside>", 1)[0]
                self.assertNotIn("Cross-Course Connections", toc_block)
                self.assertNotIn("Related in This Course", toc_block)

            # Topic tags searchable in search-index.js without raw :::source markers
            raw_idx = (dist_dir / "assets" / "search-index.js").read_text(encoding="utf-8")
            self.assertNotIn(":::source", raw_idx)
            payload = json.loads(raw_idx.removeprefix("window.EFESTUDY_INDEX = ").rstrip(";\n"))
            l1_recs = [r for r in payload if r.get("lecture_id") == "L1"]
            self.assertTrue(l1_recs)
            self.assertTrue(all("pitot-static" in (r.get("tags") or []) for r in l1_recs))

            # Public-build privacy checks across all HTML, search-index.js, and manifest.json
            forbidden = re.compile(
                r"(?i)file:///|[a-z]:[\\/]+users[\\/]+|/(?:users|home)/|href=[\"'][^\"']*\.pdf(?:[#?]|[\"'])"
            )
            for path in (*dist_dir.glob("*.html"), dist_dir / "assets/search-index.js", dist_dir / "manifest.json"):
                text = path.read_text(encoding="utf-8")
                self.assertIsNone(forbidden.search(text), f"Privacy violation in {path.name}")

    def test_multicourse_relative_cross_course_links_and_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            thermo_src = root / "src-thermo"
            fluids_src = root / "src-fluids"
            bundle = root / "bundle"
            thermo_out = bundle / "thermo-101"
            fluids_out = bundle / "fluids-101"
            thermo_src.mkdir()
            fluids_src.mkdir()

            (thermo_src / "course.json").write_text(
                json.dumps(
                    {
                        "title": "Thermodynamics 101",
                        "code": "THERMO-101",
                        "lectures": [
                            {"id": "L1", "title": "Ideal Gas Relations", "report": "L1_Study_Report.md"}
                        ],
                    }
                ),
                encoding="utf-8",
            )
            (thermo_src / "L1_Study_Report.md").write_text(
                "# L1 — Ideal Gas Relations\n\n## Ideal-Gas State\n\n$$\\rho = \\frac{p}{RT}$$\n",
                encoding="utf-8",
            )
            build_course(thermo_src, thermo_out)

            (fluids_src / "course.json").write_text(
                json.dumps(
                    {
                        "title": "Fluid Mechanics 101",
                        "code": "FLUIDS-101",
                        "cross_course": [
                            {
                                "course": "Thermodynamics 101",
                                "course_slug": "thermo-101",
                                "target": "L1_Study_Report.html#ideal-gas-state",
                                "title": "Ideal-Gas State Equation",
                                "relation": "Shared density relation",
                            },
                            {
                                "course": "Unbundled Course 201",
                                "course_slug": "missing-201",
                                "target": "L1_Study_Report.html#intro",
                                "title": "Not Built Yet",
                                "relation": "Should remain non-link companion card",
                            },
                            {
                                "course": "Thermodynamics 101",
                                "course_slug": "thermo-101",
                                "target": "L1_Study_Report.html#missing-anchor",
                                "title": "Missing Anchor Target",
                                "relation": "Should not emit broken fragment link",
                            },
                        ],
                        "lectures": [
                            {
                                "id": "L1",
                                "title": "Pitot Velocity",
                                "report": "L1_Study_Report.md",
                                "tags": ["pitot-static", "ideal-gas"],
                                "cross_course": [
                                    {
                                        "course": "Thermodynamics 101",
                                        "href": "../thermo-101/L1_Study_Report.html#ideal-gas-state",
                                        "title": "Ideal-Gas State Equation",
                                        "relation": "Computes air density",
                                    }
                                ],
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            (fluids_src / "L1_Study_Report.md").write_text(
                "# L1 — Pitot Velocity\n\n## 1. Airspeed\n\n:::source missing | Slide page not supplied\n\n$q = \\frac{1}{2}\\rho U^2$\n",
                encoding="utf-8",
            )
            build_course(fluids_src, fluids_out)

            ok, errors = validate_dist(fluids_out)
            self.assertTrue(ok, f"Multi-course validation failed: {errors}")

            hub_html = (fluids_out / "index.html").read_text(encoding="utf-8")
            report_html = (fluids_out / "L1_Study_Report.html").read_text(encoding="utf-8")
            expected_href = 'href="../thermo-101/L1_Study_Report.html#ideal-gas-state"'
            self.assertIn(expected_href, hub_html)
            self.assertIn(expected_href, report_html)
            self.assertIn("xref-card xref-live", report_html)
            self.assertIn("xref-card xref-standalone", hub_html)
            self.assertNotIn("../missing-201/", hub_html)
            self.assertNotIn("#missing-anchor", hub_html)

            # Validator rejects broken sibling file, broken sibling fragment, PDF target, and ../../ traversal
            bad_cases = (
                ("../thermo-101/Missing.html", "broken cross-course reference"),
                ("../thermo-101/L1_Study_Report.html#wrong-anchor", "missing fragment in cross-course reference"),
                ("../thermo-101/lecture.pdf", "unsupported or malformed reference"),
                ("../../thermo-101/L1_Study_Report.html", "unsupported or malformed reference"),
            )
            original_report = (fluids_out / "L1_Study_Report.html").read_text(encoding="utf-8")
            for bad_href, expected_err in bad_cases:
                with self.subTest(bad_href=bad_href):
                    (fluids_out / "L1_Study_Report.html").write_text(
                        original_report + f'\n<a href="{bad_href}">Bad</a>',
                        encoding="utf-8",
                    )
                    ok, errs = validate_dist(fluids_out)
                    self.assertFalse(ok)
                    self.assertTrue(any(expected_err in e for e in errs), f"Expected {expected_err!r} in {errs}")
            (fluids_out / "L1_Study_Report.html").write_text(original_report, encoding="utf-8")

    @unittest.skipUnless(
        os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium"),
        "Chrome unavailable for offline multi-course browser check",
    )
    def test_multicourse_cross_course_navigation_and_layout_over_file_uri(self) -> None:
        chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
        assert chrome is not None
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            thermo_src = root / "src-thermo"
            fluids_src = root / "src-fluids"
            bundle = root / "bundle"
            thermo_src.mkdir()
            fluids_src.mkdir()

            (thermo_src / "course.json").write_text(
                json.dumps({"title": "Thermodynamics 101", "lectures": [{"id": "L1", "title": "State Law"}]}),
                encoding="utf-8",
            )
            (thermo_src / "L1_Study_Report.md").write_text(
                "# L1 — State Law\n\n## Ideal-Gas State\n\nAir density obeys $\\rho = p/(RT)$.\n",
                encoding="utf-8",
            )
            build_course(thermo_src, bundle / "thermo-101")

            (fluids_src / "course.json").write_text(
                json.dumps(
                    {
                        "title": "Fluid Mechanics 101",
                        "lectures": [
                            {
                                "id": "L1",
                                "title": "Pitot Velocity",
                                "tags": ["pitot-static", "air-density"],
                                "sources": [{"label": "Original PDF pages", "status": "missing", "note": "Not supplied"}],
                                "cross_course": [
                                    {
                                        "course": "Thermodynamics 101",
                                        "course_slug": "thermo-101",
                                        "target": "L1_Study_Report.html#ideal-gas-state",
                                        "title": "Ideal-Gas State Equation",
                                        "relation": "Shared density model",
                                    }
                                ],
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            (fluids_src / "L1_Study_Report.md").write_text(
                "# L1 — Pitot Velocity\n\n## 1. Speed\n\n:::source missing | PDF page not supplied\n\n$U = \\sqrt{2q/\\rho}$.\n",
                encoding="utf-8",
            )
            build_course(fluids_src, bundle / "fluids-101")

            src_page = bundle / "fluids-101" / "L1_Study_Report.html"
            dst_page = bundle / "thermo-101" / "L1_Study_Report.html"
            src_probe = """<script>
            addEventListener('load', () => {
              const link = document.querySelector('a.xref-live');
              const overflowLight = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
              document.documentElement.setAttribute('data-theme', 'dark');
              const overflowDark = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
              parent.postMessage({
                kind: 'source',
                width: innerWidth,
                hasLink: Boolean(link),
                hrefAttr: link ? link.getAttribute('href') : null,
                overflowLight,
                overflowDark,
              }, '*');
              if (link) link.click();
            });
            </script>"""
            dst_probe = """<script>
            addEventListener('load', () => {
              const overflowLight = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
              document.documentElement.setAttribute('data-theme', 'dark');
              const overflowDark = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
              parent.postMessage({
                kind: 'target',
                width: innerWidth,
                pathname: location.pathname,
                hash: location.hash,
                targetExists: Boolean(document.getElementById('ideal-gas-state')),
                overflowLight,
                overflowDark,
              }, '*');
            });
            </script>"""
            src_page.write_text(src_page.read_text(encoding="utf-8").replace("</head>", src_probe + "</head>", 1), encoding="utf-8")
            dst_page.write_text(dst_page.read_text(encoding="utf-8").replace("</head>", dst_probe + "</head>", 1), encoding="utf-8")

            runner = bundle / "runner.html"
            runner.write_text(
                """<!doctype html><body><script>
                const events = [];
                addEventListener('message', e => {
                  if (!e.data || !e.data.kind) return;
                  events.push(e.data);
                  if (events.length === 4) {
                    const pre = document.createElement('pre');
                    pre.id = 'multi-gate';
                    pre.textContent = JSON.stringify(events);
                    document.body.append(pre);
                  }
                });
                for (const [w, h] of [[390, 844], [820, 1180]]) {
                  const frame = document.createElement('iframe');
                  frame.width = w;
                  frame.height = h;
                  frame.src = 'fluids-101/L1_Study_Report.html';
                  document.body.append(frame);
                }
                </script></body>""",
                encoding="utf-8",
            )
            run = subprocess.run(
                [
                    chrome, "--headless", "--no-first-run", "--disable-background-networking",
                    "--host-resolver-rules=MAP * ~NOTFOUND", f"--user-data-dir={tmp}/profile",
                    "--virtual-time-budget=5000", "--dump-dom", runner.as_uri(),
                ],
                capture_output=True,
                timeout=60,
            )
            match = re.search(r'<pre id="multi-gate">(.*?)</pre>', run.stdout.decode("utf-8"), re.S)
            self.assertEqual(run.returncode, 0)
            self.assertIsNotNone(match, "Multi-course Chrome check did not finish")
            assert match is not None
            events = json.loads(match.group(1).replace("&quot;", '"'))
            sources = [e for e in events if e["kind"] == "source"]
            targets = [e for e in events if e["kind"] == "target"]
            self.assertEqual({e["width"] for e in sources}, {390, 820})
            self.assertEqual({e["width"] for e in targets}, {390, 820})
            for src_ev in sources:
                self.assertTrue(src_ev["hasLink"])
                self.assertEqual(src_ev["hrefAttr"], "../thermo-101/L1_Study_Report.html#ideal-gas-state")
                self.assertFalse(src_ev["overflowLight"])
                self.assertFalse(src_ev["overflowDark"])
            for dst_ev in targets:
                self.assertTrue(dst_ev["pathname"].endswith("/thermo-101/L1_Study_Report.html"))
                self.assertEqual(dst_ev["hash"], "#ideal-gas-state")
                self.assertTrue(dst_ev["targetExists"])
                self.assertFalse(dst_ev["overflowLight"])
                self.assertFalse(dst_ev["overflowDark"])

    def test_hub_renders_optional_updated_at(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dist = root / "dist"
            src.mkdir()
            (src / "L1_Study_Report.md").write_text("# 01 · Topic\n\nBody.\n", encoding="utf-8")
            (src / "L1_Slides.md").write_text("# Slide 1\n\nContent.\n", encoding="utf-8")
            (src / "course.json").write_text(
                json.dumps(
                    {
                        "title": "Sample Course",
                        "code": "WiSe 2026/27",
                        "updated_at": "2026-12-16 13:30",
                        "lectures": [
                            {
                                "id": "L1",
                                "title": "Topic",
                                "report": "L1_Study_Report.md",
                                "slides": "L1_Slides.md",
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            build_course(src, dist)
            hub = (dist / "index.html").read_text(encoding="utf-8")
            self.assertIn("Updated 2026-12-16 13:30", hub)


if __name__ == "__main__":
    unittest.main()
