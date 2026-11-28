# RelayVSR 官方接入核验

核验时间：2026-11-10。当前阶段先完成模型查证及 ComfyUI 更新，不将节点存在视为超分效果验收。

## 来源与能力

- [原作者项目](https://github.com/kopperx/RelayVSR)：稀疏关键帧由 Wan 大模型处理，小型 Flash 解码器逐帧重建，原作者实现提供 4 倍视频超分。
- [原作者说明及指标](https://kopperx.github.io/RelayVSR/)：1080p、A100 80GB、关键帧间隔 15 的双端参考配置为 29.29 FPS，峰值显存 13.82GB。该数字不适用于本机 RTX 5070 12GB，也不是本工作台实测。
- [ComfyUI 官方适配模型](https://huggingface.co/Comfy-Org/RelayVSR)：提供 2 倍 LightX2V 和 4 倍模型，各自需要配套 Flash 解码器。
- [ModelScope 镜像](https://modelscope.cn/models/Comfy-Org/RelayVSR)：本次查得的四个权重文件尺寸、SHA256 与 Hugging Face 一致。
- [官方原生节点接入](https://github.com/Comfy-Org/ComfyUI/pull/17511)：2026-11-05 合入，提交 `2f8943324e1eae89a5ee6c7db93602299246b5f1`，要求支持 `window_attention` 的 comfy-kitchen。
- 原项目及 ComfyUI 适配模型标注 Apache-2.0；ComfyUI 自身许可证仍为 GPL-3.0，不因模型许可变化而改变。

## 不是严格无损还原

这是生成式视频超分，不是可逆的像素还原。官方方法使用生成关键帧，解码器在双三次放大的基础上增加残差细节。它可能改善低清纹理，也可能新增错误细节；不能修复猫爪朝向、人物身份或空间比例等剧情与几何错误。

原作者命令行保留帧率但不复制音频。工作台接入必须显式保持帧数、时长和声音对齐，不能直接照搬其命令行输出作为最终成片。

## 精确模型清单

Hugging Face 固定修订：`ba556c9fab83606eb82285b7eb3a9375232744b6`。以下均为本次在线元数据核对，不代表权重已经下载。

| 文件 | 字节数 | SHA256 |
| --- | ---: | --- |
| `diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors` | 5163295248 | `240e75e0c17cf2845d559b25254a230ff7458f81449d7a8c5e7e3fb8275c7b3c` |
| `vae/relayvsr_flash_vae_x2_fp32.safetensors` | 127759464 | `b5bb0339acb5b52545911ea29a51b4c5b805776a779222b5a14591571f42e21c` |
| `diffusion_models/relayvsr_x4_int8_convrot.safetensors` | 5164179952 | `21303b3c5f9ab4e1fd3fe00df5dd2e0b343f0cf2e3d269e03a9872000a313a2e` |
| `vae/relayvsr_flash_vae_x4_fp32.safetensors` | 127759784 | `7b8b8c99275fd5c4501b0589cc7b4c4506456a5df83160ef4e207e147b30f714` |

2 倍配套约 5.29GB；4 倍配套约 5.29GB。INT8 是模型存储精度，不是显存占用上限。

## 适配 DAGUA 的建议

优先使用官方原生节点，避免叠加相似第三方插件：`UNETLoader`、`VAELoader`、`RelayVSRConditioning`、1 步 CFG 1 的采样、`VSRDecode`，最后按原帧率保存。

建议先以现有已生成的 5 秒片段验证 2 倍模式，例如 480×864 → 960×1728；先不承诺 4K、实时或长片显存稳定。原生接口没有公开空间分块参数，不能把其他插件的低显存分块能力当作官方节点已具备。

后续产品入口可放在镜头视频预览旁：保留原片，另存增强版本，完成后可对比、选择成片所用版本。处理顺序建议为镜头画面确认 → 超分 → 配音/音效/配乐合成，避免重复转换声音。

验收必须包括完整短片处理、尺寸/帧数/帧率/时长、峰值显存、实际耗时，以及人脸、衣纹、猫毛、玻璃边缘和跨帧闪烁；仅能看到新节点不算接入完成。
