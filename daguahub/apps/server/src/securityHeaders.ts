import type { FastifyInstance } from "fastify";

/**
 * 页面级安全策略（只在服务端自己下发 HTML 时生效）。
 *
 * 依据 modern-web-guidance 的 `security` 语料：
 * - 脚本只许同源，杜绝注入后 `<script src="//evil">` 与内联脚本执行；
 * - `object-src 'none'` / `base-uri 'none'` / `form-action 'self'` 关掉插件、base 劫持与表单外发；
 * - `frame-ancestors 'none'` 与 `X-Frame-Options: DENY` 配对，禁止被任何页面套 iframe 做点击劫持；
 * - 图片/音频/连接允许本机任意端口：ComfyUI（8188）、Breeze TTS（7861）、Ollama（11434）
 *   都是用户可改端口的本地服务，写死端口会让自定义配置直接失效。
 *
 * 开发模式下 HTML 由 Vite 直接提供，这里的 CSP 不会插进 HMR 的注入脚本，所以不需要放宽。
 */
const DOCUMENT_CSP_BASE = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: http: https:",
  "media-src 'self' data: blob: http: https:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

/**
 * `connect-src` 默认只放行同源与裸机回环（ComfyUI / Breeze TTS / Ollama 都可能被用户换端口）。
 * 需要连局域网或云端服务时用 `DAGUAHUB_CSP_CONNECT` 追加，例如
 * `DAGUAHUB_CSP_CONNECT="http://192.168.1.5:7861,https://api.example.com"`。
 */
const DEFAULT_CONNECT = ["'self'", "http://127.0.0.1:*", "http://localhost:*", "ws://127.0.0.1:*", "ws://localhost:*"];

function documentCsp(extraConnect: string[]): string {
  const connect = [...DEFAULT_CONNECT, ...extraConnect].join(" ");
  return [...DOCUMENT_CSP_BASE, `connect-src ${connect}`].join("; ");
}


/** 页面用不到这些能力，统一关掉；剪贴板写入仍在同源默认允许范围内。 */
const PERMISSIONS_POLICY = [
  "camera=()",
  "geolocation=()",
  "microphone=()",
  "payment=()",
  "usb=()",
  "serial=()",
  "hid=()",
  "midi=()",
  "display-capture=()",
].join(", ");

export interface SecurityHeadersOptions {
  /** 传 false 时完全不动响应头（排查兼容问题时用 `DAGUAHUB_SECURITY_HEADERS=off`）。 */
  enabled?: boolean;
  /** 追加到 `connect-src` 的来源；默认读 `DAGUAHUB_CSP_CONNECT`（逗号分隔）。 */
  connectSources?: string[];
}

function parseConnectSources(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(",").map(item => item.trim()).filter(item => item.length > 0);
}


function isDocument(contentType: string | undefined): boolean {
  return typeof contentType === "string" && contentType.toLowerCase().includes("text/html");
}

function isApi(url: string): boolean {
  return url.startsWith("/api/");
}

/**
 * 给所有响应补安全头。文档响应额外拿 CSP / COOP / Permissions-Policy；
 * `/api/` 响应拿 CORP 与 `Vary: Sec-Fetch-*`（配合 localAccess 的跨站拒绝，避免中间缓存串味）。
 */
export function registerSecurityHeaders(app: FastifyInstance, options: SecurityHeadersOptions = {}): void {
  if (options.enabled === false) return;
  const csp = documentCsp(options.connectSources ?? parseConnectSources(process.env.DAGUAHUB_CSP_CONNECT));

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");

    if (isApi(request.url)) {
      reply.header("Cross-Origin-Resource-Policy", "same-origin");
      const vary = reply.getHeader("Vary");
      reply.header("Vary", vary === undefined ? "Sec-Fetch-Site, Sec-Fetch-Mode, Sec-Fetch-Dest"
        : `${String(vary)}, Sec-Fetch-Site, Sec-Fetch-Mode, Sec-Fetch-Dest`);
      return payload;
    }

    if (!isDocument(String(reply.getHeader("Content-Type") ?? ""))) return payload;

    reply.header("Content-Security-Policy", csp);
    reply.header("X-Frame-Options", "DENY");
    // 允许 app 自己开的弹窗（外链用 shell 打开）但不把 opener 交给别人，挡住 XS-Leak。
    reply.header("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    reply.header("Permissions-Policy", PERMISSIONS_POLICY);
    return payload;
  });
}
