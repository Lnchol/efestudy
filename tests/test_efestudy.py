"""Unit and integration tests for efestudy (stdlib unittest only)."""

from __future__ import annotations

import json
import re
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
            oral_html = (dist_dir / "L1_Exam_Questions.html").read_text(encoding="utf-8")
            self.assertNotIn('class="study-recall"', oral_html)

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
            self.assertIn("9.49", practice_html)
            self.assertNotIn("9.49", raw_idx)
            self.assertEqual(raw_idx.count("\n"), 0)

            ok, errors = validate_dist(dist_dir)
            self.assertTrue(ok, f"Demo validation failed with errors: {errors}")
            self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()
