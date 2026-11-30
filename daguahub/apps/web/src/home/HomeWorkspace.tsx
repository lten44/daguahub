import { useState } from "react";
import { ArrowRight, LayoutGrid, MessageSquare, Sparkles } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { PRODUCTION_STEPS } from "../production/steps";
import { OnboardingOverlay, isOnboarded } from "../onboarding/OnboardingOverlay";
import "../styles/home.css";

interface HomeWorkspaceProps {
  onClose: () => void;
  onOpen: (panel: "production" | "canvas" | "agent") => void;
}

export function HomeWorkspace({ onClose, onOpen }: HomeWorkspaceProps) {
  const [showGuide, setShowGuide] = useState(() => !isOnboarded());

  return (
    <WorkspacePage title="我的项目" subtitle="一条动线做完整部片子；只想做单张图或单个片段，进自由画布" onClose={onClose}>
      {showGuide && <OnboardingOverlay onDone={() => setShowGuide(false)} />}
      <section className="home-hero">
        <div>
          <h2>先聊清楚要做什么，再动手</h2>
          <p>没有头绪就从「先聊方案」开始：跟 AI 说个题材或想法，它帮你把剧本、分镜、资产和出片该准备什么列清楚。已经想好了就直接进制作台。</p>
        </div>
        <div className="home-hero-actions">
          <button type="button" className="home-primary" onClick={() => onOpen("agent")}>
            <MessageSquare size={16} /> 先聊方案 <ArrowRight size={14} />
          </button>
          <button type="button" className="home-secondary" onClick={() => onOpen("production")}>
            <Sparkles size={16} /> 进入制作台 <ArrowRight size={14} />
          </button>
          <button type="button" className="home-secondary" onClick={() => onOpen("canvas")}>
            <LayoutGrid size={16} /> 打开自由画布
          </button>
        </div>
      </section>
      <ol className="home-flow" aria-label="创作动线">
        {PRODUCTION_STEPS.map(item => (
          <li key={item.key} className={`home-flow-step${item.required ? "" : " is-optional"}`}>
            <span className="home-flow-num" aria-hidden="true">{item.step}</span>
            <strong>{item.label}{item.required ? null : <em className="home-flow-tag">可选</em>}</strong>
            <small>{item.detail}</small>
          </li>
        ))}
      </ol>
      <p className="home-note">带「可选」的分集与配音不是每部片子都要，制作台里默认折进「更多」；素材库、模型中心与设置都在左侧导航。
        <button type="button" className="home-replay" onClick={() => setShowGuide(true)}>看 3 分钟引导</button>
      </p>
    </WorkspacePage>
  );
}
