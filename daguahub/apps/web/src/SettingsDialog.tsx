import { Select } from "./ui/Select";
import { WorkspacePage } from "./WorkspacePage";
import { useEffect, useState } from "react";
import {
  Bot,
  Check,
  Cloud,
  ChevronRight,
  Cpu,
  ExternalLink,
  FolderOpen,
  Gauge,
  HardDrive,
  Image as ImageIcon,
  Info,
  Keyboard,
  LayoutGrid,
  MemoryStick,
  Moon,
  Monitor,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Video,
  X,
} from "lucide-react";
import {
  fetchComfyControl,
  fetchHardware,
  fetchLibrary,
  setComfyAutostart,
  startComfy,
  stopComfy,
  type ComfyControl,
  type HardwareInfo,
  type HardwareRecommendation,
  type LibraryResult,
} from "./api";
import { progressSkins, themeSkins, useTheme } from "./theme";
import { TextModelPanel } from "./TextModelPanel";
import { CloudModelsPanel } from "./CloudModelsPanel";
import { ErrorText } from "./ui/ErrorText";

export interface CanvasPrefs {
  minimap: boolean;
  snap: boolean;
  gridSize: number;
}

type TabId =
  | "appearance"
  | "canvas"
  | "hardware"
  | "textmodel"
  | "cloud"
  | "assets"
  | "shortcuts"
  | "about";

const TABS: { id: TabId; label: string; icon: typeof Palette }[] = [
  { id: "appearance", label: "外观", icon: Palette },
  { id: "canvas", label: "画布", icon: LayoutGrid },
  { id: "hardware", label: "机器检测", icon: Gauge },
  { id: "textmodel", label: "文本模型", icon: Bot },
  { id: "cloud", label: "云端模型", icon: Cloud },
  { id: "assets", label: "资产与存储", icon: FolderOpen },
  { id: "shortcuts", label: "快捷键", icon: Keyboard },
  { id: "about", label: "关于", icon: Info },
];

function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <button
      type="button"
      // role="switch" + aria-checked 就是开关的无障碍语义。原本只是个普通按钮，
      // 读屏只会念「按钮」加点一下会怎样都不知道，更念不出当前是开还是关。
      // 不用 <input type="checkbox" switch>：那个属性目前只有 Safari 17.4 支持，
      // 在这里会退化成方形复选框，把开关外观弄坏。
      role="switch"
      aria-checked={checked}
      className="settings-toggle-row"
      onClick={() => onChange(!checked)}
    >
      <span className="min-w-0 flex-1 text-left">
        <span className="settings-row-title">{label}</span>
        {description && <span className="settings-row-desc">{description}</span>}
      </span>
      <span className={`settings-switch ${checked ? "is-on" : ""}`} aria-hidden="true">
        <span />
      </span>
    </button>
  );
}

