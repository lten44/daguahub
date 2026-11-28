import type { FastifyInstance } from "fastify";
import type { EngineStatus } from "@daguahub/core";
import { probeEngine } from "./detect.js";

/**
 * 引擎状态路由（1 条）：`GET /api/engine/status`。
 *
 * 刻意**不做**「启动/停止引擎」的接口：引擎就是带 FreeVideo 插件的 ComfyUI，
 * 起停已经由 `/api/comfy/control`（start/stop/autostart）负责。这里另开一套只会出现
 * 两个进程管理器抢同一个端口。这一层只回答「装了吗、装哪了、能不能用」。
 */
export function registerEngine(app: FastifyInstance, options: { engineRoot: string; comfyUrl: string }): void {
  app.get("/api/engine/status", async () => {
    const probe = probeEngine(options.engineRoot);
    const status: EngineStatus = {
      installed: probe.installed,
      ready: probe.ready,
      engineRoot: options.engineRoot,
      comfyUrl: probe.files.comfyDir ? options.comfyUrl : "",
      comfyDir: probe.files.comfyDir,
      pluginDir: probe.files.pluginDir,
      modelsDir: probe.files.modelsDir,
      message: probe.message,
      checkedAt: Date.now(),
    };
    return status;
  });
}
