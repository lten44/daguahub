import type { MutableRefObject } from "react";
import { useState } from "react";
import type { Storyboard, StoryboardShot } from "../api";
import { WorkspacePage } from "../WorkspacePage";
import { Tabs, TabsList, TabsTrigger, TabsPanel } from "../ui/Tabs";
import { StudioWorkspace } from "../studio/StudioWorkspace";
import { EpisodesWorkspace } from "../studio/EpisodesWorkspace";
import { BoardWorkspace } from "../studio/BoardWorkspace";
import { DirectorWorkspace } from "../DirectorWorkspace";
import { AssetHub } from "../assets/AssetHub";
import { VoiceWorkspace } from "../voices/VoiceWorkspace";
import { EditorWorkspace } from "../editor/EditorWorkspace";

/** 一条动线：剧本 → 分集 → 分镜 → 导演台 → 资产定妆 → 配音 → 出片。 */
type ProductionTab = "script" | "episodes" | "board" | "director" | "cast" | "voice" | "cut";

const TABS: { id: ProductionTab; label: string; step: string }[] = [
  { id: "script", label: "剧本", step: "①" },
  { id: "episodes", label: "分集", step: "②" },
  { id: "board", label: "分镜板", step: "③" },
  { id: "director", label: "导演台", step: "④" },
  { id: "cast", label: "资产定妆", step: "⑤" },
  { id: "voice", label: "配音", step: "⑥" },
  { id: "cut", label: "出片", step: "⑦" },
];

const HINTS: Record<ProductionTab, string> = {
  script: "选题、大纲与剧本；27 个技能阶段都在这里，从哪一步开始都行。",
  episodes: "把剧本拆成分集，一集一段，后续分镜按集生成。",
  board: "分镜板按集排出镜头顺序，可拖拽调整与预览。",
  director: "导演台做真正的分镜制作：项目与角色 → 分镜画面 → 视频与成片。",
  cast: "人物卡、场景卡、道具卡一次定妆，全片复用，可一键补齐多视图。",
  voice: "对白、旁白与配乐；参考音色可复用，试听后回导演台合成。",
  cut: "时间线剪辑：裁剪、变速、转场、字幕与导出成片。",
};

export function ProductionWorkspace({
  onClose, onOpenCanvas, onOpenExtensions, onOpenSkills, onSendToDirector,
  studioHandoff, importStoryboard, createStoryboardCanvas, directorSave, onOpenResources,
}: {
  onClose: () => void;
  onOpenCanvas: () => void;
  onOpenExtensions: () => void;
  onOpenSkills: () => void;
  onSendToDirector: (text: string) => void;
  studioHandoff: string;
  importStoryboard: (shots: StoryboardShot[], storyboard: Storyboard) => void;
  createStoryboardCanvas: (shots: StoryboardShot[], storyboard: Storyboard) => Promise<void>;
  directorSave: MutableRefObject<(() => Promise<boolean>) | null>;
  onOpenResources: (tab?: string) => void;
}) {
  const [tab, setTab] = useState<ProductionTab>("script");
  const current = TABS.find(item => item.id === tab) ?? TABS[0];

  return <WorkspacePage
    title="制作台"
    subtitle={`${current.step} ${current.label} · ${HINTS[tab]}`}
    onClose={onClose}
    className="production-page"
  >
    <Tabs value={tab} onValueChange={value => setTab(value as ProductionTab)}>
      <div className="pl-toolbar">
        <TabsList label="制作动线" className="pl-flow">
          {TABS.map(item => <TabsTrigger key={item.id} value={item.id} className="pl-flow-step">
            <span aria-hidden="true">{item.step}</span>{item.label}
          </TabsTrigger>)}
        </TabsList>
        <button type="button" className="pl-canvas-entry" onClick={onOpenCanvas}>打开自由画布</button>
      </div>
      <div className="pl-embed">
        <TabsPanel value="script">
          <StudioWorkspace embedded onClose={onClose} onOpenExtensions={onOpenExtensions} onOpenSkills={onOpenSkills} onSendToDirector={onSendToDirector} />
        </TabsPanel>
        <TabsPanel value="episodes">
          <EpisodesWorkspace embedded onClose={onClose} onSendToDirector={onSendToDirector} />
        </TabsPanel>
        <TabsPanel value="board">
          <BoardWorkspace embedded onClose={onClose} onOpenSkills={onOpenSkills} />
        </TabsPanel>
        <TabsPanel value="director">
          <DirectorWorkspace
            embedded
            onClose={onClose}
            initialScript={studioHandoff}
            onImport={importStoryboard}
            onCreateCanvas={createStoryboardCanvas}
            saveGuard={directorSave}
            onOpenSkills={onOpenSkills}
          />
        </TabsPanel>
        <TabsPanel value="cast">
          <AssetHub onClose={onClose} />
        </TabsPanel>
        <TabsPanel value="voice">
          <VoiceWorkspace onClose={onClose} onOpenResources={onOpenResources} />
        </TabsPanel>
        <TabsPanel value="cut">
          <EditorWorkspace onClose={onClose} />
        </TabsPanel>
      </div>
    </Tabs>
  </WorkspacePage>;
}
