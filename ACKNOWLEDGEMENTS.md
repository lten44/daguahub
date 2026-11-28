# DAGUA工作台 · 开源致谢

DAGUA工作台 建立在很多开源项目与开放模型的工作之上。这里记录主要的代码、工作流、模型和素材来源；
不可能穷尽全部生态，模型许可证一律以上游模型页为准。

## 吸收的项目（功能与交互）

按吸收程度排列：这里的每个项目都有具体功能或交互被吸收进了 DAGUA工作台。

- **Aixora Studio**（audio.cpp-webui）— Apache-2.0 · **功能整块吸收**  
  https://huggingface.co/kigner/audio.cpp-webui （ShugoAI LLC 打包）  
  音频工作台（创作 → 音频工作台）的任务菜单结构来自它：音色设计 / 配音生成 / 音乐与音效 / 参考音频
  的分页式任务导航、每任务一页一流程的页面结构、模型加载与卸载交互、任务进度透传，都参照它的
  「任务页」设计重排。模型中心的分类标签（图片 / 视频 / 音频 / 音乐 / 文字 / 工具）、模型卡片上的
  「能干什么 / 适合做什么」介绍、hf-mirror 优先的下载路由与暂停续传，同样吸收自它的模型中心。
  它的 132 个可选模型清单（model_specs）也是我们音频模型页的数据底座。
  未复制其源码；运行时以独立进程托管（见下方「生成后端」）。

- **basketikun/infinite-canvas** — MIT  
  https://github.com/basketikun/infinite-canvas  
  无限画布、节点结构和画布交互的基础参考。

- **ZhuYichuan/infinite-canvas** — MIT  
  https://github.com/ZhuYichuan/infinite-canvas  
  工作流槽位、Pika H3 工作流、运镜模板和部分画布交互参考。

- **无界工作台** — 交互参考  
  节点菜单、图像编辑页、资产悬停预览等交互灵感来源。  
  本项目未直接分发其源码或素材；如果后续复用其资源，会单独标注许可证。

- **导演大师（闭源商业应用）** — 交互模式调研  
  桌面创作工具的阶段锁、双击就地编辑、批量出图（分镜多选）、@ 提及角色资产、
  任务队列浮层等交互模式参考（分析见 `docs/调研/director_master-交互清单.md`）。  
  未复制其代码、素材或界面资源。  
  （调研材料为 B 站上公开发布的三支操作教程视频，仅用于学习其交互设计。）

- **forest-laoli-h3** — MIT · 方法参考  
  https://github.com/lixiaoxiao9888-create/forest-laoli-h3  
  参考图对应检查、空间状态延续及 H3 提示稿预检思路；按 DAGUA 分轨制作流程独立实现。

## 生成后端

- **ComfyUI** — GPL-3.0  
  https://github.com/comfyanonymous/ComfyUI  
  本地图片 / 视频生成运行时、节点执行与后端 API（Windows 便携包）。

- **Aixora Studio**（audio.cpp-webui）— Apache-2.0  
  https://huggingface.co/kigner/audio.cpp-webui  
  本地音频工作台运行时：TTS / 语音克隆 / ASR / 音乐生成 / 音效 / 人声分离 / 音频超分 / 实时对话，
  由 ShugoAI LLC 打包。DAGUA 的配音与音频处理链路由它独立进程托管，共 132 个可选模型；
  功能与交互层面的吸收见上方「吸收的项目」。

- **audio.cpp** — MIT  
  https://github.com/occ-ai/audio.cpp  
  Aixora Studio 底层的 GGUF 音频推理引擎（模型多来自 `audio-cpp/audio.cpp-gguf`）。

- **Breeze TTS 2** — BreezeBlue  
  https://breezeblue.ai/  
  本地 TTS 服务（`tools/breeze-src`），台词合成与成片配音的默认引擎之一。

