import { ArrowRight, LayoutGrid, Sparkles } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import "../styles/home.css";

interface HomeWorkspaceProps {
  onClose: () => void;
  onOpen: (panel: "production" | "canvas") => void;
}

const FLOW: { step: string; label: string; detail: string }[] = [
  { step: "①", label: "剧本", detail: "选题 · 大纲 · 剧本" },
  { step: "②", label: "分集", detail: "拆集 · 定结构" },
  { step: "③", label: "分镜板", detail: "排镜头 · 看顺序" },
  { step: "④", label: "导演台", detail: "角色 · 分镜画面 · 视频" },
  { step: "⑤", label: "资产定妆", detail: "人物 · 场景 · 道具" },
  { step: "⑥", label: "配音", detail: "对白 · 旁白 · 配乐" },
  { step: "⑦", label: "出片", detail: "时间线 · 字幕 · 导出" },
];

export function HomeWorkspace({ onClose, onOpen }: HomeWorkspaceProps) {
  return (
    <WorkspacePage title="我的项目" subtitle="一条动线做完整部片子；只想做单张图或单个片段，进自由画布" onClose={onClose}>
      <section className="home-hero">
        <div>
          <h2>从剧本到成片，都在制作台里</h2>
          <p>七个环节在同一个页面按顺序排开，随时可以跳到任意一步接着做。素材、配音与资产在这里共用，不用来回切换页面。</p>
        </div>
        <div className="home-hero-actions">
          <button type="button" className="home-primary" onClick={() => onOpen("production")}>
            <Sparkles size={16} /> 进入制作台 <ArrowRight size={14} />
          </button>
          <button type="button" className="home-secondary" onClick={() => onOpen("canvas")}>
            <LayoutGrid size={16} /> 打开自由画布
          </button>
        </div>
      </section>
      <ol className="home-flow" aria-label="创作动线">
        {FLOW.map(item => (
          <li key={item.step} className="home-flow-step">
            <span className="home-flow-num" aria-hidden="true">{item.step}</span>
            <strong>{item.label}</strong>
            <small>{item.detail}</small>
          </li>
        ))}
      </ol>
      <p className="home-note">素材库、模型中心与设置都在左侧导航；找不到某个旧页面时，它已经并进制作台的对应环节。</p>
    </WorkspacePage>
  );
}
