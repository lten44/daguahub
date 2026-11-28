import type { Storyboard, StoryboardProject } from "./api";

type Writer = (id: string, version: number, board: Storyboard) => Promise<StoryboardProject>;

/** One session owns versions and drains edits made during an in-flight save. */
export class StoryboardDraft {
  private project: StoryboardProject | null = null;
  private board: Storyboard | null = null;
  private saved: Storyboard | null = null;
  private pending: Promise<void> | null = null;

  constructor(private write: Writer) {}

  get dirty(): boolean { return this.board !== this.saved; }
  get current(): StoryboardProject | null { return this.project; }

  open(project: StoryboardProject): void {
    if (this.dirty || this.pending) throw new Error("请先保存当前分镜。");
    this.project = project;
    this.board = this.saved = project.storyboard;
  }

  edit(board: Storyboard): void { this.board = board; }

  async save(): Promise<void> {
    if (this.pending) return this.pending;
    const pending = this.drain();
    this.pending = pending;
    try { await pending; } finally { if (this.pending === pending) this.pending = null; }
  }

  private async drain(): Promise<void> {
    while (this.dirty) {
      const project = this.project;
      const snapshot = this.board;
      if (!project || !snapshot) throw new Error("分镜项目尚未载入，无法保存。");
      const next = await this.write(project.id, project.version, snapshot);
      if (next.id !== project.id) throw new Error("分镜保存响应与项目不匹配。");
      this.project = next;
      this.saved = snapshot;
    }
  }
}
