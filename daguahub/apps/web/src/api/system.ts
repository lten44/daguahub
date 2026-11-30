import type { DoctorReport, EngineStatus } from "@daguahub/core";
import { apiFetch } from "../apiTransport";
import { describeHttpError } from "./http-error";

export type { DoctorCheck, DoctorReport, DoctorStatus, EngineStatus } from "@daguahub/core";

async function json<T>(url: string): Promise<T> {
  const res = await apiFetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as T;
}

/** 环境体检：便携根 / ffmpeg / 字体 / ComfyUI / 磁盘各一条，缺什么都带一句修法。 */
export function fetchDoctorReport(): Promise<DoctorReport> {
  return json<DoctorReport>("/api/system/doctor");
}

/** FreeVideo 引擎状态：它不是独立服务，是带插件的 ComfyUI，这里只看装没装。 */
export function fetchEngineStatus(): Promise<EngineStatus> {
  return json<EngineStatus>("/api/engine/status");
}

export interface PickFolderResult {
  path: string | null;
  error?: string;
}

/** 让本机弹一个系统目录选择框；用户取消返回 path: null。 */
export async function pickFolder(input: { title?: string; initialDir?: string } = {}): Promise<PickFolderResult> {
  const res = await apiFetch("/api/system/pick-folder", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as PickFolderResult;
}
