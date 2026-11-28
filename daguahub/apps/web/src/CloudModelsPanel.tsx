// 设置里的「云端模型」面板：让图片/视频模型也能走网络 API，不依赖本机 ComfyUI。
//
// 设计取舍：
//   - 一个 provider = 一个 baseUrl + 一个 key + 若干模型；模型只记「厂商侧模型名 + 类型 + 协议」，
//     尺寸/时长这类参数先用服务端默认值，需要时再扩展。
//   - key 只写不读：服务端只回 hasKey，输入框留空就表示「不改」。
//   - 连通测试打 GET {base}/models，不花生成费用，能同时验证地址与 key。
//   - 样式复用设置面板既有的 settings-section / settings-select-row / settings-action-row /
//     settings-tag，不新造类名（新造就会和「样式按域拆五片」的既有体系脱节）。
import { Select } from "./ui/Select";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  addCloudProvider,
  deleteCloudProvider,
  fetchCloudProviders,
  saveCloudProvider,
  testCloudProvider,
  type CloudModelEntry,
  type CloudProviderView,
  type CloudTemplate,
  type CloudTestResult,
} from "./api";
import { ErrorText } from "./ui/ErrorText";

const PROTOCOLS: { value: CloudModelEntry["protocol"]; label: string }[] = [
  { value: "openai-images", label: "OpenAI 兼容出图" },
  { value: "openai-images-edit", label: "OpenAI 兼容改图" },
  { value: "ark-video", label: "方舟视频（异步）" },
];

function emptyModel(): CloudModelEntry {
  return { id: "", label: "", kind: "image", protocol: "openai-images" };
}

