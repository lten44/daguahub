import { execFile } from "node:child_process";

/**
 * 子进程外壳：ffmpeg / ffprobe / curl 都从这一层走。
 * 之前这几个包装散在 index.ts 里（runCapture 被分镜与参考图两处用、runCurl 被分镜视觉与导演翻译共用），
 * 所以收成一处，避免同一件事两处实现。
 */

/** 跑一个本地命令并抓 stdout/stderr；失败时把 stderr 带进 Error message，便于日志定位。 */
export function runCapture(
  file: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { maxBuffer: 24 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`${file} failed: ${stderr || error.message}`));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

/** curl.exe 包装：显式按 UTF-8 解码原始字节，避免中文在多字节边界被破坏导致 JSON 失效。 */
export function runCurl(
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      "curl.exe",
      args,
      { maxBuffer: 30 * 1024 * 1024, windowsHide: true, encoding: "buffer" },
      (error, stdout, stderr) => {
        const out = Buffer.isBuffer(stdout) ? stdout.toString("utf8") : String(stdout ?? "");
        const err = Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? "");
        resolve({
          code: typeof error?.code === "number" ? error.code : error ? 1 : 0,
          stdout: out,
          stderr: err,
        });
      },
    );
  });
}
