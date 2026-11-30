import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { registerProviders } from "./providers.js";
import { registerSkills } from "./skills.js";
import { registerSkillsRun } from "./skillsRun.js";
import { registerAgent } from "./agent.js";
import { registerCloud } from "./cloud.js";
import { registerAccount } from "./account.js";
import { registerStudioProjects } from "./studioProjects.js";
import { registerStudioBoard } from "./studioBoard.js";
import { registerStudioRender } from "./studioRender.js";
import { registerStudioEpisodes } from "./studioEpisodes.js";
import { registerStudioCut } from "./studioCut.js";
import { registerStudioAudio } from "./studioAudio.js";
import { registerStudioPipeline } from "./studioPipeline.js";
import { registerStudioTasks } from "./studioTasks.js";
import { buildTaskKinds } from "./studioTaskKinds.js";
import { registerVideoDigest } from "./videoDigest.js";
import { registerVoices } from "./voices.js";
import { registerVramGuard } from "./vramGuard.js";
import { registerComfyControl } from "./comfyControl.js";
import { registerAssets } from "../assets/index.js";
import { registerEditor } from "../editor/index.js";
import { registerModelHubExtras } from "../modelhub/index.js";
import { registerDoctor } from "../system/doctor.js";
import { registerDialogs } from "../system/dialogs.js";
import { ensurePortableFont } from "../system/fonts.js";
import { registerEngine } from "../engine/index.js";
import { registerAudioBackend } from "./audioBackend.js";
import { registerScenarios } from "./scenarios.js";
import { resolveAssetsDir, resolveCatalogDir, resolveComfyAppDir, resolveEngineDir, resolveGeneratedDir, resolveModelsDir } from "../paths.js";

export interface ExtensionsOptions {
  /** ComfyUI_windows_portable 目录（安装版由 Electron 传数据根下的路径） */
  comfyDir?: string;
  /** 音频后端（Aixora Studio）目录 */
  audioDir?: string;
  /** 音频后端地址，默认 http://127.0.0.1:7899 */
  audioUrl?: string;
  /** 音频模型目录；不给就用它自带的 <audioDir>/models */
  audioModelsDir?: string;
  /** 随应用自动拉起音频后端 */
  audioAutoStart?: boolean;
  /** 模型目录 */
  modelsDir?: string;
  /** 成片输出目录（library/generated） */
  comfyOutputDir?: string;
  /** 随应用自动拉起 ComfyUI（安装版 true；仓库开发默认 false） */
  comfyAutoStart?: boolean;
  dataDir: string;
  repoRoot: string;
  comfyUrl?: string;
  /** 素材中心根目录（library/catalog）；voices 的参考音色导入要用它 */
  catalogDir?: string;
  onActivateComfy?: (url: string) => void;
  /** 外面（job 队列）还有活没干完，显存守护据此判断别乱释放 */
  isBusy?: () => boolean;
}


/**
 * 扩展中心：模型提供商（本地 ComfyUI + 网络 API）、技能系统（解锁版）、云算力面板。
 * 全部为本机自用能力，注册即用，无任何付费校验。
 */
