let session: Promise<string> | undefined;

async function getSession(): Promise<string> {
  if (!session) {
    session = fetch("/api/session", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("无法建立工作台会话，请检查本机服务。");
      const data: unknown = await response.json();
      if (typeof data !== "object" || data === null || !("token" in data) || typeof data.token !== "string") {
        throw new Error("工作台会话响应无效。");
      }
      return data.token;
    });
    void session.catch(() => { session = undefined; });
  }
  return session;
}

export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return fetch(url, init);
  const send = async () => {
    const headers = new Headers(init?.headers);
    headers.set("X-Daguahub-Session", await getSession());
    return fetch(url, { ...init, headers });
  };
  const response = await send();
  if (response.status !== 403) return response;
  const error: unknown = await response.clone().json().catch(() => null);
  if (typeof error === "object" && error !== null && "code" in error && error.code === "SESSION_REQUIRED") {
    // The access hook rejected this before the operation ran; a single retry is safe.
    session = undefined;
    return send();
  }
  return response;
}
