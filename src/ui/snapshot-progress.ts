interface ProgressNotice { setMessage(message: string): void; hide(): void; }

/** One notification for an actual snapshot load; cached views never start one. */
export class SnapshotProgressNotice {
  private notice?: ProgressNotice;
  private running = false;
  private disposed = false;
  private message = '';

  constructor(private readonly enabled: () => boolean,
    private readonly create: (message: string) => ProgressNotice) {}

  start(): void {
    if (this.disposed || this.running) return;
    this.running = true;
    this.update('Loading library…');
  }

  update(detail: string): void {
    if (!this.running || this.disposed) return;
    this.message = `Zotero library snapshot\n${detail}`;
    this.sync();
  }

  /** Apply settings immediately, including while a load is already running. */
  sync(): void {
    if (!this.running || this.disposed || !this.enabled()) { this.hide(); return; }
    if (this.notice) this.notice.setMessage(this.message);
    else this.notice = this.create(this.message);
    // Keep the Notice reference if the user dismisses it; later pages must not reopen it.
  }

  finish(): void { this.running = false; this.hide(); }

  dispose(): void { this.disposed = true; this.finish(); }

  private hide(): void { this.notice?.hide(); this.notice = undefined; }
}
