import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ListTodo, Loader2 } from "lucide-react";
import type { TaskQueueItem, TaskQueueSnapshot, TaskQueueAction } from "@daguahub/core";
import { apiFetch } from "./apiTransport";
import { formatTaskDuration, taskActive, taskStatus, taskTime, visibleTasks, type QueueFilter } from "./taskQueueView";
import { ErrorText } from "./ui/ErrorText";
import { useVisibleInterval } from "./ui/useVisibleInterval";
import "./taskQueue.css";

const filters: { id: QueueFilter; label: string }[] = [{ id: "active", label: "进行中" }, { id: "attention", label: "需处理" }, { id: "completed", label: "已完成" }, { id: "stopped", label: "已停止" }];
const actionLabels: Record<TaskQueueAction, string> = { pause: "暂停后续", cancel: "取消本次", resume: "恢复原任务", retry: "重试失败项", restart: "重新开始…", dismiss: "忽略此条" };
function taskPercent(item: TaskQueueItem): number | null {
  if (item.total > 1) return Math.max(0, Math.min(100, Math.round((item.completed / item.total) * 100)));
  if (item.status === "completed") return 100;
  if (item.status === "failed" || item.status === "canceled" || item.status === "blocked") return 0;
  return null;
}
function TaskProgress({ item }: { item: TaskQueueItem }) {
  const pct = taskPercent(item);
  const stopped = item.status === "failed" || item.status === "canceled" || item.status === "blocked";
  // 原生进度条：隐式 role="progressbar" 自带数值播报；不给 value 就是浏览器的
  // 不确定态，不用再加 is-indeterminate 类自己算宽度和动画。
  return (
    <progress
      className={`task-queue-progress${stopped ? " is-stopped" : ""}${item.status === "completed" ? " is-done" : ""}`}
      value={pct ?? undefined}
      max={100}
      aria-label={`${item.kind}进度`}
    />
  );
}
export function TaskQueue({ projectId, disabled, onSelect, mode = "director" }: { projectId: string; disabled?: boolean; onSelect: (item: TaskQueueItem) => void; mode?: "director" | "topbar" }) {
  const isTopbar = mode === "topbar";
  const [open, setOpen] = useState(false), [data, setData] = useState<TaskQueueSnapshot | null>(null), [error, setError] = useState("");
  const [filter, setFilter] = useState<QueueFilter>("active"), [onlyProject, setOnlyProject] = useState(false), [now, setNow] = useState(Date.now);
  const [acting, setActing] = useState(""), [actionError, setActionError] = useState(""), [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<{ item: TaskQueueItem; action: TaskQueueAction } | null>(null);
  const pending = useRef(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), pop = useRef<HTMLElement>(null);
  /** 打开「取消/重新开始」确认子视图前，焦点所在的那个列表按钮；子视图收起后要还给键盘用户。 */
  const confirmOrigin = useRef<HTMLElement | null>(null);
  // 面板是原生 popover：位置仍由这里量（本机 Chromium 130 还没有 anchor positioning），
  // 但 top layer、点外部关闭、Esc 关闭都交给浏览器，不再自己挂 document 监听。
  const place = () => {
    const el = trigger.current, panel = pop.current;
    if (!el || !panel) return;
    if (window.matchMedia("(max-width: 650px)").matches) {
      // 窄屏走 CSS 里的底部抽屉，清掉内联坐标以免盖住媒体查询。
      for (const key of ["top", "right", "bottom", "left"] as const) panel.style.removeProperty(key);
      return;
    }
    const r = el.getBoundingClientRect();
    panel.style.top = `${Math.round(r.bottom + 8)}px`;
    panel.style.right = `${Math.round(Math.max(8, window.innerWidth - r.right))}px`;
    panel.style.left = "auto";
    panel.style.bottom = "auto";
  };
  useEffect(() => {
    let canceled = false; let timer: ReturnType<typeof setTimeout>; let controller: AbortController;
    const poll = async () => {
      controller = new AbortController();
      try {
        // 卸载时靠 controller 中止；后端卡住时靠 8 秒超时兜底，避免轮询永久挂起。
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        const response = await apiFetch("/api/task-queue", { cache: "no-store", signal });
        if (!response.ok) throw new Error("任务状态暂时无法读取");
        const next: TaskQueueSnapshot = await response.json();
        if (!canceled) { setData(next); setError(""); }
      } catch (reason) { if (!canceled) setError(reason instanceof Error ? reason.message : "任务状态暂时无法读取"); }
      finally { if (!canceled) timer = setTimeout(() => { void poll(); }, 2000); }
    };
    void poll();
    return () => { canceled = true; controller?.abort(); clearTimeout(timer); };
  }, []);
  // 每秒只为刷新「已运行多久」这类相对时间；页面在后台就停下，别对着看不见的界面重渲染。
  useVisibleInterval(() => setNow(Date.now()), 1000);
  useEffect(() => {
    const panel = pop.current;
    if (!panel) return;
    const onToggle = (event: Event) => {
      const openNow = (event as ToggleEvent).newState === "open";
      setOpen(openNow);
      // 浏览器负责关闭（点外部 / Esc），关闭后把焦点还给触发按钮。
      if (!openNow) trigger.current?.focus();
    };
    const reposition = () => { if (panel.matches(":popover-open")) place(); };
    panel.addEventListener("toggle", onToggle);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      panel.removeEventListener("toggle", onToggle);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, []);
  // 确认子视图是在列表上方就地插入的：出现时把焦点放到「返回列表」，收起后还给打开它的按钮，
  // 否则被点的那颗按钮还在（列表没卸载），焦点却停在子视图里的按钮上，关掉后就凭空落回 body。
  useEffect(() => {
    if (!open) return;
    if (confirm) {
      const panel = pop.current;
      panel?.querySelector<HTMLElement>(".task-queue-confirm button:not([disabled])")?.focus();
      return;
    }
    const back = confirmOrigin.current;
    confirmOrigin.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, [confirm, open]);
  const current = data?.items.find(taskActive), items = visibleTasks(data?.items ?? [], filter, onlyProject ? projectId : undefined);
  const summary = error ? "状态未确认" : !data ? "读取中" : data.active ? `${data.active} 项进行中 · ${current?.kind ?? "处理中"}${current && current.total > 1 ? ` ${current.completed}/${current.total} 步` : ""}` : "暂无进行中";
  const close = () => { pop.current?.hidePopover(); };
  const toggle = () => {
    const panel = pop.current;
    if (!panel) return;
    if (panel.matches(":popover-open")) { panel.hidePopover(); return; }
    place();
    panel.showPopover();
    // 浮层是 role="dialog"：键盘打开后焦点必须进面板，否则用户得一路 Tab 穿过触发按钮后面的所有顶栏控件。
    panel.querySelector<HTMLElement>(
      "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    )?.focus();
  };
  const act = async (item: TaskQueueItem, action: TaskQueueAction) => {
    if (pending.current) return; pending.current = true; setActing(item.id); setActionError(""); setNotice("");
    try {
      const response = await apiFetch(`/api/task-queue/${encodeURIComponent(item.id)}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result: { error?: string; runId?: string; projectId?: string; purpose?: TaskQueueItem["purpose"] } = await response.json();
      if (!response.ok) throw new Error(result.error || "操作未完成，请查看最新状态。");
      setConfirm(null);
      const snapshot = await apiFetch("/api/task-queue", { cache: "no-store" });
      if (!snapshot.ok) throw new Error("操作已提交，最新状态尚未读取，请等待自动刷新；请勿重复提交。");
      const next: TaskQueueSnapshot = await snapshot.json(); setData(next);
      setNotice(action === "pause" ? "已暂停后续；当前正在生成的一项会继续完成。" : action === "cancel" ? "已提交取消，请以列表实际状态为准。" : action === "restart" ? "已新建制作任务；原任务和成果保留。" : action === "dismiss" ? "已忽略该条记录（任务记录与成果文件均保留，不影响其他任务）。" : "已提交恢复/重试，请核对最新进度。");
      if (result.runId) { const target = next.items.find(item => item.runId === result.runId); if (target) { onSelect(target); close(); } }
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "操作未完成。"); }
    finally { pending.current = false; setActing(""); }
  };
  const clear = async () => {
    if (pending.current) return; pending.current = true; setActing("__clear__"); setActionError(""); setNotice("");
    try {
      const response = await apiFetch("/api/task-queue/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result: { error?: string; cleared?: number } = await response.json();
      if (!response.ok) throw new Error(result.error || "清除未完成，请查看最新状态。");
      const snapshot = await apiFetch("/api/task-queue", { cache: "no-store" });
      if (snapshot.ok) setData(await snapshot.json());
      setNotice(`已清除 ${result.cleared ?? 0} 条已结束记录（项目与成果保留，可继续查看）。`);
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "清除未完成。"); }
    finally { pending.current = false; setActing(""); }
  };
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const popover = <section ref={pop as React.RefObject<HTMLElement>} id={panelId} popover="auto" className={isTopbar ? "task-queue-popover is-topbar" : "task-queue-popover"} role="dialog" aria-label="任务队列列表" onClick={stop} onPointerDown={stop} onWheel={stop}>
      <header><div><strong>任务队列</strong><small>{data ? `进行中 ${data.active} · 未完成 ${data.unfinished} · 已完成 ${data.completed}` : "正在读取真实任务记录"}</small></div><button type="button" onClick={close}>收起</button></header>
      <div className="task-queue-tools"><div role="group" aria-label="任务状态筛选">{filters.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => { setFilter(item.id); setConfirm(null); }}>{item.label} {visibleTasks(data?.items ?? [], item.id, onlyProject ? projectId : undefined).length}</button>)}</div>
        <label><input type="checkbox" checked={onlyProject} disabled={!projectId} onChange={event => setOnlyProject(event.target.checked)} />只看当前项目</label>
        <button type="button" className="task-queue-clear" disabled={!!acting || !!error} onClick={() => void clear()}>{acting === "__clear__" ? "清除中…" : "清除已结束任务"}</button></div>
      {/* 视觉提示就地渲染；播报走常驻 live region（条件插入的 role="alert" 读屏读不到）。 */}
      <ErrorText message={error ? "状态更新失败，以下为上次记录，不能据此确认任务完成。系统会自动重试。" : null} className="task-queue-warning" urgent />
      <ErrorText message={actionError} className="task-queue-warning" urgent />{notice && <p role="status" className="task-queue-warning">{notice}</p>}
      {confirm && <div className="task-queue-confirm"><strong>{confirm.action === "restart" ? "重新开始此任务？" : "取消本次任务？"}</strong><p>{confirm.item.title}</p><p>{confirm.action === "restart" ? "会新建任务并重新生成本次范围，不覆盖旧成果。导演任务使用项目最新已保存设置；单次生成沿用原参数。这会重新占用生成时间。" : "停止本次制作与当前生成任务，保留已完成素材；暂停后续则不会中断当前生成。"}</p><div className="task-queue-actions"><button disabled={!!acting} onClick={() => setConfirm(null)}>返回列表</button><button disabled={!!acting || !!error || disabled} onClick={() => void act(confirm.item, confirm.action)}>确认{confirm.action === "restart" ? "重新开始" : "取消本次"}</button></div></div>}
      <div className="task-queue-list">{items.map(item => <article key={item.id} className={`task-queue-item is-${item.status}`}>
        <div className="task-queue-item-head"><strong>{item.kind}</strong><span>{taskStatus[item.status]}</span></div><p className="task-queue-title">{item.title}</p>
        <p>{item.phase}</p><p className="task-queue-time">{error && taskActive(item) ? "进度与耗时待确认" : taskTime(item, now)}</p>
        <TaskProgress item={item} />
        {item.total > 1 && <small>已完成 {item.completed}/{item.total} 步；含已复用的素材步骤</small>}
        {item.error && <p className="task-queue-warning">{item.error}</p>}
        <details><summary>任务详情{item.steps ? ` · ${item.steps.length} 步` : ""}</summary><p>创建于 {new Date(item.createdAt).toLocaleString("zh-CN")}</p>
          {item.finishedAt && <p>结束于 {new Date(item.finishedAt).toLocaleString("zh-CN")}</p>}
          <p>任务总用时包含等待、暂停与结果检查；历史缺少计时的记录如实标注，不用最后编辑时间代替完成时间。</p>
          {item.steps?.map((step, index) => <p key={index}>{step.title} · {step.reused ? "复用素材" : step.status === "pending" ? "未完成 · 待执行/核对" : taskStatus[step.status]}{step.durationMs !== undefined && !step.reused ? ` · ${formatTaskDuration(step.durationMs)}` : ""}</p>)}
        </details>
        <div className="task-queue-actions">{item.actions?.map(action => <button key={action} type="button" disabled={disabled || !!acting || !!error} onClick={(event) => { if (action === "cancel" || action === "restart") { confirmOrigin.current = event.currentTarget; setConfirm({ item, action }); } else { void act(item, action); } }}>{acting === item.id ? "处理中…" : actionLabels[action]}</button>)}{item.runId && <button type="button" disabled={disabled || !!acting} onClick={() => { onSelect(item); close(); }}>查看与处理</button>}{item.resultUrl && <a href={item.resultUrl} target="_blank" rel="noreferrer">查看结果</a>}</div>
      </article>)}{!items.length && <p className="task-queue-empty">{error ? "暂时无法确认任务列表。" : !data ? "正在读取…" : "此筛选下暂无任务。"}</p>}</div>
      <footer>每 2 秒刷新 · 单次生成显示真实阶段，不估算百分比 · 最近 {data?.historyLimit ?? 40} 项完成记录{data && <span>更新于 {new Date(data.updatedAt).toLocaleTimeString("zh-CN")}</span>}</footer>
    </section>;

  return <div className={isTopbar ? "task-queue task-queue-inline" : "task-queue"} ref={root} onClick={stop} onPointerDown={stop}>
    <button ref={trigger} type="button" className="task-queue-trigger" aria-label={`任务队列，${summary}`} aria-expanded={open} aria-controls={panelId} aria-haspopup="dialog" onClick={toggle}>
      {data?.active && !error ? <Loader2 size={16} className="task-queue-spin" /> : <ListTodo size={16} />}<span><strong>任务队列</strong><small>{summary}</small></span><ChevronDown size={14} />
    </button>
    {popover}
  </div>;
}
