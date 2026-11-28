import type { VideoBrief } from "@daguahub/core";
import { apiFetch } from "../apiTransport";

export type { VideoBrief };

async function readJson<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
  return payload;
}

export function inspectVideo(url: string): Promise<{ ok: boolean; brief: VideoBrief }> {
  return apiFetch("/api/video/inspect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  }).then(response => readJson<{ ok: boolean; brief: VideoBrief }>(response));
}

export function transcriptVideo(body: { url: string; browser?: string }): Promise<{
  ok: boolean;
  text: string;
  lang: string;
  chars: number;
  loggedIn: boolean;
}> {
  return apiFetch("/api/video/transcript", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(response => readJson<{ ok: boolean; text: string; lang: string; chars: number; loggedIn: boolean }>(response));
}

export function digestVideo(body: {
  url: string;
  transcript?: string;
  focus?: string;
  providerId?: string;
}): Promise<{ ok: boolean; brief: VideoBrief; digest: string; provider: { id: string; name: string; model: string } }> {
  return apiFetch("/api/video/digest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(response =>
    readJson<{ ok: boolean; brief: VideoBrief; digest: string; provider: { id: string; name: string; model: string } }>(response),
  );
}