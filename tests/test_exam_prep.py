"""Unit and CLI tests for the incremental exam-prep update engine (stdlib unittest only)."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import List

from efestudy.exam_prep import (
    SCHEMA_VERSION,
    build_public_queries,
    normalize_exam_term,
    normalize_url,
    update_exam_prep,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def _write_fake_pdf(path: Path, body: bytes, pages: int = 2) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    page_objs = b"\n".join(b"1 0 obj << /Type /Page >> endobj" for _ in range(pages))
    path.write_bytes(b"%PDF-1.4\n" + page_objs + b"\n%" + body + b"\n%%EOF\n")


def _write_anonymized_course(course_dir: Path) -> None:
    course_dir.mkdir(parents=True, exist_ok=True)
    course_json = {
        "course": {
            "id": "thermo-101",
            "code": "MECH-201",
            "title": "Applied Thermodynamics I",
            "aliases": ["Thermo I", "Technical Thermodynamics"],
            "module_codes": ["MECH-201", "TD-101"],
        }
    }
    (course_dir / "course.json").write_text(json.dumps(course_json, indent=2), encoding="utf-8")


class TestExamPrepNormalizationAndPrivacy(unittest.TestCase):
    def test_url_and_exam_term_normalization(self) -> None:
        self.assertEqual(
            normalize_url("HTTPS://Forum.Example.org:443/threads/exam-2024/?utm_source=web&ref=nav&topic=thermo#top"),
            "https://forum.example.org/threads/exam-2024?topic=thermo",
        )
        self.assertEqual(
            normalize_url("https://forum.example.org/threads/exam-2024///?sort=asc&fbclid=xyz"),
            "https://forum.example.org/threads/exam-2024",
        )
        self.assertEqual(normalize_exam_term("WS 2024/25"), "ws2024/25")
        self.assertEqual(normalize_exam_term("Winter 2024-2025"), "ws2024/25")
        self.assertEqual(normalize_exam_term("SoSe 2025"), "ss2025")
        self.assertEqual(normalize_exam_term("unknown"), "unknown")
        self.assertEqual(normalize_exam_term(""), "unknown")
        self.assertEqual(normalize_exam_term(None), "unknown")

    def test_privacy_guard_only_accepts_public_configured_terms(self) -> None:
        queries = build_public_queries(
            "Applied Thermodynamics I",
            aliases=["Thermo I", "thermo i", "Technical Thermodynamics"],
            module_codes=["MECH-201", "TD-101"],
        )
        self.assertEqual(
            queries,
            ["Applied Thermodynamics I", "Thermo I", "Technical Thermodynamics", "MECH-201", "TD-101"],
        )

        # Reject local paths, PDF references, multi-line text, or long private excerpts
        for bad_term in (
            "file:///C:/Users/student/lecture1.pdf",
            r"C:\Users\student\notes.pdf",
            "/Users/student/private/handout.pdf",
            "Lecture_01_Slides.pdf",
            "Line one\nLine two from private PDF",
            "x" * 140,
        ):
            with self.subTest(bad_term=bad_term):
                with self.assertRaisesRegex(ValueError, "Privacy guard"):
                    build_public_queries("Applied Thermodynamics I", aliases=[bad_term])


class TestExamPrepUpdateEngine(unittest.TestCase):
    def test_initial_update_and_second_update_idempotency_and_deduplication(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            course_dir = root / "course"
            pdf_dir = root / "pdfs"
            snapshot_path = course_dir / "exam-prep.json"
            _write_anonymized_course(course_dir)
            _write_fake_pdf(pdf_dir / "lecture_01.pdf", b"SENSITIVE_PRIVATE_PDF_TOKEN_9981", pages=3)
            _write_fake_pdf(pdf_dir / "lecture_02.pdf", b"SECOND_PRIVATE_PDF_BODY_4412", pages=2)

            seen_queries: List[List[str]] = []

            def fetcher(queries: List[str]) -> dict:
                seen_queries.append(list(queries))
                return {
                    "forum_records": [
                        {
                            "url": "https://forum.example.org/t/thermo-exam/?utm_medium=social",
                            "exam_term": "WS 2024/25",
                            "title": "WS 24/25 Protocol",
                            "summary": "Carnot efficiency and entropy balance derivation.",
                            "evidence_tier": "recollection",
                        },
                        {
                            "url": "https://forum.example.org/t/thermo-exam/",
                            "exam_term": "Winter 2024-25",
                            "title": "WS 24/25 Protocol",
                            "summary": "Carnot efficiency and entropy balance derivation.",
                            "evidence_tier": "recollection",
                        },
                        {
                            "url": "https://forum.example.org/t/general-tips/",
                            "exam_term": "unknown",
                            "title": "General exam tips",
                            "summary": "Bring non-programmable calculator.",
                            "evidence_tier": "recollection",
                        },
                    ],
                    "practice_items": [
                        {
                            "id": "item-carnot-1",
                            "evidence_tier": "official",
                            "exam_term": "WS 2024/25",
                            "format": "derivation",
                            "priority": "high",
                            "source_ref": "Exercise Sheet 3, Task 2",
                            "rationale": "Explicitly marked exam-relevant in official exercise sheet.",
                            "question": "Derive the Carnot efficiency from the second law.",
                            "answer": "eta_C = 1 - T_C / T_H.",
                        }
                    ],
                }

            # 1st update
            state1 = update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                pdf_dir=pdf_dir,
                forum_fetcher=fetcher,
                checked_at="2026-01-10T10:00:00Z",
            )
            self.assertEqual(state1["schema_version"], SCHEMA_VERSION)
            self.assertEqual(state1["course_id"], "thermo-101")
            self.assertEqual(state1["course_title"], "Applied Thermodynamics I")
            self.assertEqual(state1["last_checked"], "2026-01-10T10:00:00Z")
            self.assertEqual(len(state1["pdfs"]), 2)
            self.assertEqual(state1["pdfs"]["lecture_01.pdf"]["status"], "added")
            self.assertEqual(state1["pdfs"]["lecture_01.pdf"]["pages"], 3)
            self.assertEqual(len(state1["forum_records"]), 2)
            self.assertEqual(state1["forum_records"][1]["normalized_exam_term"], "unknown")
            self.assertEqual(state1["forum_records"][1]["exam_term"], "unknown")
            self.assertEqual(len(state1["practice_items"]), 1)

            log1 = state1["update_log"][-1]
            self.assertEqual(log1["pdfs_checked"], 2)
            self.assertEqual(log1["pdfs_changed"], 2)
            self.assertEqual(log1["forum_new"], 2)
            self.assertEqual(log1["forum_updated"], 0)
            self.assertFalse(log1["offline"])

            # Privacy guard: verify PDF body content never appeared in any search query
            joined_queries = " ".join(seen_queries[0])
            self.assertNotIn("SENSITIVE_PRIVATE_PDF_TOKEN_9981", joined_queries)
            self.assertNotIn("SECOND_PRIVATE_PDF_BODY_4412", joined_queries)
            self.assertIn("Applied Thermodynamics I", seen_queries[0])
            self.assertIn("MECH-201", seen_queries[0])

            # 2nd update with identical PDFs and duplicate forum URL variants -> idempotent
            state2 = update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                pdf_dir=pdf_dir,
                forum_fetcher=fetcher,
                checked_at="2026-01-11T10:00:00Z",
            )
            log2 = state2["update_log"][-1]
            self.assertEqual(log2["pdfs_checked"], 2)
            self.assertEqual(log2["pdfs_changed"], 0)
            self.assertEqual(log2["forum_new"], 0)
            self.assertEqual(log2["forum_updated"], 0)
            self.assertEqual(state2["pdfs"]["lecture_01.pdf"]["status"], "unchanged")
            self.assertEqual(state2["pdfs"]["lecture_02.pdf"]["status"], "unchanged")
            self.assertEqual(len(state2["forum_records"]), 2)
            self.assertEqual(len(state2["update_log"]), 2)

    def test_pdf_change_detection_flags_only_modified_pdf(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            course_dir = root / "course"
            pdf_dir = root / "pdfs"
            snapshot_path = course_dir / "exam-prep.json"
            _write_anonymized_course(course_dir)
            _write_fake_pdf(pdf_dir / "lec1.pdf", b"v1_lec1", pages=2)
            _write_fake_pdf(pdf_dir / "lec2.pdf", b"v1_lec2", pages=4)

            update_exam_prep(
                course_dir, snapshot_path=snapshot_path, pdf_dir=pdf_dir, offline=True
            )

            # Modify only lec2.pdf
            _write_fake_pdf(pdf_dir / "lec2.pdf", b"v2_lec2_updated_content", pages=5)

            state = update_exam_prep(
                course_dir, snapshot_path=snapshot_path, pdf_dir=pdf_dir, offline=True
            )
            log = state["update_log"][-1]
            self.assertEqual(log["pdfs_checked"], 2)
            self.assertEqual(log["pdfs_changed"], 1)
            self.assertEqual(state["pdfs"]["lec1.pdf"]["status"], "unchanged")
            self.assertEqual(state["pdfs"]["lec2.pdf"]["status"], "modified")
            self.assertEqual(state["pdfs"]["lec2.pdf"]["pages"], 5)

    def test_non_downgrade_guard_protects_official_and_recollection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            course_dir = root / "course"
            snapshot_path = course_dir / "exam-prep.json"
            _write_anonymized_course(course_dir)

            # Seed verified official and recollection items
            update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                incoming_forum_records=[
                    {
                        "url": "https://forum.example.org/t/verified-protocol",
                        "exam_term": "SS 2025",
                        "title": "Verified SS25 Recollection",
                        "summary": "Two rankine cycle problems and one entropy proof.",
                        "evidence_tier": "recollection",
                    }
                ],
                incoming_practice_items=[
                    {
                        "id": "p-official",
                        "evidence_tier": "official",
                        "exam_term": "SS 2025",
                        "format": "calculation",
                        "priority": "high",
                        "source_ref": "Mock Exam 2025, Q1",
                        "rationale": "Official mock exam item.",
                        "question": "Compute isentropic turbine outlet enthalpy.",
                        "answer": "Use h2s from Mollier chart and apply eta_s.",
                    },
                    {
                        "id": "p-recollection",
                        "evidence_tier": "recollection",
                        "exam_term": "WS 2024/25",
                        "format": "short-answer",
                        "priority": "medium",
                        "source_ref": "https://forum.example.org/t/verified-protocol",
                        "rationale": "Reported in student recollection.",
                        "question": "Sketch T-s diagram of an ideal Brayton cycle.",
                        "answer": "Two isobars and two isentropes.",
                    },
                ],
            )

            # Attempt to overwrite with lower-tier prediction items
            state = update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                incoming_forum_records=[
                    {
                        "url": "https://forum.example.org/t/verified-protocol/",
                        "exam_term": "SoSe 2025",
                        "title": "Speculative rewrite",
                        "summary": "Guessed topics.",
                        "evidence_tier": "prediction",
                    }
                ],
                incoming_practice_items=[
                    {
                        "id": "p-official",
                        "evidence_tier": "prediction",
                        "exam_term": "SS 2025",
                        "format": "calculation",
                        "priority": "low",
                        "source_ref": "Guess",
                        "rationale": "Prediction should not overwrite official.",
                        "question": "Downgraded question",
                        "answer": "Downgraded answer",
                    },
                    {
                        "id": "p-recollection",
                        "evidence_tier": "prediction",
                        "exam_term": "WS 2024/25",
                        "format": "short-answer",
                        "priority": "low",
                        "source_ref": "Guess",
                        "rationale": "Prediction should not overwrite recollection.",
                        "question": "Downgraded recollection",
                        "answer": "Downgraded answer",
                    },
                ],
            )

            self.assertEqual(state["forum_records"][0]["evidence_tier"], "recollection")
            self.assertEqual(state["forum_records"][0]["title"], "Verified SS25 Recollection")
            by_id = {item["id"]: item for item in state["practice_items"]}
            self.assertEqual(by_id["p-official"]["evidence_tier"], "official")
            self.assertEqual(by_id["p-official"]["question"], "Compute isentropic turbine outlet enthalpy.")
            self.assertEqual(by_id["p-recollection"]["evidence_tier"], "recollection")
            self.assertEqual(by_id["p-recollection"]["question"], "Sketch T-s diagram of an ideal Brayton cycle.")

    def test_offline_and_blocked_snapshot_retention(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            course_dir = root / "course"
            snapshot_path = course_dir / "exam-prep.json"
            _write_anonymized_course(course_dir)

            # Initial verified snapshot
            update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                incoming_forum_records=[
                    {
                        "url": "https://forum.example.org/t/verified-1",
                        "exam_term": "WS 2024/25",
                        "title": "Verified Post",
                        "summary": "Verified exam topics.",
                        "evidence_tier": "recollection",
                    }
                ],
                incoming_practice_items=[
                    {
                        "id": "verified-q1",
                        "evidence_tier": "official",
                        "exam_term": "WS 2024/25",
                        "format": "derivation",
                        "priority": "high",
                        "source_ref": "Official Sheet 1",
                        "rationale": "Core derivation.",
                        "question": "State the first law for an open steady-flow system.",
                        "answer": "Q_dot - W_t_dot = m_dot * (Delta h + Delta e_k + Delta e_p).",
                    }
                ],
            )

            # Offline update retains snapshot without data loss
            offline_state = update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                offline=True,
                checked_at="2026-01-12T10:00:00Z",
            )
            self.assertEqual(len(offline_state["forum_records"]), 1)
            self.assertEqual(len(offline_state["practice_items"]), 1)
            self.assertTrue(offline_state["update_log"][-1]["offline"])

            # Blocked remote fetch retains snapshot and logs forum_blocked
            def blocked_fetcher(_queries: List[str]) -> dict:
                return {"blocked": 2, "blocked_all": True, "no_hit": 0}

            blocked_state = update_exam_prep(
                course_dir,
                snapshot_path=snapshot_path,
                forum_fetcher=blocked_fetcher,
                checked_at="2026-01-13T10:00:00Z",
            )
            self.assertEqual(len(blocked_state["forum_records"]), 1)
            self.assertEqual(len(blocked_state["practice_items"]), 1)
            self.assertEqual(blocked_state["update_log"][-1]["forum_blocked"], 2)
            self.assertFalse(blocked_state["update_log"][-1]["offline"])

    def test_cli_update_subcommand(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            course_dir = root / "course"
            pdf_dir = root / "pdfs"
            snapshot_path = root / "custom-exam-prep.json"
            _write_anonymized_course(course_dir)
            _write_fake_pdf(pdf_dir / "sheet1.pdf", b"sheet1_content", pages=1)

            res = subprocess.run(
                [
                    sys.executable,
                    str(REPO_ROOT / "efestudy.py"),
                    "update",
                    str(course_dir),
                    "--offline",
                    "--snapshot",
                    str(snapshot_path),
                    "--pdf-dir",
                    str(pdf_dir),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertTrue(snapshot_path.is_file())
            saved = json.loads(snapshot_path.read_text(encoding="utf-8"))
            self.assertEqual(saved["schema_version"], 1)
            self.assertEqual(saved["pdfs"]["sheet1.pdf"]["status"], "added")
            self.assertTrue(saved["update_log"][-1]["offline"])


if __name__ == "__main__":
    unittest.main()
