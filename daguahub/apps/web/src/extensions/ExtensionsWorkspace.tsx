import { Select } from "../ui/Select";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { WorkspacePage } from "../WorkspacePage";
import * as api from "../api";
import { useConfirm } from "../ui/ConfirmDialog";

type Tab = "providers" | "cloud" | "account";

/* 云算力与「会员与用量」暂时收起：本机自用、全部解锁，这两页没有可操作的事，
   留着只占菜单位置。面板组件与后端接口都保留，把两个 key 放回 TABS 并置
   SHOW_BILLING_TABS = true 就能恢复。 */
const SHOW_BILLING_TABS = false;

const TABS: { key: Tab; label: string }[] = [
  { key: "providers", label: "模型提供商" },
  ...(SHOW_BILLING_TABS
    ? [
        { key: "cloud" as Tab, label: "云算力" },
        { key: "account" as Tab, label: "会员与用量" },
      ]
    : []),
];

export function ExtensionsWorkspace({ onClose, onOpenSkills }: { onClose: () => void; onOpenSkills?: () => void }) {
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "providers";
    const value = new URLSearchParams(window.location.search).get("tab");
    if (!SHOW_BILLING_TABS && (value === "cloud" || value === "account")) return "providers";
    // 旧深链 ?tab=skills 落到提供商页：技能广场已并入「技能与扩展」入口（技能广场面板）。
    return value === "providers" || value === "cloud" || value === "account" ? value : "providers";
  });
  return (
    <WorkspacePage
      title="扩展中心 · 模型提供商"
      subtitle="本地自用，全部解锁，无付费闸口 · 技能原文在技能广场维护"
      onClose={onClose}
      className="extensions-workspace"
    >
      {/* 阶段63：技能与扩展合并入口的另一半。技能广场是默认页，这里一键切回去。 */}
      {onOpenSkills && (
        <div className="dg-panel-switch">
          <span aria-hidden="true">技能与扩展 · 当前在扩展中心</span>
          <button type="button" onClick={onOpenSkills}>技能广场 ↗</button>
        </div>
      )}
      <div className="flex gap-2 mb-4">
        {TABS.map(item => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`px-3 py-1.5 rounded-md text-sm border transition ${
              tab === item.key ? "ext-primary ext-on-accent ext-accent-line" : "ext-card ext-line ext-text ext-hover"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === "providers" && <ProvidersPanel />}
      {tab === "cloud" && SHOW_BILLING_TABS && <CloudPanel />}
      {tab === "account" && SHOW_BILLING_TABS && <AccountPanel />}
    </WorkspacePage>
  );
}

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="text-base font-semibold ext-h">{title}</h2>
      {desc && <p className="text-xs ext-muted mt-0.5 mb-2">{desc}</p>}
      {children}
    </section>
  );
}

/* ---------------- 模型提供商 ---------------- */
/* 技能广场与技能包管理已并入「技能与扩展」入口（skills/SkillPlazaWorkspace 全功能版）。
   这里不再保留第二套简化实现，避免同一功能两处维护。 */
const EMPTY_FORM: api.ProviderInput = { name: "", kind: "openai", baseUrl: "", model: "", enabled: true };

function ProvidersPanel() {
  const confirmAction = useConfirm();
  const [list, setList] = useState<api.PublicProvider[]>([]);
  const [templates, setTemplates] = useState<api.ProviderTemplate[]>([]);
  const [vendors, setVendors] = useState<api.VendorPreset[]>([]);
  const [activeVendor, setActiveVendor] = useState("");
  const [form, setForm] = useState<api.ProviderInput>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [backend, setBackend] = useState<api.GenerationBackend | null>(null);
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [rowModels, setRowModels] = useState<Record<string, string[]>>({});
  const [rowPick, setRowPick] = useState<Record<string, string>>({});
  const [rowPing, setRowPing] = useState<Record<string, string>>({});
  const [rowBusy, setRowBusy] = useState("");
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [pingBusy, setPingBusy] = useState("");

  const reload = () =>
    Promise.all([api.fetchProviders(), api.fetchGenerationBackend()])
      .then(([res, be]) => { setList(res.providers); setTemplates(res.templates); setVendors(res.vendors ?? []); setBackend(be); })
      .catch(err => setError(String(err?.message ?? err)));

  useEffect(() => { void reload(); }, []);

  const activate = async (id: string) => {
    setMessage(""); setError("");
    try {
      const res = await api.activateProvider(id);
      setMessage(`已切换生成后端：${res.backend.providerName}（${res.backend.baseUrl}）`);
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  const applyTemplate = (kind: api.ProviderKind) => {
    const tpl = templates.find(item => item.kind === kind);
    setForm(prev => ({ ...prev, kind, baseUrl: tpl?.baseUrl ?? prev.baseUrl, model: tpl?.model ?? prev.model, name: prev.name || tpl?.label || "" }));
  };

  const applyVendor = (vendor: api.VendorPreset) => {
    setActiveVendor(vendor.id);
    setForm(prev => ({
      ...prev,
      kind: vendor.kind,
      name: prev.name && prev.name !== activeVendorLabel() ? prev.name : vendor.label,
      baseUrl: vendor.baseUrl || prev.baseUrl,
      model: vendor.model || prev.model,
    }));
    setError("");
    setMessage(vendor.note ? `${vendor.label}：${vendor.note}` : `已套用 ${vendor.label} 预设，填 API Key 即可`);
  };

  const activeVendorLabel = () => vendors.find(item => item.id === activeVendor)?.label ?? "";

  const pullModels = async () => {
    setError(""); setMessage(""); setDiscoverBusy(true);
    try {
      const res = await api.discoverModels({
        providerId: editingId ?? undefined,
        baseUrl: form.baseUrl,
        apiKey: form.apiKey,
        kind: form.kind,
      });
      setDiscovered(res.models);
      if (!form.model.trim() && res.models.length > 0) setForm(prev => ({ ...prev, model: res.models[0] }));
      setMessage(`拉到 ${res.count} 个模型，点一个选中，再点「保存模型」生效`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscoverBusy(false);
    }
  };

  /** 点模型标签只做选中，不落库——是否生效交给「保存模型」。 */
  const pickModel = (name: string) => {
    setForm(prev => ({ ...prev, model: name }));
    setMessage(`已选中 ${name}，点「保存模型」写回并自动测一次`);
  };

  /** 保存当前表单里的模型：编辑态写库后立刻 ping，新建态提示随「添加」一起存。 */
  const saveFormModel = async () => {
    setError(""); setMessage("");
    const model = form.model.trim();
    if (!model) { setError("先填或选一个模型"); return; }
    if (!editingId) { setMessage(`新建提供商会随「添加」一起保存模型 ${model}`); return; }
    setPingBusy("form");
    try {
      await api.updateProvider(editingId, { ...form, model });
      await reload();
      const ping = await api.pingProvider(editingId);
      setMessage(`${ping.ok ? "✅" : "⚠️"} ${ping.message}${ping.detail ? `：${ping.detail}` : ""}`);
      if (!ping.ok) setError(ping.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPingBusy("");
    }
  };

  /** 列表行里直接给某个提供商拉模型，选完再点「保存」写回。 */
  const pullForRow = async (provider: api.PublicProvider) => {
    setRowBusy(provider.id); setError(""); setMessage("");
    try {
      const res = await api.discoverModels({ providerId: provider.id, baseUrl: provider.baseUrl, kind: provider.kind });
      setRowModels(prev => ({ ...prev, [provider.id]: res.models }));
      setRowPick(prev => ({ ...prev, [provider.id]: provider.model || res.models[0] || "" }));
      setMessage(`${provider.name}：拉到 ${res.count} 个模型，选一个再点「保存」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRowBusy("");
    }
  };

  /** 把行内选中的模型写回该提供商，写完立刻 ping 一次，结果贴在行里。 */
  const saveRowModel = async (provider: api.PublicProvider) => {
    const model = (rowPick[provider.id] ?? provider.model).trim();
    setError(""); setMessage("");
    if (!model) { setError("先选一个模型"); return; }
    setRowBusy(provider.id); setRowPing(prev => ({ ...prev, [provider.id]: "保存中…" }));
    try {
      await api.updateProvider(provider.id, {
        name: provider.name,
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        model,
        enabled: provider.enabled,
      });
      await reload();
      setRowPick(prev => ({ ...prev, [provider.id]: model }));
      setRowPing(prev => ({ ...prev, [provider.id]: "已保存，测一次…" }));
      const ping = await api.pingProvider(provider.id);
      setRowPing(prev => ({ ...prev, [provider.id]: `${ping.ok ? "✅" : "⚠️"} ${ping.message}` }));
      if (!ping.ok) setError(`${provider.name}：${ping.message}${ping.detail ? `：${ping.detail}` : ""}`);
      else setMessage(`${provider.name} 的模型已切到 ${model}（${ping.ms}ms 实测可用）`);
    } catch (err) {
      setRowPing(prev => ({ ...prev, [provider.id]: "⚠️ 保存失败" }));
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRowBusy("");
    }
  };

  const submit = async () => {
    setError(""); setMessage("");
    try {
      if (!form.name.trim()) throw new Error("请填写名称");
      if (editingId) await api.updateProvider(editingId, form);
      else await api.createProvider(form);
      setForm(EMPTY_FORM); setEditingId(null);
      setMessage("已保存");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const startEdit = (provider: api.PublicProvider) => {
    setEditingId(provider.id);
    setDiscovered([]);
    setForm({ name: provider.name, kind: provider.kind, baseUrl: provider.baseUrl, model: provider.model, enabled: provider.enabled });
  };

  const remove = async (id: string) => {
    const target = list.find(item => item.id === id);
    const ok = await confirmAction({
      title: `删除提供商「${target?.name ?? id}」？`,
      body: "只删本地保存的这条配置，不会动对面账号里的任何东西。",
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    await api.deleteProvider(id).catch(() => undefined);
    await reload();
  };

  const test = async (id: string) => {
    setMessage("测试中…"); setError("");
    try {
      const res = await api.testProvider(id);
      setMessage(`${res.ok ? "✅" : "⚠️"} ${res.message}${res.status ? `（HTTP ${res.status}）` : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-4">
      <Section title="当前生成后端" desc="图像/视频生成实际走的 ComfyUI 地址。">
        {backend && (
          <div className={`rounded border p-3 text-xs ${backend.connectedToProvider ? "ext-ok-line ext-ok-bg ext-ok" : "ext-warn-line ext-warn-bg ext-warn"}`}>
            <div className="font-medium">
              {backend.connectedToProvider ? `已接入：${backend.providerName}` : "未绑定提供商（回退环境变量）"}
              <span className="ml-2 rounded ext-card px-1.5 py-0.5 border border-current/30">{backend.kind}</span>
            </div>
            <div className="mt-0.5">{backend.baseUrl || "—"} · {backend.note}</div>
          </div>
        )}
      </Section>

      <Section title="已配置提供商" desc="本地 ComfyUI 默认保留；可叠加任意网络 API。密钥只存服务端，列表只显示是否已配置。">
        <div className="space-y-2">
          {list.length === 0 && <p className="text-sm ext-muted">暂无提供商</p>}
          {list.map(provider => (
            <div key={provider.id} className="flex items-center justify-between gap-3 rounded border ext-line ext-card px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium ext-h">
                  {provider.name}
                  <span className="ml-2 text-xs rounded ext-chip px-1.5 py-0.5 ext-text">{provider.kind}</span>
                  {provider.hasKey && <span className="ml-1 text-xs rounded ext-ok-bg px-1.5 py-0.5 ext-ok">已配密钥</span>}
                  {!provider.enabled && <span className="ml-1 text-xs rounded ext-chip px-1.5 py-0.5 ext-muted">停用</span>}
                </div>
                <div className="text-xs ext-muted truncate">{provider.baseUrl || "（未填 baseUrl）"} {provider.model ? `· ${provider.model}` : ""}</div>
                {rowModels[provider.id]?.length ? (
                  <div className="mt-1 flex items-center gap-1.5">
                    <span className="text-[0.6875rem] ext-muted">模型</span>
                    <Select
                      ariaLabel={provider.name + " 的模型"}
                      className="ext-select"
                      value={rowPick[provider.id] ?? provider.model}
                      onValueChange={value => setRowPick(prev => ({ ...prev, [provider.id]: value }))}
                      options={[
                        ...(provider.model && !rowModels[provider.id].includes(provider.model)
                          ? [{ value: provider.model, label: provider.model + "（当前）" }]
                          : []),
                        ...rowModels[provider.id].map(name => ({ value: name, label: name })),
                      ]}
                    />
                    <button
                      type="button"
                      onClick={() => void saveRowModel(provider)}
                      disabled={rowBusy === provider.id || (rowPick[provider.id] ?? provider.model) === provider.model}
                      className="rounded border ext-accent-line px-1.5 py-0.5 text-[0.6875rem] ext-link ext-hover-accent disabled:opacity-40"
                      title="保存这个模型并立刻用 1 token 对话实测"
                    >
                      {rowBusy === provider.id ? "保存中…" : "保存并测"}
                    </button>
                    {rowPing[provider.id] && (
                      <span className={`text-[0.6875rem] ${rowPing[provider.id].startsWith("✅") ? "ext-ok" : "ext-warn"}`}>{rowPing[provider.id]}</span>
                    )}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 gap-1.5">
                {provider.kind !== "comfyui" && !rowModels[provider.id]?.length && (
                  <button
                    type="button"
                    onClick={() => void pullForRow(provider)}
                    disabled={rowBusy === provider.id}
                    className="text-xs px-2 py-1 rounded border ext-accent-line ext-link ext-hover-accent disabled:opacity-50"
                    title="用这个提供商已存的地址与密钥拉取 /models"
                  >
                    {rowBusy === provider.id ? "拉取中…" : "拉模型"}
                  </button>
                )}
                {provider.kind === "comfyui" && (
                  backend?.providerId === provider.id
                    ? <span className="text-xs px-2 py-1 rounded ext-badge-ok ext-on-accent">生成后端</span>
                    : <button type="button" onClick={() => activate(provider.id)} className="text-xs px-2 py-1 rounded border ext-ok-line ext-ok ext-hover-ok">设为生成后端</button>
                )}
                <button type="button" onClick={() => test(provider.id)} className="text-xs px-2 py-1 rounded border ext-line ext-hover">测试</button>
                <button type="button" onClick={() => startEdit(provider)} className="text-xs px-2 py-1 rounded border ext-line ext-hover">编辑</button>
                <button type="button" onClick={() => remove(provider.id)} className="text-xs px-2 py-1 rounded border ext-danger-line ext-danger ext-hover-danger">删除</button>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title={editingId ? "编辑提供商" : "新增提供商"} desc="点下面的供应商标签自动填 baseUrl 与模型，你只需补 API Key。">
        <div className="flex flex-wrap gap-1.5 mb-2">
          {vendors.map(vendor => (
            <button
              key={vendor.id}
              type="button"
              onClick={() => applyVendor(vendor)}
              title={vendor.keyHint}
              className={`text-xs px-2 py-1 rounded border ext-hover-accent ${activeVendor === vendor.id ? "ext-accent-line ext-tint ext-link" : "ext-line ext-card"}`}
            >
              {vendor.local ? "🖥 " : ""}{vendor.label}
            </button>
          ))}
          {vendors.length === 0 && templates.map(tpl => (
            <button key={tpl.kind} type="button" onClick={() => applyTemplate(tpl.kind)} className="text-xs px-2 py-1 rounded border ext-line ext-card ext-hover" title={tpl.hint}>
              {tpl.label}
            </button>
          ))}
        </div>
        {activeVendor && (() => {
          const vendor = vendors.find(item => item.id === activeVendor);
          if (!vendor) return null;
          return (
            <p className="text-xs ext-muted mb-2">
              {vendor.baseUrl ? <>地址 <code className="rounded ext-chip px-1">{vendor.baseUrl}</code>　</> : null}
              Key：{vendor.keyHint}
              {vendor.note ? `　·　${vendor.note}` : ""}
            </p>
          );
        })()}
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs ext-text">名称<input className="mt-1 w-full rounded border ext-line px-2 py-1 text-sm" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label className="text-xs ext-text">类型
            <Select
              ariaLabel="提供方类型"
              className="mt-1 w-full"
              value={form.kind}
              onValueChange={value => setForm({ ...form, kind: value as api.ProviderKind })}
              options={[
                { value: "comfyui", label: "comfyui" },
                { value: "openai", label: "openai" },
                { value: "minimax", label: "minimax" },
                { value: "custom", label: "custom" },
              ]}
            />
          </label>
          <label className="text-xs ext-text">Base URL<input className="mt-1 w-full rounded border ext-line px-2 py-1 text-sm" value={form.baseUrl} onChange={e => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://api.example.com/v1" /></label>
          <label className="text-xs ext-text">模型
            <div className="mt-1 flex gap-2">
              <input
                className="w-full rounded border ext-line px-2 py-1 text-sm"
                value={form.model}
                onChange={e => setForm({ ...form, model: e.target.value })}
                placeholder="gpt-4o-mini"
              />
              <button
                type="button"
                onClick={() => void pullModels()}
                disabled={discoverBusy || !form.baseUrl.trim()}
                title="按当前 Base URL 与 Key 拉取 /models"
                className="shrink-0 rounded border ext-line px-2 py-1 text-xs ext-hover disabled:opacity-50"
              >
                {discoverBusy ? "拉取中…" : "拉取模型"}
              </button>
              <button
                type="button"
                onClick={() => void saveFormModel()}
                disabled={pingBusy === "form" || !form.model.trim()}
                title={editingId ? "写回这个模型，并立刻发一次 1 token 对话实测" : "新建时会随「添加」一起保存"}
                className="shrink-0 rounded ext-primary px-2 py-1 text-xs ext-on-accent ext-primary-hover disabled:opacity-50"
              >
                {pingBusy === "form" ? "保存中…" : "保存模型"}
              </button>
            </div>
            {discovered.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {discovered.map(name => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => pickModel(name)}
                    className={`rounded px-1.5 py-0.5 text-[0.6875rem] border ${form.model === name ? "ext-accent-line ext-tint ext-link" : "ext-line ext-text ext-hover"}`}
                    title={editingId ? "选中后点「保存模型」写回并实测" : "选中后随「添加」一起保存"}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </label>
          <label className="text-xs ext-text col-span-2">API Key{editingId ? "（留空则不改）" : ""}
            <input
              type="password"
              className="mt-1 w-full rounded border ext-line px-2 py-1 text-sm"
              value={form.apiKey ?? ""}
              onChange={e => setForm({ ...form, apiKey: e.target.value })}
              placeholder={vendors.find(item => item.id === activeVendor)?.keyHint ?? "sk-..."}
            />
          </label>
        </div>
        <div className="flex items-center gap-3 mt-2">
          <label className="text-xs ext-text flex items-center gap-1"><input type="checkbox" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />启用</label>
          <button type="button" onClick={submit} className="text-sm px-3 py-1.5 rounded ext-primary ext-on-accent ext-primary-hover">{editingId ? "保存修改" : "添加"}</button>
          {editingId && <button type="button" onClick={() => { setEditingId(null); setForm(EMPTY_FORM); }} className="text-sm px-3 py-1.5 rounded border ext-line">取消</button>}
        </div>
        {message && <p className="text-xs ext-ok mt-2">{message}</p>}
        {error && <p className="text-xs ext-danger mt-2">{error}</p>}
      </Section>
    </div>
  );
}

/* ---------------- 云算力 ---------------- */

function CloudPanel() {
  const [status, setStatus] = useState<api.CloudStatus | null>(null);
  const [presets, setPresets] = useState<api.GpuPreset[]>([]);
  const [token, setToken] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [hours, setHours] = useState<Record<string, number>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const reload = () => Promise.all([api.fetchCloudStatus(), api.fetchGpus()])
    .then(([cfg, gpu]) => { setStatus(cfg); setPresets(gpu.presets); setBaseUrl(cfg.baseUrl); })
    .catch(err => setError(String(err?.message ?? err)));

  useEffect(() => { void reload(); }, []);

  const save = async () => {
    setError(""); setMessage("");
    try {
      const res = await api.saveCloudConfig({ token: token || undefined, baseUrl: baseUrl || undefined });
      setStatus(res); setToken(""); setMessage("已保存");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  const rent = async (presetId: string) => {
    setError(""); setMessage("");
    try {
      const res = await api.rentGpu({ presetId, hours: hours[presetId] ?? 1 });
      setMessage(`${res.ok ? "✅" : "⚠️"} ${res.message}${res.estimatedCost ? ` · 预估 ¥${res.estimatedCost}` : ""}`);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  return (
    <div className="space-y-4">
      <Section title="仙宫云访问令牌" desc="自带令牌租 GPU 跑 ComfyUI。令牌只存本机服务端。">
        {status && (
          <p className="text-xs ext-text mb-2">
            状态：{status.connected ? <span className="ext-ok">已连接（{status.tokenMasked}）</span> : <span className="ext-warn">未连接</span>} · {status.note}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs ext-text">令牌<input type="password" className="mt-1 w-64 rounded border ext-line px-2 py-1 text-sm" value={token} onChange={e => setToken(e.target.value)} placeholder="粘贴仙宫云访问令牌" /></label>
          <label className="text-xs ext-text">API 地址<input className="mt-1 w-64 rounded border ext-line px-2 py-1 text-sm" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} /></label>
          <button type="button" onClick={save} className="text-sm px-3 py-1.5 rounded ext-primary ext-on-accent ext-primary-hover">保存</button>
        </div>
        {message && <p className="text-xs ext-ok mt-2">{message}</p>}
        {error && <p className="text-xs ext-danger mt-2">{error}</p>}
      </Section>

      <Section title="GPU 机型" desc="价格为参考值（元/小时），实际以仙宫云为准。">
        <div className="grid grid-cols-2 gap-2">
          {presets.map(preset => (
            <div key={preset.id} className="rounded border ext-line ext-card p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium ext-h">{preset.name}</span>
                <span className="text-xs ext-link">¥{preset.hourPrice}/h</span>
              </div>
              <p className="text-xs ext-muted mt-0.5">{preset.vram} · 磁盘 {preset.diskGb}G · {preset.note}</p>
              <div className="flex items-center gap-2 mt-2">
                <input type="number" min={1} max={72} value={hours[preset.id] ?? 1} onChange={e => setHours({ ...hours, [preset.id]: Number(e.target.value) })} className="w-16 rounded border ext-line px-2 py-1 text-sm" />
                <span className="text-xs ext-muted">小时</span>
                <button type="button" onClick={() => rent(preset.id)} className="ml-auto text-xs px-2.5 py-1 rounded ext-solid ext-on-solid ext-hover">租用</button>
              </div>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

/* ---------------- 会员与用量 ---------------- */

function AccountPanel() {
  const [account, setAccount] = useState<api.AccountSnapshot | null>(null);
  const [usage, setUsage] = useState<api.UsageSnapshot | null>(null);
  const [mode, setMode] = useState<"licence" | "order">("licence");
  const [licenceNo, setLicenceNo] = useState("");
  const [passCode, setPassCode] = useState("");
  const [orderNo, setOrderNo] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const reload = () =>
    Promise.all([api.fetchAccount(), api.fetchUsage()])
      .then(([acc, use]) => { setAccount(acc); setUsage(use); })
      .catch(err => setError(String(err?.message ?? err)));

  useEffect(() => { void reload(); }, []);

  const activate = async () => {
    setError(""); setMessage("");
    try {
      const res = mode === "licence"
        ? await api.activateByLicence({ licenceNo: licenceNo.trim(), passCode: passCode.trim() })
        : await api.activateByOrder({ orderNo: orderNo.trim() });
      setMessage(res.message);
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  return (
    <div className="space-y-4">
      <Section title="会员状态" desc="导演大师会员/充电等级体系已复刻；本机自用，恒为全部解锁。">
        {account && (
          <div className="rounded-lg border ext-ok-line ext-ok-bg p-4">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold ext-ok">{account.membership.roleLabel}</span>
              <span className="text-xs rounded ext-badge-ok px-1.5 py-0.5 ext-on-accent">已解锁</span>
              <span className="text-xs rounded ext-card px-1.5 py-0.5 ext-ok border ext-ok-line">无限额度</span>
            </div>
            <p className="text-xs ext-ok mt-1">
              角色：{account.membership.role} · 到期：永久（自用解锁，无到期） · 激活来源：{account.membership.source}
            </p>
          </div>
        )}
      </Section>

      <Section title="激活入口（已内置解锁，仅供完整复刻）" desc="激活码 / B站订单号两模式已复刻；本机自用状态下任意合法格式都会直接通过。">
        <div className="flex gap-3 mb-2 text-xs ext-text">
          <label className="flex items-center gap-1"><input type="radio" checked={mode === "licence"} onChange={() => setMode("licence")} />我有激活码</label>
          <label className="flex items-center gap-1"><input type="radio" checked={mode === "order"} onChange={() => setMode("order")} />我有B站订单号</label>
        </div>
        {mode === "licence" ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs ext-text">激活码<input className="mt-1 w-64 rounded border ext-line px-2 py-1 text-sm" value={licenceNo} onChange={e => setLicenceNo(e.target.value)} placeholder="≥16 位激活码" /></label>
            <label className="text-xs ext-text">激活口令<input className="mt-1 w-40 rounded border ext-line px-2 py-1 text-sm" value={passCode} onChange={e => setPassCode(e.target.value)} /></label>
            <button type="button" onClick={activate} className="text-sm px-3 py-1.5 rounded ext-primary ext-on-accent ext-primary-hover">激活</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs ext-text">B站订单号<input className="mt-1 w-64 rounded border ext-line px-2 py-1 text-sm" value={orderNo} onChange={e => setOrderNo(e.target.value)} placeholder="16 位订单号" /></label>
            <button type="button" onClick={activate} className="text-sm px-3 py-1.5 rounded ext-primary ext-on-accent ext-primary-hover">核验并解锁</button>
          </div>
        )}
        {message && <p className="text-xs ext-ok mt-2">{message}</p>}
        {error && <p className="text-xs ext-danger mt-2">{error}</p>}
      </Section>

      <Section title="免费额度（已旁路）" desc={account?.limits.note}>
        {account && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded ext-chip px-2 py-1">自定义文件夹 免费 {account.limits.freeLimits.customFolders} → 不限</span>
            <span className="rounded ext-chip px-2 py-1">提示词 免费 {account.limits.freeLimits.prompts} → 不限</span>
            <span className="rounded ext-chip px-2 py-1">标签 免费 {account.limits.freeLimits.tags} → 不限</span>
            <span className="rounded ext-ok-bg ext-ok px-2 py-1">bypassed = {String(account.limits.bypassed)}</span>
          </div>
        )}
      </Section>

      <Section title="用量统计" desc={usage?.note}>
        {usage && (
          <div className="grid grid-cols-4 gap-2">
            {[
              ["模型提供商", usage.usage.providers],
              ["启用中", usage.usage.enabledProviders],
              ["技能包", usage.usage.skillPacks],
              ["提示词包", usage.usage.promptPackages],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded border ext-line ext-card p-3 text-center">
                <div className="text-lg font-semibold ext-h">{String(value)}</div>
                <div className="text-xs ext-muted">{label}</div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
