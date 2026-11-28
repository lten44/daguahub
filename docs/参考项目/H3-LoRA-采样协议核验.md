# H3 LoRA 模式与采样协议只读核验

核验日期：2026-11-10。执行范围：公开原始发布材料、本机 safetensors 头和原生 ComfyUI 源码；没有修改生产文件，没有启动服务，没有提交 GPU 任务。本报告不证明皮肤、动作、身份一致性或成片质量已改善。

## 结论与可直接使用的配置

不能把四个新 768p LoRA 全部设为 shift6。发布者最新公告明确：新 **FL2V** 4/8-step 用 video shift6，且特别说明这项建议不适用于 REF2V。新 REF2V 暂以发布者旧 REF2V 协议12/3为候选基线。LightX2V 使用 Euler + simple；Pika 当前官方 Comfy 模板使用 lcm + ManualSigmas，不是旧 res_multistep + simple。

|本机文件/模式|底模|建议步数|video/audio shift|sampler / sigma|证据等级|
|---|---|---:|---|---|---|
|FL4 v1.3 768p|FL2VA|4|6 / 3|euler / simple，denoise1|最新官方公告57明确FL video6及匹配步数；audio3、Euler/simple沿官方现有系列协议|
|FL8 v1.1 768p|FL2VA|8|6 / 3|euler / simple，denoise1|同上；官方旧FL8-768p公告48完整明确8/6/3/Euler/simple|
|Ref4 v1.0 768p|Ref2VA|4|12 / 3|euler / simple，denoise1|最新公告57明确文件及匹配步数；12/3和采样器沿旧Ref4 v0.1与Ref8 v1.0，待本机画面验证，非最新版本单独承诺|
|Ref8 v1.1 768p|Ref2VA|8|12 / 3|euler / simple，denoise1|最新公告57明确文件及匹配步数；旧Ref8 v1.0公告51明确8/12/3/Euler，simple来自发布者Comfy系列模板|
|旧FL8 v1.0，文件名无768p|FL2VA|8|12 / 3|euler / simple，denoise1|发布者README表明确544p混合画幅；不能按768p的shift6解释|
|Pika Flex FL/Ref 原版六步|各自匹配FL2VA/Ref2VA|6|12 / 3|lcm / ManualSigmas见下|官方manifest的非等距knots+renoise；Comfy-Org当前官方模板lcm+手写sigma|
|当前Dagua旧Pika方案（对照用）|各自匹配|6|12 / 3|res_multistep / simple|现有本地旧实现，只是候选基线，不等于官方六步协议|

LoRA model strength 均以1为对照基线。LightX2V头的training_alpha/training_rank已经反映在转换中，不应据此在UI额外乘0.0625或128。Pika官方转换指南明确unit scaling、strength1。

模式分组必须独立比较：FL组允许首帧/末帧；Ref组允许多角色、多图片、视频等参考。多照片同一个角色应属于同一Subject。不要将FL权重用于Ref底模，也不要以Ref“多参考”结果直接与FL“单首帧”结果宣布优劣。用户所说皮肤真实、动作好不是这些版本的已验证分类；版本号和发布者展示不能代替本机逐镜头评测。

## LightX2V：线性网格与 simple 实际等价

官方定义未偏移网格 q_i=(N-i)/N；video sigma=s*q/(1+(s-1)*q)，末尾补0。音频通过原生ModelSamplingAV/DiT从同一个q使用audio shift3映射，并非再单独叠加另一条video sigma。

本机 `comfy/model_sampling.py:308-312,329,349-351` 使用1000个等距q点；`comfy/samplers.py:645-652` simple按倒序索引抽取。N=4和8都整除1000，故 **BasicScheduler(simple, steps4/8, denoise1) + MiniMaxH3SigmaShift** 精确等价上述线性q协议（除浮点舍入），无需新增自定义sigma节点。关键是BasicScheduler的model输入必须来自同一个已应用shift的MODEL；只把shift节点接到guider而scheduler接旧MODEL会失配。beta使用Beta分位数，不能视为等价方案。