- **IndexTTS-2** — Apache-2.0  
  https://github.com/index-tts/index-tts  
  零样本情感 TTS（`tools/IndexTTS-2`），供配音链路选用。

## Aixora 生态内置 / 可装模型（部分）

包内自带：**VoxCPM**（OpenBMB，Apache-2.0）、**Supertonic 3**（supertonic-inc）、
**Qwen3-ASR**（阿里 Qwen，Apache-2.0）、**Silero VAD**（MIT）。
模型中心可装的代表项目：**DeepFilterNet / RNNoise / GTCRN**（降噪）、
**bs_roformer / mel_band_roformer / MOSSFormer2 / TF-GridNet / htdemucs**（Meta demucs，MIT；人声分离）、
**AudioSR / FlashSR / Apollo / Sidon**（音频超分与修复）、**MOSS-TTS-Nano**（audio.cpp-gguf 生态）、
**FireRedTTS**（Apache-2.0）、**Musiaptor / Sheetsage2**（MIDI 识别）。  
完整清单与其许可证见 Aixora 模型中心每条条目的来源标注。

## 模型

- **MiniMax H3 / Pika H3 Flex** — MiniMax H3 Community License  
  https://huggingface.co/MiniMaxAI/MiniMax-H3 · https://huggingface.co/Pika-Labs/Pika-H3-Flex

- **Qwen-Image 2.1 / Qwen 系列 LLM** — Apache-2.0  
  https://huggingface.co/Qwen

- **FLUX.1** — Black Forest Labs（schnell 为 Apache-2.0，dev 系列为非商用许可）  
  https://huggingface.co/black-forest-labs

- **Stable Diffusion 1.5 / SDXL** — Stability AI，CreativeML OpenRAIL  
  https://huggingface.co/stabilityai

- **Latent Consistency Models（LCM）** — 见上游模型页

- **RealESRGAN** — Xintao，BSD-3-Clause  
  https://github.com/xinntao/Real-ESRGAN

- **Llama** — Meta Llama Community License  
  https://huggingface.co/meta-llama

- **MOSS-Image / MOSS-TTS-Nano** — 见上游模型页

- **YuE2** — Apache-2.0  
  https://github.com/multimodal-art-projection/YuE  
  文生音乐与参考翻唱能力。

- 其余可选模型（含 comfyanonymous / Xintao / Runway 等来源的配套权重）按模型中心页的
  仓库与许可证标注执行。

模型权重不随 DAGUA工作台 基础包自动分发；下载或分发时请保留对应许可证和 NOTICE。

## 下载与分发

- **hf-mirror.com** — 社区维护的 Hugging Face 镜像，大模型下载的首选回退路由。
- **Hugging Face** — 模型托管与 `huggingface_snapshot` 下载协议。
- **Inno Setup 6** — JRSoftware 免费许可，安装包编译。  
  https://jrsoftware.org/isinfo.php
- **rcedit**（electron/rcedit）— MIT，exe 图标与版本信息写入。
- **esbuild / tsup** — MIT，服务端打包。

## 前端与服务

- React 19 — MIT
- React Flow（@xyflow/react）— MIT
- Zustand — MIT
- Lucide — ISC
- Tailwind CSS — MIT
- Vite — MIT
- Fastify（含 @fastify/cors、multipart、static）— MIT
- Model Context Protocol SDK — MIT
- openai-node — MIT
- pino — MIT
- zod — MIT
- TypeScript — Apache-2.0
- Electron — MIT
- Node.js — nodejs.org 许可
- vitest — MIT
- pnpm — MIT

## 素材

- **dsh-dafeiyu** — MIT  
  https://github.com/QCYTSN/dsh-dafeiyu  
  蓝色大肥鱼桌宠动画素材。

- **Pika H3 Flex showcase / MiniMax H3 示例**  
  仅作为提示词和工作流参考；示例媒体不随本项目再分发。

## 说明

如果你认为某个署名、许可证或来源需要修正，请提交 issue。  
我们会在下一次版本中更新。
