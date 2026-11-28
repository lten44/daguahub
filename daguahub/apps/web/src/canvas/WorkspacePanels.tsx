import type { MutableRefObject } from "react";
import type { CanvasNode } from "../types";
import type { HardwareRecommendation } from "../api";
import type { CanvasPrefs } from "../SettingsDialog";
import type { CanvasTemplate } from "../templates";
import type { Storyboard, StoryboardShot } from "../api";
import { AssetPanel } from "../CanvasPanels";
import { AssetHub } from "../assets/AssetHub";
import { ModelCenter } from "../modelhub/ModelCenter";
import { HomeWorkspace } from "../home/HomeWorkspace";
import { ProductionWorkspace } from "../production/ProductionWorkspace";
import { PipelineWorkspace } from "../pipeline/PipelineWorkspace";
import { EditorWorkspace } from "../editor/EditorWorkspace";
import { PromptPanel, TemplatePanel, ConfigPanel } from "../CanvasPanels";
import { ResourcePanel } from "../ResourceCenter";
import { ExtensionsWorkspace } from "../extensions/ExtensionsWorkspace";
import { WorkbenchWorkspace } from "../workbench/WorkbenchWorkspace";
import { StudioWorkspace } from "../studio/StudioWorkspace";
import { BoardWorkspace } from "../studio/BoardWorkspace";
import { EpisodesWorkspace } from "../studio/EpisodesWorkspace";
import { CatalogWorkspace } from "../CatalogWorkspace";
import { AgentPanel } from "../studio/AgentPanel";
import { SkillPlazaWorkspace } from "../skills/SkillPlazaWorkspace";
import { VoiceWorkspace } from "../voices/VoiceWorkspace";
import { DirectorWorkspace } from "../DirectorWorkspace";
import { ThemePanel } from "../ThemePanel";
import { AboutDialog } from "../AboutDialog";
import { SettingsDialog } from "../SettingsDialog";

export type CanvasPanelId =
  | "home" | "production" | "prompts" | "extensions" | "pipeline" | "editor" | "workbench" | "studio" | "board"
  | "episodes" | "assets" | "assetHub" | "modelCenter" | "canvas" | "voices" | "agent" | "skills"
  | "catalog" | "config" | "templates" | "resources" | "director" | "theme" | "about" | "settings" | null;

export interface WorkspacePanelsProps {
  activePanel: string | null;
  setActivePanel: (panel: CanvasPanelId) => void;
  nodes: CanvasNode[];
  focusNode: (id: string) => void;
  insertPrompt: (text: string) => void;
  setStudioHandoff: (text: string) => void;
  openSkills: () => void;
  closeSkills: () => void;
  panelBeforeSkills: string | null | undefined;
  studioHandoff: string;
  comfyOnline: boolean;
  applyTemplate: (template: CanvasTemplate) => void;
  openResources: (tab?: string) => void;
  resourceTab: string | null | undefined;
  fitView: (options?: { padding?: number; duration?: number }) => void;
  tidyLayout: () => void;
  onCleanup: () => void;
  exportCanvas: () => void;
  importRef: MutableRefObject<HTMLInputElement | null>;
  memoryText: string;
  edgeCount: number;
  saveState: "error" | "idle" | "saved" | "saving";
  savedAt: number | null;
  importStoryboard: (shots: StoryboardShot[], storyboard: Storyboard) => void;
  createStoryboardCanvas: (shots: StoryboardShot[], storyboard: Storyboard) => Promise<void>;
  directorSave: MutableRefObject<(() => Promise<boolean>) | null>;
  applyHardwareRecommendation: (recommendation: HardwareRecommendation, kind: "video" | "image") => void;
  canvasPrefs: CanvasPrefs;
  setCanvasPrefs: (prefs: CanvasPrefs) => void;
}

