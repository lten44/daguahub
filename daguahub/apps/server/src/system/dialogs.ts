import { execFile } from "node:child_process";
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

/**
 * 本机目录选择（给「本地已有模型」「导出目录」这类路径输入用）。
 *
 * 为什么必须由服务端弹：浏览器里 `showDirectoryPicker()` 只给目录句柄，拿不到绝对路径，
 * 而我们需要把绝对路径存进数据库交给 ComfyUI 用。所以对话框必须在本机进程里弹。
 *
 * 三条平台的实现都在这里，前端只需要 `POST /api/system/pick-folder`。
 */

const PICK_TIMEOUT_MS = 300_000;

export interface PickFolderResponse {
  path: string | null;
  error?: string;
}

/** PowerShell 单引号字符串里，单引号要写成两个。 */
function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function windowsScript(title: string, initialDir?: string): string {
  return [
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
    `$dialog.Description = ${psQuote(title)}`,
    "$dialog.ShowNewFolderButton = $true",
    initialDir ? `$dialog.SelectedPath = ${psQuote(initialDir)}` : "",
    "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
  ]
    .filter(Boolean)
    .join("; ");
}

function run(file: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: PICK_TIMEOUT_MS, windowsHide: false, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error && typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : error ? 1 : 0;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/** 弹本机目录选择框；用户取消返回 path:null。同一时间只允许一个对话框。 */
export async function pickFolder(input: { title?: string; initialDir?: string } = {}): Promise<PickFolderResponse> {
  const title = input.title?.trim() || "选择文件夹";
  const initialDir = input.initialDir?.trim() || undefined;

  if (process.platform === "win32") {
    const script = windowsScript(title, initialDir);
    const result = await run("powershell", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script]);
    if (result.code !== 0) {
      return { path: null, error: `目录选择窗口打开失败：${result.stderr.trim().slice(0, 200)}` };
    }
    const picked = result.stdout.trim();
    return picked ? { path: picked } : { path: null };
  }

  if (process.platform === "darwin") {
    const script = `POSIX path of (choose folder with prompt ${JSON.stringify(title)})`;
    const result = await run("osascript", ["-e", script]);
    if (result.code !== 0) {
      // 用户点取消时 osascript 也返回非 0，不当作错误
      return result.stderr.includes("-128") ? { path: null } : { path: null, error: result.stderr.trim().slice(0, 200) };
    }
    return result.stdout.trim() ? { path: result.stdout.trim() } : { path: null };
  }

  const args = ["--file-selection", "--directory", `--title=${title}`];
  if (initialDir) args.push(`--filename=${initialDir.replace(/\/?$/, "/")}`);
  const result = await run("zenity", args);
  if (result.code !== 0) {
    if (result.code === 127) return { path: null, error: "这台机器没有 zenity，请直接粘贴路径" };
    return { path: null };
  }
  return result.stdout.trim() ? { path: result.stdout.trim() } : { path: null };
}

const pickBody = z.object({
  title: z.string().max(200).optional(),
  initialDir: z.string().max(4000).optional(),
});

export function registerDialogs(app: FastifyInstance): void {
  let busy = false;
  app.post("/api/system/pick-folder", async (request, reply) => {
    const parsed = pickBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "请求参数不合法" });
    if (busy) return reply.code(409).send({ path: null, error: "已有目录选择窗口在打开，请先处理它" });
    if (!process.env.DISPLAY && process.platform === "linux") {
      return reply.send({ path: null, error: "当前没有图形会话，请直接粘贴路径" });
    }
    busy = true;
    try {
      const result = await pickFolder(parsed.data);
      if (result.path) {
        try {
          if (!fs.statSync(result.path).isDirectory()) return reply.send({ path: null, error: "选中的不是文件夹" });
        } catch {
          return reply.send({ path: null, error: "选中的路径无法访问" });
        }
      }
      return reply.send(result);
    } finally {
      busy = false;
    }
  });
}
