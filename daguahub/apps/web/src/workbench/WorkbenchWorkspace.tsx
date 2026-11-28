import { useState } from "react";
import { Layers, ListOrdered, LayoutList, Clapperboard, Film, ArrowRight, Sparkles } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { StudioWorkspace } from "../studio/StudioWorkspace";
import { EpisodesWorkspace } from "../studio/EpisodesWorkspace";
import { BoardWorkspace } from "../studio/BoardWorkspace";
import { CutPanel } from "../studio/CutPanel";

// 阶段 1 曾经是「参考解读（B 站教程拆解）」。那三个 B 站链接是拿来研究导演大师的
// 交互用的参考资料，不是这条流水线的第一步；用户与产品都不需要它作为创作阶段，
// 所以这里恢复成「选题 · 大纲 · 剧本」起步。拆解代码仍在 server/extensions/videoDigest.ts，
// 需要时再单独接成工具入口，不占创作台的阶段条。
type Phase = "text" | "episodes" | "board" | "finish";

const PHASES: { key: Phase; label: string; hint: string; icon: typeof Layers }[] = [
  { key: "text", label: "选题 · 大纲 · 剧本", hint: "27 个阶段的技能台", icon: Layers },
  { key: "episodes", label: "分集", hint: "拆集 · 逐集流水线", icon: ListOrdered },
  { key: "board", label: "分镜", hint: "镜头表 · 逐镜出图", icon: LayoutList },
  { key: "finish", label: "成片", hint: "送进成片台", icon: Clapperboard },
];

/**
 * 短剧创作台：把「选题 → 大纲 → 剧本 → 分集 → 分镜 → 出图 → 成片」收成一套流程。
 * 之前导演台、短剧流水线、分镜板、分集各自是一个入口，逻辑重叠；
 * 现在统一在这里分阶段推进，成片阶段再交给导演台做镜头级生成。
 * 阶段63：与导航定名一致，这里就叫「短剧创作台」。
 */
export function WorkbenchWorkspace({
  onClose,
  onOpenExtensions,
  onOpenSkills,
  onSendToDirector,
  onOpenDirector,
}: {
  onClose: () => void;
  onOpenExtensions?: () => void;
  onOpenSkills?: () => void;
  onSendToDirector?: (text: string) => void;
  onOpenDirector?: () => void;
}) {
  const [phase, setPhase] = useState<Phase>(() => {
    if (typeof window === "undefined") return "text";
    const value = new URLSearchParams(window.location.search).get("phase");
    // 旧链接里的 ?phase=video 仍然能开（落到选题阶段），只是不再有这一步
    if (value === "video") return "text";
    return value && ["text", "episodes", "board", "finish"].includes(value) ? (value as Phase) : "text";
  });

  return (
    <WorkspacePage title="短剧创作台" subtitle="一条流程走完：选题 → 大纲 → 剧本 → 分集 → 分镜 → 出图 → 成片" onClose={onClose}>
      <nav className="dg-phasebar" aria-label="创作阶段">
        {PHASES.map((item, index) => {
          const Icon = item.icon;
          const active = phase === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={`dg-phase ${active ? "is-active" : ""}`}
              onClick={() => setPhase(item.key)}
              aria-current={active ? "step" : undefined}
            >
              <span className="dg-phase-index">{index + 1}</span>
              <Icon size={14} />
              <span className="dg-phase-text">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
            </button>
          );
        })}
        <span className="dg-phasebar-fill" />
      </nav>

      <div className="dg-phase-body">
        {phase === "text" && (
          <StudioWorkspace
            embedded
            onClose={onClose}
            onOpenExtensions={onOpenExtensions}
            onSendToDirector={text => {
              onSendToDirector?.(text);
              setPhase("finish");
            }}
          />
        )}
        {phase === "episodes" && (
          <EpisodesWorkspace
            embedded
            onClose={onClose}
            onSendToDirector={text => {
              onSendToDirector?.(text);
              setPhase("finish");
            }}
          />
        )}
        {phase === "board" && <BoardWorkspace embedded onClose={onClose} />}
        {phase === "finish" && (
          <section className="dg-finish">
            <CutPanel embedded onClose={onClose} />
            <div className="dg-finish-grid">
              <article>
                <h2>1. 带剧本过去</h2>
                <p>把当前剧本/分集正文送到成片台，按镜头逐条生成。</p>
                <button type="button" className="dg-btn-primary" onClick={() => onOpenDirector?.()}>
                  <Film size={14} /> 打开成片台
                </button>
              </article>
              <article>
                <h2>2. 检查分镜</h2>
                <p>分镜表里每一镜的景别、画面、视频提示词会作为生成依据。</p>
                <button type="button" onClick={() => setPhase("board")}>
                  <LayoutList size={14} /> 回到分镜
                </button>
              </article>
              <article>
                <h2>3. 补资产</h2>
                <p>角色、场景、道具的定型图在素材中心与资产库里维护，生成时可作参考；技能换写法在技能与扩展里调。</p>
                <button type="button" onClick={() => (onOpenSkills ?? onOpenExtensions)?.()}>
                  <ArrowRight size={14} /> 去技能与扩展
                </button>
              </article>
            </div>
          </section>
        )}
      </div>
    </WorkspacePage>
  );
}