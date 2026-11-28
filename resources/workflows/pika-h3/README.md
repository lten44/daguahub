# Pika H3 工作流资源

来源：`ZhuYichuan/infinite-canvas` 的 `web/public/workflows/`，用于后续资源中心导入与人工复核。

## 文件

- `minimax_h3_fl2va_int8_convrot_6step_pika_api.json`：首尾帧，INT8 ConvRot + Pika Flex 6 步
- `minimax_h3_fl2va_int8_convrot_6step_pika_workflow.json`：同上的 ComfyUI UI 工作流
- `minimax_h3_ref2v_int8_convrot_6step_pika_api.json`：全能参考，INT8 ConvRot + Pika Flex 6 步
- `minimax_h3_fl2va_int8_convrot_4step_pdmd_api.json`：4 步 PDMD 对照
- `minimax_h3_ref2v_int8_convrot_4step_pdmd_api.json`：4 步 PDMD 参考对照

## 依赖（Daguahub 当前未全部安装）

- H3 INT8 ConvRot 底模
- `pika_h3_flex_fl2va_v1_bf16.safetensors` / `pika_h3_flex_ref2va_v1_bf16.safetensors`
- `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`
- H3 视频 VAE / 音频 VAE
- 部分工作流需要 EasyCache 等自定义节点

Pika LoRA 与 H3 权重遵循各自上游许可，不随工作流文件分发。资源中心应先检测这些文件，再允许套用。
