import json
import os
import subprocess
import sys
import time
import requests

ROOT = r"E:\Daguahub\daguahub\data\ref-cat-office"
STORY = os.path.join(ROOT, "storyboard.final.json")
LOG = os.path.join(ROOT, "render-log.json")
OUT_DIR = r"E:\Daguahub\ComfyUI_windows_portable\ComfyUI\output"
BASE = "http://127.0.0.1:8765"

story = json.load(open(STORY, encoding="utf-8"))
results = []

def save_log():
    json.dump(results, open(LOG, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

for shot in story["shots"]:
    index = shot["index"]
    duration = max(1, min(15, round(float(shot["duration"]))))
    payload = {
        "prompt": shot["promptVideo"],
        "negativePrompt": shot.get("negativePrompt", ""),
        "mode": "t2v",
        "modelId": "h3-t2v",
        "workflowId": "h3-video",
        "width": 480,
        "height": 864,
        "steps": 8,
        "duration": duration,
        "fps": 24,
        "generateAudio": False,
        "seed": 20261107 + index,
    }
    print(f"[{index}/13] submit {duration}s", flush=True)
    response = requests.post(f"{BASE}/api/generate", json=payload, timeout=60)
    if response.status_code != 200:
        raise SystemExit(f"submit failed: {response.status_code} {response.text[:500]}")
    job = response.json()["job"]
    job_id = job["id"]
    print(f"[{index}/13] job {job_id}", flush=True)
    started = time.time()
    while True:
        time.sleep(3)
        status = requests.get(f"{BASE}/api/jobs/{job_id}", timeout=30).json()["job"]
        if status["status"] in ("succeeded", "failed", "canceled"):
            break
        if time.time() - started > 900:
            raise SystemExit(f"job {job_id} timed out")
    output = status.get("outputs", [{}])[0] if status.get("outputs") else {}
    filename = output.get("filename")
    subfolder = output.get("subfolder", "")
    result = {
        "index": index,
        "jobId": job_id,
        "status": status["status"],
        "error": status.get("error"),
        "filename": filename,
        "subfolder": subfolder,
        "targetDuration": duration,
        "path": os.path.join(OUT_DIR, subfolder, filename) if filename else None,
    }
    results.append(result)
    save_log()
    print(f"[{index}/13] {status['status']} {filename}", flush=True)
    if status["status"] != "succeeded":
        raise SystemExit(f"shot {index} failed")

paths = [item["path"] for item in results if item.get("path") and os.path.exists(item["path"])]
if len(paths) != len(results):
    raise SystemExit("missing rendered clips")

list_file = os.path.join(ROOT, "concat.txt")
with open(list_file, "w", encoding="utf-8") as fh:
    for path in paths:
        fh.write("file '" + path.replace("'", "'\\''") + "'\n")

final = os.path.join(ROOT, "full-film.mp4")
subprocess.run(
    [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "concat", "-safe", "0", "-i", list_file,
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-pix_fmt", "yuv420p", "-an",
        "-movflags", "+faststart", final,
    ],
    check=True,
)
print("FINAL", final, flush=True)
