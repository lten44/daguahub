import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Wand2, RotateCcw, Save, Loader2 } from "lucide-react";
import { fetchStudioSettings, saveStudioSettings, type StudioSettings } from "../api";
import { useConfirm } from "../ui/ConfirmDialog";

/**
 * 导演手法：项目级的画风锚、光线、镜头语言、构图、剪辑节奏与负向约束。
 * 这些不是装饰——保存后会拼进每次出图/出视频的提示词尾部（服务端 directorBlockFor），
 * 让同一部片子的镜头语言保持一致，而不是每镜各写各的。
 */

type FieldKey = "style" | "lighting" | "lens" | "composition" | "rhythm" | "negative";

const FIELDS: { key: FieldKey; label: string; hint: string; rows: number; presets: string[] }[] = [
  {
    key: "style",
    label: "画风锚",
    hint: "整片的美术基准，写最具体的那一层（材质、笔触、影调）",
    rows: 2,
    presets: ["电影实拍质感，35mm 胶片颗粒", "国漫厚涂，冷暖对比强", "日系赛璐璐动画", "3D 卡通渲染，柔和 GI"],
  },
  {
    key: "lighting",
    label: "光线",
    hint: "主光方向与氛围，决定情绪",
    rows: 1,
    presets: ["单侧硬光，暗部留细节", "雨夜霓虹侧逆光", "清晨柔光，逆光发丝", "顶光压抑，脸部阴影重"],
  },
  {
    key: "lens",
    label: "镜头语言",
    hint: "焦段与运镜倾向，全片统一才不会跳戏",
    rows: 1,
    presets: ["35mm 手持，轻微呼吸感", "85mm 长焦压缩背景", "24mm 广角带环境", "微距浅景深，焦点在眼睛"],
  },
  {
    key: "composition",
    label: "构图",
    hint: "主体的落点与留白规则",
    rows: 1,
    presets: ["三分法，人物靠左留视线空间", "中心对称，正视镜头", "前景遮挡框住主体", "低角度仰拍，人物压向天空"],
  },
  {
    key: "rhythm",
    label: "剪辑节奏",
    hint: "写清每镜落点，出片时按这个剪",
    rows: 1,
    presets: ["慢切，每镜 4–6 秒", "中速，每镜 2–3 秒", "快切，动作段落 1–1.5 秒"],
  },
  {
    key: "negative",
    label: "避免",
    hint: "不想要的东西，写在这里比写十句正面描述更有效",
    rows: 2,
    presets: ["不要变形手指、不要多余肢体", "不要塑料感皮肤、不要过度锐化", "不要文字水印、不要拼贴构图"],
  },
];

const EMPTY: StudioSettings = {
  providerId: "", temperature: 0.8, imageMode: "t2i", width: 1024, height: 1024,
  style: "", lighting: "", lens: "", composition: "", rhythm: "", negative: "",
  updatedAt: null,
};

// 记住导演手法这块是展开还是收起。存的是用户看到的结果，不是「配置过没有」——
// 后者要靠网络请求才知道，首帧拿不到。
const OPEN_KEY = "daguahub:director-open";

