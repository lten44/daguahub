# 原声台词独立核验

这是离线QA工具，不接入生产后台、不安装依赖、不上传声音、不修改媒体，不自动修复或批准导演成片。运行需要Python 3.11以上标准库。

每段媒体分别提供原始ASR结果、剧本台词/人物/时间窗口，以及实际听音/看画面的复核。工具核对媒体SHA256，避免拿另一条视频的识别或复核结果冒充本条证据。ASR必须先独立转写，不允许用剧本强制输出原文。

```powershell
python tools/dialogue-qa/test_evaluate.py
python tools/dialogue-qa/evaluate.py --case analysis/qa-case.json --media analysis/qa.mp4 --duration 5 --output analysis/qa-result.json
```

`--duration`填写FFprobe实测时长。退出0表示所提供的五项证据齐全且通过；退出2表示失败或待复核，不能作为成片批准。文件读写/结构错误直接报错，不保存假成功。工具校验证据之间的关系，不能验证人工记录是否真实，不能代替实际听音/看画面。

输入示例（没有实际人工证据时保持`reviews`为空）：

```json
{
  "expected": [{"speaker": "woman", "text": "今天阳光很好。", "start": 0.4, "end": 3.5}],
  "recognition": {
    "status": "complete",
    "sourceSha256": "媒体完整SHA256",
    "rawText": "今天阳光很好。",
    "segments": [{"text": "今天阳光很好。", "start": 0.5, "end": 3.0}]
  },
  "reviews": {}
}
```

`recognition.status`为`failed`/`timeout`，或者缺哈希/原始文本时，内容为`unchecked`。实际识别内容的增、漏、错字及顺序差异会标失败，等待听音确认究竟是生成错误还是识别错误。仅规范Unicode全角、标点、空白和大小写；繁简差异保留为待人工判断的文本差异，不用模糊匹配吞掉错词。

时间必须来自独立识别并能按原文对应每句。合并整段、缺少每句时间、非法时间和无法匹配均不通过；不按剧本长度插值。ASR分段和token时间只是识别器估计，实际嘴型仍需逐段检查。

`reviews.speaker`、`reviews.lips`、`reviews.audio`各需`status`（`passed`或`failed`）、相同`sourceSha256`、非空`notes`。三项分别记录实际谁说话、画面口型起止、是否存在额外人声/双配乐及背景音效是否可用。没做过的复核不能填通过。无台词段识别为空也需要实际听音确认，不能据此认定无人声；人物/嘴型不适用时在对应说明中明确记明原因。

本轮Whisper small仅为隔离候选：复用本机下载项目内与OpenAI官方SHA256一致的权重，通过现有ComfyUI Python的Torch/Transformers转写；未运行该下载包程序，也未引入生产ASR依赖。实际样片、原始token时间和环境版本保存在被忽略的`analysis/h3-dialogue-20261111/`，结论见[阶段38纪要](../../docs/开发纪要/2026-11-11-38-H3原声台词隔离实测.md)。
