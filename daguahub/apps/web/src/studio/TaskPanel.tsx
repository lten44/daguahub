import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Cpu, Loader2, RefreshCw, RotateCcw, Send, Trash2, XCircle } from "lucide-react";
import { useVisibleInterval } from "../ui/useVisibleInterval";
import {
  createStudioTasks,
  deleteStudioTask,
  fetchStudioShots,
  fetchStudioTasks,
  fetchVram,
  releaseVram,
  retryStudioTask,
  saveVramPrefs,
  patchStudioTask,
  type StudioTask,
  type TaskBoard,
  type TaskDraft,
  type TaskStatus,
  type VramStatus,
} from "../api";

const ROLE_ORDER: { id: string; label: string; hint: string }[] = [
  { id: "writer", label: "编剧", hint: "大纲 · 剧本" },
  { id: "director", label: "导演", hint: "分镜 · 节奏" },
  { id: "art", label: "美术", hint: "出图 · 场景" },
  { id: "voice", label: "配音", hint: "音色 · 台词" },
  { id: "editor", label: "剪辑", hint: "成片 · 混音" },
];

const STATUS_META: Record<TaskStatus, { label: string; icon: typeof Clock; className: string }> = {
  queued: { label: "排队", icon: Clock, className: "is-queued" },
  running: { label: "执行中", icon: Loader2, className: "is-running" },
  succeeded: { label: "完成", icon: CheckCircle2, className: "is-succeeded" },
  failed: { label: "失败", icon: XCircle, className: "is-failed" },
  canceled: { label: "取消", icon: AlertTriangle, className: "is-canceled" },
};

