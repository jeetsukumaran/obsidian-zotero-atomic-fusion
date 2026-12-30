import { scalarText } from '../scalar-text';
import { ReviewTableView } from './review-table';
import { ButtonComponent, DropdownComponent, Modal, TextComponent } from 'obsidian';
import type AtomicFusionPlugin from '../main';
import { errorMessage, libraryKey } from '../types';
import { zoteroDescriptorTagReplacementInput, type ZoteroDescriptorTagReplacementInput, type ZoteroDescriptorTagReplacementPreview } from '../workbench/zotero-descriptor-tag-replacement';
import type { LibraryZoteroDescriptorTagReview } from '../workbench/library-zotero-descriptor-tags';
import type { ZoteroDescriptorTagIdentity } from '../workbench/zotero-descriptor-tags';
import { runWorkerTask } from '../workbench/worker-task';
import workerSource from '../workbench/zotero-descriptor-tag-replacement-worker.ts?worker';
import { renderZoteroDescriptorTagColors, zoteroDescriptorTagColorsReady, type ZoteroDescriptorTagOperations } from './library-zotero-descriptor-tag-operations';
import { showReviewResult } from './review-dialog';

interface ZoteroDescriptorTagSelection { zoteroDescriptorTags?: ZoteroDescriptorTagIdentity[]; names?: readonly string[]; libraries?: readonly string[]; literal?: boolean; }

export class ZoteroDescriptorTagReplacementDialog extends Modal {
  private input: ZoteroDescriptorTagReplacementInput;
  private zoteroDescriptorTags: ZoteroDescriptorTagIdentity[] = [];
  private review?: LibraryZoteroDescriptorTagReview;
  private readonly writer;
  private controller = new AbortController();
  private applying = false;
  private loading = false;
  private colors!: HTMLElement;
  private details!: HTMLElement;
  private fields!: HTMLElement;
  private cancel!: ButtonComponent;
  private readonly endpoint: string;
  private names: string[] = [];
  private rows: ZoteroDescriptorTagReplacementPreview[] = [];
  private view = 'matched';
  private tableView!: ReviewTableView;
  private generation = 0;
  private closed = false;
  private debounce?: number;
  private summary!: HTMLElement;
  private status!: HTMLElement;
  private preview!: HTMLElement;
  private pagination!: HTMLElement;
  private scopeLabel!: HTMLElement;
  private submit!: ButtonComponent;
  private reload!: ButtonComponent;

