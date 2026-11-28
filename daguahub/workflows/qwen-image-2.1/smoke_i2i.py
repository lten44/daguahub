import json
import os
import sys
import time
import urllib.parse
import urllib.request

BASE = os.environ.get("COMFY_URL", "http://127.0.0.1:8188")
IMAGE = os.environ.get("SMOKE_IMAGE", "smoke_t2i.png")
WIDTH = int(os.environ.get("SMOKE_WIDTH", "512"))
HEIGHT = int(os.environ.get("SMOKE_HEIGHT", "512"))
STEPS = int(os.environ.get("SMOKE_STEPS", "20"))
SEED = int(os.environ.get("SMOKE_SEED", "43"))
OUT_DIR = os.path.dirname(os.path.abspath(__file__))
SMOKE_DIR = os.path.join(OUT_DIR, "smoke")
os.makedirs(SMOKE_DIR, exist_ok=True)

PROMPT = os.environ.get(
    "SMOKE_PROMPT",
    "Change the origami paper boat in the input image to a bright crimson red. "
    "Keep the wet asphalt, warm shop lights, rain reflections, blurred background "
    "and shallow depth of field unchanged. Keep the same composition and lighting.",
)

prompt = {
    "1": {
        "class_type": "UNETLoader",
        "inputs": {
            "unet_name": "qwen_image_2.1_int8_convrot.safetensors",
            "weight_dtype": "default",
        },
    },
    "2": {
        "class_type": "CLIPLoader",
        "inputs": {
            "clip_name": "Qwen\\qwen3vl_8b_fp8_scaled.safetensors",
            "type": "qwen_image",
            "device": "default",
        },
    },
    "3": {
        "class_type": "VAELoader",
        "inputs": {"vae_name": "qwen_image_2.1_vae_bf16.safetensors"},
    },
    "4": {
        "class_type": "TextEncodeQwenImage21",
        "inputs": {
            "clip": ["2", 0],
            "prompt": PROMPT,
            "negative_prompt": "",
            "vae": ["3", 0],
            "resolution": 1280,
            "images.image_1": ["9", 0],
        },
    },
    "5": {
        "class_type": "EmptyLatentImage",
        "inputs": {"width": WIDTH, "height": HEIGHT, "batch_size": 1},
    },
    "6": {
        "class_type": "KSampler",
        "inputs": {
            "model": ["1", 0],
            "positive": ["4", 0],
            "negative": ["4", 1],
            "latent_image": ["5", 0],
            "seed": SEED,
            "steps": STEPS,
            "cfg": 1.0,
            "sampler_name": "euler",
            "scheduler": "simple",
            "denoise": 1.0,
        },
    },
    "7": {
        "class_type": "VAEDecode",
        "inputs": {"samples": ["6", 0], "vae": ["3", 0]},
    },
    "8": {
        "class_type": "SaveImage",
        "inputs": {"images": ["7", 0], "filename_prefix": "daguahub/qwen21-i2i-smoke"},
    },
    "9": {"class_type": "LoadImage", "inputs": {"image": IMAGE}},
}


def post_json(path, payload, timeout=60):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    return json.load(urllib.request.urlopen(req, timeout=timeout))


print(f"submit I2I {WIDTH}x{HEIGHT} steps={STEPS} image={IMAGE}", flush=True)
try:
    r = post_json("/prompt", {"prompt": prompt, "client_id": "daguahub-smoke-i2i"})
except urllib.error.HTTPError as e:
    print("HTTP", e.code, e.read().decode("utf-8", "replace")[:8000], flush=True)
    sys.exit(2)

pid = r["prompt_id"]
print("prompt_id", pid, flush=True)
t0 = time.time()
while True:
    time.sleep(5)
    elapsed = time.time() - t0
    try:
        h = json.load(urllib.request.urlopen(f"{BASE}/history/{pid}", timeout=30))
    except Exception as exc:
        print(f"t={elapsed:5.0f}s history error: {exc}", flush=True)
        continue
    if pid in h:
        status = h[pid].get("status", {})
        print(f"DONE {status.get('status_str')} in {elapsed:.0f}s", flush=True)
        print(json.dumps(status, ensure_ascii=False)[:4000], flush=True)
        outputs = h[pid].get("outputs", {})
        print("outputs", json.dumps(outputs, ensure_ascii=False)[:2000], flush=True)
        image = None
        for node_out in outputs.values():
            for item in node_out.get("images", []):
                image = item
                break
            if image:
                break
        if image:
            q = urllib.parse.urlencode(
                {
                    "filename": image["filename"],
                    "subfolder": image.get("subfolder", ""),
                    "type": image.get("type", "output"),
                }
            )
            data = urllib.request.urlopen(f"{BASE}/view?{q}", timeout=120).read()
            dst = os.path.join(SMOKE_DIR, "smoke_i2i.png")
            with open(dst, "wb") as f:
                f.write(data)
            print("saved", dst, len(data), "bytes", flush=True)
        break
    try:
        q = json.load(urllib.request.urlopen(f"{BASE}/queue", timeout=30))
        running = q.get("queue_running", [])
        print(
            f"t={elapsed:5.0f}s running={running[0][1] if running else 'pending'}",
            flush=True,
        )
    except Exception:
        print(f"t={elapsed:5.0f}s still waiting", flush=True)
    if elapsed > 1800:
        print("TIMEOUT", flush=True)
        sys.exit(3)
