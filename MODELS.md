# 模型清单与下载

DAGUA工作台 的模型**不随仓库分发**。仓库里 `models/` 是一个可替换的本地目录，程序按下面的相对路径去找文件。

三种拿到模型的方式，任选其一：

| 方式 | 适合 | 说明 |
| --- | --- | --- |
| **网盘模型包** | 国内、大文件、一次装齐 | 由作者分卷上传，解压后按本文档的目录层级放到 `models/ComfyUI/` |
| **HuggingFace** | 海外网络、想拿最新版 | 每个文件都给了仓库页链接 |
| **魔塔 ModelScope** | 国内直连、断点续传 | 多数 H3 权重有官方镜像 |

> 工作台内也能看到同样的链接：**左导航 → 资源中心**。那里还会实时检查每个文件是否存在、大小是否对得上，缺件时会标出「影响功能」。

## 目录要求

```
Daguahub/
  models/
    ComfyUI/
      diffusion_models/
      text_encoders/
      vae/
      loras/
        H3/
      checkpoints/
```

`ComfyUI_windows_portable/ComfyUI/extra_model_paths.yaml` 已经把 `base_path` 指到 `../../models/ComfyUI`，所以**不要**把权重放进 `ComfyUI_windows_portable/ComfyUI/models/`，也不要改子目录名——工作流按固定文件名加载。

## 基础运行必需：MiniMax H3 核心

缺任意一项，H3 视频与 H3 图像工作流都不会加载（约 **58 GB**）。

| 文件 | 大小 | 用途 |
| --- | --- | --- |
| `diffusion_models/minimax_h3_fl2va_pruned_w4a8_mixed.safetensors` | 11.68 GB | H3 文生视频 / 首帧视频 |
| `diffusion_models/minimax_h3_ref2va_pruned_w4a8_mixed.safetensors` | 10.96 GB | H3 全能参考 |
| `diffusion_models/minimax_h3_image_pruned_w4a8.safetensors` | 11.69 GB | H3 图像 |
| `text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` | 14.61 GB | H3 文本编码器（Qwen3-VL 32B） |
| `vae/minimax_h3_video_vae_int8_convrot.safetensors` | 2.95 GB | H3 视频 VAE |
| `vae/minimax_h3_audio_vae_fp32.safetensors` | 0.56 GB | H3 音频 VAE |
| `vae/minimax_h3_image_vae_fp16.safetensors` | 1.09 GB | H3 图像 VAE |

来源：

- HuggingFace：<https://huggingface.co/Comfy-Org/MiniMax-H3>
- 魔搭：<https://www.modelscope.cn/models/Comfy-Org/minimax-H3>
- 上游官方权重：<https://huggingface.co/MiniMaxAI/MiniMax-H3>
- 许可证：MiniMax H3 Community License（有地域限制，使用前请读原文）

## H3 加速与风格 LoRA

不装也能跑，只是步数多、慢（约 10.9 GB，全部可选）。

| 文件 | 大小 | 用途 |
| --- | --- | --- |
| `loras/H3/minimax_h3_fl2v_turbo_4step_v1.3_768p_comfyui_bf16.safetensors` | 1.82 GB | Turbo 4 步 · 首帧 |
| `loras/H3/minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors` | 1.82 GB | Turbo 8 步 · 首帧 |
| `loras/H3/minimax_h3_ref2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors` | 1.82 GB | Turbo 4 步 · 参考 |
| `loras/H3/minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors` | 1.82 GB | Turbo 8 步 · 参考 |
| `loras/H3/pika_h3_flex_fl2va_comfy_bf16.safetensors` | 1.82 GB | Pika Flex · 首尾帧（6 步） |
| `loras/H3/pika_h3_flex_ref2va_comfy_bf16.safetensors` | 1.82 GB | Pika Flex · 多参考（6 步） |

来源：