export function DirectorPanel({ projectId }: { projectId: string }) {
  // 展开状态要在首帧就定下来。以前这里只认 ?director=1，默认收起，然后等
  // 设置加载完再「没配过就自动展开」—— 那一下会多出 529px，把下面的任务队列
  // 和分镜表整体推走。实际测下来分镜板整页 CLS 0.236（poor 线是 0.25）。
  const [open, setOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    const forcedParam = new URLSearchParams(window.location.search).get("director");
    if (forcedParam !== null) return forcedParam === "1";
    const saved = window.localStorage.getItem(OPEN_KEY);
    if (saved === "0") return false;
    if (saved === "1") return true;
    // 没有记录时按展开占位：新项目都是「没配过 → 自动展开」，先按它渲染，
    // 加载完若发现其实配过，这一次收起难免，之后靠上面那条记忆不再跳。
    return true;
  });
  const [settings, setSettings] = useState<StudioSettings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const touched = useRef(false);
  const confirmAction = useConfirm();
  // ?director=1 / ?director=0 直接指定展开状态，方便分享链接与截图。
  const forced = useRef(
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("director"),
  );

  const load = useCallback(async (id: string) => {
    if (!id) {
      setSettings(EMPTY);
      setLoaded(false);
      return;
    }
    try {
      const { settings: next } = await fetchStudioSettings(id);
      setSettings({ ...EMPTY, ...next });
      setLoaded(true);
      setError("");
      // 第一次打开还没配置过就展开，配好了就收起来省地方；URL 显式指定时听 URL 的。
      if (!touched.current && forced.current === null) {
        const nextOpen = FIELDS.every(field => !String(next[field.key] ?? "").trim());
        setOpen(nextOpen);
        window.localStorage.setItem(OPEN_KEY, nextOpen ? "1" : "0");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    setNotice("");
    void load(projectId);
  }, [projectId, load]);

  const filled = useMemo(
    () => FIELDS.filter(field => String(settings[field.key] ?? "").trim()).length,
    [settings],
  );

  const summary = useMemo(() => {
    const bits = FIELDS
      .map(field => ({ label: field.label, value: String(settings[field.key] ?? "").trim() }))
      .filter(item => item.value)
      .slice(0, 3)
      // 不在这里截字符串：完整值留在 DOM，交给 .dg-director-summary 的 CSS 省略号处理，
      // 否则被切掉的文字连屏幕阅读器和复制都拿不到。
      .map(item => `${item.label} ${item.value}`);
    return bits.length ? bits.join(" · ") : "还没设置";
  }, [settings]);

  const patch = (key: FieldKey, value: string) => {
    setSettings(prev => ({ ...prev, [key]: value }));
    setNotice("");
  };

  const save = async () => {
    if (!projectId) return;
    setBusy(true);
    setError("");
    try {
      const payload: Partial<StudioSettings> = {};
      for (const field of FIELDS) payload[field.key] = settings[field.key];
      const { settings: saved } = await saveStudioSettings(projectId, payload);
      setSettings({ ...EMPTY, ...saved });
      setNotice("已保存，下一次出图/出视频就按这套走");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const clearAll = async () => {
    if (!projectId) return;
    if (
      !(await confirmAction({
        title: "清空这部片子的导演手法？",
        body: "六项都会变空，之后出图不再追加统一的画风与镜头语言。已经生成的镜头不受影响。",
        confirmText: "清空",
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    try {
      const payload: Partial<StudioSettings> = {};
      for (const field of FIELDS) payload[field.key] = "";
      const { settings: saved } = await saveStudioSettings(projectId, payload);
      setSettings({ ...EMPTY, ...saved });
      setNotice("已清空");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details
      className="dg-card dg-director"
      open={open}
      onToggle={event => {
        setOpen(event.currentTarget.open);
        window.localStorage.setItem(OPEN_KEY, event.currentTarget.open ? "1" : "0");
      }}
    >
      <summary
        className="dg-director-head"
        onClick={() => {
          touched.current = true;
        }}
      >
        <span className="dg-director-toggle">
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Wand2 size={14} />
          <strong>导演手法</strong>
          <span className="dg-hint">画风 · 光线 · 镜头语言 · 构图 · 节奏（整片统一，注入提示词）</span>
        </span>
        <span className={`dg-badge ${filled > 0 ? "is-on" : ""}`}>{filled > 0 ? `已填 ${filled} 项` : "未设置"}</span>
        {!open && <span className="dg-director-summary" title={summary}>{summary}</span>}
      </summary>

      {open && (
        <>
          <div className="dg-director-grid">
            {FIELDS.map(field => (
              <label key={field.key} className={`dg-director-field${field.rows > 1 ? " is-wide" : ""}`}>
                <span className="dg-director-label">
                  {field.label}
                  <small>{field.hint}</small>
                </span>
                {field.rows > 1 ? (
                  <textarea
                    className="dg-input"
                    rows={field.rows}
                    value={settings[field.key]}
                    onChange={event => patch(field.key, event.target.value)}
                    placeholder={`例如：${field.presets[0]}`}
                    disabled={!loaded || !projectId}
                  />
                ) : (
                  <input
                    className="dg-input"
                    value={settings[field.key]}
                    onChange={event => patch(field.key, event.target.value)}
                    placeholder={`例如：${field.presets[0]}`}
                    disabled={!loaded || !projectId}
                  />
                )}
                <span className="dg-director-presets">
                  {field.presets.map(preset => (
                    <button
                      key={preset}
                      type="button"
                      className="dg-chip"
                      onClick={() => patch(field.key, preset)}
                      disabled={!loaded || !projectId}
                    >
                      {preset}
                    </button>
                  ))}
                </span>
              </label>
            ))}
          </div>
          <div className="dg-director-actions">
            <button type="button" className="dg-btn-primary" onClick={() => void save()} disabled={busy || !projectId}>
              {busy ? <Loader2 size={14} /> : <Save size={14} />}保存导演手法
            </button>
            <button type="button" onClick={() => void clearAll()} disabled={busy || !projectId}>
              <RotateCcw size={14} />清空
            </button>
            {notice && <span className="dg-hint is-ok">{notice}</span>}
            {error && <span className="dg-hint is-bad">{error}</span>}
          </div>
        </>
      )}
    </details>
  );
}
