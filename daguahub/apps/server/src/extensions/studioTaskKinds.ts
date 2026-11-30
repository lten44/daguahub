import type { FastifyInstance } from "fastify";
import type { TaskKind } from "./studioTasks.js";
import { hubHostHeader } from "../runtimeIdentity.js";

/** inject 到本机路由时用回环 host，绕过「浏览器写操作必须带会话头」的校验。
 *  host 必须跟随实际监听端口，写死 8765 会让换过端口的实例全部 403。 */
const localHeaders = () => ({ host: hubHostHeader() });

interface InjectResult {
  statusCode: number;
  body: string;
}

async function call(app: FastifyInstance, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown): Promise<InjectResult & { json: any }> {
  const response = await app.inject({ method, url, headers: localHeaders(), payload: payload as never });
  let json: any = null;
  try {
    json = JSON.parse(response.body);
  } catch {
    json = null;
  }
  return { statusCode: response.statusCode, body: response.body, json };
}

function fail(step: string, result: InjectResult & { json: any }): never {
  const message = result.json?.error ?? `HTTP ${result.statusCode}`;
  const detail = result.json?.detail ? `：${String(result.json.detail).slice(0, 300)}` : "";
  throw new Error(`${step}失败（${message}）${detail}`);
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 分角色任务的实际手脚：全部走本机已有路由，不做第二套生成逻辑。
 * 这样界面上手动点出来的结果和调度台跑出来的结果一定一致。
 */
export function buildTaskKinds(app: FastifyInstance): Record<string, TaskKind> {
  return {
    "shot.render": {
      role: "art",
      label: "分镜出图",
      run: async ({ task }) => {
        const shotId = String(task.payload.shotId ?? "").trim();
        if (!shotId) throw new Error("缺少 shotId");
        const submitted = await call(app, "POST", `/api/studio/projects/${task.projectId}/shots/${shotId}/render`, {
          mode: task.payload.mode ?? "t2i",
          modelId: task.payload.modelId ?? undefined,
          width: task.payload.width ?? undefined,
          height: task.payload.height ?? undefined,
        });
        if (submitted.statusCode >= 400) {
          // 生成接口繁忙（ComfyUI 正忙）值得重试，参数错就别重试了
          fail("提交生成", submitted);
        }
        const jobId = String(submitted.json?.job?.id ?? "");

        // 单卡串行：这里必须等到真出图，否则「剪辑」会在空画面上开机。
        const timeoutMs = Math.min(20 * 60_000, Math.max(30_000, Number(task.payload.timeoutMs ?? 12 * 60_000)));
        const deadline = Date.now() + timeoutMs;
        let last = "";
        while (Date.now() < deadline) {
          await sleep(2000);
          const polled = await call(app, "GET", `/api/studio/projects/${task.projectId}/shots/${shotId}/render`);
          if (polled.statusCode >= 400) fail("查询出图进度", polled);
          last = String(polled.json?.status ?? "");
          if (last === "succeeded") {
            const outputs = Array.isArray(polled.json?.outputs) ? polled.json.outputs : [];
            const names = outputs.map((item: any) => String(item?.filename ?? "")).filter(Boolean);
            return { summary: names.length ? `出图 ${names.join("、")}` : "出图完成", data: { shotId, jobId, outputs } };
          }
          if (last === "failed") {
            throw new Error(`镜头 ${shotId} 出图失败：${String(polled.json?.error ?? "未返回原因").slice(0, 300)}`);
          }
        }
        throw new Error(`镜头 ${shotId} 出图超时（${Math.round(timeoutMs / 1000)}s，最后状态 ${last || "未知"}）`);
      },
    },

    "voice.generate": {
      role: "voice",
      label: "台词配音",
      run: async ({ task }) => {
        const characterId = String(task.payload.characterId ?? "").trim();
        const text = String(task.payload.text ?? "").trim();
        if (!characterId) throw new Error("缺少 characterId");
        if (!text) throw new Error("缺少要合成的台词");
        const result = await call(app, "POST", "/api/voices/generate", {
          characterId,
          text,
          name: task.payload.name ?? undefined,
          refVoiceId: task.payload.refVoiceId ?? undefined,
          designText: task.payload.designText ?? undefined,
        });
        if (result.statusCode >= 400) fail("配音", result);
        const voice = result.json?.voice ?? result.json;
        return {
          summary: `已生成音色「${String(voice?.name ?? "未命名")}」`,
          data: { voiceId: voice?.id ?? "", name: voice?.name ?? "", bytes: voice?.bytes ?? 0, applied: result.json?.applied ?? null },
        };
      },
    },

    // 按角色批量配音：一集里每个有台词的角色只生成一条音色（写进音色库），
    // 再把这条音色的 id 回填到该角色名下所有镜头的 voice_id。
    // 逐句合成会产生几十条几乎一样的音色，反而让「角色音色」列表没法用。
    "voice.batch": {
      role: "voice",
      label: "批量配音",
      run: async ({ task }) => {
        const episodeId = String(task.payload.episodeId ?? task.episodeId ?? "");
        const query = episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : "";
        const listed = await call(app, "GET", `/api/studio/projects/${task.projectId}/shots${query}`);
        if (listed.statusCode >= 400) fail("读取分镜", listed);
        const shots: any[] = Array.isArray(listed.json?.shots) ? listed.json.shots : [];

        const onlyMissing = task.payload.onlyMissing !== false;
        const pending = shots.filter(shot => {
          if (!String(shot.dialogue ?? "").trim()) return false;
          if (!String(shot.characterId ?? "").trim()) return false;
          return !onlyMissing || !String(shot.voiceId ?? "").trim();
        });
        if (!pending.length) {
          return {
            summary: onlyMissing ? "没有待配音的镜头（台词为空或已绑定音色）" : "本集没有带台词的镜头",
            data: { groups: [] },
          };
        }

        const characters = await call(app, "GET", "/api/characters");
        if (characters.statusCode >= 400) fail("读取角色", characters);
        const byId = new Map<string, { name: string; note: string }>(
          (Array.isArray(characters.json?.characters) ? characters.json.characters : []).map((item: any) => [
            String(item.id),
            { name: String(item.name ?? ""), note: String(item.note ?? "") },
          ]),
        );

        const groups = new Map<string, { lines: string[]; shotIds: string[] }>();
        for (const shot of pending) {
          const characterId = String(shot.characterId);
          const bucket = groups.get(characterId) ?? { lines: [], shotIds: [] };
          // 音色样本不需要整集台词：一句最多带 120 字，合起来不超过 800 字。
          bucket.lines.push(String(shot.dialogue).trim().slice(0, 120));
          bucket.shotIds.push(String(shot.id));
          groups.set(characterId, bucket);
        }

        const done: { characterId: string; name: string; voiceId: string; shots: number }[] = [];
        const warnings: string[] = [];
        for (const [characterId, bucket] of groups) {
          const who = byId.get(characterId) ?? { name: "未命名角色", note: "" };
          const generated = await call(app, "POST", "/api/voices/generate", {
            characterId,
            text: bucket.lines.join("\n").slice(0, 800),
            name: `${who.name} · 批量配音`,
            designText: who.note || undefined,
          });
          if (generated.statusCode >= 400) {
            warnings.push(`${who.name}：${String(generated.json?.error ?? `HTTP ${generated.statusCode}`).slice(0, 200)}`);
            continue;
          }
          const voiceId = String(generated.json?.voice?.id ?? "");
          if (!voiceId) {
            warnings.push(`${who.name}：生成成功但没有返回音色 id`);
            continue;
          }
          // 用单镜 PATCH 回填，不做整集 PUT：PUT 会重建行，把已出图的 render_* 和镜头 id 全换掉。
          for (const shotId of bucket.shotIds) {
            const patched = await call(app, "PATCH", `/api/studio/projects/${task.projectId}/shots/${shotId}`, { voiceId });
            if (patched.statusCode >= 400) warnings.push(`${who.name}：镜头 ${shotId} 回填失败`);
          }
          done.push({ characterId, name: who.name, voiceId, shots: bucket.shotIds.length });
        }

        if (!done.length) throw new Error(`批量配音全部失败：${warnings.join("；") || "未知原因"}`);
        const totalShots = done.reduce((sum, item) => sum + item.shots, 0);
        return {
          summary: `${done.length} 个角色 · ${totalShots} 镜台词${warnings.length ? ` · ${warnings.length} 处未完成` : ""}`,
          data: { groups: done, warnings },
        };
      },
    },

    "cut.render": {
      role: "editor",
      label: "成片合成",
      run: async ({ task }) => {
        const episodeId = String(task.payload.episodeId ?? task.episodeId ?? "");
        const query = episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : "";
        const result = await call(app, "POST", `/api/studio/projects/${task.projectId}/cut${query}`, {
          width: task.payload.width ?? undefined,
          height: task.payload.height ?? undefined,
          fps: task.payload.fps ?? undefined,
          withAudio: task.payload.withAudio !== false,
        });
        if (result.statusCode >= 400) fail("合成成片", result);
        const seconds = Number(result.json?.seconds ?? 0);
        return {
          summary: `成片 ${Number(result.json?.clips ?? 0)} 镜 · ${seconds}s · ${Math.round(Number(result.json?.bytes ?? 0) / 1024)}KB`,
          data: {
            file: result.json?.file ?? "",
            url: result.json?.url ?? "",
            clips: result.json?.clips ?? 0,
            seconds,
            voiced: result.json?.voiced ?? 0,
            mixedTracks: result.json?.mixedTracks ?? 0,
            warnings: result.json?.warnings ?? [],
          },
        };
      },
    },

    "skill.run": {
      role: "writer",
      label: "文本技能",
      run: async ({ task }) => {
        const skillId = String(task.payload.skillId ?? "").trim();
        if (!skillId) throw new Error("缺少 skillId");
        const input = String(task.payload.input ?? "");
        const result = await call(app, "POST", `/api/skills/${encodeURIComponent(skillId)}/run`, {
          input,
          providerId: task.payload.providerId ?? undefined,
          temperature: task.payload.temperature ?? undefined,
        });
        if (result.statusCode >= 400) fail("跑技能", result);
        const text = String(result.json?.output ?? result.json?.text ?? "");
        return {
          summary: `${skillId} · ${text.length} 字`,
          data: { skillId, output: text, provider: result.json?.provider ?? "", model: result.json?.model ?? "" },
        };
      },
    },
  };
}
