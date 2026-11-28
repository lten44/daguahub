import { useEffect, useState } from "react";
import { Bot, Check, Cloud, Cpu, RefreshCw, Play, ShieldCheck, Trash2, Zap } from "lucide-react";
import {
  activateTextModelProfile,
  deleteTextModelProfile,
  fetchOllamaStatus,
  fetchTextModelProfiles,
  saveTextModelProfile,
  startOllama,
  testTextModelProfile,
  type OllamaStatus,
  type TextModelProfiles,
} from "./api";

type Mode = "local" | "cloud" | "custom";

const LOCAL_BASE = "http://127.0.0.1:11434/v1";
const LOCAL_MODELS = [
  "huihui_ai/qwen2.5-abliterate:7b",
  "huihui_ai/qwen2.5-abliterate:14b",
];
const CLOUD_BASE = "https://api.deepseek.com/v1";
const CLOUD_MODEL = "deepseek-flash";
const CLOUD_PROXY = "http://127.0.0.1:7897";

function detectMode(baseUrl: string): Mode {
  if (baseUrl.startsWith("http://127.0.0.1:11434")) return "local";
  if (baseUrl.includes("deepseek.com")) return "cloud";
  return "custom";
}

interface TestState {
  running: boolean;
  ok?: boolean;
  latencyMs?: number;
  reply?: string;
  error?: string;
}