|N / video shift|传给SamplerCustomAdvanced的video sigma（尾项0）|
|---|---|
|4 / 6|1, .947368421, .857142857, .666666667, 0|
|8 / 6|1, .976744186, .947368421, .909090909, .857142857, .782608696, .666666667, .461538462, 0|
|4 / 12|1, .972972973, .923076923, .8, 0|
|8 / 12|1, .988235294, .972972973, .952380952, .923076923, .878048780, .8, .631578947, 0|

`MiniMaxH3SigmaShift`原生节点会同时设置ModelSamplingAV与transformer_options的video/audio shift，并保留noise_scale。不要用一个只改model_sampling但不改两侧同步信息的自制节点代替。

## Pika：必须保留特殊六步协议

官方FL/Ref manifest都写 `knots=[1000,750,500,250,100,40,0]`, `video_shift=12`, `audio_shift=3`, `method=renoise`。对应手动video sigmas：

`[1, .972972973, .923076923, .8, .571428571, .333333333, 0]`。

Pika官方Comfy转换指南明确警告，随意选择generic六步采样不能复现该协议。当前Comfy-Org FL与Ref模板都用 `KSamplerSelect(lcm)` + `ManualSigmas`上述序列 + `BasicGuider`。模板当前权重名带`_v1_bf16`，本机是Pika官方HF `comfy/loras/*_comfy_bf16`转换文件；采样依据来自这两个本机对应文件的官方转换指南及manifest，不把不同命名的模板文件SHA视为已相同。

沿用本机原生H3默认12/3也可符合shift，但显式节点更便于审查。手动sigma已是偏移后video值，不能再对这组值做一次shift。lcm有中间加噪，不能把它与euler/res_multistep只换名称后称数值等价；官方转换指南自己说明尚未验证该次上传的端到端Comfy渲染，Comfy与原始运行时可能有精度、条件化、采样差异。此次适合把“官方Comfy模板协议”作为新候选，与现有旧Pika对照，而不宣称已复现Pika原生质量。

## safetensors 头核对

本机共7个文件，均成功读取头；完整结果 `lora-header-metadata.json`。LightX2V五个文件均rank128、alpha8、scale.0625；source Diffusers PEFT LoRA、target ComfyUI generic LoRA；QKV转换是concat A/block-diagonal B/alpha×3，SwiGLU交换value/gate。头没有steps/shift/sampler/sigma字段。两个Ref文件头的base_model同样写了FL文件名，属于不可靠的通用转换标签，不能据此把Ref文件路由给FL底模，应以发布者任务声明与文件身份匹配。

Pika两个头有Mellis/Pika版权、MiniMax社区许可、base_revision `42ed227ee7df40d41602854ae760620d6eb651fe`、converted_for `comfyui-minimax-h3`；头本身未记录采样参数。四个新LightX2V文件的下载SHA核验由主任务完成，记录 `lora-download-validation.json`，HF固定版本 `30f485ed874aa44c8183348ad361c5eabad318da`。本审查没有重新下载或重复全量hash大文件。

## 12GB w4a8 五秒公平评估计划（未执行）

