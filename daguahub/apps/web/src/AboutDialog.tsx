import { WorkspacePage } from "./WorkspacePage";
import { ExternalLink } from "lucide-react";

const CREDITS = [
  {
    name: "forest-laoli-h3",
    license: "MIT · 方法参考",
    note: "参考图对应检查、空间状态延续及 H3 提示稿预检思路；按 DAGUA 分轨制作流程独立实现",
    url: "https://github.com/lixiaoxiao9888-create/forest-laoli-h3",
  },
  {
    name: "basketikun / infinite-canvas",
    license: "MIT",
    note: "无限画布交互与画布节点结构的开源基础参考",
    url: "https://github.com/basketikun/infinite-canvas",
  },
  {
    name: "ZhuYichuan / infinite-canvas",
    license: "MIT",
    note: "工作流槽位、Pika H3 工作流与运镜模板参考",
    url: "https://github.com/ZhuYichuan/infinite-canvas",
  },
  {
    name: "无界工作台",
    license: "交互参考",
    note: "节点菜单、图像编辑页和资产预览的交互灵感来源；未直接分发其源码或资源",
    url: "",
  },
  {
    name: "Aixora Studio（audio.cpp-webui）",
    license: "Apache-2.0 · 功能吸收",
    note: "音频工作台五页任务菜单、模型中心分类标签与下载路由、模型加载/卸载交互吸收自它；运行时独立进程托管，未复制源码",
    url: "https://huggingface.co/kigner/audio.cpp-webui",
  },
  {
    name: "导演大师（闭源商业应用）",
    license: "交互模式调研",
    note: "阶段锁、双击就地编辑、批量出图、@ 提及资产等交互模式调研；未复制其代码、素材或界面资源",
    url: "",
  },
  {
    name: "ComfyUI",
    license: "GPL-3.0",
    note: "本地生成后端与节点运行时",
    url: "https://github.com/comfyanonymous/ComfyUI",
  },
  {
    name: "audio.cpp",
    license: "MIT",
    note: "Aixora Studio 底层的 GGUF 音频推理引擎",
    url: "https://github.com/occ-ai/audio.cpp",
  },
  {
    name: "Breeze TTS 2",
    license: "BreezeBlue",
    note: "本地 TTS 服务，台词合成与成片配音的默认引擎之一",
    url: "https://breezeblue.ai/",
  },
  {
    name: "IndexTTS-2",
    license: "Apache-2.0",
    note: "零样本情感 TTS，配音链路选用",
    url: "https://github.com/index-tts/index-tts",
  },
  {
    name: "Qwen-Image 2.1",
    license: "Apache-2.0",
    note: "文生图、图生图与编辑模型",
    url: "https://huggingface.co/Qwen/Qwen-Image",
  },
  {
    name: "MiniMax H3",
    license: "MiniMax H3 Community License",
    note: "视频与音频联合生成底模",
    url: "https://huggingface.co/MiniMaxAI/MiniMax-H3",
  },
  {
    name: "Pika H3 Flex",
    license: "MiniMax H3 Community License",
    note: "Pika Flex 6 步 FL2V / Ref2V 适配器与工作流参考",
    url: "https://huggingface.co/Pika-Labs/Pika-H3-Flex",
  },
  {
    name: "MOSS-Image",
    license: "见上游模型页",
    note: "MOSS 文生图与编辑模型",
    url: "https://github.com/OpenMOSS/MOSS-Image",
  },
  {
    name: "YuE2",
    license: "见上游模型页",
    note: "文生音乐与参考翻唱",
    url: "https://github.com/multimodal-art-projection/YuE",
  },
  {
    name: "dsh-dafeiyu",
    license: "MIT",
    note: "蓝色大肥鱼桌宠动画素材",
    url: "https://github.com/QCYTSN/dsh-dafeiyu",
  },
  {
    name: "React Flow / Lucide / Tailwind CSS / Fastify / Vite",
    license: "MIT / ISC / MIT / MIT / MIT",
    note: "画布、图标、样式、服务端与构建工具",
    url: "https://reactflow.dev/",
  },
];

export function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <WorkspacePage title="关于与开源致谢" subtitle="DAGUA工作台 · 作者 Dagua · 本地优先的 AI 创作工作台" onClose={onClose}>
      <div className="workspace-readable">
          <a
            href="https://github.com/lten44"
            target="_blank"
            rel="noreferrer"
            className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-white/[0.025] px-3 py-2.5 transition hover:border-white/20"
          >
            <span>
              <span className="block text-[0.8125rem] font-medium text-zinc-200">作者：Dagua</span>
              <span className="mt-0.5 block text-[0.6875rem] text-zinc-500">
                GitHub · lten44
              </span>
            </span>
            <span className="text-[0.75rem] text-[#8fb2ff]">github.com/lten44</span>
          </a>
          <p className="mb-3 text-[0.75rem] leading-5 text-zinc-500">
            DAGUA工作台 是一个本地优先的 AI 画布。程序、交互和部分工作流参考了下面的开源项目；
            模型权重遵循各自的上游许可证，不随基础程序包自动分发。
          </p>
          <div className="workspace-card-grid">
            {CREDITS.map((item) => (
              <div
                key={item.name}
                className="rounded-xl border border-white/8 bg-white/[0.025] p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[0.8125rem] font-medium text-zinc-200">{item.name}</div>
                    <div className="mt-0.5 text-[0.6875rem] leading-4 text-zinc-500">{item.note}</div>
                  </div>
                  <span className="shrink-0 rounded-full border border-white/10 px-1.5 py-0.5 text-[0.625rem] text-zinc-400">
                    {item.license}
                  </span>
                </div>
                {item.url && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 text-[0.6875rem] text-[#9fb8e8] hover:text-[#cfe0ff]"
                  >
                    <ExternalLink size={12} /> 查看上游
                  </a>
                )}
              </div>
            ))}
          </div>
          <p className="mt-4 text-[0.6875rem] leading-4 text-zinc-600">
            如果你认为某个署名或许可证需要修正，请提交 issue。我们会在下一次版本中更新。
          </p>
      </div>
    </WorkspacePage>
  );
}