export function CloudModelsPanel() {
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [providers, setProviders] = useState<CloudProviderView[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<CloudTestResult | null>(null);

  // 编辑态：从选中的 provider 复制一份，保存时才写回服务端。
  const [draft, setDraft] = useState<{
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    enabled: boolean;
    models: CloudModelEntry[];
  } | null>(null);

  const load = async (keepId?: string) => {
    try {
      const data = await fetchCloudProviders();
      setTemplates(data.templates);
      setProviders(data.providers);
      const nextId = keepId ?? selectedId ?? data.providers[0]?.id ?? "";
      setSelectedId(nextId);
      const target = data.providers.find((item) => item.id === nextId);
      setDraft(
        target
          ? {
              id: target.id,
              name: target.name,
              baseUrl: target.baseUrl,
              apiKey: "",
              enabled: target.enabled,
              models: target.models.map((model) => ({ ...model })),
            }
          : null,
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void load();
    // 只在打开面板时拉一次；后续刷新都走显式 load(id)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectProvider = (provider: CloudProviderView) => {
    setSelectedId(provider.id);
    setTest(null);
    setDraft({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      apiKey: "",
      enabled: provider.enabled,
      models: provider.models.map((model) => ({ ...model })),
    });
  };

  const onAddTemplate = async (templateId: string) => {
    setBusy(`add:${templateId}`);
    setError("");
    try {
      const provider = await addCloudProvider(templateId);
      await load(provider.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  const onSave = async () => {
    if (!draft) return;
    setBusy("save");
    setError("");
    try {
      await saveCloudProvider({
        id: draft.id,
        name: draft.name || draft.id,
        baseUrl: draft.baseUrl,
        // 空串 = 不动原来的 key（服务端按这个语义处理）
        apiKey: draft.apiKey.trim() ? draft.apiKey.trim() : undefined,
        enabled: draft.enabled,
        models: draft.models.filter((model) => model.id.trim()),
      });
      await load(draft.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  const onDelete = async () => {
    if (!draft) return;
    if (!window.confirm(`删除「${draft.name || draft.id}」？已配的 key 会一起删掉，已生成的图不受影响。`)) return;
    setBusy("delete");
    try {
      await deleteCloudProvider(draft.id);
      setDraft(null);
      setSelectedId("");
      await load("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  const onTest = async () => {
    if (!draft) return;
    setBusy("test");
    setTest(null);
    try {
      setTest(await testCloudProvider(draft.id));
    } catch (err) {
      setTest({ ok: false, status: 0, ms: 0, detail: (err as Error).message });
    } finally {
      setBusy("");
    }
  };

  const patchModel = (index: number, patch: Partial<CloudModelEntry>) => {
    if (!draft) return;
    const models = draft.models.map((model, i) => (i === index ? { ...model, ...patch } : model));
    setDraft({ ...draft, models });
  };

  const savedHasKey = providers.find((item) => item.id === draft?.id)?.hasKey ?? false;

  return (
    <div className="space-y-4">
      <div className="settings-section">
        <div className="settings-section-title">云端模型（网络 API）</div>
        <p className="settings-row-desc">
          这里配的模型会出现在画布的模型下拉里，标记「云端」。它不占本机显存，没显卡的机器也能出图；
          费用由厂商按次计费。本机 ComfyUI 那条路不受影响，两套可以同时用。
        </p>
        <div className="settings-mode-row">
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              disabled={busy === `add:${template.id}`}
              onClick={() => void onAddTemplate(template.id)}
              title={template.hint ?? template.baseUrl}
            >
              <Plus size={14} /> {template.name}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-title">已配置</div>
        {providers.length === 0 && (
          <p className="settings-row-desc">还没有配置。点上面的模板一键添加，再填 API Key。</p>
        )}
        {providers.map((provider) => (
          <button
            key={provider.id}
            type="button"
            className="settings-action-row"
            onClick={() => selectProvider(provider)}
            style={provider.id === selectedId ? { outline: "1px solid currentColor" } : undefined}
          >
            <span>
              <span className="settings-row-title">{provider.name || provider.id}</span>
              <span className="settings-row-desc">
                {provider.baseUrl} · {provider.models.length} 个模型 ·{" "}
                {provider.hasKey ? "已填 Key" : "未填 Key"}
                {provider.enabled ? "" : " · 已停用"}
              </span>
            </span>
          </button>
        ))}
      </div>

      {draft && (
        <div className="settings-section">
          <div className="settings-section-title">编辑「{draft.name || draft.id}」</div>

          <div className="settings-select-row">
            <span>
              <span className="settings-row-title">接口地址</span>
              <span className="settings-row-desc">填到 /v1 为止，不带 /images/generations</span>
            </span>
            <input
              value={draft.baseUrl}
              placeholder="https://api.openai.com/v1"
              onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
              style={{ minWidth: 260 }}
            />
          </div>

          <div className="settings-select-row">
            <span>
              <span className="settings-row-title">API Key</span>
              <span className="settings-row-desc">
                {savedHasKey ? "已保存；留空表示不修改" : "粘贴厂商控制台里的 key"}
              </span>
            </span>
            <input
              type="password"
              value={draft.apiKey}
              placeholder={savedHasKey ? "••••••••" : "sk-..."}
              onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
              style={{ minWidth: 260 }}
            />
          </div>

          <div className="settings-row-title" style={{ marginTop: 12 }}>
            模型清单
          </div>
          <p className="settings-row-desc">
            模型名要写厂商文档里的原名（如 gpt-image-1、doubao-seedance-1-0-pro）。
          </p>
          {draft.models.map((model, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <input
                value={model.id}
                placeholder="模型名"
                onChange={(event) => patchModel(index, { id: event.target.value })}
                style={{ minWidth: 180 }}
              />
              <input
                value={model.label}
                placeholder="显示名（可空）"
                onChange={(event) => patchModel(index, { label: event.target.value })}
                style={{ minWidth: 140 }}
              />
              <Select
                ariaLabel="模型类型"
                value={model.kind}
                onValueChange={(value) =>
                  patchModel(index, { kind: value as CloudModelEntry["kind"] })
                }
                options={[
                  { value: "image", label: "图片" },
                  { value: "video", label: "视频" },
                ]}
              />
              <Select
                ariaLabel="协议"
                value={model.protocol}
                onValueChange={(value) =>
                  patchModel(index, { protocol: value as CloudModelEntry["protocol"] })
                }
                options={PROTOCOLS.map((item) => ({ value: item.value, label: item.label }))}
              />
              <button
                type="button"
                className="settings-danger"
                onClick={() =>
                  setDraft({ ...draft, models: draft.models.filter((_, i) => i !== index) })
                }
                aria-label="删除这个模型"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}

          <div className="settings-mode-row" style={{ marginTop: 10 }}>
            <button
              type="button"
              onClick={() => setDraft({ ...draft, models: [...draft.models, emptyModel()] })}
            >
              <Plus size={14} /> 加一个模型
            </button>
            <button type="button" disabled={busy === "save"} onClick={() => void onSave()}>
              {busy === "save" ? "保存中…" : "保存"}
            </button>
            <button type="button" disabled={busy === "test"} onClick={() => void onTest()}>
              {busy === "test" ? "测试中…" : "测试连通"}
            </button>
            <button type="button" disabled={busy === "delete"} onClick={() => void onDelete()}>
              删除这个 provider
            </button>
          </div>

          {test && (
            <p className="settings-row-desc">
              {test.ok ? "连通正常" : "连不通"} · HTTP {test.status} · {test.ms}ms
              {test.models?.length ? ` · 可用模型：${test.models.slice(0, 8).join("、")}` : ""}
              {test.hint ? ` · ${test.hint}` : ""}
              {test.detail ? ` · ${test.detail}` : ""}
            </p>
          )}
          <ErrorText message={error} />
        </div>
      )}
    </div>
  );
}
