"""Offline evidence gate. This tool never edits media or approves a production run."""
import argparse
import hashlib
import json
import math
import unicodedata
from pathlib import Path


def normalized(text):
    # Preserve words, numbers and script variants. Never fuzzy-match away errors.
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold()
                   if not c.isspace() and not unicodedata.category(c).startswith("P"))


def finite_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def evaluate(case, actual_sha256, actual_duration):
    result = {"overall": "pending", "sourceSha256": actual_sha256,
              "content": "unchecked", "timing": "unchecked",
              "speaker": "pending", "lips": "pending", "audio": "pending", "reasons": []}
    reasons = result["reasons"]
    cues = case.get("expected")
    if not isinstance(cues, list) or not finite_number(actual_duration) or actual_duration <= 0:
        raise ValueError("Invalid expected cues or measured media duration")
    previous_end = 0
    for cue in cues:
        if (not isinstance(cue, dict) or not isinstance(cue.get("text"), str)
                or not normalized(cue["text"]) or not cue.get("speaker")
                or not finite_number(cue.get("start")) or not finite_number(cue.get("end"))
                or not 0 <= cue["start"] < cue["end"] <= actual_duration
                or cue["start"] < previous_end):
            raise ValueError("Each expected cue needs unchanged text, speaker and a valid non-overlapping window")
        previous_end = cue["end"]
    recognition = case.get("recognition", {})
    if recognition.get("status") != "complete":
        reasons.append("ASR failed, timed out or has not run; empty text is not a pass")
    elif recognition.get("sourceSha256") != actual_sha256:
        reasons.append("ASR belongs to another media file or has no source hash")
    elif not isinstance(recognition.get("rawText"), str):
        reasons.append("ASR text is missing or malformed")
    else:
        expected = normalized("".join(cue["text"] for cue in cues))
        observed = normalized(recognition["rawText"])
        result["rawText"] = recognition["rawText"]
        result["expectedText"] = "".join(cue["text"] for cue in cues)
        result["content"] = "passed" if expected == observed and cues else "pending" if expected == observed else "failed"
        if expected != observed:
            reasons.append("Actual ASR text differs: check missing/extra/reordered words or ASR errors by listening")
        segments = recognition.get("segments")
        if cues and result["content"] == "passed" and isinstance(segments, list) and len(segments) == len(cues):
            aligned = True
            for cue, segment in zip(cues, segments):
                if (not isinstance(segment, dict) or not isinstance(segment.get("text"), str)
                        or normalized(segment["text"]) != normalized(cue["text"])
                        or not finite_number(segment.get("start")) or not finite_number(segment.get("end"))
                        or not 0 <= segment["start"] < segment["end"] <= actual_duration):
                    aligned = False
                    break
                if not cue["start"] <= segment["start"] < segment["end"] <= cue["end"]:
                    result["timing"] = "failed"
                    reasons.append("Recognized speech extends outside its expected window")
            if aligned and result["timing"] != "failed":
                result["timing"] = "passed"
        if result["timing"] == "unchecked":
            reasons.append("No independently matched per-line time ranges; never interpolate script timestamps")
    reviews = case.get("reviews", {})
    for field in ("speaker", "lips", "audio"):
        review = reviews.get(field, {})
        if (review.get("sourceSha256") == actual_sha256
                and isinstance(review.get("notes"), str) and review["notes"].strip()
                and review.get("status") in ("passed", "failed")):
            result[field] = review["status"]
        else:
            reasons.append(f"{field}: listening/visual review with source hash and evidence is still required")
    if not cues and result["content"] == "pending" and result["audio"] == "passed":
        result["content"] = "passed"
        result["timing"] = "not-applicable"
    gates = [result[field] for field in ("content", "timing", "speaker", "lips", "audio")]
    result["overall"] = "failed" if "failed" in gates else "passed" if all(s in ("passed", "not-applicable") for s in gates) else "pending"
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--duration", type=float, required=True, help="FFprobe measured seconds, not requested seconds")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    output = Path(args.output)
    if output.resolve() in (Path(args.media).resolve(), Path(args.case).resolve()):
        raise ValueError("Report output must not overwrite source media or case evidence")
    with Path(args.media).open("rb") as source:
        media_hash = hashlib.file_digest(source, "sha256").hexdigest()
    result = evaluate(json.loads(Path(args.case).read_text(encoding="utf-8")), media_hash, args.duration)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=True))
    return 0 if result["overall"] == "passed" else 2


if __name__ == "__main__":
    raise SystemExit(main())
