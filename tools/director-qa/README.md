# 巨猫尺度验证预演

独立验收工具，使用本机已有 Blender 5.2；不接入工作台、不调用生图、不下载模型。输出中的人物和猫是几何占位，不能作为已批准角色或成片。

在仓库根目录运行，`<blender>` 替换为本机 Blender 可执行文件：

```powershell
& '<blender>' -b -t 6 --python tools/director-qa/giant-cat-blocking.py -- analysis/giant-cat-qa
& '<blender>' -b --python tools/director-qa/validate-geometry.py -- analysis/giant-cat-qa
& '<blender>' -b -t 6 --python tools/director-qa/render-depth.py -- analysis/giant-cat-qa
```

输出场景、侧机位图、外侧总览、坐标检查报告及深度控制候选图。文件写入调用者明确指定的目录；建议使用被 Git 忽略的 `analysis/`。相同输出目录会重写同名实验文件。

坐标约定：窗平面 Y=0，室内 Y<0，猫头和身体 Y>0；同一前肢穿过窗洞，肉垫朝上承托女主。猫头宽约 8、爪掌宽约 3.14，比例约 2.55。这是本镜预演的示意尺寸，不是原视频测量值，也不是所有镜头屏幕投影宽度的硬比例。

`validate-geometry.py` 只检查占位场景坐标、头爪比例、前肢包围盒跨窗及臀部/掌垫接触。它不能证明真实猫解剖、完整身体连通性、镜头可见性、生成图身份一致或艺术质量通过。女主鞋子没有已批准照片依据，预演鞋仅为占位。

深度图来自相同场景的 Z pass，距离 3–20 示意米映射为近白远黑，输出 576×1024 PNG；它尚未经过结构控制模型的实图验证。节点用法依照 [Blender 5.0 合成器迁移说明](https://developer.blender.org/docs/release_notes/5.0/migration/compositor_migration/)，适配本机 5.2。

详细实图结果见 [阶段 19 纪要](../../docs/开发纪要/2026-11-09-19-巨猫完整预演与结构控制评估.md)。