function age(ms: number): string {
  if (!ms) return "";
  const delta = Math.max(0, Date.now() - ms);
  if (delta < 60_000) return `${Math.round(delta / 1000)}s`;
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m`;
  return `${Math.round(delta / 3_600_000)}h`;
}

export function TaskPanel({
  projectId,
  episodeId,
  onOpenCut,
}: {
  projectId: string;
  episodeId?: string;
  onOpenCut?: () => void;
}) {
  const [board, setBoard] = useState<TaskBoard | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [vram, setVram] = useState<VramStatus | null>(null);
  const [vramBusy, setVramBusy] = useState(false);
  const timer = useRef<number | null>(null);

  const loadVram = useCallback(async () => {
    try {
      setVram(await fetchVram());
    } catch {
      setVram(null);
    }
  }, []);

  useEffect(() => {
    void loadVram();
  }, [loadVram]);
  // 显存状态 30 秒刷一次就够；页面在后台时停下，回来立刻补一次。
  useVisibleInterval(() => void loadVram(), 30_000);

  const doReleaseVram = useCallback(async () => {
    setVramBusy(true);
    try {
      const result = await releaseVram();
      setVram(result.status);
      setNotice(result.freedMb > 0 ? `已释放 ${result.freedMb} MB 显存（现占 ${result.status.vramUsedMb} MB）` : "ComfyUI 已确认释放，显存本来就很空");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVramBusy(false);
    }
  }, []);

  const toggleVram = useCallback(async (next: boolean) => {
    setVramBusy(true);
    try {
      setVram(await saveVramPrefs({ enabled: next }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVramBusy(false);
    }
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (!projectId) {
        setBoard(null);
        return;
      }
      if (!silent) setBusy(true);
      try {
        const next = await fetchStudioTasks(projectId);
        setBoard(next);
        if (!silent) setError("");
      } catch (err) {
        if (!silent) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!silent) setBusy(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    setNotice("");
    setBoard(null);
    void load();
  }, [projectId, load]);

  const active = useMemo(
    () => (board?.tasks ?? []).filter(task => task.status === "queued" || task.status === "running").length,
    [board],
  );

  // 有活就每 2 秒刷一次，全停了就停轮询，别在空闲机上打转。
  // 页面被切到后台（另一个标签页 / 最小化）时也不刷：省电省 CPU，回来立刻补一次。
  useEffect(() => {
    if (timer.current) window.clearInterval(timer.current);
    if (!active) return;
    const start = () => {
      if (timer.current) window.clearInterval(timer.current);
      timer.current = window.setInterval(() => void load(true), 2000);
    };
    const stop = () => {
      if (timer.current) window.clearInterval(timer.current);
      timer.current = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load(true);
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [active, load]);

  const totals = useMemo(() => {
    const counts = board?.counts ?? {};
    const sum = (key: string) => Object.values(counts).reduce((acc, bucket) => acc + Number(bucket?.[key] ?? 0), 0);
    return {
      queued: sum("queued"),
      running: sum("running"),
      succeeded: sum("succeeded"),
      failed: sum("failed"),
      canceled: sum("canceled"),
    };
  }, [board]);

  const tasks = useMemo(() => {
    const list = board?.tasks ?? [];
    return onlyActive ? list.filter(task => task.status === "queued" || task.status === "running") : list;
  }, [board, onlyActive]);

  const enqueueAll = useCallback(async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { shots } = await fetchStudioShots(projectId, episodeId || undefined);
      const pending = shots.filter(shot => shot.renderStatus !== "succeeded" && (shot.description || shot.videoPrompt));
      // 配音只补「有台词、有角色、还没绑定音色」的镜头；已经绑过的不重复生成，免得音色库越堆越多。
      const voicing = shots.filter(shot => shot.dialogue.trim() && shot.characterId && !shot.voiceId.trim());
      if (!pending.length && !voicing.length) {
        setNotice("这一集没有待出图的镜头，也没有待配音的台词，直接在成片台合成即可");
        return;
      }
      const drafts: TaskDraft[] = pending.map(shot => ({
        kind: "shot.render",
        episodeId: episodeId ?? "",
        title: `镜${shot.index + 1} 出图`,
        payload: { shotId: shot.id, mode: shot.videoPrompt ? "t2v" : "t2i" },
      }));
      if (voicing.length) {
        const roles = new Set(voicing.map(shot => shot.characterId)).size;
        drafts.push({
          kind: "voice.batch",
          episodeId: episodeId ?? "",
          title: `按角色批量配音（${roles} 个角色）`,
          payload: { episodeId: episodeId ?? "", onlyMissing: true },
        });
      }
      // 剪辑排在最后，依赖前面每一个镜头和配音：这就是「交接」——画面与声音都齐了，剪辑才开机。
      drafts.push({
        kind: "cut.render",
        episodeId: episodeId ?? "",
        title: "成片合成（含配音与音轨）",
        payload: { episodeId: episodeId ?? "", withAudio: true },
        dependsOn: drafts.map((_, index) => index),
      });
      const created = await createStudioTasks(projectId, drafts);
      setNotice(`已排入 ${created.tasks.length} 个任务：${pending.length} 镜出图${voicing.length ? ` + ${voicing.length} 镜配音` : ""} → 剪辑合成`);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [episodeId, load, projectId]);

  const act = useCallback(
    async (label: string, fn: () => Promise<unknown>) => {
      setError("");
      setNotice("");
      try {
        await fn();
        setNotice(label);
        await load(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [load],
  );

  if (!projectId) return null;

  return (
    <section className="dg-card dg-tasks">
      <header className="dg-tasks-head">
        <div className="dg-tasks-title">
          <strong>调度台 · 分角色</strong>
          <span>
            编剧 → 导演 → 美术 → 配音 → 剪辑，任务落 SQLite，重启不丢；下游等上游跑完才开工。
          </span>
        </div>
        <div className="dg-tasks-stats">
          <span className="dg-tasks-stat is-queued">排队 {totals.queued}</span>
          <span className="dg-tasks-stat is-running">执行 {totals.running}</span>
          <span className="dg-tasks-stat is-succeeded">完成 {totals.succeeded}</span>
          <span className="dg-tasks-stat is-failed">失败 {totals.failed}</span>
        </div>
        <div className="dg-tasks-actions">
          <label className="dg-check">
            <input type="checkbox" checked={onlyActive} onChange={event => setOnlyActive(event.target.checked)} />
            只看在跑
          </label>
          <button type="button" onClick={() => void load()} disabled={busy}>
            <RefreshCw size={14} /> 刷新
          </button>
          <button type="button" className="dg-btn-primary" onClick={() => void enqueueAll()} disabled={busy}>
            <Send size={14} /> 排进调度台
          </button>
        </div>
      </header>

      <div className="dg-vram">
        <span className="dg-vram-title">
          <Cpu size={14} /> 显存
        </span>
        {vram && !vram.reachable ? (
          <span className="dg-vram-num">ComfyUI 离线</span>
        ) : (
          <>
            <span className="dg-vram-bar" title={vram?.message ?? ""}>
              <i
                style={{
                  width: `${vram && vram.vramTotalMb ? Math.min(100, Math.round((vram.vramUsedMb / vram.vramTotalMb) * 100)) : 0}%`,
                }}
                className={vram && vram.vramTotalMb && vram.vramUsedMb / vram.vramTotalMb > 0.85 ? "is-hot" : undefined}
              />
            </span>
            <span className="dg-vram-num">
              {vram ? `${vram.vramUsedMb} / ${vram.vramTotalMb || "?"} MB` : "读取中…"}
            </span>
          </>
        )}
        <span className="dg-vram-note">{vram?.message ?? ""}</span>
        <label className="dg-check">
          <input
            type="checkbox"
            checked={!!vram?.enabled}
            disabled={!vram || vramBusy}
            onChange={event => void toggleVram(event.target.checked)}
          />
          空闲自动释放
        </label>
        <button type="button" onClick={() => void doReleaseVram()} disabled={vramBusy || !vram?.reachable}>
          {vramBusy ? <Loader2 size={14} className="is-spin" /> : <Cpu size={14} />} 释放显存
        </button>
      </div>

      <div className="dg-tasks-roles">
        {ROLE_ORDER.map(role => {
          const bucket = board?.counts?.[role.id] ?? {};
          const running = Number(bucket.running ?? 0);
          const queued = Number(bucket.queued ?? 0);
          const done = Number(bucket.succeeded ?? 0);
          return (
            <div key={role.id} className={`dg-task-role${running ? " is-running" : queued ? " is-queued" : ""}`}>
              <strong>{role.label}</strong>
              <small>{role.hint}</small>
              <span>
                {running ? `执行 ${running}` : queued ? `排队 ${queued}` : done ? `完成 ${done}` : "空闲"}
              </span>
            </div>
          );
        })}
      </div>

      {notice && <p className="dg-hint is-ok">{notice}</p>}
      {error && <p className="dg-error">{error}</p>}

      {tasks.length === 0 ? (
        <p className="dg-hint">
          {board ? "调度台是空的。点「排进调度台」会把这一集待生成的镜头排成一批，最后自动接一个剪辑任务。" : "读取任务中…"}
        </p>
      ) : (
        <ul className="dg-task-list">
          {tasks.map(task => {
            const meta = STATUS_META[task.status] ?? STATUS_META.queued;
            const Icon = meta.icon;
            return (
              <li key={task.id} className={`dg-task ${meta.className}`}>
                <span className={`dg-task-status ${meta.className}`}>
                  <Icon size={14} className={task.status === "running" ? "is-spin" : undefined} /> {meta.label}
                </span>
                <span className="dg-task-role-chip">{board?.roles?.[task.role] ?? task.role}</span>
                <span className="dg-task-title" title={task.title}>{task.title}</span>
                <span className="dg-task-note">
                  {task.status === "succeeded" && task.summary ? task.summary : ""}
                  {task.error ? task.error : ""}
                  {task.attempts > 1 ? `（第 ${task.attempts} 次尝试）` : ""}
                </span>
                <span className="dg-task-age">{task.status === "running" ? age(task.startedAt) : age(task.finishedAt || task.createdAt)}</span>
                <span className="dg-task-ops">
                  {task.status === "failed" || task.status === "canceled" ? (
                    <button type="button" className="dg-icon-btn" title="重试" onClick={() => void act("已重新排队", () => retryStudioTask(task.id))}>
                      <RotateCcw size={14} />
                    </button>
                  ) : null}
                  {task.status === "queued" || task.status === "running" ? (
                    <button
                      type="button"
                      className="dg-icon-btn"
                      title="取消"
                      onClick={() => void act("已取消", () => patchStudioTask(task.id, { status: "canceled" }))}
                    >
                      <XCircle size={14} />
                    </button>
                  ) : null}
                  {task.status !== "running" ? (
                    <button type="button" className="dg-icon-btn" title="删除" onClick={() => void act("已删除", () => deleteStudioTask(task.id))}>
                      <Trash2 size={14} />
                    </button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <p className="dg-hint">
        成片在「成片台」里播放与下载，剪辑任务成功后会出现在那里的素材清单下方。
        {onOpenCut ? (
          <>
            {" "}
            <button type="button" className="dg-link" onClick={onOpenCut}>
              去成片台
            </button>
          </>
        ) : null}
      </p>
    </section>
  );
}
