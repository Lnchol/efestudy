"""Local-only boundary and replacement tests for the static builder."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from efestudy import output
from efestudy.builder import build_course
from efestudy.validator import validate_dist


class OutputTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.course = self.root / "sample"
        self.figures = self.course / "figures"
        self.figures.mkdir(parents=True)
        self.out = self.root / "out"
        self.templates = self.root / "templates"
        self.assets = self.templates / "assets"
        self.assets.mkdir(parents=True)
        (self.assets / "theme.css").write_text("body {}")
        self.config({})

    def config(self, data):
        (self.course / "course.json").write_text(json.dumps(data))

    def build(self):
        return build_course(self.course, self.out, self.templates)

    def test_manifest_and_clean_rebuild(self):
        image = self.figures / "plot.svg"
        image.write_text("<svg/>")
        self.config({"lectures": [{"id": "L1"}]})
        (self.course / "L1_Study_Report.md").write_text("# Test")
        self.build()
        manifest = self.out / output.MANIFEST
        first = manifest.read_bytes()
        self.assertEqual(json.loads(first)["audience"], "private")
        self.assertEqual((self.out / "assets/img/plot.svg").read_text(), "<svg/>")
        self.build()
        self.assertEqual(first, manifest.read_bytes())
        self.config({})
        image.unlink()
        self.build()
        self.assertFalse((self.out / "assets/img/plot.svg").exists())
        self.assertFalse((self.out / "L1_Study_Report.html").exists())

    def test_unexpected_files_and_failed_build_preserve_pack(self):
        self.build()
        before = (self.out / output.MANIFEST).read_bytes()
        for path in (self.figures / "notes.pdf", self.figures / ".hidden.png",
                     self.figures / "metadata.json", self.assets / "theme.css.map",
                     self.assets / "search-index.js"):
            with self.subTest(path=path):
                path.write_text("fixture")
                with self.assertRaises(ValueError):
                    self.build()
                path.unlink()
                self.assertEqual(before, (self.out / output.MANIFEST).read_bytes())
        self.assertFalse(list(self.root.glob(".efestudy-*")))

    def test_unmanaged_and_modified_outputs_are_preserved(self):
        self.out.mkdir()
        stray = self.out / "old.html"
        stray.write_text("sample")
        with self.assertRaisesRegex(ValueError, "Missing manifest"):
            self.build()
        self.assertEqual(stray.read_text(), "sample")
        stray.unlink()
        self.build()
        stray.write_text("sample")
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            self.build()
        stray.unlink()
        (self.out / "index.html").write_text("changed")
        with self.assertRaisesRegex(ValueError, "modified"):
            self.build()

    def test_input_and_destination_boundaries(self):
        for config in ({"primer": "../sample.md"}, {"primer": {"output": "../page.html"}},
                       {"lectures": [{"report": str(self.root / "outside.md")}]},
                       {"lectures": [{"qa": "../sample.md"}]},
                       {"lectures": [{"slides": "../deck.md"}]}):
            self.config(config)
            with self.assertRaises(ValueError):
                self.build()
            self.assertFalse(self.out.exists())
        self.config({})
        for dest in (self.course, self.root, self.figures / "out", self.assets / "out"):
            with self.assertRaisesRegex(ValueError, "overlaps"):
                build_course(self.course, dest, self.templates)

    def test_linked_directories(self):
        other = self.root / "other"
        other.mkdir()
        for link in (self.figures / "nested", self.assets / "nested", self.out):
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(other), str(link))
            else:
                link.symlink_to(other, target_is_directory=True)
            try:
                with self.assertRaisesRegex(ValueError, "Linked path"):
                    self.build()
                self.assertEqual(list(other.iterdir()), [])
            finally:
                if os.name == "nt":
                    link.rmdir()
                else:
                    link.unlink()

    def test_hard_linked_source(self):
        (self.figures / "plot.png").hardlink_to(self.assets / "theme.css")
        with self.assertRaisesRegex(ValueError, "Hard-linked"):
            self.build()

    def test_interrupted_replacement_restores_previous_output(self):
        self.build()
        original = (self.out / output.MANIFEST).read_bytes()
        (self.figures / "plot.svg").write_text("<svg/>")
        rename = Path.rename

        def fail_install(path, target):
            if path.name == "pack" and target == self.out:
                raise OSError("fixture install failure")
            return rename(path, target)

        with patch.object(Path, "rename", fail_install):
            with self.assertRaisesRegex(OSError, "fixture install failure"):
                self.build()
        self.assertEqual(original, (self.out / output.MANIFEST).read_bytes())
        self.assertFalse((self.out / "assets/img/plot.svg").exists())

    def test_page_collision(self):
        self.config({"primer": {"file": "intro.md", "output": "index.html"}})
        (self.course / "intro.md").write_text("# Introduction")
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.build()
        self.assertFalse(self.out.exists())

    def test_public_allowlist_and_validation(self):
        build_course(output.DEMO, self.out)
        manifest = self.out / output.MANIFEST
        self.assertEqual(json.loads(manifest.read_bytes())["audience"], "public-demo")
        with self.assertRaisesRegex(ValueError, "audience"):
            self.build()
        index = self.out / "index.html"
        original = index.read_bytes()
        index.write_text('<meta name="author" content="Sample">')
        self.assertTrue(any("metadata" in e for e in validate_dist(self.out)[1]))
        index.write_bytes(original)
        (self.out / "assets/img/extra.png").write_bytes(b"fixture")
        self.assertFalse(validate_dist(self.out)[0])

    def test_unapproved_public_inputs(self):
        with patch.multiple(output, ROOT=self.root, DEMO=self.course, TEMPLATES=self.templates):
            approved = {"templates/assets/theme.css": output.digest(self.assets / "theme.css"),
                        "sample/course.json": output.digest(self.course / "course.json")}
            with patch.object(output, "public_inputs", return_value=approved):
                extra = self.figures / "extra.svg"
                extra.write_text("<svg/>")
                with self.assertRaisesRegex(ValueError, "Unexpected public asset"):
                    self.build()
                extra.unlink()
                self.config({"author": "sample"})
                with self.assertRaisesRegex(ValueError, "Unapproved public input"):
                    self.build()
                self.assertFalse(self.out.exists())
