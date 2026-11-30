import { useCallback, useEffect, useRef, useState } from "react";
import { Cpu, Download, FolderOpen, FolderSearch, Package, RefreshCw, RotateCcw, ShieldCheck, Trash2, X } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import {
  addModelRoot,
  adoptModel,
  cancelDownload,
  fetchDownloads,
  fetchModelBundles,
  fetchModelInventory,
  fetchModelRecommendations,
  fetchModelRoots,
  installModels,
  removeModelRoot,
  retryDownload,
  scanModelRoots,
  startDownload,
  type BundleTier,
  type DownloadItem,
  type ModelBundleView,
  type ModelInventory,
  type ModelRecommendResult,
  type ModelRoot,
} from "../api/modelhub";
import type { DoctorReport, EngineStatus } from "@daguahub/core";
import { fetchDoctorReport, fetchEngineStatus, pickFolder } from "../api/system";
import "../styles/model-center.css";

const STATUS_LABEL: Record<string, string> = {
  smooth: "流畅",
  degraded: "需降档",
  unsupported: "不支持",
};

const FILE_STATUS_LABEL: Record<string, string> = {
  ok: "可用",
  suspect: "大小不符",
  bad: "疑似损坏",
};

function formatBytes(value: number): string {
  if (!value) return "0";
  const units = ["B", "KB", "MB", "GB"];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  return `${size.toFixed(1)}${units[index]}`;
}