function bytes(size: number) {
  if (!size) return "0 B";
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function SettingsDialog({
  onClose,
  onApplyHardware,
  onCleanup,
  canvasPrefs,
  onCanvasPrefsChange,
  onOpenAssets,
}: {
  onClose: () => void;
  onApplyHardware: (
    recommendation: HardwareRecommendation,
    kind: "video" | "image",
  ) => void;
  onCleanup: () => void;
  canvasPrefs: CanvasPrefs;
  onCanvasPrefsChange: (next: CanvasPrefs) => void;
  onOpenAssets: () => void;
}) {
  const { mode, resolvedMode, setMode, skin, setSkin, progressSkin, setProgressSkin } = useTheme();
  const [tab, setTab] = useState<TabId>("appearance");
  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [hardwareError, setHardwareError] = useState("");
  const [hardwareLoading, setHardwareLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [library, setLibrary] = useState<LibraryResult | null>(null);
  // 顶栏那个「离线」只是没人把 ComfyUI 拉起来：这里让用户看清状态、手动启停，并记住要不要随应用自动起。
  const [comfy, setComfy] = useState<ComfyControl | null>(null);
  const [comfyBusy, setComfyBusy] = useState(false);

  const loadHardware = () => {
    setHardwareLoading(true);
    setHardwareError("");
    fetchHardware()
      .then(setHardware)
      .catch((reason) => setHardwareError(String(reason)))
      .finally(() => setHardwareLoading(false));
  };

  useEffect(() => {
    if (tab !== "hardware" || hardware || hardwareLoading) return;
    loadHardware();
  }, [tab, hardware, hardwareLoading]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void fetchComfyControl()
        .then((next) => {
          if (!cancelled) setComfy(next);
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const toggleComfy = async () => {
    if (!comfy || comfyBusy) return;
    setComfyBusy(true);
    try {
      if (comfy.online) await stopComfy();
      else await startComfy();
      setComfy(await fetchComfyControl());
    } catch {
      // 状态以轮询结果为准，失败不额外弹窗
    } finally {
      setComfyBusy(false);
    }
  };

  const toggleComfyAutostart = async () => {
    if (!comfy) return;
    setComfyBusy(true);
    try {
      await setComfyAutostart(!comfy.autoStart);
      setComfy(await fetchComfyControl());
    } catch {
      // 同上
    } finally {
      setComfyBusy(false);
    }
  };

  useEffect(() => {
    if (tab !== "assets" || library) return;
    fetchLibrary()
      .then(setLibrary)
      .catch(() => setLibraryError("资产统计读取失败，请重新打开设置或前往资产库重试。"));
  }, [tab, library]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <WorkspacePage title="设置" subtitle="画布偏好、机器检测与本机存储" onClose={onClose} className="settings-workspace">
      <div
        className="settings-page-layout"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <aside className="settings-nav" aria-label="设置分区">
          <div className="settings-brand">
            <img src="/logo-dagua-mark-60.png" srcSet="/logo-dagua-mark-60.png 1x, /logo-dagua-mark-96.png 2x" alt="" width={30} height={30} />
            <div>
              <strong>设置</strong>
              <span>DAGUA工作台</span>
            </div>
          </div>
          {TABS.map((entry) => {
            const Icon = entry.icon;
            return (
              <button
                key={entry.id}
                type="button"
                className={tab === entry.id ? "is-active" : ""}
                aria-current={tab === entry.id ? "true" : undefined}
                onClick={() => setTab(entry.id)}
              >
                <Icon size={14} />
                {entry.label}
                <ChevronRight size={12} className="settings-nav-arrow" />
              </button>
            );
          })}
          <div className="flex-1" />
          <div className="settings-version">v0.3.0 · 本地优先</div>
        </aside>

        <section className="settings-main">
          <header className="settings-head">
            <div>
              <h2>{TABS.find((entry) => entry.id === tab)?.label}</h2>
              <p>
                {tab === "appearance" && "主题、皮肤和进度环样式"}
                {tab === "canvas" && "网格吸附、小地图和画布行为"}
                {tab === "hardware" && "机器检测与按显存推荐的生成参数"}
                {tab === "textmodel" && "AI 扩写与分镜使用的文本模型（本地 Ollama 或云端）"}
                {tab === "cloud" && "图片/视频模型走网络 API，不占本机显存"}
                {tab === "assets" && "资产数量、占用和存储目录"}
                {tab === "shortcuts" && "常用画布快捷键"}
                {tab === "about" && "版本与本地运行信息"}
              </p>
            </div>
            <button type="button" className="settings-close" onClick={onClose} aria-label="关闭设置">
              <X size={16} />
            </button>
          </header>

          <div className="settings-body">
            {tab === "appearance" && (
              <div className="space-y-4">
                <div className="settings-section">
                  <div className="settings-section-title">
                    <Sun size={14} /> 明暗模式
                  </div>
                  <div className="settings-mode-row">
                    <button
                      type="button"
                      className={mode === "dark" ? "is-active" : ""}
                      onClick={() => setMode("dark")}
                    >
                      <Moon size={14} /> 深色
                    </button>
                    <button
                      type="button"
                      className={mode === "light" ? "is-active" : ""}
                      onClick={() => setMode("light")}
                    >
                      <Sun size={14} /> 浅色
                    </button>
                    <button
                      type="button"
                      className={mode === "system" ? "is-active" : ""}
                      onClick={() => setMode("system")}
                    >
                      {/* 「跟随系统」得说清此刻系统是什么，否则按钮点下去
                          看不出到底变没变（系统正好同色时尤其容易误会）。 */}
                      <Monitor size={14} /> 跟随系统（当前{resolvedMode === "dark" ? "深色" : "浅色"}）
                    </button>
                  </div>
                </div>

                <div className="settings-section">
                  <div className="settings-section-title">
                    <Palette size={14} /> 界面皮肤
                  </div>
                  <div className="settings-skin-grid">
                    {themeSkins.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className={skin === entry.id ? "is-active" : ""}
                        title={entry.description}
                        onClick={() => setSkin(entry.id)}
                      >
                        <span
                          className="settings-skin-swatch"
                          style={{ background: (entry as { swatch?: string }).swatch }}
                        />
                        <span className="settings-skin-name">{entry.name}</span>
                        {skin === entry.id && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-section">
                  <div className="settings-section-title">
                    <Gauge size={14} /> 生成进度环
                  </div>
                  <div className="settings-progress-row">
                    {progressSkins.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className={progressSkin === entry.id ? "is-active" : ""}
                        onClick={() => setProgressSkin(entry.id)}
                      >
                        <span style={{ background: entry.color }} />
                        {entry.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === "canvas" && (
              <div className="space-y-4">
                <div className="settings-section">
                  <div className="settings-section-title">
                    <LayoutGrid size={14} /> 画布行为
                  </div>
                  <Toggle
                    label="显示小地图"
                    description="右下角显示节点缩略图"
                    checked={canvasPrefs.minimap}
                    onChange={(value) =>
                      onCanvasPrefsChange({ ...canvasPrefs, minimap: value })
                    }
                  />
                  <Toggle
                    label="网格吸附"
                    description="拖动节点时自动对齐网格"
                    checked={canvasPrefs.snap}
                    onChange={(value) =>
                      onCanvasPrefsChange({ ...canvasPrefs, snap: value })
                    }
                  />
                  <div className="settings-select-row">
                    <span>
                      <span className="settings-row-title">网格大小</span>
                      <span className="settings-row-desc">吸附和背景网格的步长</span>
                    </span>
                    <Select
                      ariaLabel="网格大小"
                      value={String(canvasPrefs.gridSize)}
                      onValueChange={(value) =>
                        onCanvasPrefsChange({
                          ...canvasPrefs,
                          gridSize: Number(value),
                        })
                      }
                      options={[
                        { value: "10", label: "10 px" },
                        { value: "20", label: "20 px" },
                        { value: "40", label: "40 px" },
                      ]}
                    />
                  </div>
                </div>
                <div className="settings-note">
                  小地图和网格吸附会立即生效，并保存在本机。
                </div>
              </div>
            )}

            {tab === "hardware" && (
              <div className="space-y-4">
                <div className="settings-section">
                  <div className="settings-section-title">
                    <Gauge size={14} /> 本机硬件
                    <div className="flex-1" />
                    <button
                      type="button"
                      className="settings-link"
                      onClick={() => loadHardware()}
                    >
                      <RotateCcw size={12} /> 重新检测
                    </button>
                  </div>
                  {hardwareLoading ? (
                    <div className="settings-empty">正在检测硬件…</div>
                  ) : hardwareError ? (
                    <div className="settings-error">{hardwareError}</div>
                  ) : hardware ? (
                    <>
                      <div className="settings-kv">
                        <span>显卡</span>
                        <strong>{hardware.primaryGpu?.name ?? "未检测到 NVIDIA 显卡"}</strong>
                      </div>
                      {hardware.primaryGpu && (
                        <div className="settings-kv">
                          <span>显存</span>
                          <strong>
                            {Math.round(hardware.primaryGpu.freeMiB / 1024)} GB 空闲 /{" "}
                            {Math.round(hardware.primaryGpu.totalMiB / 1024)} GB
                          </strong>
                        </div>
                      )}
                      <div className="settings-kv">
                        <span>内存</span>
                        <strong>
                          {Math.round(hardware.memory.freeGb)} GB 空闲 /{" "}
                          {Math.round(hardware.memory.totalGb)} GB
                        </strong>
                      </div>
                      <div className="settings-kv">
                        <span>磁盘</span>
                        <strong>{Math.round(hardware.disk.freeGb)} GB 可用</strong>
                      </div>
                      <div className="settings-kv">
                        <span>CPU</span>
                        <strong>
                          {hardware.cpu.model} · {hardware.cpu.cores} 线程
                        </strong>
                      </div>
                    </>
                  ) : null}
                </div>

                {hardware && (
                  <div className="settings-section">
                    <div className="settings-section-title">
                      <Cpu size={14} /> 推荐配置
                      <div className="flex-1" />
                      <span className="settings-tag">{hardware.recommendation.label}</span>
                    </div>
                    <p className="settings-desc">{hardware.recommendation.headline}</p>
                    <div className="settings-reco-grid">
                      {hardware.recommendation.video && (
                        <div className="settings-reco">
                          <div className="settings-section-title">
                            <Video size={12} /> 视频
                          </div>
                          <div className="settings-reco-meta">
                            {hardware.recommendation.video.width}×
                            {hardware.recommendation.video.height} ·{" "}
                            {hardware.recommendation.video.duration}s
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onApplyHardware(hardware.recommendation, "video")
                            }
                          >
                            套用视频参数
                          </button>
                        </div>
                      )}
                      <div className="settings-reco">
                        <div className="settings-section-title">
                          <ImageIcon size={12} /> 图片
                        </div>
                        <div className="settings-reco-meta">
                          {hardware.recommendation.image.width}×
                          {hardware.recommendation.image.height} ·{" "}
                          {hardware.recommendation.image.steps} 步
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onApplyHardware(hardware.recommendation, "image")
                          }
                        >
                          套用图片参数
                        </button>
                      </div>
                    </div>
                    <div className="settings-note">
                      推荐参数会套用到当前选中的生成节点。
                    </div>
                  </div>
                )}

                <div className="settings-section">
                  <div className="settings-section-title">
                    <MemoryStick size={14} /> 显存维护
                  </div>
                  <div className="settings-action-row">
                    <span>
                      <span className="settings-row-title">卸载模型 / 释放显存</span>
                      <span className="settings-row-desc">
                        生成卡住或显存不足时使用
                      </span>
                    </span>
                    <button type="button" className="settings-danger" onClick={onCleanup}>
                      <Trash2 size={12} /> 释放
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === "textmodel" && <TextModelPanel />}
            {tab === "cloud" && <CloudModelsPanel />}

            {tab === "assets" && libraryError && <ErrorText message={libraryError} urgent />}
            {tab === "assets" && (
              <div className="space-y-4">
                <div className="settings-section">
                  <div className="settings-section-title">
                    <HardDrive size={14} /> 资产概览
                  </div>
                  <div className="settings-stat-grid">
                    <div>
                      <span>资产总数</span>
                      <strong>{library?.total ?? "—"}</strong>
                    </div>
                    <div>
                      <span>占用空间</span>
                      <strong>{library ? bytes(library.totalBytes) : "—"}</strong>
                    </div>
                    <div>
                      <span>回收站</span>
                      <strong>{library ? library.trash : "—"}</strong>
                    </div>
                  </div>
                  <div className="settings-action-row">
                    <span>
                      <span className="settings-row-title">打开资产管理</span>
                      <span className="settings-row-desc">
                        批量筛选、预览、删除和恢复
                      </span>
                    </span>
                    <button type="button" onClick={onOpenAssets}>
                      <ExternalLink size={12} /> 打开
                    </button>
                  </div>
                </div>

                <div className="settings-section">
                  <div className="settings-section-title">
                    <Cpu size={14} /> 本地生成后端（ComfyUI）
                  </div>
                  <div className="settings-kv">
                    <span>当前状态</span>
                    <strong>{comfy ? (comfy.online ? "在线" : comfy.running ? "启动中…" : "离线") : "读取中…"}</strong>
                  </div>
                  <div className="settings-kv">
                    <span>安装位置</span>
                    <strong>{comfy?.installed ? comfy.dir : "没找到便携包"}</strong>
                  </div>
                  <div className="settings-kv">
                    <span>随应用自动启动</span>
                    <strong>{comfy?.autoStart ? "开" : "关"}</strong>
                  </div>
                  <div className="settings-actions">
                    <button type="button" className="settings-btn" onClick={() => void toggleComfyAutostart()} disabled={!comfy || comfyBusy}>
                      {comfy?.autoStart ? "关掉自动启动" : "开启自动启动"}
                    </button>
                    <button type="button" className="settings-btn" onClick={() => void toggleComfy()} disabled={!comfy || comfyBusy || !comfy.installed}>
                      {comfy?.online ? "停止 ComfyUI" : "现在启动"}
                    </button>
                  </div>
                  <p className="settings-note">
                    离线时本地出图 / 出视频都不可用（云端模型不受影响）。开了「随应用自动启动」，双击工作台就等于双击那个 bat。
                  </p>
                </div>
                <div className="settings-section">
                  <div className="settings-section-title">
                    <Info size={14} /> 存储位置
                  </div>
                  <div className="settings-kv">
                    <span>生成结果</span>
                    <strong>library/generated</strong>
                  </div>
                  <div className="settings-kv">
                    <span>资产库</span>
                    <strong>library/assets</strong>
                  </div>
                  <div className="settings-kv">
                    <span>素材中心</span>
                    <strong>library/catalog</strong>
                  </div>
                  <div className="settings-kv">
                    <span>回收站</span>
                    <strong>library/trash</strong>
                  </div>
                  <div className="settings-kv">
                    <span>画布数据库</span>
                    <strong>data/daguahub.db</strong>
                  </div>
                </div>

                {/* 隐私说明放在「资产与存储」而不是单独弹窗：用户在这里看数据落在哪，
                    顺手就能读到同样的数据去了哪些服务，不用再点第二层。 */}
                <div className="settings-section">
                  <div className="settings-section-title">
                    <ShieldCheck size={14} /> 隐私与本地数据
                  </div>
                  <div className="settings-kv">
                    <span>数据存放</span>
                    <strong>全部在本机</strong>
                  </div>
                  <div className="settings-kv">
                    <span>浏览器存储</span>
                    <strong>只存界面偏好，不存密钥</strong>
                  </div>
                  <p className="settings-note">
                    画布、素材、生成结果都写在上面列出的本地目录，不会上传到任何服务器。
                    工作台只在生成或配音时连接你自己配置的本机服务：ComfyUI（生成）、Ollama
                    或本地 Breeze（文本/配音）。如果你在「文本模型」里填了云端地址和 Key，
                    提示词会发到你指定的那个服务，由该服务商的条款约束。
                  </p>
                  <p className="settings-note">
                    本机服务走 127.0.0.1 回环地址，不经过外网。若把工作台部署到局域网另一台机器，
                    浏览器会要求「本地网络访问」权限，并且必须用 https 打开——http 页面会被直接拒绝。
                  </p>
                </div>
              </div>
            )}

            {tab === "shortcuts" && (
              <div className="settings-section">
                <div className="settings-section-title">
                  <Keyboard size={14} /> 全局快捷键
                </div>
                <div className="settings-shortcuts">
                  {[
                    ["框选多选", "左键拖拽"],
                    ["平移画布", "按住中键"],
                    ["撤销 / 重做", "Ctrl+Z / Ctrl+Shift+Z"],
                    ["复制 / 粘贴", "Ctrl+C / Ctrl+V"],
                    ["再制", "Ctrl+D"],
                    ["全选 / 删除", "Ctrl+A / Del"],
                    ["成组 / 解组", "G / Shift+G"],
                    ["整理布局 / 适应画布", "T / F"],
                    ["关闭弹窗 / 预览", "Esc"],
                  ].map(([name, key]) => (
                    <div key={name}>
                      <span>{name}</span>
                      <kbd>{key}</kbd>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "about" && (
              <div className="space-y-4">
                <div className="settings-about">
                  <img src="/logo-dagua-mark-96.png" alt="DAGUA工作台" width={48} height={48} />
                  <div>
                    <strong>DAGUA工作台</strong>
                    <span>本地优先的 AI 无限画布 · ComfyUI 驱动</span>
                  </div>
                </div>
                <div className="settings-section">
                  <div className="settings-kv">
                    <span>版本</span>
                    <strong>0.3.0</strong>
                  </div>
                  <div className="settings-kv">
                    <span>作者</span>
                    <strong>Dagua</strong>
                  </div>
                  <div className="settings-kv">
                    <span>GitHub</span>
                    <strong>
                      <a
                        className="settings-link"
                        href="https://github.com/lten44"
                        target="_blank"
                        rel="noreferrer"
                      >
                        github.com/lten44
                      </a>
                    </strong>
                  </div>
                  <div className="settings-kv">
                    <span>运行方式</span>
                    <strong>本机 Hub · 127.0.0.1:8765</strong>
                  </div>
                  <div className="settings-kv">
                    <span>数据</span>
                    <strong>SQLite · 本地存储</strong>
                  </div>
                </div>
                <div className="settings-note">
                  感谢 ComfyUI、Qwen、MOSS、MiniMax H3、Pika、YuE、React Flow
                  以及所有开源作者。
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </WorkspacePage>
  );
}
