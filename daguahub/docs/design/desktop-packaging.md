# 从网页到桌面程序

## 结论

推荐分两阶段：

1. **现在先用单端口 Chrome app 模式**：`open-canvas.ps1` 使用 `--app=http://127.0.0.1:8765`，生产模式由 Fastify 直接服务构建后的前端，Vite `5173` 不再启动；桌面快捷方式打开后没有地址栏和标签栏。
2. **真正发行版再上 Electron**：保留现有 Fastify + React + ComfyUI 架构，只增加一层 Electron 壳，负责启动/退出服务、托盘、窗口和更新。

不建议现在直接上 Tauri：ComfyUI 是 Python 进程、后端是 Node，Tauri 需要额外处理进程管理和路径，收益不如 Electron 直接。

## Electron 壳的建议结构

```text
apps/desktop/
  main.cjs        # 创建窗口、启动/停止 Hub、托盘
  preload.cjs     # 只暴露 dsh 需要的少量 API
  package.json
```

启动顺序：

1. 检查 `8765` 是否已有 Hub；没有则启动 `apps/server/dist/index.js`。
2. 等待 `/api/health` 返回。
3. 加载 `http://127.0.0.1:8765`（生产环境由 Fastify 直接服务 web dist）。
4. 退出时停止 Hub；ComfyUI 按设置决定是否一起关闭。

## 不建议做的事

- 不要把 ComfyUI 和模型权重塞进安装包，包体会到几十 GB。
- 不要为 Electron 重写画布；现有 React 代码直接复用。
- 不要一开始就做自动更新；先保证单机启动、退出、日志、崩溃恢复。

## 什么时候值得做 Electron

- 需要托盘常驻、开机自启、窗口记忆。
- 需要把 Hub、ComfyUI、MCP 的生命周期统一管理。
- 需要发一个 `.exe` / 安装包给不熟悉命令行的用户。
- 需要打包成可签名、可分发的正式版本。

如果只是自己使用，Chrome app 模式 + 现有快捷方式已经足够。

## 端口收敛

生产启动只向用户暴露 `8765`：

- `8765`：Hub API + 构建后的前端页面
- `8188`：ComfyUI 内部服务，由 Hub 调用，不对用户暴露
- `5173`：仅开发热更新时使用，生产启动会主动停止它

`start-daguahub-app.ps1` 就是这套生产启动流程；`open-canvas.ps1` 调用它并打开 `8765` 的 app 窗口。
