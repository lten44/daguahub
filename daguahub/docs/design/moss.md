# MOSS-Image 本地接口

已接入下载包 `models/Moss-SFT-16` 的实际权重。  
这版 ComfyUI v0.43.0 原生支持 MOSS，不需要额外 MOSS 节点；模型按 ComfyUI 标准目录放好即可。

## 模型 ID

| 模型 ID | 模式 | 权重 | 特点 |
|---|---|---|---|
| `moss-sft-4step` | t2i | SFT bf16 + 4 步 LoRA | 4 步极速，草稿优先 |
| `moss-sft-8step` | t2i | SFT bf16 + DMD 8 步 LoRA | 8 步均衡，日常首选 |
| `moss-turbo-15step` | t2i | Coffmeteor 15 步 BF16 融合模型 | 15 步质感，速度/质量平衡 |
| `moss-turbo-15step-fp8` | t2i | Coffmeteor 15 步 FP8 融合模型 | 15 步低显存 |
| `moss-sft-50step` | t2i | SFT bf16 + SLG 22 层 | 50 步细节，文字/布局优先 |
| `moss-sft-int8-8step` | t2i | SFT int8 + DMD 8 步 LoRA | 8 步低显存 |
| `moss-edit` | i2i | SFT int8 + 官方编辑 LoRA | 参考图改图，30 步 cfg4 |

## 已摆放的文件

文件通过硬链接放进 ComfyUI，不额外占用一份磁盘：

```text
ComfyUI/models/
  diffusion_models/
    moss_image_sft_bf16.safetensors
    moss_image_sft_int8_convrot.safetensors
    moss_image_base_bf16.safetensors
    moss_image_base_int8_convrot.safetensors
    moss_image_sft_turbo_int8_convrot.safetensors
    MOSS Image Turbo BF16.safetensors
    MOSS Image Turbo FP8.safetensors
  text_encoders/
    qwen3.5_9b_int8_convrot.safetensors
    qwen3.5_9b_w4a8_gptq.safetensors
  vae/
    flux2-vae.safetensors
    flux2-vae_small.safetensors
  loras/Moss_image/
    moss_image_sft_4step_v2.0.safetensors
    MOSS-Image-SFT-8-steps-dmd_latest.safetensors
    MOSS Image Turbo LoRA.safetensors
    moss_image_edit_lora_rank_64_bf16.safetensors
    ...其余画风/滑块/LoHA
```

重新连接文件时运行：

```powershell
powershell -ExecutionPolicy Bypass -File tools/repair-model-links.ps1
```

## API

```http
POST /api/generate
Content-Type: application/json

{
  "prompt": "a quiet concrete house on a cliff at dawn",
  "mode": "t2i",
  "modelId": "moss-sft-4step",
  "width": 1024,
  "height": 1024,
  "steps": 4,
  "seed": 123456,
  "n": 1
}
```

图像编辑：

```http
POST /api/generate
{
  "prompt": "把背景改成暖米色，保持主体不变",
  "mode": "i2i",
  "modelId": "moss-edit",
  "referenceImageUrls": ["http://127.0.0.1:8765/api/assets/<id>.png"],
  "width": 1024,
  "height": 1024,
  "steps": 30,
  "seed": 42
}
```

## 参考说明

MOSS 的特色是**中英文文字渲染 + JSON Layout 布局**。提示词里可以直接放 Layout JSON；ComfyUI 原生 `MOSSImageLayoutPrompt` 负责接 `Create Bounding Boxes`，普通文本提示词不需要额外节点。

下载包里的官方 Skill 是 `moss-image-prompt-enhancer`，用于把一句话扩写成 caption 或 Layout 草案，不参与 ComfyUI 出图。它已复制到：
- 项目备份：`daguahub/docs/design/moss-skill/`
- 提示词增强 Skill 可按需放在本机任意目录，不要提交绝对路径。

## 注意

- 50 步和 15 步会加载更大的 VAE/TE，12GB 显卡建议优先 int8 / FP8 版本。
- 模型文件和 ComfyUI 不在同一磁盘时，`link-moss-models.ps1` 的硬链接会失败；失败时请手动复制对应文件。
- 当前 ComfyUI v0.43.0 已包含 MOSS 的 `TextEncodeMOSSImageEdit` 和 `MOSSImageLayoutPrompt`。
