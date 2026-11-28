/** 统一把 HTTP 失败翻成人话：界面只该看到「哪里没准备好」，不该看到原始 JSON。 */
export function describeHttpError(status: number, text: string): string {
  // 原始响应只截一小段留在消息尾部，便于排查，但不再占据整段提示。
  const detail = (text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const tail = detail && !detail.startsWith("<") ? `（${detail}）` : "";
  if (status === 404) return `这台工作台上还没有这部分数据${tail}。先做上一步，或者稍后再刷新。`;
  if (status === 401 || status === 403) return `没有权限访问这部分数据${tail}。到设置里检查账号或密钥。`;
  if (status === 409) return `当前状态不允许这个操作${tail}。刷新后重试。`;
  if (status === 422 || status === 400) return `请求参数不对${tail}。检查填写的内容。`;
  if (status === 429) return `请求太频繁${tail}。稍等一会儿再试。`;
  if (status >= 500) return `工作台后台出错了（${status}）${tail}。可以看日志确认，或重启后再试。`;
  return `请求失败（${status}）${tail}。`;
}
