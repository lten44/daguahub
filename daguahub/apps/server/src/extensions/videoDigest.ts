import type { VideoBrief } from "@daguahub/core";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pickTextProvider } from "./skillRunner.js";

const execFileAsync = promisify(execFile);
const YTDLP = process.env.YTDLP_PATH ?? "yt-dlp";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export type { VideoBrief };

/** 从各种 B 站链接里抠出 BV 号（支持带参数、短链、av 号）。 */
export function parseBvid(input: string): string {
  const text = input.trim();
  const bv = text.match(/BV[0-9A-Za-z]{10}/);
  if (bv) return bv[0];
  const av = text.match(/av(\d+)/i);
  if (av) return `av${av[1]}`;
  return "";
}

async function fetchJson(url: string, timeoutMs = 12000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { "user-agent": UA, referer: "https://www.bilibili.com/" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`upstream ${response.status}`);
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchVideoBrief(input: string): Promise<VideoBrief> {
  const id = parseBvid(input);
  if (!id) throw new Error("没识别出 BV 号，请贴完整视频链接");
  const query = id.startsWith("av") ? `aid=${id.slice(2)}` : `bvid=${id}`;
  const payload = (await fetchJson(`https://api.bilibili.com/x/web-interface/view?${query}`)) as {
    code?: number;
    message?: string;
    data?: {
      bvid?: string;
      title?: string;
      desc?: string;
      duration?: number;
      pic?: string;
      owner?: { name?: string };
      pages?: { part?: string; duration?: number }[];
    };
  };
  if (payload.code !== 0 || !payload.data) throw new Error(payload.message || "读取视频信息失败");
  const data = payload.data;
  return {
    bvid: data.bvid ?? id,
    title: data.title ?? "",
    desc: data.desc ?? "",
    duration: data.duration ?? 0,
    owner: data.owner?.name ?? "",
    cover: data.pic ?? "",
    parts: (data.pages ?? []).map(page => ({ title: page.part ?? "", duration: page.duration ?? 0 })),
  };
}

/** 去掉 SRT/VTT 的序号、时间轴和样式标签，只留台词正文。 */
export function stripSubtitle(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/^WEBVTT.*$/gm, "")
    .replace(/^\d+$/gm, "")
    .replace(/^\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->.*$/gm, "")
    .replace(/<[^>]+>/g, "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{2,}/g, "\n");
}

export interface TranscriptResult {
  text: string;
  lang: string;
  chars: number;
  loggedIn: boolean;
}

const BROWSER_DATA_DIRS: Record<string, string> = {
  chrome: path.join(process.env.LOCALAPPDATA ?? "", "Google/Chrome/User Data"),
  edge: path.join(process.env.LOCALAPPDATA ?? "", "Microsoft/Edge/User Data"),
};

function flagsForCookies(browser: string): string[] {
  return browser.trim() ? ["--cookies-from-browser", browser.trim()] : [];
}

/**
 * 浏览器运行时会独占 Cookies 数据库，yt-dlp 直接读会报 “Could not copy”。
 * 这里用 esentutl 的 VSS 快照把库拷出来，拼一个最小 profile 再交给 yt-dlp 读。
 */
async function prepareCookieProfile(browser: string): Promise<string> {
  const dataDir = BROWSER_DATA_DIRS[browser.toLowerCase()];
  if (!dataDir || !dataDir.startsWith(process.env.LOCALAPPDATA ?? "\u0000")) return "";
  const cookiesSrc = path.join(dataDir, "Default/Network/Cookies");
  const localState = path.join(dataDir, "Local State");
  const target = mkdtempSync(path.join(os.tmpdir(), `dagua-cookies-${browser}-`));
  const profile = path.join(target, "Default", "Network");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(profile, { recursive: true });
  try {
    await execFileAsync("esentutl", ["/y", cookiesSrc, "/vss", "/d", path.join(profile, "Cookies")], {
      timeout: 60000,
      windowsHide: true,
    });
  } catch {
    return "";
  }
  try {
    const { copyFileSync } = await import("node:fs");
    copyFileSync(localState, path.join(target, "Local State"));
  } catch {
    /* Local State 缺失时 yt-dlp 会退回不可解密的 cookie，无妨 */
  }
  return target;
}

/**
 * 用本机 yt-dlp 抓 B 站字幕。
 * 登录态（浏览器 cookie）下 B 站才会下发 AI 字幕；未登录通常只有弹幕文件，视为无字幕。
 */
export async function fetchTranscriptWithYtDlp(input: string, browser = ""): Promise<TranscriptResult> {
  const id = parseBvid(input);
  if (!id) throw new Error("没识别出 BV 号，请贴完整视频链接");
  const url = `https://www.bilibili.com/video/${id}/`;
  const dir = mkdtempSync(path.join(os.tmpdir(), "dagua-subs-"));
  const baseArgs = [
    "--no-warnings",
    "--no-playlist",
    "--skip-download",
    "--write-subs",
    "--write-auto-subs",
    "--sub-langs",
    "ai-zh,zh-Hans,zh-CN,zh",
    "--sub-format",
    "srt/vtt/best",
    "--convert-subs",
    "srt",
    "-o",
    path.join(dir, "%(id)s.%(ext)s"),
  ];
  const run = (cookieArgs: string[]) =>
    execFileAsync(YTDLP, [...baseArgs, ...cookieArgs, url], {
      timeout: 180000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });

  try {
    let cookieProfile = "";
    try {
      await run(flagsForCookies(browser));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const locked = /could not copy|could not find .*cookies database|cookie database/i.test(detail);
      if (browser.trim() && locked) {
        cookieProfile = await prepareCookieProfile(browser);
        if (cookieProfile) {
          try {
            await run(["--cookies-from-browser", `${browser.trim()}:${cookieProfile}`]);
          } finally {
            void rm(cookieProfile, { recursive: true, force: true }).catch(() => undefined);
          }
        }
      } else if (!/no subtitles|requested languages/i.test(detail)) {
        throw new Error(`抓字幕失败：${detail.slice(0, 300)}`);
      }
    }
    const files = readdirSync(dir).filter(name => /\.(srt|vtt)$/i.test(name));
    if (files.length === 0) {
      throw new Error(
        "没有拿到字幕：B 站未登录时只提供弹幕。请在浏览器里登录 B 站后重试（Chrome 开着也能读，我会先做 cookie 快照），或把口播稿粘贴到下方输入框。",
      );
    }
    const preferred = files.find(name => /ai-zh|zh-Hans|zh-CN/i.test(name)) ?? files[0];
    const text = stripSubtitle(readFileSync(path.join(dir, preferred), "utf8"));
    return {
      text: text.slice(0, 120000),
      lang: preferred.replace(/^.*\.([^.]+)\.(srt|vtt)$/i, "$1"),
      chars: text.length,
      loggedIn: preferred.toLowerCase().includes("ai-zh") || !preferred.toLowerCase().includes("danmaku"),
    };
  } finally {
    void rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function buildDigestPrompt(brief: VideoBrief, transcript: string, focus: string): { system: string; user: string } {
  const minutes = Math.round((brief.duration / 60) * 10) / 10;
  const parts = brief.parts.map((part, index) => `${index + 1}. ${part.title}（${Math.round(part.duration / 60)} 分钟）`).join("\n");
  const system = [
    "你是影视创作流程拆解师。给你一个 B 站教程视频的标题、简介、分P和字幕/口播稿，",
    "你要输出一份可直接照做的中文拆解报告，供短剧创作流水线复用。",
    "要求：只依据材料，不编造视频里没出现的功能和数字；信息不足的地方写“材料未提及”。",
    "固定结构：",
    "## 一句话结论",
    "## 视频在解决什么问题",
    "## 全流程步骤（按时间顺序编号，每步写：做什么 → 在哪个界面 → 产出什么）",
    "## 界面与交互细节（按钮、面板、状态提示、快捷键）",
    "## 可复用的方法与话术",
    "## 我们工作台要对齐的清单（用 - [ ] 列成待办）",
  ].join("\n");
  const user = [
    `视频：${brief.title}`,
    `UP 主：${brief.owner}`,
    `时长：${minutes} 分钟`,
    brief.parts.length > 1 ? `分P：\n${parts}` : "",
    `简介：\n${brief.desc || "（无）"}`,
    focus ? `本次重点关注：${focus}` : "",
    transcript ? `字幕/口播稿：\n${transcript.slice(0, 24000)}` : "字幕：材料未提供（只有标题与简介，请据此给出保守拆解并标注缺口）",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

export function registerVideoDigest(app: FastifyInstance, db: DatabaseSync) {
  app.post("/api/video/inspect", async (request, reply) => {
    const body = (request.body ?? {}) as { url?: string };
    try {
      const brief = await fetchVideoBrief(String(body.url ?? ""));
      return reply.send({ ok: true, brief });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/video/transcript", async (request, reply) => {
    const body = (request.body ?? {}) as { url?: string; browser?: string };
    try {
      const result = await fetchTranscriptWithYtDlp(String(body.url ?? ""), String(body.browser ?? ""));
      return reply.send({ ok: true, ...result });
    } catch (error) {
      return reply.code(502).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/video/digest", async (request, reply) => {
    const body = (request.body ?? {}) as { url?: string; transcript?: string; focus?: string; providerId?: string };
    let brief: VideoBrief;
    try {
      brief = await fetchVideoBrief(String(body.url ?? ""));
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
    let provider;
    try {
      provider = pickTextProvider(db, body.providerId);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
    const { system, user } = buildDigestPrompt(brief, String(body.transcript ?? ""), String(body.focus ?? ""));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 180000);
    try {
      const response = await fetch(`${provider.base_url.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(provider.api_key ? { authorization: `Bearer ${provider.api_key}` } : {}),
        },
        body: JSON.stringify({
          model: provider.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature: 0.4,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        return reply.code(502).send({ error: `模型返回 ${response.status}`, detail: detail.slice(0, 400) });
      }
      const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      const content = payload.choices?.[0]?.message?.content ?? "";
      if (!content.trim()) return reply.code(502).send({ error: "模型没有返回内容" });
      return reply.send({ ok: true, brief, digest: content, provider: { id: provider.id, name: provider.name, model: provider.model } });
    } catch (error) {
      return reply.code(504).send({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      clearTimeout(timer);
    }
  });
}