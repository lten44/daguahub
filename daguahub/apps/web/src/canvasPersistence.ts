/** A load must succeed for this exact canvas before writes are allowed. */
export class CanvasLoadGuard {
  private revision = 0;
  private loadedId: string | null = null;

  begin(): number {
    this.loadedId = null;
    return ++this.revision;
  }

  complete(revision: number, id: string): boolean {
    if (revision !== this.revision) return false;
    this.loadedId = id;
    return true;
  }

  canSave(id: string): boolean {
    return this.loadedId === id;
  }
}

/** Serialize writes per canvas so an old autosave cannot finish after a newer save. */
export class CanvasSaveQueue {
  private pending = new Map<string, Promise<void>>();

  save(id: string, write: () => Promise<void>): Promise<void> {
    const previous = this.pending.get(id) ?? Promise.resolve();
    const next = previous.then(write, write);
    this.pending.set(id, next);
    const release = () => {
      if (this.pending.get(id) === next) this.pending.delete(id);
    };
    void next.then(release, release);
    return next;
  }
}
