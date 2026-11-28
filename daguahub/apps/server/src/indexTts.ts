import { spawn, execFile, type ChildProcess } from "node:child_process";
import { readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

export const CATALOG_VOICE_PREFIX = "catalog:";
const TTS_PORT = Number(process.env.DAGUAHUB_BREEZE_PORT ?? process.env.DAGUAHUB_INDEXTTS_PORT ?? 7861);
const TTS_HOST = "127.0.0.1";
// 本地语音工具链放在开发机工具目录；分发时用环境变量覆盖，不写死盘符与账号名。
const TOOLS_DIR = process.env.DAGUAHUB_TOOLS_DIR ?? path.join(homedir(), "Daguahub", "tools");
const TTS_PYTHON = process.env.DAGUAHUB_BREEZE_PYTHON ?? path.join(TOOLS_DIR, "breeze-venv", "Scripts", "python.exe");
const TTS_DIR = process.env.DAGUAHUB_BREEZE_DIR ?? path.join(TOOLS_DIR, "breeze-src", "breeze-tts-main");
const TTS_MODEL_DIR = process.env.DAGUAHUB_BREEZE_MODEL ?? path.join(TOOLS_DIR, "models", "breeze-tts-2");
const ASR_PYTHON = process.env.DAGUAHUB_ASR_PYTHON ?? path.join(homedir(), "miniconda3", "python.exe");
const REF_CACHE = process.env.DAGUAHUB_BREEZE_REF_CACHE ?? path.join(TOOLS_DIR, "breeze-reftext-cache.json");
const AUDIO_EXT = /\.(wav|mp3|m4a|ogg|flac)$/i;

export interface CatalogVoice { id: string; name: string; language: string; gender: string; reference: string }

let server: ChildProcess | undefined;
let starting: Promise<void> | undefined;
let catalogCache: { at: number; root: string; voices: CatalogVoice[] } | undefined;
let refCache: Record<string, string> | undefined;
let refCacheLoading: Promise<Record<string, string>> | undefined;
const refTextJobs = new Map<string, Promise<string>>();

function inferGender(rel: string): string {
  if (/女|妇|妈|母|姐|妹|婆|娘|阿姨|少女|女王|御姐|萝莉|女孩|女声/i.test(rel)) return "Female";
  if (/男|父|爸|哥|弟|叔|伯|爷|先生|男孩|男声|大叔/i.test(rel)) return "Male";
  return "Unknown";
}

export function catalogVoiceRoot(assetsDir: string): string {
  return path.join(path.dirname(assetsDir), "catalog", "声音库");
}

export async function listCatalogVoices(assetsDir: string): Promise<CatalogVoice[]> {
  const root = catalogVoiceRoot(assetsDir);
  if (catalogCache && catalogCache.root === root && Date.now() - catalogCache.at < 60_000) return catalogCache.voices;
  const voices: CatalogVoice[] = [];
  const walk = async (dir: string, prefix = "") => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(path.join(dir, entry.name), rel); continue; }
      if (!AUDIO_EXT.test(entry.name)) continue;
      const stem = entry.name.replace(/\.[^.]+$/, "");
      voices.push({ id: `${CATALOG_VOICE_PREFIX}${rel}`, name: `${stem} · ${path.dirname(rel).split("/").pop() || "声音库"}`, language: "zh-CN", gender: inferGender(rel), reference: path.join(dir, entry.name) });
    }
  };
  await walk(root);
  voices.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  catalogCache = { at: Date.now(), root, voices };
  return voices;
}

async function healthy(): Promise<boolean> {
  try {
    const response = await fetch(`http://${TTS_HOST}:${TTS_PORT}/health`, { signal: AbortSignal.timeout(1200) });
    return response.ok;
  } catch { return false; }
}

