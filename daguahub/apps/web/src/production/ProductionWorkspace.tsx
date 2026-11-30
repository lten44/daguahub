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
import { OPTIONAL_STEPS, PRODUCTION_STEPS, findStep, type ProductionStepKey } from "./steps";

/** 一条动线：剧本 → 分集 → 分镜 → 导演台 → 资产定妆 → 配音 → 出片。
 *  分集与配音是可选环节，默认折进「更多」，需要时展开。 */
type ProductionTab = ProductionStepKey;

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
  const [showOptional, setShowOptional] = useState(false);
  const current = findStep(tab);
  // 可选环节默认藏起来；正在看的那一段若属于可选，也要显示出来，避免「选中了却看不到」。
  const visibleSteps = PRODUCTION_STEPS.filter(step => step.required || showOptional || step.key === tab);
  const hiddenOptional = OPTIONAL_STEPS.filter(step => step.key !== tab).length > 0;

  return <WorkspacePage
    title="制作台"
    subtitle={`${current.step} ${current.label} · ${current.hint}`}
    onClose={onClose}
    className="production-page"
  >
    <Tabs value={tab} onValueChange={value => setTab(value as ProductionTab)}>
      <div className="pl-toolbar">
        <TabsList label="制作动线" className="pl-flow">
          {visibleSteps.map(item => <TabsTrigger key={item.key} value={item.key} className="pl-flow-step">
            <span aria-hidden="true">{item.step}</span>{item.label}
            {!item.required && <em className="pl-flow-optional">可选</em>}
          </TabsTrigger>)}
        </TabsList>
        {hiddenOptional && !showOptional && (
          <button type="button" className="pl-more" onClick={() => setShowOptional(true)}>
            更多（{OPTIONAL_STEPS.map(step => step.label).join(" · ")}）
          </button>
        )}
        {showOptional && (
          <button type="button" className="pl-more" onClick={() => { setShowOptional(false); if (!current.required) setTab("script"); }}>
            收起可选环节
          </button>
        )}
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
