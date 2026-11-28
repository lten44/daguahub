import json
import os
import subprocess
import time
import requests

ROOT = r"E:\Daguahub\daguahub\data\ref-cat-office"
STORY = os.path.join(ROOT, "storyboard.pika.json")
LOG = os.path.join(ROOT, "pika-render-log.json")
OUT_DIR = r"E:\Daguahub\ComfyUI_windows_portable\ComfyUI\output"
BASE = "http://127.0.0.1:8765"

story = json.load(open(STORY, encoding="utf-8"))
results = []
if os.path.exists(LOG):
    try:
        results = json.load(open(LOG, encoding="utf-8"))
    except Exception:
        results = []
completed = {int(item["index"]): item for item in results}

def save_log():
    json.dump(results, open(LOG, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

def wait_job(job_id, timeout=900):
    started = time.time()
    while True:
        time.sleep(3)
        response = requests.get(f"{BASE}/api/jobs/{job_id}", timeout=30)
        job = response.json()["job"]
        if job["status"] in ("succeeded", "failed", "canceled"):
            return job
        if time.time() - started > timeout:
            raise SystemExit(f"job {job_id} timed out")

for shot in story["shots"]:
    index = shot["index"]
    previous = completed.get(index)
    if previous and previous.get("path") and os.path.exists(previous["path"]):
        print(f"[{index}/13] skip existing {previous['filename']}", flush=True)
        continue
    duration = max(1, min(15, round(float(shot["duration"]))))
    print(f"[{index}/13] keyframe", flush=True)
    image_payload = {
        "prompt": shot["promptImage"],
        "negativePrompt": shot.get("negativePrompt", ""),
        "mode": "t2i",
        "modelId": "qwen21-pro",
        "workflowId": "qwen-standard",
        "width": 480,
        "height": 864,
        "steps": 20,
        "seed": 20261107 + index,
        "n": 1,
    }
    image_response = requests.post(f"{BASE}/api/generate", json=image_payload, timeout=60)
    if image_response.status_code != 200:
        raise SystemExit(f"keyframe submit failed: {image_response.text[:500]}")
    image_job = image_response.json()["job"]
    image_done = wait_job(image_job["id"])
    if image_done["status"] != "succeeded" or not image_done.get("outputs"):
        raise SystemExit(f"keyframe {index} failed: {image_done.get('error')}")
    keyframe = image_done["outputs"][0]
    print(f"[{index}/13] keyframe {keyframe['filename']}", flush=True)

    print(f"[{index}/13] pika video", flush=True)
    video_payload = {
        "prompt": shot["promptVideo"],
        "negativePrompt": shot.get("negativePrompt", ""),
        "mode": "i2v",
        "modelId": "h3-t2v",
        "workflowId": "h3-pika",
        "width": 480,
        "height": 864,
        "steps": 6,
        "duration": duration,
        "fps": 24,
        "generateAudio": False,
        "seed": 20261107 + index,
        "referenceImageUrls": [keyframe["url"]],
    }
    video_response = requests.post(f"{BASE}/api/generate", json=video_payload, timeout=60)
    if video_response.status_code != 200:
        raise SystemExit(f"pika submit failed: {video_response.text[:500]}")
    video_job = video_response.json()["job"]
    video_done = wait_job(video_job["id"], timeout=1200)
    if video_done["status"] != "succeeded" or not video_done.get("outputs"):
        raise SystemExit(f"pika {index} failed: {video_done.get('error')}")
    video = video_done["outputs"][0]
    path = os.path.join(OUT_DIR, video.get("subfolder", ""), video["filename"])
    results = [item for item in results if int(item.get("index", -1)) != index]
    results.append({
        "index": index,
        "keyframe": keyframe["url"],
        "keyframeJob": image_job["id"],
        "videoJob": video_job["id"],
        "filename": video["filename"],
        "path": path,
        "duration": duration,
    })
    results.sort(key=lambda item: int(item["index"]))
    save_log()
    print(f"[{index}/13] done {video['filename']}", flush=True)

paths = [item["path"] for item in results if os.path.exists(item["path"])]
if len(paths) != len(results):
    raise SystemExit("missing pika clips")

list_file = os.path.join(ROOT, "pika-concat.txt")
with open(list_file, "w", encoding="utf-8") as fh:
    for path in paths:
        fh.write("file '" + path.replace("'", "'\\''") + "'\n")

silent = os.path.join(ROOT, "pika-film-silent.mp4")
subprocess.run([
    "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
    "-f", "concat", "-safe", "0", "-i", list_file,
    "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", silent,
], check=True)
print("SILENT", silent, flush=True)
