import { ButtonComponent, Modal } from 'obsidian';
import { validateMetadataLibrary, type LibraryValidationRow, type LibraryValidationStatus } from '../../metadata-library-validation';
import type { MetadataNoteKind } from '../../metadata-note-settings';
import { ObsidianStore } from '../../obsidian-store';
import { errorMessage, type Settings } from '../../types';
import { ReviewTableView } from '../review-table';
import type { SettingsContext } from './context';

const statuses: Array<[LibraryValidationStatus, string]> = [['valid', 'Valid'], ['skipped', 'Skipped'], ['error', 'Errors']];

/** A read-only operation plan for all available metadata records. */
export class LibraryValidationDialog extends Modal {
  private readonly controller = new AbortController();
  private rows: LibraryValidationRow[] = [];
  private selected: LibraryValidationStatus = 'valid';
  private tableView!: ReviewTableView;
  private total = 0;
  private complete = false;
  private tabs!: HTMLElement;
  private panel!: HTMLElement;
  private status!: HTMLElement;
  private readonly id = `zaf-validation-${crypto.randomUUID()}`;

  constructor(private readonly ctx: SettingsContext, private readonly kind: MetadataNoteKind, private readonly settings: Settings) {
    super(ctx.owner.app); this.setTitle('Validate library');
  }

  override onOpen(): void {
    this.modalEl.addClass('zaf-library-validation-modal');
    this.contentEl.createEl('p', { cls: 'setting-item-description', text: 'Dry run using current settings and this editor’s unsaved changes. No notes are written.' });
    this.status = this.contentEl.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' }, text: 'Loading library…' });
    this.tabs = this.contentEl.createDiv({ cls: 'zaf-record-tabs', attr: { role: 'tablist', 'aria-label': 'Validation results' } });
    this.panel = this.contentEl.createDiv({ cls: 'zaf-library-validation-panel', attr: { role: 'tabpanel', tabindex: '0' } });
    const preview = this.panel.createDiv({ cls: 'zaf-review-preview zaf-library-validation-table' });
    const pagination = this.panel.createDiv({ cls: 'zaf-review-pagination' });
    this.tableView = new ReviewTableView(preview, pagination, { sortable: true, noun: 'records', showPageHint: false });
    const actions = this.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    new ButtonComponent(actions).setButtonText('Close').onClick(() => this.close());
    this.render();
    void this.load();
  }

  private async load(): Promise<void> {
    const signal = this.controller.signal;
    try {
      await this.ctx.previews.ensure();
      if (signal.aborted) return;
      const catalog = this.ctx.previews.catalog;
      if (!catalog) throw new Error('The Zotero library did not return a catalog.');
      const nodes = this.ctx.previews.metadataNodes(this.kind);
      this.total = nodes.length; this.status.setText(`Validating 0 of ${this.total} records…`); this.render();
      this.rows = await validateMetadataLibrary(new ObsidianStore(this.ctx.owner.app), this.settings, catalog, nodes, this.kind, signal,
        (done, total) => { if (!signal.aborted) this.status.setText(`Validating ${done} of ${total} records…`); });
      if (signal.aborted) return;
      this.complete = true; this.status.setText(`${this.total} records validated. Hypothetical destinations use the original text for non-matches.`); this.render();
    } catch (error) {
      if (!signal.aborted) { this.status.setText(`Library validation failed: ${errorMessage(error)}`); this.tabs.empty(); this.panel.empty(); }
    }
  }

  private select(status: LibraryValidationStatus): void { this.selected = status; this.render(); }

  private render(): void {
    this.tabs.empty();
    for (const [status, label] of statuses) {
      const selected = status === this.selected, count = this.rows.filter(row => row.status === status).length;
      const button = this.tabs.createEl('button', { cls: 'zaf-record-tab', text: `${label} (${count}/${this.total})`,
        attr: { type: 'button', role: 'tab', id: `${this.id}-${status}`, 'aria-controls': `${this.id}-panel`, 'aria-selected': String(selected), tabindex: selected ? '0' : '-1' } });
      button.addEventListener('click', () => this.select(status));
      button.addEventListener('keydown', event => {
        const index = statuses.findIndex(([value]) => value === status);
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? statuses.length - 1
          : event.key === 'ArrowRight' ? (index + 1) % statuses.length : event.key === 'ArrowLeft' ? (index + statuses.length - 1) % statuses.length : -1;
        if (target >= 0) { event.preventDefault(); this.select(statuses[target]![0]); this.tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus(); }
      });
    }
    this.panel.id = `${this.id}-panel`; this.panel.setAttribute('aria-labelledby', `${this.id}-${this.selected}`);
    if (!this.complete) return;
    const columns = [
      { label: this.kind === 'descriptor' ? 'Descriptor tag' : 'Collection', width: 16 },
      { label: 'Destination folder', width: 16 }, { label: 'Filepath', width: 23 },
      { label: 'Title', width: 15 }, { label: 'Library', width: 10 }, { label: 'Details', width: 20 },
    ];
    const rows = this.rows.filter(row => row.status === this.selected).map(row => [row.name, row.baseDirectory === '' ? '(vault root)' : row.baseDirectory ?? '',
      row.path ?? '', row.title ?? '', row.library, [row.detail, row.hypothetical ? 'Hypothetical destination' : ''].filter(Boolean).join('\n')]);
    this.tableView.show({ summary: '', columns, rows }, 'Library validation results');
  }

  override onClose(): void { this.controller.abort(); this.tableView.dispose(); this.contentEl.empty(); }
}
