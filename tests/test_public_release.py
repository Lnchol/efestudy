"""Inert negative cases for the public-only CI gate."""

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from checks.public_release import browser_checks, main
from efestudy import output
from efestudy.builder import build_course
from efestudy.search_indexer import write_search_index
from efestudy.validator import validate_dist


class PublicReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "pack"

    def reseal(self):
        # Exercise link validation independently of stale-output detection.
        (self.root / output.MANIFEST).unlink()
        output.seal(self.root, output.PUBLIC, list(output.inventory(self.root)))

    def test_private_pack_stops_before_browser(self):
        course = self.root.parent / "sample"
        (course / "figures").mkdir(parents=True)
        (course / "course.json").write_text("{}")
        (course / "figures/plot.svg").write_text("<svg/>")
        build_course(course, self.root)
        self.assertEqual(validate_dist(self.root), (True, []))
        with patch("checks.public_release.browser_checks") as browser:
            with self.assertRaisesRegex(ValueError, "inventory.*audience"):
                main(self.root)
            browser.assert_not_called()

    def test_rejects_unlisted_and_modified_assets(self):
        build_course(output.DEMO, self.root)
        extra = self.root / "assets/img/extra.svg"
        extra.write_text("<svg/>")
        with self.assertRaisesRegex(ValueError, "inventory.*Unexpected or missing"):
            main(self.root)
        extra.unlink()
        (self.root / "assets/theme.css").write_text("body {}")
        with self.assertRaisesRegex(ValueError, "Unapproved public asset: assets/theme.css"):
            main(self.root)

    def test_public_links_and_search_destinations(self):
        build_course(output.DEMO, self.root)
        page = self.root / "index.html"
        with page.open("a", encoding="utf-8") as stream:
            stream.write("""
                <a href="https://example.invalid/reference">Reference</a>
                <a href="mailto:test@example.invalid">Mail</a>
                <a href="./L3_Slides.html#slide-1">First</a>
                <a href="L3_Study_Report.html?view=1#no-notes-recall">Recall</a>
                <img src="assets/img/diag_pressures.svg" alt="Example">
            """)
        self.reseal()
        self.assertEqual(validate_dist(self.root, public_demo=True), (True, []))
        with page.open("a", encoding="utf-8") as stream:
            stream.write("""
                <img src="https://example.invalid/plot.svg">
                <source srcset="assets/img/diag_pressures.svg 1x, //example.invalid/a.png 2x">
                <a href="%2e%2e/outside">Outside</a>
                <a href="absent.html">Absent</a>
                <a href="#missing">Missing</a>
                <a href="L3_Slides.html#slide-99">Range</a>
            """)
        write_search_index([{"url": "L3_Slides.html#99"}, {"url": "https://example.invalid/"}],
                           self.root / "assets/search-index.js")
        self.reseal()
        ok, errors = validate_dist(self.root, public_demo=True)
        self.assertFalse(ok)
        for expected in ("index.html: img.src must be local", "//example.invalid/a.png", "%2e%2e/outside",
                         "broken local reference 'absent.html'", "missing fragment in '#missing'",
                         "missing fragment in 'L3_Slides.html#slide-99'",
                         "search-index.js: missing fragment in 'L3_Slides.html#99'",
                         "search-index.js: search must be local"):
            self.assertIn(expected, "\n".join(errors))

    def test_stylesheet_references_after_inventory_approval(self):
        build_course(output.DEMO, self.root)
        css = self.root / "assets/theme.css"
        css.write_text("""@import "https://example.invalid/fonts.css";
            /* url(ignored.png) */
            body { background: url('missing.png') }""")
        approved = output.public_inputs()
        approved["templates/assets/theme.css"] = output.approved_digest(css)
        with patch.object(output, "public_inputs", return_value=approved):
            self.reseal()
            ok, errors = validate_dist(self.root, public_demo=True)
        self.assertFalse(ok)
        self.assertIn("assets/theme.css: stylesheet asset must be local", "\n".join(errors))
        self.assertIn("broken local reference 'missing.png'", "\n".join(errors))
        self.assertNotIn("ignored.png", "\n".join(errors))

    @unittest.skipUnless(os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium"),
                         "Chrome unavailable for offline negative fixture")
    def test_browser_reports_mobile_and_accessibility_failures(self):
        self.root.mkdir()
        (self.root / "sample.html").write_text("""<!doctype html><html lang="en"><head>
            <title>Sample</title><style>body { width: 600px }</style></head>
            <body><button></button><img></body></html>""")
        errors = "\n".join(browser_checks(self.root))
        for expected in ("sample.html at 390px: horizontal overflow", "missing alt", "unlabelled control",
                         "missing mobile viewport"):
            self.assertIn(expected, errors)
        self.assertNotIn("820px: horizontal overflow", errors)