export async function ensureIndexTts(): Promise<void> {
  if (await healthy()) return;
  if (!starting) {
    starting = (async () => {
      const serverScript = path.join(TTS_DIR, "server_dagua.py");
      if (!(await stat(TTS_PYTHON).then(() => true).catch(() => false)))
        throw new Error(`Breeze TTS 2 环境不存在：${TTS_PYTHON}。请检查 tools/breeze-venv。`);
      if (!(await stat(serverScript).then(() => true).catch(() => false)))
        throw new Error(`Breeze TTS 2 服务不存在：${serverScript}`);
      if (!(await stat(TTS_MODEL_DIR).then(() => true).catch(() => false)))
        throw new Error(`Breeze TTS 2 模型不存在：${TTS_MODEL_DIR}`);
      server = spawn(TTS_PYTHON, [serverScript, TTS_MODEL_DIR, "--host", TTS_HOST, "--port", String(TTS_PORT)], {
        cwd: TTS_DIR, windowsHide: true, detached: false, stdio: "ignore",
        env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      });
      server.once("exit", () => { server = undefined; });
      // 12GB 卡上 Breeze 2 冷加载约 6–10 分钟，不能按旧 IndexTTS2 的 3 分钟判断。
      for (let i = 0; i < 900; i++) {
        if (await healthy()) return;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw new Error("Breeze TTS 2 启动超时（模型加载可能需要更久，请查看 tools/breeze-tts.out.log）。");
    })().finally(() => { starting = undefined; });
  }
  await starting;
}

async function loadRefCache(): Promise<Record<string, string>> {
  if (refCache) return refCache;
  if (!refCacheLoading) {
    refCacheLoading = (async () => {
      try {
        const parsed = JSON.parse(await readFile(REF_CACHE, "utf8")) as Record<string, string>;
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch { return {}; }
    })();
  }
  refCache = await refCacheLoading;
  return refCache;
}

async function referenceKey(reference: string): Promise<string> {
  const info = await stat(reference);
  return `${reference}|${info.size}|${info.mtimeMs}`;
}

async function transcribeReference(reference: string): Promise<string> {
  const resultFile = path.join(tmpdir(), `daguahub-ref-asr-${process.pid}-${Date.now()}.txt`);
  const code = [
    "import sys",
    "from funasr import AutoModel",
    "m = AutoModel(model='paraformer-zh', vad_model='fsmn-vad', punc_model='ct-punc', device='cpu', disable_update=True)",
    "r = m.generate(input=sys.argv[1])",
    "text = ''.join(x.get('text', '') for x in r)",
    "open(sys.argv[2], 'w', encoding='utf-8').write(text)",
  ].join("\n");
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(ASR_PYTHON, ["-c", code, reference, resultFile], {
        windowsHide: true,
        timeout: 240_000,
        maxBuffer: 1024 * 1024,
        encoding: "utf8",
        env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      }, error => error ? reject(error) : resolve());
    });
    const text = (await readFile(resultFile, "utf8")).trim().replace(/\s+/g, " ");
    if (!text) throw new Error("参考音频转写为空");
    return text;
  } finally {
    await unlink(resultFile).catch(() => undefined);
  }
}

/**
 * Breeze 的 ref_clone 模板必须同时提供参考音频与参考文本。
 * 旧声音库只有 WAV，没有转写；首次使用某个音色时用 FunASR 转写并落盘缓存，
 * 避免把无文本参考硬塞给模型造成音色/节奏漂移。
 */
async function referenceText(reference: string): Promise<string> {
  const key = await referenceKey(reference);
  const cache = await loadRefCache();
  if (cache[key]) return cache[key];
  const existing = refTextJobs.get(key);
  if (existing) return existing;
  const job = (async () => {
    let text = "这是一段用于音色克隆的中文参考音频。";
    const sidecar = reference.replace(/\.[^.]+$/, ".txt");
    try {
      text = (await readFile(sidecar, "utf8")).trim() || text;
    } catch {
      try {
        text = await transcribeReference(reference);
      } catch (error) {
        console.warn(`[breeze] reference ASR failed, using fallback text: ${String(error)}`);
      }
    }
    cache[key] = text;
    await writeFile(REF_CACHE, JSON.stringify(cache, null, 2), "utf8").catch(() => undefined);
    return text;
  })().finally(() => { refTextJobs.delete(key); });
  refTextJobs.set(key, job);
  return job;
}

export interface BreezeSynthOptions {
  /** Optional natural-language style direction; selects Breeze ref_edit_tata. */
  instruction?: string;
  /** Optional known transcript for the reference audio. */
  refText?: string;
}

export async function synthesizeWithIndexTts(reference: string, text: string, output: string, options: BreezeSynthOptions = {}): Promise<void> {
  await ensureIndexTts();
  const ref = reference.trim();
  const body: Record<string, unknown> = { text, cfg_scale: options.instruction ? 4 : 1 };
  if (ref) {
    body.ref_audio = ref;
    body.ref_text = options.refText ?? await referenceText(ref);
  } else {
    body.instruction = options.instruction ?? "自然、清晰的中文女声。";
    body.cfg_scale = 4;
  }
  if (options.instruction) body.instruction = options.instruction;

  const response = await fetch(`http://${TTS_HOST}:${TTS_PORT}/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(600_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Breeze TTS 2 合成失败：HTTP ${response.status}${detail ? ` ${detail.slice(0, 300)}` : ""}`);
  }
  await writeFile(output, Buffer.from(await response.arrayBuffer()));
}

export async function indexTtsStatus(): Promise<{ available: boolean; port: number; python: string; dir: string; engine: string; model: string }> {
  return { available: await healthy(), port: TTS_PORT, python: TTS_PYTHON, dir: TTS_DIR, engine: "breeze-tts-2", model: TTS_MODEL_DIR };
}
