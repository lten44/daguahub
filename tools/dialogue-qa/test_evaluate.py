import importlib.util
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("dialogue_evaluate", Path(__file__).with_name("evaluate.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
evaluate = module.evaluate

HASH = "a" * 64


def fixture():
    return {"expected": [{"speaker": "woman", "text": "准备好了吗？", "start": 0, "end": 2.4},
                         {"speaker": "man", "text": "我们出发吧。", "start": 2.5, "end": 5}],
            "recognition": {"status": "complete", "sourceSha256": HASH,
                            "rawText": "准备好了吗？我们出发吧。",
                            "segments": [{"text": "准备好了吗", "start": .4, "end": 2},
                                         {"text": "我们出发吧", "start": 2.6, "end": 4.6}]}}


class EvidenceGates(unittest.TestCase):
    def test_correct_asr_does_not_approve_speaker_or_lips(self):
        result = evaluate(fixture(), HASH, 5)
        self.assertEqual(result["content"], "passed")
        self.assertEqual(result["timing"], "passed")
        self.assertEqual(result["overall"], "pending")

    def test_missing_extra_changed_or_reordered_speech_fails(self):
        for text in ("准备好了吗？", "准备好了吗？我们出发吧再见。", "准备好了吗？他们出发吧。", "我们出发吧。准备好了吗？"):
            with self.subTest(text=text):
                case = fixture(); case["recognition"]["rawText"] = text
                self.assertEqual(evaluate(case, HASH, 5)["content"], "failed")

    def test_timeout_failure_empty_missing_hash_not_approved(self):
        for recognition in ({"status": "timeout", "rawText": ""}, {"status": "failed", "rawText": ""},
                            {"status": "complete", "rawText": "准备好了吗？我们出发吧。"}):
            case = fixture(); case["recognition"] = recognition
            self.assertEqual(evaluate(case, HASH, 5)["content"], "unchecked")

    def test_overrun_window_or_clip_fails_or_remains_unchecked(self):
        case = fixture(); case["recognition"]["segments"][1]["end"] = 5.1
        self.assertEqual(evaluate(case, HASH, 5)["timing"], "unchecked")
        case = fixture(); case["recognition"]["segments"][0]["end"] = 2.45
        self.assertEqual(evaluate(case, HASH, 5)["timing"], "failed")

    def test_matching_merged_text_cannot_invent_line_times(self):
        case = fixture(); case["recognition"]["segments"] = [{"text": "准备好了吗？我们出发吧。", "start": .4, "end": 4.6}]
        self.assertEqual(evaluate(case, HASH, 5)["timing"], "unchecked")

    def test_speaker_swap_rejected_even_when_text_correct(self):
        case = fixture(); case["reviews"] = {"speaker": {"status": "failed", "sourceSha256": HASH, "notes": "Second line spoken by wrong visible person"}}
        self.assertEqual(evaluate(case, HASH, 5)["overall"], "failed")

    def test_reviews_from_other_media_do_not_pass(self):
        case = fixture(); case["reviews"] = {key: {"status": "passed", "sourceSha256": "b" * 64, "notes": "Reviewed"} for key in ("speaker", "lips", "audio")}
        self.assertEqual(evaluate(case, HASH, 5)["overall"], "pending")

    def test_empty_asr_without_dialogue_requires_listening(self):
        case = {"expected": [], "recognition": {"status": "complete", "sourceSha256": HASH, "rawText": "", "segments": []}}
        self.assertEqual(evaluate(case, HASH, 5)["content"], "pending")
        case["recognition"]["rawText"] = "谢谢观看"
        self.assertEqual(evaluate(case, HASH, 5)["overall"], "failed")

    def test_full_evidence_pass_and_no_script_variant_laundering(self):
        case = fixture(); case["reviews"] = {key: {"status": "passed", "sourceSha256": HASH, "notes": "Explicit isolated test review evidence"} for key in ("speaker", "lips", "audio")}
        self.assertEqual(evaluate(case, HASH, 5)["overall"], "passed")
        case["recognition"]["rawText"] = "準備好了嗎？我們出發吧。"
        self.assertEqual(evaluate(case, HASH, 5)["content"], "failed")

    def test_invalid_expected_windows_cannot_pass(self):
        for value in (float("nan"), float("inf"), 6, True, -1):
            case = fixture(); case["expected"][0]["end"] = value
            with self.assertRaises(ValueError): evaluate(case, HASH, 5)
        with self.assertRaises(ValueError): evaluate({"recognition": {"status": "complete", "rawText": ""}}, HASH, 5)

    def test_cli_hashes_actual_file_and_returns_nonzero_for_missing_reviews(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); media = root / "fixture.bin"; media.write_bytes(b"isolated fixture media bytes")
            case = fixture(); case["recognition"]["sourceSha256"] = hashlib.sha256(media.read_bytes()).hexdigest()
            input_file = root / "case.json"; input_file.write_text(json.dumps(case), encoding="utf-8")
            output = root / "result.json"
            process = subprocess.run([sys.executable, "-s", str(Path(__file__).with_name("evaluate.py")),
                                      "--case", str(input_file), "--media", str(media), "--duration", "5", "--output", str(output)],
                                     capture_output=True, check=False)
            self.assertEqual(process.returncode, 2, process.stderr)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8"))["overall"], "pending")

    def test_cli_never_overwrites_source_media(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); media = root / "source.bin"; original = b"preserve original bytes"; media.write_bytes(original)
            case = root / "case.json"; case.write_text(json.dumps(fixture()), encoding="utf-8")
            process = subprocess.run([sys.executable, "-s", str(Path(__file__).with_name("evaluate.py")),
                                      "--case", str(case), "--media", str(media), "--duration", "5", "--output", str(media)],
                                     capture_output=True, check=False)
            self.assertNotEqual(process.returncode, 0)
            self.assertEqual(media.read_bytes(), original)


if __name__ == "__main__": unittest.main()