export function registerExtensions(app: FastifyInstance, db: DatabaseSync, options: ExtensionsOptions): void {
  // 素材中心根目录只解析一次：低于这一层不许再自己拼 catalog。
  const catalogDir = options.catalogDir ?? resolveCatalogDir(options.repoRoot);
  // ComfyUI 启停：顶栏那个「离线」点一下就能把本地后端拉起来，不用去双击 bat。
  registerComfyControl(app, {
    comfyUrl: options.comfyUrl,
    comfyDir: options.comfyDir,
    modelsDir: options.modelsDir,
    outputDir: options.comfyOutputDir ?? resolveGeneratedDir(options.repoRoot),
    logDir: path.join(options.dataDir, "logs"),
    settingsPath: path.join(options.dataDir, "comfy-settings.json"),
    autoStartDefault: options.comfyAutoStart === true,
  });
  registerProviders(app, db, { comfyUrl: options.comfyUrl, onActivateComfy: options.onActivateComfy });
  // 音频后端（Aixora Studio）：配音/音乐/ASR 都在它那边跑，这里只负责托管与清单。
  const audioWorkbench = registerAudioBackend(app, {
    audioDir: options.audioDir,
    audioUrl: options.audioUrl,
    modelsDir: options.audioModelsDir,
    logDir: path.join(options.dataDir, "logs"),
    settingsPath: path.join(options.dataDir, "audio-settings.json"),
    autoStartDefault: options.audioAutoStart === true,
  });
  registerSkills(app, { repoRoot: options.repoRoot, dataDir: options.dataDir });
  registerSkillsRun(app, db, { repoRoot: options.repoRoot, dataDir: options.dataDir });
  // 内嵌 Agent：对话式，工具只 propose。挂在技能系统后面，因为它要用 resolveSkill 拿提示词正文。
  registerAgent(app, db, { repoRoot: options.repoRoot, dataDir: options.dataDir });
  registerCloud(app, db);
  registerAccount(app, db, { dataDir: options.dataDir, repoRoot: options.repoRoot });
  // 资产中枢：人物卡/场景卡/道具卡 + 全链路溯源（导演台、生成面板、剪辑台共用一本账）。
  registerAssets(app, db, { dataDir: options.dataDir });
  // 剪辑台：工程时间线（sqlite）+ 能力/拍点/波形 + 成片渲染。
  registerEditor(app, db, {
    dataDir: options.dataDir,
    generatedDir: options.comfyOutputDir ?? resolveGeneratedDir(options.repoRoot),
    assetsDir: resolveAssetsDir(options.repoRoot),
    catalogDir,
  });
  registerModelHubExtras(app, { modelsDir: resolveModelsDir(options.repoRoot), comfyAppDir: resolveComfyAppDir(options.repoRoot), db });
  // 便携字体：<root>/fonts 里没有就从本机系统字体复制一份（只本机自用，不随安装包分发），
  // 否则换盘 / 换机后烧字幕会直接失败。复制失败不影响启动，体检里会给出修法。
  try {
    const portableFont = ensurePortableFont({ root: path.resolve(options.repoRoot, "..") });
    if (portableFont.copied) app.log.info({ font: portableFont.path }, portableFont.note);
  } catch (error) {
    app.log.warn({ error }, "便携字体准备失败，字幕出片可能不可用");
  }
  // 环境体检：便携根/ffmpeg/字体/ComfyUI/磁盘各一条，缺什么都给一句能照做的修法。
  registerDoctor(app, {
    root: path.resolve(options.repoRoot, ".."),
    dataDir: options.dataDir,
    generatedDir: options.comfyOutputDir ?? resolveGeneratedDir(options.repoRoot),
    modelsDir: resolveModelsDir(options.repoRoot),
    comfyAppDir: resolveComfyAppDir(options.repoRoot),
    engineHostPath: resolveEngineDir(options.repoRoot),
  });
  // FreeVideo 引擎：它不是独立推理服务，是带插件的 ComfyUI；这里只报状态，不抢起停。
  registerEngine(app, { engineRoot: resolveEngineDir(options.repoRoot), comfyUrl: options.comfyUrl ?? "http://127.0.0.1:8188" });
  // 本机目录选择：模型目录这类路径只能由服务端弹系统对话框拿绝对路径（浏览器拿不到）。
  registerDialogs(app);
  registerStudioProjects(app, db);
  registerStudioBoard(app, db);
  registerStudioRender(app, db);
  registerStudioEpisodes(app, db);
  const studioAudio = registerStudioAudio(app, db, { dataDir: options.dataDir });
  registerStudioCut(app, db, {
    dataDir: options.dataDir,
    comfyUrl: options.comfyUrl,
    audioTracks: projectId =>
      studioAudio.filesFor(projectId).map(({ track, file }) => ({
        id: track.id,
        kind: track.kind,
        name: track.name,
        file,
        gainDb: track.gainDb,
        startSec: track.startSec,
        loop: track.loop,
        fadeIn: track.fadeIn,
        fadeOut: track.fadeOut,
      })),
  });
  registerStudioPipeline(app, db, { repoRoot: options.repoRoot, dataDir: options.dataDir });
  registerVideoDigest(app, db);
  registerVoices(app, db, {
    dataDir: options.dataDir,
    comfyUrl: options.comfyUrl,
    catalogDir,
    workbench: audioWorkbench,
  });
  // 视频字幕 / 翻译配音：代理 Aixora 的 scenario 子系统；翻译用设置页当前生效的文本模型。
  registerScenarios(app, {
    workbench: audioWorkbench,
    rewriteSettingsPath: path.join(options.dataDir, "rewrite-settings.json"),
  });
  // 调度台放最后注册：执行器要 inject 前面所有路由，先注册完再挂。
  registerStudioTasks(app, db, {
    kinds: buildTaskKinds(app),
    maxConcurrent: Number(process.env.DAGUAHUB_TASK_CONCURRENCY ?? 1) || 1,
  });
  // 显存守护：空闲自动 /free，避免 12G 卡被模型常驻拖到卡顿。
  registerVramGuard(app, { comfyUrl: options.comfyUrl, busy: options.isBusy });
}
