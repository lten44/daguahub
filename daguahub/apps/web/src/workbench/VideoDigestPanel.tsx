import { Select } from "../ui/Select";
import { useEffect, useState } from "react";
import { Download, Loader2, PlayCircle, Subtitles, Wand2 } from "lucide-react";
import { digestVideo, inspectVideo, transcriptVideo, type VideoBrief } from "../api";
import { fetchProviders, type PublicProvider } from "../api";
import { SafeImg } from "../ui/SafeImg";
import { CopyButton } from "../ui/CopyButton";

/**
 * 参考解读：贴一个 B 站教程链接，读出标题/简介/分P，可再补一段字幕或口播稿，
 * 让文本模型按固定结构拆成「全流程步骤 / 界面交互 / 可复用方法 / 对齐清单」。
 */
export function VideoDigestPanel({ onUseAsTopic }: { onUseAsTopic?: (text: string) => void }) {
  const [url, setUrl] = useState("");
  const [brief, setBrief] = useState<VideoBrief | null>(null);
  const [transcript, setTranscript] = useState("");
  const [focus, setFocus] = useState("界面交互与操作流程");
  const [digest, setDigest] = useState("");
  const [busy, setBusy] = useState<"inspect" | "digest" | "subs" | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [browser, setBrowser] = useState("chrome");
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [providerId, setProviderId] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchProviders()
      .then(res => {
        if (cancelled) return;
        const textProviders = res.providers.filter(item => item.kind !== "comfyui" && item.enabled);
        setProviders(textProviders);
        setProviderId(current => current || textProviders[0]?.id || "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function inspect() {
    if (!url.trim()) return;
    setBusy("inspect");
    setError("");
    try {
      const res = await inspectVideo(url.trim());
      setBrief(res.brief);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function grabSubs() {
    if (!url.trim()) return;
    setBusy("subs");
    setError("");
    setNote("");
    try {
      const res = await transcriptVideo({ url: url.trim(), browser });
      setTranscript(res.text);
      setNote(res.loggedIn ? `已抓到字幕 ${res.chars} 字（${res.lang}）` : `只抓到弹幕稿 ${res.chars} 字，登录后才有 AI 字幕`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function runDigest() {
    if (!url.trim()) return;
    setBusy("digest");
    setError("");
    try {
      const res = await digestVideo({
        url: url.trim(),
        transcript: transcript.trim() || undefined,
        focus: focus.trim() || undefined,
        providerId: providerId || undefined,
      });
      setBrief(res.brief);
      setDigest(res.digest);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  function download() {
    if (!digest) return;
    const blob = new Blob([digest], { type: "text/markdown;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `video-digest-${brief?.bvid ?? "ref"}.md`;
    a.click();
    URL.revokeObjectURL(href);
  }

  return (
    <section className="dg-video">
      <div className="dg-video-row">
        <input
          value={url}
          onChange={event => setUrl(event.target.value)}
          placeholder="贴 B 站视频链接，例如 https://www.bilibili.com/video/BV1p6xe6PEMQ/"
        />
        <button type="button" onClick={() => void inspect()} disabled={busy !== null || !url.trim()}>
          {busy === "inspect" ? <Loader2 size={14} /> : <PlayCircle size={14} />} 读取信息
        </button>
        <Select
          ariaLabel="读取信息用的文本模型"
          value={providerId}
          onValueChange={setProviderId}
          options={
            providers.length === 0
              ? [{ value: "", label: "未配置文本模型" }]
              : providers.map(item => ({ value: item.id, label: item.name + " · " + (item.model || item.kind) }))
          }
        />
        <Select
          ariaLabel="读取登录态用的浏览器"
          value={browser}
          onValueChange={setBrowser}
          options={[
            { value: "chrome", label: "Chrome 登录态" },
            { value: "edge", label: "Edge 登录态" },
            { value: "", label: "不读 cookie" },
          ]}
        />
        <button type="button" onClick={() => void grabSubs()} disabled={busy !== null || !url.trim()}>
          {busy === "subs" ? <Loader2 size={14} /> : <Subtitles size={14} />} 抓字幕
        </button>
        <button type="button" className="dg-btn-primary" onClick={() => void runDigest()} disabled={busy !== null || !url.trim() || !providerId}>
          {busy === "digest" ? <Loader2 size={14} /> : <Wand2 size={14} />} 生成拆解
        </button>
      </div>

      {error && <p className="dg-error">{error}</p>}
      {note && <p className="dg-muted">{note}</p>}

      {brief && (
        <article className="dg-video-brief">
          {brief.cover && <SafeImg src={brief.cover} referrerPolicy="no-referrer" title="封面加载失败" />}
          <div>
            <h3>{brief.title}</h3>
            <p>
              {brief.owner} · {Math.round(brief.duration / 60)} 分钟 · {brief.bvid}
            </p>
            {brief.desc && <p className="dg-muted">{brief.desc.slice(0, 300)}</p>}
            {brief.parts.length > 1 && (
              <p className="dg-muted">共 {brief.parts.length} P：{brief.parts.map(part => part.title).join(" / ")}</p>
            )}
          </div>
        </article>
      )}

      <div className="dg-video-grid">
        <label>
          <span>字幕 / 口播稿（可选：先点上方「抓字幕」，或粘贴正文）</span>
          <textarea
            value={transcript}
            onChange={event => setTranscript(event.target.value)}
            rows={10}
            placeholder="点「抓字幕」会调用本机 yt-dlp 读取浏览器里的 B 站登录态；拿不到就手动粘贴字幕或转写稿。"
          />
        </label>
        <label>
          <span>本次关注点</span>
          <input value={focus} onChange={event => setFocus(event.target.value)} placeholder="例如：界面交互与操作流程" />
          <span>产出</span>
          <textarea readOnly value={digest} rows={14} placeholder="生成后的拆解报告会出现在这里。" />
        </label>
      </div>

      {digest && (
        <div className="dg-video-actions">
          <button type="button" onClick={download}>
            <Download size={14} /> 导出 .md
          </button>
          <CopyButton text={digest}>复制报告</CopyButton>
          <button type="button" className="dg-btn-primary" onClick={() => onUseAsTopic?.(digest)}>
            作为选题输入
          </button>
        </div>
      )}
    </section>
  );
}