export function TextModelPanel() {
  const [profiles, setProfiles] = useState<TextModelProfiles | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("custom");
  const [baseUrl, setBaseUrl] = useState(CLOUD_BASE);
  const [model, setModel] = useState(CLOUD_MODEL);
  const [apiKey, setApiKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [proxy, setProxy] = useState("");
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadOllama = async () => {
    setChecking(true);
    try {
      setOllama(await fetchOllamaStatus());
    } catch {
      setOllama({ running: false, models: [] });
    } finally {
      setChecking(false);
    }
  };

  const load = async () => {
    try {
      const next = await fetchTextModelProfiles();
      setProfiles(next);
      return next;
    } catch (reason) {
      setError(String(reason));
      return null;
    }
  };

  useEffect(() => {
    void load().then((next) => {
      if (!next) return;
      const active = next.profiles.find((item) => item.id === next.activeId) ?? next.profiles[0];
      if (active) {
        setEditId(active.id);
        setName(active.name);
        setBaseUrl(active.baseUrl);
        setModel(active.model);
        setProxy(active.proxy ?? "");
        setHasKey(active.hasKey);
        setMode(detectMode(active.baseUrl));
      }
    });
    void loadOllama();
  }, []);

  const chooseMode = (next: Mode) => {
    setMode(next);
    setMessage("");
    setError("");
    if (next === "local") {
      if (!baseUrl.startsWith("http://127.0.0.1:11434")) setBaseUrl(LOCAL_BASE);
      if (!model || !LOCAL_MODELS.includes(model)) setModel(LOCAL_MODELS[0]);
      setApiKey("");
    } else if (next === "cloud") {
      setBaseUrl(CLOUD_BASE);
      setModel(CLOUD_MODEL);
      setProxy(CLOUD_PROXY);
    }
  };

  const start = async () => {
    setStarting(true);
    setError("");
    try {
      const status = await startOllama();
      if (status.error) setError(status.error);
      else setOllama({ running: status.running, models: status.models });
      setMessage(status.started ? "已启动 Ollama。" : "Ollama 已在运行。");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setStarting(false);
    }
  };

  const save = async () => {
    if (!baseUrl.trim() || !model.trim()) {
      setError("Base URL 和模型名都要填。");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await saveTextModelProfile({
        id: editId ?? undefined,
        name: name.trim() || (mode === "local" ? "本地 Ollama" : mode === "cloud" ? "DeepSeek 云端" : "自定义 API"),
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        proxy: mode === "local" ? "" : proxy.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setApiKey("");
      setHasKey(apiKey.trim() ? true : hasKey);
      const next = await fetchTextModelProfiles();
      setProfiles(next);
      const active = next.profiles.find((item) => item.id === result.id);
      if (active) {
        setEditId(active.id);
        setName(active.name);
        setHasKey(active.hasKey);
      }
      setMessage(`已保存并启用「${active?.name ?? "配置"}」。画布与导演台的文字处理立即使用它。`);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id: string) => {
    setError("");
    setMessage("");
    try {
      const next = await activateTextModelProfile(id);
      setProfiles(next);
      const active = next.profiles.find((item) => item.id === next.activeId);
      if (active) {
        setEditId(active.id);
        setName(active.name);
        setBaseUrl(active.baseUrl);
        setModel(active.model);
        setProxy(active.proxy ?? "");
        setHasKey(active.hasKey);
        setMode(detectMode(active.baseUrl));
      }
      setMessage(`已切换到「${active?.name ?? ""}」。`);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const remove = async (id: string) => {
    setError("");
    try {
      const next = await deleteTextModelProfile(id);
      setProfiles(next);
      if (editId === id) {
        const active = next.profiles.find((item) => item.id === next.activeId) ?? next.profiles[0];
        if (active) {
          setEditId(active.id);
          setName(active.name);
          setBaseUrl(active.baseUrl);
          setModel(active.model);
          setProxy(active.proxy ?? "");
          setHasKey(active.hasKey);
          setMode(detectMode(active.baseUrl));
        }
      }
      setMessage("已删除。");
    } catch (reason) {
      setError(String(reason));
    }
  };

  const runTest = async (id: string) => {
    setTests((prev) => ({ ...prev, [id]: { running: true } }));
    setError("");
    try {
      const result = await testTextModelProfile(id);
      setTests((prev) => ({
        ...prev,
        [id]: { running: false, ok: result.ok, latencyMs: result.latencyMs, reply: result.reply },
      }));
    } catch (reason) {
      setTests((prev) => ({ ...prev, [id]: { running: false, ok: false, error: String(reason) } }));
    }
  };

  const startNew = () => {
    setEditId(null);
    setName("");
    setMode("custom");
    setBaseUrl(CLOUD_BASE);
    setModel(CLOUD_MODEL);
    setApiKey("");
    setHasKey(false);
    setProxy("");
    setMessage("");
    setError("");
  };

  const localModelOptions = Array.from(
    new Set([...(ollama?.models ?? []), ...LOCAL_MODELS]),
  );

  return (
    <div className="space-y-4">
      <div className="settings-section">
        <div className="settings-section-title">
          <Bot size={14} /> 文本模型 · 已添加的 API
          <div className="flex-1" />
          <button type="button" className="settings-link" onClick={startNew}>
            新建
          </button>
        </div>
        <p className="settings-desc">
          负责「AI 扩写」「脚本 → 分镜」和视频字幕的翻译处理。可保存多套 API，一键切换生效。
        </p>
        <div className="space-y-2">
          {(profiles?.profiles ?? []).map((item) => {
            const test = tests[item.id];
            const isActive = profiles?.activeId === item.id;
            return (
              <div key={item.id} className="settings-action-row">
                <span>
                  <span className="settings-row-title">
                    {item.name}
                    {isActive && (
                      <span className="settings-tag" style={{ color: "#4ade80", marginLeft: 8 }}>
                        使用中
                      </span>
                    )}
                  </span>
                  <span className="settings-row-desc">
                    {item.model} @ {item.baseUrl}
                    {item.hasKey ? " · 已存 Key" : ""}
                    {test && !test.running && test.ok ? (
                      <span style={{ color: "#4ade80" }}>
                        {" "}· 连通 {test.latencyMs}ms「{test.reply}」
                      </span>
                    ) : null}
                    {test && !test.running && !test.ok ? (
                      <span style={{ color: "#f87171" }}> · 不通：{test.error}</span>
                    ) : null}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="settings-link"
                    disabled={test?.running}
                    onClick={() => void runTest(item.id)}
                  >
                    <Zap size={12} /> {test?.running ? "测试中…" : "测试"}
                  </button>
                  {!isActive && (
                    <button type="button" className="settings-link" onClick={() => void activate(item.id)}>
                      使用
                    </button>
                  )}
                  <button
                    type="button"
                    className="settings-link"
                    onClick={() => void remove(item.id)}
                    disabled={(profiles?.profiles.length ?? 0) <= 1}
                    title={(profiles?.profiles.length ?? 0) <= 1 ? "至少保留一套配置" : "删除这套配置"}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
          {!profiles?.profiles.length && (
            <p className="settings-row-desc">还没有配置，先在下面新建一套。</p>
          )}
        </div>
        <div className="settings-note">
          <ShieldCheck size={12} /> API Key 只保存在本机（data/rewrite-settings.json），不会上传到任何服务器；测试按钮会用它真实调一次接口，通不通马上知道。
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-title">
          <Cloud size={14} /> {editId ? "编辑配置" : "新建配置"}
        </div>
        <div className="settings-select-row">
          <span>
            <span className="settings-row-title">配置名称</span>
            <span className="settings-row-desc">列表里显示的名字，如「DeepSeek 主力」</span>
          </span>
          <input
            value={name}
            placeholder={mode === "local" ? "本地 Ollama" : mode === "cloud" ? "DeepSeek 云端" : "自定义 API"}
            onChange={(event) => setName(event.target.value)}
            style={{ minWidth: 200 }}
          />
        </div>
        <div className="settings-mode-row">
          <button
            type="button"
            className={mode === "local" ? "is-active" : ""}
            onClick={() => chooseMode("local")}
          >
            <Cpu size={14} /> 本地 Ollama
          </button>
          <button
            type="button"
            className={mode === "cloud" ? "is-active" : ""}
            onClick={() => chooseMode("cloud")}
          >
            <Cloud size={14} /> 云端 DeepSeek
          </button>
          <button
            type="button"
            className={mode === "custom" ? "is-active" : ""}
            onClick={() => chooseMode("custom")}
          >
            <Bot size={14} /> 自定义
          </button>
        </div>
        {mode === "local" && (
          <div className="settings-select-row">
            <span>
              <span className="settings-row-title">本地模型</span>
              <span className="settings-row-desc">
                已下载的模型会出现在下拉里；也可手动填写
              </span>
            </span>
            <input
              list="ollama-models"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              style={{ minWidth: 260 }}
            />
            <datalist id="ollama-models">
              {localModelOptions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </div>
        )}
        {mode !== "local" && (
          <>
            <div className="settings-select-row">
              <span>
                <span className="settings-row-title">API Key</span>
                <span className="settings-row-desc">
                  {hasKey ? "已设置，留空则保持不变 · " : ""}
                  只保存在本机，不会上传
                </span>
              </span>
              <input
                type="password"
                value={apiKey}
                placeholder={hasKey ? "••••••（已保存）" : "sk-..."}
                onChange={(event) => setApiKey(event.target.value)}
                style={{ minWidth: 260 }}
              />
            </div>
            <div className="settings-select-row">
              <span>
                <span className="settings-row-title">Base URL</span>
                <span className="settings-row-desc">兼容 OpenAI 的 /chat/completions</span>
              </span>
              <input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                style={{ minWidth: 260 }}
              />
            </div>
            <div className="settings-select-row">
              <span>
                <span className="settings-row-title">模型名</span>
                <span className="settings-row-desc">如 deepseek-flash</span>
              </span>
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                style={{ minWidth: 260 }}
              />
            </div>
            <div className="settings-select-row">
              <span>
                <span className="settings-row-title">代理（可选）</span>
                <span className="settings-row-desc">本机走代理才能访问云端时填写</span>
              </span>
              <input
                value={proxy}
                placeholder="http://127.0.0.1:7897"
                onChange={(event) => setProxy(event.target.value)}
                style={{ minWidth: 260 }}
              />
            </div>
          </>
        )}
        {mode === "local" && (
          <div className="settings-action-row">
            <span>
              <span className="settings-row-title">Ollama 服务</span>
              <span className="settings-row-desc">
                {checking
                  ? "检测中…"
                  : ollama?.running
                    ? `运行中 · ${ollama.models.length} 个模型`
                    : "未运行；首次调用会自动冷启动，空闲 5 分钟自动卸载"}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="settings-link"
                disabled={checking}
                onClick={() => void loadOllama()}
              >
                <RefreshCw size={12} /> 检测
              </button>
              {!ollama?.running && (
                <button type="button" disabled={starting} onClick={() => void start()}>
                  <Play size={12} /> {starting ? "启动中…" : "启动"}
                </button>
              )}
            </div>
          </div>
        )}
        {mode === "local" && (
          <div className="settings-note">
            模型文件在 E:\Daguahub\models\ollama。想开机自动常驻可运行一次
            <code> scripts\set-ollama-startup.ps1</code>（<code>-Remove</code> 取消）；
            不常驻也没关系，首次使用会自动拉起。
          </div>
        )}
      </div>

      {error && <div className="settings-error">{error}</div>}
      {message && (
        <div className="settings-note" style={{ color: "#4ade80" }}>
          <Check size={12} /> {message}
        </div>
      )}

      <div className="settings-action-row">
        <span>
          <span className="settings-row-title">当前使用</span>
          <span className="settings-row-desc">
            {profiles?.profiles.find((item) => item.id === profiles?.activeId)?.name ?? "（未设置）"}
          </span>
        </span>
        <button type="button" disabled={busy} onClick={() => void save()}>
          {busy ? "保存中…" : editId ? "保存并启用" : "新建并启用"}
        </button>
      </div>
    </div>
  );
}