- HuggingFace：<https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/loras>、<https://huggingface.co/Pika-Labs/Pika-H3-Flex>
- 魔搭：<https://www.modelscope.cn/models/Comfy-Org/minimax-H3/files>
- Pika 的两个 LoRA 支持在「资源中心」里**应用内直接下载**（约 1.8 GB，带进度）。

## MOSS 图片（可选）

| 文件 | 大小 | 用途 |
| --- | --- | --- |
| `diffusion_models/moss_image_sft_int8_convrot.safetensors` | 5.04 GB | MOSS SFT · int8（显存紧） |
| `diffusion_models/moss_image_sft_bf16.safetensors` | 9.47 GB | MOSS SFT · bf16（画质优先） |
| `diffusion_models/moss_image_sft_turbo_int8_convrot.safetensors` | 5.04 GB | 社区 Turbo 融合，4–8 步 |
| `text_encoders/qwen3.5_9b_int8_convrot.safetensors` | 9.08 GB | MOSS 文本编码器 |

来源：<https://huggingface.co/models?search=MOSS-Image>、<https://www.modelscope.cn/models?name=MOSS-Image>、项目主页 <https://github.com/OpenMOSS/MOSS-Image>（Apache-2.0）。

## Qwen-Image 2.1（可选）

| 文件 | 大小 | 用途 |
| --- | --- | --- |
| `diffusion_models/qwen_image_2.1_int8_convrot.safetensors` | 6.76 GB | Qwen 图片 · int8 |
| `diffusion_models/qwen_image_2.1_bf16.safetensors` | 13.25 GB | Qwen 图片 · bf16 |
| `vae/qwen_image_2.1_vae_bf16.safetensors` | 0.63 GB | Qwen VAE |
| `text_encoders/Qwen/qwen3vl_8b_fp8_scaled.safetensors` | 9.86 GB | Qwen3-VL 8B 文本编码器 |

来源：<https://huggingface.co/models?search=Qwen-Image-2.1>、<https://www.modelscope.cn/models?name=Qwen-Image-2.1>（Apache-2.0）。

## 音乐与画质增强（可选）

| 文件 | 大小 | 用途 |
| --- | --- | --- |
| `checkpoints/yue2_3b_int8_convrot.safetensors` | 3.69 GB | YuE2 文生音乐、参考翻唱 |
| `diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors` | 4.81 GB | RelayVSR 2 倍超分 |
| `vae/relayvsr_flash_vae_x2_fp32.safetensors` | 0.12 GB | 超分 VAE |

来源：<https://huggingface.co/t8star/YuE2-Comfy>、<https://huggingface.co/models?search=RelayVSR>。

## H3 完整 INT8（可选，非必需）

只有 pruned 版画质不够时才需要，单份 31.7 GiB：

- `diffusion_models/minimax_h3_fl2va_int8_convrot.safetensors`
- `diffusion_models/minimax_h3_ref2va_int8_convrot.safetensors`

来源同上（Comfy-Org/MiniMax-H3 的 `diffusion_models/`）。

## 校验

「资源中心 → 重新检查」会逐个比对文件是否存在、大小是否与清单一致。命令行核对：

```powershell
Get-ChildItem models\ComfyUI -Recurse -File -Include *.safetensors |
  Select-Object @{n='rel';e={$_.FullName.Substring((Get-Location).Path.Length+1)}}, @{n='GB';e={[math]::Round($_.Length/1GB,2)}}
```

单个大文件下载中断时，删除同名 `.part` / `.incomplete` 残留再重下，不要留下半个文件——大小不符会被资源中心标成「大小不符」。

## 分发注意

- 模型**许可证随包保留**：网盘包内请带上各组原始 LICENSE 或指向上游页面，不要只放权重。
- ComfyUI 本体是 GPL-3.0；本仓库不分发修改版 ComfyUI。
- 网盘分包只能改**打包方式**，不能改 `models/ComfyUI/` 下的层级与文件名。
- 单文件 30 GB 级别不要做应用内自动下载：这些只在资源中心给链接，由用户自己安排。