/** 模型中心 2.0：按显存给推荐徽章 + 下载队列 + 本地已有模型复用（多路径只读扫描）。 */
export function ModelCenter({ onClose }: { onClose: () => void }) {
  const [recommend, setRecommend] = useState<ModelRecommendResult | null>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [roots, setRoots] = useState<ModelRoot[]>([]);
  const [inventory, setInventory] = useState<ModelInventory | null>(null);
  const [rootPath, setRootPath] = useState("");
  const [localNote, setLocalNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [doctor, setDoctor] = useState<DoctorReport | null>(null);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [bundles, setBundles] = useState<ModelBundleView[]>([]);
  const [bundleTier, setBundleTier] = useState<BundleTier>("light");
  const [checkedModels, setCheckedModels] = useState<string[]>([]);
  const [bundleNote, setBundleNote] = useState("");
  /** 只在第一次拿到档位时按推荐预勾，之后尊重用户的勾选（哪怕全取消）。 */
  const seededBundles = useRef(false);

  const refreshBundles = useCallback(async () => {
    try {
      const data = await fetchModelBundles();
      setBundles(data.bundles);
      setBundleTier(prev => (data.bundles.some(bundle => bundle.tier === prev) ? prev : data.tier));
      if (!seededBundles.current) {
        seededBundles.current = true;
        const recommended = data.bundles.find(bundle => bundle.tier === data.tier) ?? data.bundles[0];
        setCheckedModels((recommended?.models ?? []).filter(model => !model.installed).map(model => model.id));
      } else {
        // 装完的模型从勾选里剔掉，避免按钮上还挂着已经装好的
        setCheckedModels(prev => prev.filter(id => data.bundles.some(bundle => bundle.models.some(model => model.id === id && !model.installed))));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshDoctor = useCallback(async () => {
    try {
      const [report, engineStatus] = await Promise.all([fetchDoctorReport(), fetchEngineStatus()]);
      setDoctor(report);
      setEngine(engineStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refreshDoctor();
  }, [refreshDoctor]);

  const refresh = useCallback(async () => {
    try {
      const [rec, dl] = await Promise.all([fetchModelRecommendations(), fetchDownloads()]);
      setRecommend(rec);
      setDownloads(dl.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshLocal = useCallback(async () => {
    try {
      const [rootList, inv] = await Promise.all([fetchModelRoots(), fetchModelInventory()]);
      setRoots(rootList.items);
      setInventory(inv);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => { void refresh(); void refreshLocal(); void refreshBundles(); }, [refresh, refreshLocal, refreshBundles]);

  // 有在跑/排队的下载时自动轮询进度。
  useEffect(() => {
    const active = downloads.some(item => item.status === "running" || item.status === "queued");
    if (!active) return;
    const timer = window.setTimeout(() => { void refresh(); }, 1000);
    return () => window.clearTimeout(timer);
  }, [downloads, refresh]);

  const download = async (modelId: string) => {
    setBusy(true);
    setError("");
    try {
      await startDownload({ modelId });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const addRoot = async () => {
    const value = rootPath.trim();
    if (!value) return;
    setBusy(true);
    setLocalNote("");
    setError("");
    try {
      await addModelRoot({ path: value });
      setRootPath("");
      await refreshLocal();
      setLocalNote("目录已登记，点“扫描”开始找模型。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // 弹系统目录选择框：浏览器拿不到绝对路径，所以由本机服务端弹窗，选完回填到输入框。
  const browseRoot = async () => {
    setError("");
    setLocalNote("");
    try {
      const result = await pickFolder({ title: "选择模型目录", initialDir: rootPath.trim() || undefined });
      if (result.error) setError(result.error);
      else if (result.path) setRootPath(result.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const dropRoot = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      await removeModelRoot(id);
      await refreshLocal();
      setLocalNote("已移除登记，磁盘上的文件没有被改动。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const scan = async () => {
    setBusy(true);
    setLocalNote("");
    setError("");
    try {
      const result = await scanModelRoots({});
      await refreshLocal();
      setLocalNote(
        `扫描 ${result.scannedRoots} 个目录，找到 ${result.files} 个模型文件，命中目录 ${result.matched} 个，用时 ${(result.durationMs / 1000).toFixed(1)} 秒${result.truncated ? "（文件过多已截断）" : ""}。`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const adopt = async (modelId: string, filePath: string) => {
    setBusy(true);
    setError("");
    try {
      const result = await adoptModel({ modelId, filePath });
      setLocalNote(`${result.note}${result.snippet ? `\n${result.snippet}` : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const files = inventory?.files ?? [];
  const matched = files.filter(file => file.matchedModelId);

  const activeBundle = bundles.find(bundle => bundle.tier === bundleTier) ?? bundles[0] ?? null;
  const selectableModels = activeBundle?.models ?? [];
  const checkedNew = selectableModels.filter(model => !model.installed && checkedModels.includes(model.id));
  const checkedGiB = Math.round(checkedNew.reduce((sum, model) => sum + model.sizeGiB, 0) * 10) / 10;

  const toggleModel = (id: string) => {
    setCheckedModels(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  };

  const installChecked = async () => {
    if (checkedNew.length === 0) return;
    setBusy(true);
    setError("");
    setBundleNote("");
    try {
      const result = await installModels({ modelIds: checkedNew.map(model => model.id) });
      const skipped = result.skipped.length > 0
        ? `；跳过 ${result.skipped.map(entry => `${entry.modelId}（${entry.reason}）`).join("、")}`
        : "";
      setBundleNote(`已排进下载队列 ${result.items.length} 个${skipped}。断点续传与 SHA-256 校验都在队列里自动做。`);
      await Promise.all([refresh(), refreshBundles()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspacePage title="模型中心" subtitle="按本机显存推荐 · 下载队列 · 本地已有模型直接复用不重复下载" onClose={onClose}>
      <div className="mc-layout">
        <section className="mc-main">
          <header className="mc-head">
            <h2><Cpu size={16} aria-hidden="true" /> 本机适配</h2>
            <button type="button" onClick={() => void refresh()} aria-label="刷新推荐"><RefreshCw size={14} aria-hidden="true" /> 刷新</button>
          </header>
          {recommend && (
            <p className="mc-tier">档位 <strong>{recommend.tier}</strong> · 显存 {(recommend.vramMiB / 1024).toFixed(1)} GB</p>
          )}
          {error && <p className="mc-error">{error}</p>}
          <ul className="mc-models">
            {(recommend?.models ?? []).map(model => (
              <li key={model.id} className={`mc-model is-${model.status}`}>
                <div className="mc-model-main">
                  <strong>{model.name}</strong>
                  <small>{model.vendor} · {model.sizeGiB}GB · 需 {model.minVramGiB}GB 显存 · {model.license}</small>
                  <p>{model.reason}</p>
                </div>
                <span className={`mc-badge is-${model.status}`}>{STATUS_LABEL[model.status]}</span>
                <button type="button" onClick={() => void download(model.id)} disabled={busy || model.status === "unsupported"} aria-label={`下载${model.name}`}>
                  <Download size={14} aria-hidden="true" /> 下载
                </button>
              </li>
            ))}
          </ul>
        </section>

        <aside className="mc-queue" aria-label="下载队列">
          <h2>下载队列</h2>
          {downloads.length === 0 && <p className="mc-muted">还没有下载任务。</p>}
          <ul>
            {downloads.map(item => {
              const percent = item.totalBytes ? Math.round((item.receivedBytes / item.totalBytes) * 100) : null;
              return (
                <li key={item.id} className={`mc-dl is-${item.status}`}>
                  <div className="mc-dl-head">
                    <strong>{item.name}</strong>
                    <span>{item.status}</span>
                  </div>
                  <div className="mc-dl-bar" aria-label={`下载进度 ${percent ?? 0}%`}>
                    <i style={{ width: `${percent ?? (item.status === "done" ? 100 : 0)}%` }} />
                  </div>
                  <small>{formatBytes(item.receivedBytes)}{item.totalBytes ? ` / ${formatBytes(item.totalBytes)}` : ""}</small>
                  {(item.resumedFrom || item.verified !== undefined) && (
                    <small className={`mc-dl-tags${item.verified === false ? " is-bad" : ""}`}>
                      {item.resumedFrom ? `断点续传自 ${formatBytes(item.resumedFrom)}` : ""}
                      {item.resumedFrom ? " · " : ""}
                      {item.verified === true ? "SHA-256 校验通过" : item.verified === false ? "SHA-256 校验不符" : "无参照值未校验"}
                    </small>
                  )}
                  {item.error && <p className="mc-error">{item.error}</p>}
                  <div className="mc-dl-actions">
                    {(item.status === "running" || item.status === "queued") && (
                      <button type="button" onClick={() => void cancelDownload(item.id).then(refresh)} aria-label={`取消${item.name}`}><X size={14} aria-hidden="true" /> 取消</button>
                    )}
                    {(item.status === "failed" || item.status === "canceled") && (
                      <button type="button" onClick={() => void retryDownload(item.id).then(refresh)} aria-label={`重试${item.name}`}><RotateCcw size={14} aria-hidden="true" /> 重试</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>

      <section className="mc-bundles" aria-label="装机档位">
        <header className="mc-head">
          <h2><Package size={16} aria-hidden="true" /> 装机档位</h2>
          <button type="button" onClick={() => void refreshBundles()} aria-label="刷新档位"><RefreshCw size={14} aria-hidden="true" /> 刷新</button>
        </header>
        <p className="mc-muted">
          按显卡挑一档，勾上要装的模型一次排进队列；已经装好的会自动跳过，不再下一遍。
        </p>
        <div className="mc-tier-tabs" role="tablist" aria-label="装机档位切换">
          {bundles.map(bundle => (
            <button
              key={bundle.tier}
              type="button"
              role="tab"
              aria-selected={bundle.tier === bundleTier}
              className={`mc-tier-tab${bundle.tier === bundleTier ? " is-active" : ""}`}
              onClick={() => setBundleTier(bundle.tier)}
            >
              {bundle.label}
              {bundle.recommended && <em className="mc-tier-recommend">推荐</em>}
              <small>{bundle.totalGiB > 0 ? `${bundle.totalGiB} GB` : "不下载权重"}</small>
            </button>
          ))}
        </div>
        {activeBundle && (
          <>
            <p className="mc-tier-note">{activeBundle.note}</p>
            <ul className="mc-bundle-models">
              {activeBundle.models.map(model => (
                <li key={model.id}>
                  <label className={`mc-bundle-item${model.installed ? " is-installed" : ""}`}>
                    <input
                      type="checkbox"
                      checked={model.installed || checkedModels.includes(model.id)}
                      disabled={busy || model.installed}
                      onChange={() => toggleModel(model.id)}
                      aria-label={`选择 ${model.name}`}
                    />
                    <span>{model.name}</span>
                    <small>{model.kind} · {model.sizeGiB} GB{model.installed ? " · 已安装" : ""}</small>
                  </label>
                </li>
              ))}
              {activeBundle.models.length === 0 && (
                <li className="mc-muted">这一档不下载任何权重，出图出片全部走云端模型。</li>
              )}
            </ul>
            <div className="mc-bundle-actions">
              <button type="button" onClick={() => void installChecked()} disabled={busy || checkedNew.length === 0} aria-label="安装选中的模型">
                <Download size={14} aria-hidden="true" /> 安装选中 {checkedNew.length} 个（{checkedGiB} GB）
              </button>
              <small className="mc-muted">
                本档合计 {activeBundle.totalGiB} GB，其中待下载 {activeBundle.missingGiB} GB
              </small>
            </div>
            {bundleNote && <p className="mc-note">{bundleNote}</p>}
          </>
        )}
      </section>

      <section className="mc-doctor" aria-label="环境体检">
        <header className="mc-head">
          <h2><ShieldCheck size={16} aria-hidden="true" /> 环境体检</h2>
          <button type="button" onClick={() => void refreshDoctor()} aria-label="重新体检"><RefreshCw size={14} aria-hidden="true" /> 重新体检</button>
        </header>
        <p className="mc-muted">
          {doctor ? (doctor.ready ? "这台机器已具备开工条件。" : "有阻断项，按下面的说明处理后重新体检。") : "正在探测本机环境…"}
        </p>
        <ul className="mc-checks">
          {(doctor?.checks ?? []).map(item => (
            <li key={item.id} className={`mc-check is-${item.status}`}>
              <span className={`mc-badge is-${item.status}`}>{item.status === "ok" ? "正常" : item.status === "warn" ? "注意" : "缺失"}</span>
              <div className="mc-check-main">
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
                {item.fix && <p>{item.fix}</p>}
              </div>
            </li>
          ))}
        </ul>
        {engine && (
          <p className={`mc-engine is-${engine.ready ? "ok" : engine.installed ? "warn" : "absent"}`}>
            <strong>FreeVideo 引擎</strong> {engine.message}
            <small>{engine.engineRoot}</small>
          </p>
        )}
      </section>

      <section className="mc-local" aria-label="本地已有模型">
        <header className="mc-head">
          <h2><FolderSearch size={16} aria-hidden="true" /> 本地已有模型</h2>
          <button type="button" onClick={() => void scan()} disabled={busy} aria-label="扫描已登记的目录">
            <RefreshCw size={14} aria-hidden="true" /> 扫描
          </button>
        </header>
        <p className="mc-muted">
          登记你已有的模型目录（例如另一块盘上的 ComfyUI/models），工作台只读扫描、按文件名与大小对齐模型目录，命中就直接复用，不再下一遍。
        </p>

        <div className="mc-root-add">
          <input
            type="text"
            value={rootPath}
            onChange={event => setRootPath(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") void addRoot(); }}
            placeholder="例如 D:\\ComfyUI\\models"
            aria-label="模型目录路径"
          />
          <button type="button" onClick={() => void browseRoot()} disabled={busy} aria-label="浏览本机文件夹">
            <FolderOpen size={14} aria-hidden="true" /> 浏览…
          </button>
          <button type="button" onClick={() => void addRoot()} disabled={busy || !rootPath.trim()} aria-label="登记该目录">
            登记目录
          </button>
        </div>

        <ul className="mc-roots">
          {roots.map(root => (
            <li key={root.id}>
              <span className="mc-root-path" title={root.path}>{root.path}</span>
              <small>{root.mode === "readwrite" ? "自有" : "只读"} · {root.fileCount} 个文件</small>
              <button type="button" onClick={() => void dropRoot(root.id)} disabled={busy} aria-label={`移除登记 ${root.path}`}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>

        {localNote && <p className="mc-note">{localNote}</p>}

        {inventory && (
          <p className="mc-tier">
            共 <strong>{files.length}</strong> 个模型文件 · 合计 {formatBytes(inventory.totalBytes)} · 命中模型目录 <strong>{matched.length}</strong> 个
            {inventory.missingRoots.length > 0 ? ` · ${inventory.missingRoots.length} 个目录已失效` : ""}
          </p>
        )}

        {files.length === 0 && <p className="mc-muted">还没有扫描结果。先登记目录，再点“扫描”。</p>}

        <ul className="mc-files">
          {files.slice(0, 200).map(file => (
            <li key={file.path} className={`mc-file is-${file.status}`}>
              <div className="mc-file-main">
                <strong>{file.fileName}</strong>
                <small>{formatBytes(file.sizeBytes)} · {file.arch} · {file.path}</small>
                {file.note && <p>{file.note}</p>}
              </div>
              <span className={`mc-badge is-${file.status}`}>{FILE_STATUS_LABEL[file.status] ?? file.status}</span>
              {file.matchedModelId ? (
                <button type="button" onClick={() => void adopt(file.matchedModelId as string, file.path)} disabled={busy} aria-label={`采纳 ${file.fileName}`}>
                  <Download size={14} aria-hidden="true" /> 采纳
                </button>
              ) : (
                <span className="mc-muted">未登记</span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </WorkspacePage>
  );
}