  constructor(private readonly owner: AtomicFusionPlugin, private readonly operations: ZoteroDescriptorTagOperations,
    private readonly zoteroDescriptorTagSelection: ZoteroDescriptorTagSelection) {
    super(owner.app);
    const names = zoteroDescriptorTagSelection.zoteroDescriptorTags ? [...new Set(zoteroDescriptorTagSelection.zoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.name))] : zoteroDescriptorTagSelection.names;
    this.input = names === undefined ? { pattern: '', replacement: '', flags: 'g' }
      : names.length === 1 ? zoteroDescriptorTagReplacementInput(names[0]!) : { pattern: '^(.*)$', replacement: '$1', flags: '' };
    this.writer = operations.writer(); this.endpoint = owner.settings.endpoint;
  }

  override onOpen(): void {
    this.modalEl.addClass('zaf-modal', 'zaf-review-modal', 'zaf-zotero-descriptor-tag-replacement-modal');
    this.titleEl.setText(this.zoteroDescriptorTagSelection.zoteroDescriptorTags || this.zoteroDescriptorTagSelection.names ? 'Rename selected Zotero descriptor tags' : 'Find and replace Zotero descriptor tags');
    this.scopeLabel = this.contentEl.createEl('p', { cls: 'zaf-zotero-descriptor-tag-replacement-scope' });
    const fields = this.fields = this.contentEl.createDiv({ cls: 'zaf-zotero-descriptor-tag-replacement-fields' });
    const controls: TextComponent[] = [];
    if (this.zoteroDescriptorTagSelection.literal) {
      const field = fields.createEl('label'); field.createSpan({ text: 'New name' });
      const input = new TextComponent(field).setValue(this.zoteroDescriptorTagSelection.zoteroDescriptorTags![0]!.name).onChange(value => {
        this.input.replacement = value.replace(/\$/g, '$$$$'); this.schedulePreview();
      });
      input.inputEl.setAttribute('aria-label', 'New name'); controls.push(input);
    } else for (const [key, label, placeholder] of [['pattern', 'Find', '^Topic/(.*)$'], ['replacement', 'Replace', 'Subject/$1'], ['flags', 'Regex flags', '']] as const) {
      const field = fields.createEl('label'); field.createSpan({ text: label });
      const input = new TextComponent(field).setPlaceholder(placeholder).setValue(this.input[key]).onChange(value => {
        this.input[key] = value; this.schedulePreview();
      });
      input.inputEl.setAttribute('aria-label', label); input.inputEl.spellcheck = false; controls.push(input);
    }
    const help = this.contentEl.createEl('details', { cls: 'zaf-zotero-descriptor-tag-replacement-help' });
    help.hidden = this.zoteroDescriptorTagSelection.literal === true;
    help.createEl('summary', { text: 'Regex and replacement help' });
    help.createEl('p', { text: 'JavaScript regex without / delimiters. Replacements support $1, $2, $<name>, $& and $$ for a literal $. Flags: g (all matches), i (ignore case), m, s, u, v, y, d. Empty Find matches no Zotero descriptor tags and makes no changes. Matched Zotero descriptor tags can remain unchanged when the replacement produces the same name.' });
    help.createEl('p', { text: 'New names are trimmed and Unicode-normalized. Empty names are invalid. Zotero descriptor tags that become identical are merged on each item; manual status takes precedence. Colors are preserved when the local API supports them. Conflicting colors require a choice in this preview. Saved searches and generated Obsidian notes keep their current text.' });
    this.summary = this.contentEl.createEl('p', { cls: 'zaf-review-summary', attr: { role: 'status', 'aria-live': 'polite' } });
    const filter = this.contentEl.createEl('label', { cls: 'zaf-zotero-descriptor-tag-replacement-filter' });
    filter.createSpan({ text: 'Show' });
    new DropdownComponent(filter).addOptions({ matched: 'Matched Zotero descriptor tags', changed: 'Changed Zotero descriptor tags', unmatched: 'Unmatched Zotero descriptor tags',
      unchanged: 'Unchanged Zotero descriptor tags', all: 'All Zotero descriptor tags' }).setValue(this.view).onChange(value => {
      this.view = value; this.renderRows();
    }).selectEl.setAttribute('aria-label', 'Show Zotero descriptor tags');
    this.status = this.contentEl.createDiv({ cls: 'zaf-operation-status', attr: { role: 'status', 'aria-live': 'polite' } });
    this.colors = this.contentEl.createDiv({ cls: 'zaf-review-options' });
    this.preview = this.contentEl.createDiv({ cls: 'zaf-review-preview', attr: { tabindex: '0', 'aria-label': 'Zotero descriptor tag replacement preview', role: 'region' } });
    this.pagination = this.contentEl.createDiv({ cls: 'zaf-review-pagination' });
    this.tableView = new ReviewTableView(this.preview, this.pagination, { pageSize: 100, noun: 'Zotero descriptor tags', rowClass: cells => cells[0] !== cells[1] ? 'is-changed' : '' });
    this.details = this.contentEl.createEl('details', { cls: 'zaf-zotero-descriptor-tag-replacement-records' });
    const actions = this.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    this.cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => {
      if (this.applying) { this.controller.abort(); this.cancel.setDisabled(true); this.status.setText('Stopping after the current request…'); } else this.close();
    });
    this.reload = new ButtonComponent(actions).setButtonText('Refresh Zotero descriptor tags').onClick(() => { void this.load(); });
    this.submit = new ButtonComponent(actions).setButtonText('Apply').setCta().setDisabled(true).onClick(() => { void this.apply(); });
    void this.load();
    const focus = controls[this.zoteroDescriptorTagSelection.literal ? 0 : this.input.pattern ? 1 : 0]!; focus.inputEl.focus(); focus.inputEl.select();
  }

  private async load(): Promise<void> {
    this.loading = true; this.cancelPreview(); this.zoteroDescriptorTags = []; this.rows = []; this.renderRows();
    this.submit.setDisabled(true); this.reload.setDisabled(true); this.summary.setText('');
    this.status.removeClass('zaf-error'); this.status.setText('Loading Zotero descriptor tags…');
    const generation = this.generation;
    try {
      if (this.owner.session.needsRefresh || !this.owner.session.snapshot && !this.owner.libraries.length && this.owner.settings.connectionMethod === 'auto') await this.owner.session.refresh();
      if (this.closed || generation !== this.generation) return;
      if (this.zoteroDescriptorTagSelection.zoteroDescriptorTags) this.zoteroDescriptorTags = this.zoteroDescriptorTagSelection.zoteroDescriptorTags;
      else {
        const snapshot = this.owner.session.snapshot;
        const libraries = new Map([...(snapshot?.catalog.items ?? []).flatMap(record => record.library ? [record.library] : []),
          ...snapshot?.catalog.zoteroDescriptorTagLibraries?.map(entry => entry.library) ?? []].map(library => [libraryKey(library, ''), library]));
        if (!libraries.size && this.owner.settings.connectionMethod === 'auto') {
          for (const choice of this.owner.libraries) {
            if (this.owner.settings.databaseLibrary !== 'all' && this.owner.settings.databaseLibrary !== choice.value) continue;
            const library = { type: choice.value === 'user' ? 'user' as const : 'group' as const, id: choice.value === 'user' ? 0 : Number(choice.value.slice(6)), name: choice.name };
            libraries.set(libraryKey(library, ''), library);
          }
        }
        if (!libraries.size) {
          const library = { type: this.owner.settings.libraryType, id: Number(this.owner.settings.libraryID),
            name: this.owner.settings.libraryType === 'user' ? 'My library' : `Group ${this.owner.settings.libraryID}` };
          libraries.set(libraryKey(library, ''), library);
        }
        this.zoteroDescriptorTags = await this.writer.zoteroDescriptorTags([...libraries.values()].filter(library => !this.zoteroDescriptorTagSelection.libraries || this.zoteroDescriptorTagSelection.libraries.includes(libraryKey(library, ''))), this.controller.signal);
        if (this.zoteroDescriptorTagSelection.names) this.zoteroDescriptorTags = this.zoteroDescriptorTags.filter(zoteroDescriptorTag => this.zoteroDescriptorTagSelection.names!.includes(zoteroDescriptorTag.name));
      }
      if (this.closed || generation !== this.generation) return;
      this.names = [...new Set(this.zoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.name))];
      const libraries = [...new Set(this.zoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.library.name || libraryKey(zoteroDescriptorTag.library, '').slice(0, -1)))];
      this.scopeLabel.setText(`Libraries: ${libraries.join(', ') || 'None'}. Renames apply library-wide, including matching records in trash and outside workbench filters.${this.zoteroDescriptorTagSelection.zoteroDescriptorTags || this.zoteroDescriptorTagSelection.names ? ' Only the selected Zotero descriptor tag names are included.' : ''}`);
      this.loading = false; this.schedulePreview();
    } catch (error) {
      if (!this.closed && generation === this.generation) { this.status.addClass('zaf-error'); this.status.setText(errorMessage(error)); }
    } finally { this.loading = false; if (!this.closed) this.reload.setDisabled(false); }
  }

  private async apply(): Promise<void> {
    if (!this.review || this.submit.disabled || this.applying) return;
    if (this.endpoint !== this.owner.settings.endpoint) { this.status.addClass('zaf-error'); this.status.setText('The Zotero connection changed. Reopen this preview.'); return; }
    this.applying = true; this.submit.setDisabled(true); this.reload.setDisabled(true); this.cancel.setButtonText('Stop');
    this.fields.querySelectorAll('input').forEach(input => { input.disabled = true; });
    this.colors.querySelectorAll('select').forEach(select => { select.disabled = true; });
    try {
      const result = await this.operations.apply(this.writer, this.review, this.controller.signal, message => { if (!this.closed) this.status.setText(message); });
      if (!this.closed) { this.close(); showReviewResult(this.owner.app, result); }
    } catch (error) {
      if (!this.closed) { this.status.addClass('zaf-error'); this.status.setText(errorMessage(error)); this.applying = false; this.cancel.setButtonText('Close').setDisabled(false); }
    }
  }

  private async prepare(generation: number): Promise<void> {
    const changed = new Map(this.rows.filter(row => row.before !== row.after).map(row => [row.before, row.after]));
    const changes = this.zoteroDescriptorTags.flatMap(zoteroDescriptorTag => changed.has(zoteroDescriptorTag.name) ? [{ zoteroDescriptorTag, kind: 'rename' as const, name: changed.get(zoteroDescriptorTag.name)! }] : []);
    const matched = this.rows.filter(row => row.matched).length;
    const summary = `${matched} of ${this.rows.length} Zotero descriptor tags matched; ${this.rows.length - matched} unmatched. ${changed.size} of ${this.rows.length} Zotero descriptor tags will be changed. ${this.rows.length - changed.size} Zotero descriptor tags unchanged.`;
    this.summary.setText(summary); this.renderRows();
    if (!changes.length) { this.status.setText(this.names.length ? '' : 'No Zotero descriptor tags in these libraries.'); return; }
    try {
      const review = await this.writer.review(changes, this.controller.signal, message => { if (!this.closed && generation === this.generation) this.status.setText(message); });
      if (this.closed || generation !== this.generation) return;
      this.review = review;
      const count = review.libraries.reduce((count, plan) => count + plan.items.length, 0);
      this.summary.setText(`${summary} ${count} records will change.`);
      renderZoteroDescriptorTagColors(this.colors, review, () => { this.submit.setDisabled(!zoteroDescriptorTagColorsReady(review)); });
      this.details.empty(); this.details.createEl('summary', { text: `Affected records (${count})` });
      const list = this.details.createDiv();
      for (const plan of review.libraries) for (const { record } of plan.items) {
        list.createDiv({ text: `${plan.library.name || libraryKey(plan.library, '').slice(0, -1)} · ${record.key}${record.data.deleted ? ' (trash)' : ''} · ${scalarText(record.data.title || record.data.annotationText || record.data.itemType)}` });
      }
      this.status.setText(''); this.submit.setDisabled(!zoteroDescriptorTagColorsReady(review));
    } catch (error) {
      if (!this.closed && generation === this.generation) { this.status.addClass('zaf-error'); this.status.setText(errorMessage(error)); }
    }
  }

  private cancelPreview(): void {
    this.controller.abort(); this.controller = new AbortController(); this.review = undefined;
    this.generation++; window.clearTimeout(this.debounce);
  }

  private schedulePreview(): void {
    if (this.loading || this.applying) return;
    this.cancelPreview(); this.submit.setDisabled(true); this.rows = []; this.renderRows();
    this.colors.empty(); this.details.empty();
    if (this.closed) return;
    if (!this.zoteroDescriptorTags.length) { this.status.setText('No Zotero descriptor tags in these libraries.'); return; }
    this.status.removeClass('zaf-error'); this.status.setText('Updating preview…'); this.summary.setText('');
    const generation = this.generation;
    this.debounce = window.setTimeout(() => {
      void runWorkerTask<{ names: string[]; input: ZoteroDescriptorTagReplacementInput }, ZoteroDescriptorTagReplacementPreview[]>(workerSource,
        { names: this.names, input: this.input }, 'Zotero descriptor tag preview', this.controller.signal).then(rows => {
        if (generation !== this.generation || this.closed) return;
        this.rows = rows; return this.prepare(generation);
      }).catch(error => {
        if (generation !== this.generation || this.closed) return;
        this.cancelPreview(); this.status.addClass('zaf-error'); this.status.setText(errorMessage(error));
      });
    }, 300);
  }

  private renderRows(): void {
    const rows = this.rows.filter(row => this.view === 'all'
      || (this.view === 'matched' && row.matched)
      || (this.view === 'unmatched' && !row.matched)
      || (this.view === 'changed' && row.before !== row.after)
      || (this.view === 'unchanged' && row.before === row.after));
    this.tableView.show({ summary: '', columns: [{ label: 'Zotero descriptor tag name before', width: 50 }, { label: 'Zotero descriptor tag name after', width: 50 }],
      rows: rows.map(zoteroDescriptorTag => [zoteroDescriptorTag.before, zoteroDescriptorTag.after]) }, 'Zotero descriptor tag names before and after');
  }

  override onClose(): void { this.closed = true; this.cancelPreview(); this.tableView?.dispose(); }
}