export function WorkspacePanels(props: WorkspacePanelsProps) {
  const { activePanel, setActivePanel, studioHandoff, comfyOnline, nodes, focusNode, insertPrompt, setStudioHandoff, openSkills, closeSkills, panelBeforeSkills, applyTemplate, openResources, resourceTab, fitView, tidyLayout, onCleanup, exportCanvas, importRef, memoryText, edgeCount, saveState, savedAt, importStoryboard, createStoryboardCanvas, directorSave, applyHardwareRecommendation, canvasPrefs, setCanvasPrefs } = props;
  const directorOpen = activePanel === "director";
  const themeOpen = activePanel === "theme";
  const aboutOpen = activePanel === "about";
  const settingsOpen = activePanel === "settings";

  return (
    <>
          {activePanel === "assets" && <AssetPanel nodes={nodes} onClose={() => setActivePanel(null)}
            onFocus={id => { setActivePanel(null); focusNode(id); }} />}
          {activePanel === "assetHub" && <AssetHub onClose={() => setActivePanel(null)} />}
          {activePanel === "modelCenter" && <ModelCenter onClose={() => setActivePanel(null)} />}
          {activePanel === "home" && <HomeWorkspace onClose={() => setActivePanel(null)} onOpen={panel => setActivePanel(panel)} />}
          {activePanel === "production" && (
            <ProductionWorkspace
              onClose={() => setActivePanel(null)}
              onOpenCanvas={() => setActivePanel("canvas")}
              onOpenExtensions={() => setActivePanel("extensions")}
              onOpenSkills={openSkills}
              onSendToDirector={text => { setStudioHandoff(text); }}
              studioHandoff={studioHandoff}
              importStoryboard={importStoryboard}
              createStoryboardCanvas={createStoryboardCanvas}
              directorSave={directorSave}
              onOpenResources={openResources}
            />
          )}
          {activePanel === "pipeline" && (
            <PipelineWorkspace
              onClose={() => setActivePanel(null)}
              onOpenEditor={() => setActivePanel("editor")}
              onOpenExtensions={() => setActivePanel("extensions")}
              onOpenSkills={openSkills}
              onSendToDirector={text => { setStudioHandoff(text); setActivePanel("director"); }}
            />
          )}
          {activePanel === "editor" && <EditorWorkspace onClose={() => setActivePanel(null)} />}
        {activePanel === "prompts" && (
          <PromptPanel onClose={() => setActivePanel(null)} onInsert={insertPrompt} />
        )}
        {activePanel === "extensions" && (
          <ExtensionsWorkspace onClose={() => setActivePanel(null)} onOpenSkills={() => setActivePanel("skills")} />
        )}
        {activePanel === "workbench" && (
          <WorkbenchWorkspace
            onClose={() => setActivePanel(null)}
            onOpenExtensions={() => setActivePanel("extensions")}
            onOpenSkills={() => setActivePanel("skills")}
            onSendToDirector={text => setStudioHandoff(text)}
            onOpenDirector={() => setActivePanel("director")}
          />
        )}
        {activePanel === "studio" && (
          <StudioWorkspace onClose={() => setActivePanel(null)} onOpenExtensions={() => setActivePanel("extensions")} onOpenSkills={openSkills} onSendToDirector={text => { setStudioHandoff(text); setActivePanel("director"); }} />
        )}
        {activePanel === "board" && (
          <BoardWorkspace onClose={() => setActivePanel(null)} onOpenSkills={openSkills} />
        )}
        {activePanel === "episodes" && (
          <EpisodesWorkspace onClose={() => setActivePanel(null)} onSendToDirector={text => { setStudioHandoff(text); setActivePanel("director"); }} />
        )}
        {activePanel === "templates" && (
          <TemplatePanel
            onClose={() => setActivePanel(null)}
            onApply={applyTemplate}
          />
        )}
        {activePanel === "catalog" && (
          <CatalogWorkspace onClose={() => setActivePanel(null)} />
        )}
        {activePanel === "agent" && (
          <AgentPanel onClose={() => setActivePanel(null)} onOpenSkills={openSkills} />
        )}
        {activePanel === "skills" && (
          <SkillPlazaWorkspace onClose={closeSkills} backLabel={panelBeforeSkills ? "返回上一页" : undefined} onOpenExtensions={() => setActivePanel("extensions")} />
        )}
        {activePanel === "voices" && (
          <VoiceWorkspace onClose={() => setActivePanel(null)} onOpenResources={openResources} />
        )}
        {activePanel === "resources" && (
          <ResourcePanel key={resourceTab ?? "all"} onClose={() => setActivePanel(null)} initialTab={resourceTab ?? undefined} />
        )}
        {activePanel === "config" && (
          <ConfigPanel
            onClose={() => setActivePanel(null)}
            onFit={() => { setActivePanel(null); void fitView({ padding: 0.2, duration: 220 }); }}
            onTidy={() => { setActivePanel(null); tidyLayout(); }}
            onCleanup={onCleanup}
            onExport={exportCanvas}
            onImport={() => importRef.current?.click()}
            memoryText={memoryText}
            comfyOnline={comfyOnline}
            nodeCount={nodes.length}
            edgeCount={edgeCount}
            saveState={saveState}
            savedAt={savedAt}
          />
        )}
          {themeOpen && <ThemePanel onClose={() => setActivePanel(null)} />}
          {aboutOpen && <AboutDialog onClose={() => setActivePanel(null)} />}
          {directorOpen && <DirectorWorkspace onClose={() => { setActivePanel(null); setStudioHandoff(""); }} initialScript={studioHandoff} onImport={importStoryboard} onCreateCanvas={createStoryboardCanvas} saveGuard={directorSave} onOpenSkills={openSkills} />}
          {settingsOpen && (
            <SettingsDialog
              onClose={() => setActivePanel(null)}
              onApplyHardware={applyHardwareRecommendation}
              onCleanup={onCleanup}
              canvasPrefs={canvasPrefs}
              onCanvasPrefsChange={setCanvasPrefs}
              onOpenAssets={() => setActivePanel("assets")}
            />
          )}
    </>
  );
}