1. 先用480×864竖屏、124生成帧、24fps，即约5.17秒模型输出；统一裁成120帧用于5秒成片评估。宽高均为32倍数，帧数满足17k+5，五秒处于官方4–15秒范围。可以测试576×1024作第二档；768×1344仅给初筛胜出者追加，不承诺12GB一定能完成。较小尺寸是本机工作台低显存对照，不能代表768p训练尺寸画质结论。
2. 使用同一w4a8任务底模、同一文字编码缓存、固定prompt/seed/首帧/参考身份，FL单独一组、Ref单独一组；同一角色和巨猫参考文件、顺序、数量、reference_image_resize_policy都固定。Ref建议match，最多9图片/3视频/3音频且总参考≤12；本项目测试禁用条件音频，先用2–3参考图减少显存。
3. 先FL4/FL8/旧FL8/Pika官方六步/Pika旧六步各一条，再Ref4/Ref8/Pika官方六步/Pika旧六步各一条。不可把所有适配器强行同一步数：4/8/6是各自发布协议。分别记录端到端时间、模型采样时间、显存峰值、有效NFE、是否offload、结果缺陷；模型加载和文字编码可单独列，不以首次冷启动和后续热缓存混为模型速度。
4. 不同时加载多个底模，不叠加额外风格LoRA；禁用会改变去噪轨迹的缓存近似，CPU offload/量化/解码策略一致。独立配音方案仍要禁用ref_video_audio/ref_audio输入、使用静音成片输出；输出无音轨不代表输入条件音频被隔离。
5. 两类镜头：静态身份/东亚女主脸与衣服/巨猫毛色脸型；动态空间/高楼外巨猫尺寸/完整玻璃/猫爪肉垫朝上承托女主/人体接触。无字幕乱码、无新增人物、无意外说话分别打分。一个seed只用于快速排错，候选胜出至少再补一个seed；“皮肤好、动作好”在图像逐帧比对和视频检查后再下结论。

## 原始来源与已落证据

- 最新四LoRA及FL shift6：发布者 [HF discussion57](https://huggingface.co/lightx2v/Minimax-h3-Turbo/discussions/57)，2026-10-20；完整JSON `lightx2v-discussion57.json`。明确强调FL而非Ref。
- FL旧768p完整参数：[discussion48](https://huggingface.co/lightx2v/Minimax-h3-Turbo/discussions/48)；FL4v1.2 [discussion52](https://huggingface.co/lightx2v/Minimax-h3-Turbo/discussions/52)；Ref8v1.0 [discussion51](https://huggingface.co/lightx2v/Minimax-h3-Turbo/discussions/51)，对应JSON均已落地。
- LightX2V官方README和Comfy工作流：[ModelTC/Minimax-H3-Turbo](https://github.com/ModelTC/Minimax-H3-Turbo)，快照 `lightx2v-github-readme.md`。表格尚未包含最新四个版本，以公告57纠正时效性。
- Pika官方固定HF版本 `ca45d99f9b1d1859ffb9dc1cd6bfaaa994257f56`：[Comfy转换指南](https://huggingface.co/Pika-Labs/Pika-H3-Flex/blob/ca45d99f9b1d1859ffb9dc1cd6bfaaa994257f56/comfy/README.md)、[FL manifest](https://huggingface.co/Pika-Labs/Pika-H3-Flex/blob/ca45d99f9b1d1859ffb9dc1cd6bfaaa994257f56/fl2va/manifest.json)、[Ref manifest](https://huggingface.co/Pika-Labs/Pika-H3-Flex/blob/ca45d99f9b1d1859ffb9dc1cd6bfaaa994257f56/ref2va/manifest.json)。本地 `pika-comfy-guide.md`、`pika-fl-manifest.json`、`pika-ref-manifest.json`。
- Comfy-Org当前模板：[FL](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/video_pika_h3_flex_fl2va.json)、[Ref](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/video_pika_h3_flex_ref2va.json)，快照 `pika-comfy-template-fl.json`、`pika-comfy-template-ref.json`。本次连接器没有提供可验证commit SHA，快照仅代表本次读取内容，不伪造固定版本。
- `lora-sigma-static-check.json`：纯Python数学核对4项全部通过（N4/8 × shift6/12的simple索引与官方线性q一致），另计算Pika特殊网格。不是原生Comfy执行测试，更不是图像/视频验收。

Pika-H3-Flex-Turbo-LoRA融合卡片虽然出现在Pika命名空间，正文是另一个融合适配器项目、含第三方调优与宣传对比；本机未下载那些融合权重，不能把该卡片的2/4/8步或风格强度建议套到本机Pika原版六步文件。
