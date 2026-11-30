import { useState } from "react";
import { ArrowRight, Film, MessageSquare, Workflow, X } from "lucide-react";
import "../styles/onboarding.css";

const STORAGE_KEY = "daguahub:onboarded";

type Slide = { icon: typeof Film; title: string; body: string; points: string[] };

const SLIDES: Slide[] = [
  {
    icon: Film,
    title: "这是干什么的",
    body: "DAGUA 工作台把「剧本 → 分镜 → 画面 → 视频 → 成片」串成一条线，全部在你的电脑上跑。",
    points: ["本地出图、出片，素材留在自己硬盘", "不用会剪辑软件，按环节往下走就行", "也可以只做单张图或单个片段"],
  },
  {
    icon: Workflow,
    title: "七步怎么走",
    body: "制作台里七个环节按顺序排开，随时能跳到任意一步接着做。",
    points: ["必需：剧本 → 分镜板 → 导演台 → 资产定妆 → 出片", "可选：分集、配音（默认折进「更多」）", "每一步都能回头改，改了后面会跟着更新"],
  },
  {
    icon: MessageSquare,
    title: "第一次先做什么",
    body: "没头绪就先「先聊方案」，让 AI 帮你把要准备的东西列清楚；有想法就直接进制作台写剧本。",
    points: ["先聊方案：说个题材，拿一份可执行的清单", "进制作台：从①剧本开始，先写一句话也行", "卡住了看左侧「设置 → 环境体检」，缺什么它会告诉你"],
  },
];

export function isOnboarded(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return true;
  }
}

/** 首启三屏引导：只在本机第一次打开时出现，看完写 localStorage，不再打扰。 */
export function OnboardingOverlay({ onDone }: { onDone?: () => void }) {
  const [index, setIndex] = useState(0);
  const slide = SLIDES[index];
  const last = index === SLIDES.length - 1;
  const finish = () => {
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* 隐私模式下写不进去也不影响这次浏览 */
    }
    onDone?.();
  };
  const Icon = slide.icon;

  return (
    <div className="onb-backdrop" role="dialog" aria-modal="true" aria-label="新手引导">
      <div className="onb-card">
        <button type="button" className="onb-close" onClick={finish} aria-label="跳过引导"><X size={16} /></button>
        <div className="onb-icon"><Icon size={20} /></div>
        <h2>{slide.title}</h2>
        <p className="onb-body">{slide.body}</p>
        <ul className="onb-points">
          {slide.points.map(point => <li key={point}>{point}</li>)}
        </ul>
        <div className="onb-foot">
          <div className="onb-dots" aria-hidden="true">
            {SLIDES.map((item, i) => <span key={item.title} className={i === index ? "is-active" : ""} />)}
          </div>
          <div className="onb-actions">
            {index > 0 && <button type="button" className="onb-ghost" onClick={() => setIndex(index - 1)}>上一页</button>}
            <button type="button" className="onb-primary" onClick={() => (last ? finish() : setIndex(index + 1))}>
              {last ? "开始使用" : "下一步"} <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
