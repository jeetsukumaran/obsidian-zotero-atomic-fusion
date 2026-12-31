import { scalarText } from '../scalar-text';
import { ButtonComponent, Modal, Setting, type App } from 'obsidian';
import { errorMessage, type AnnotationContext, type Settings } from '../types';
import { defaultFormatting, documentExtension, type DocumentFormat, type DocumentOptions } from '../workbench/documents';
import { resolveVaultFolder, resolveVaultPath, sanitizeFilename } from '../paths';
import { exportFields } from './export-fields';
import type { ExportTable } from '../workbench/tabular';
import type { NoteRelationship } from '../note-relationships';
import { noteGenerationSummary } from './note-generation-summary';
import { ObsidianStore } from '../obsidian-store';
import { Templates } from '../templates';
import type { WorkbenchSnapshot } from '../workbench/session';
import { compilationDefaultTitle, compilationDirectory, compilationFilenameTemplate, compilationRelationships } from '../compilation-preferences';

export type AnnotationAction = 'annotation-notes' | 'markdown' | 'export' | 'delete';
export interface AnnotationActionOptions {
  baseOverride: string; preserveUnmanagedFields: boolean; missingImagePolicy: Settings['missingImagePolicy'];
  document: DocumentOptions;
  relationships: NoteRelationship[];
}
export const ANNOTATION_ACTION_LABELS: Record<AnnotationAction, string> = {
  'annotation-notes': 'Generate atomic annotation notes', markdown: 'Generate aggregate annotations note',
  export: 'Export annotations to file…',
  delete: 'Delete annotations in Zotero…',
};
export interface ActionPresentation { table: ExportTable; targetLabel: string; }

export class AnnotationActionDialog extends Modal {
  private readonly controller = new AbortController();
  private running = false;
  private disposePreview = (): void => {};
  constructor(app: App, private readonly action: Exclude<AnnotationAction, 'delete'>, private readonly contexts: AnnotationContext[], private readonly settings: Settings,
    private readonly snapshot: WorkbenchSnapshot,
    private readonly preferences: ActionPresentation & { directory: string },
    private readonly execute: (options: AnnotationActionOptions, signal: AbortSignal, progress: (message: string) => void) => Promise<void>) { super(app); }
  override onOpen(): void {
    this.modalEl.addClass('zaf-modal'); this.titleEl.setText(ANNOTATION_ACTION_LABELS[this.action]);
    this.contentEl.createEl('p', { text: `${this.contexts.length} ${this.contexts.length === 1 ? 'annotation' : 'annotations'} · ${this.preferences.targetLabel}` });
    const options: AnnotationActionOptions = {
      baseOverride: this.settings.annotationsBase,
      preserveUnmanagedFields: this.settings.preserveUnmanagedFields, missingImagePolicy: this.settings.missingImagePolicy,
      document: { title: this.action === 'markdown' ? compilationDefaultTitle('annotation') : 'Annotations', base: this.action === 'export' ? this.preferences.directory : compilationDirectory(this.settings.compilationPreferences, path => !!this.app.vault.getFolderByPath(path)),
        filename: this.action === 'export' ? 'Annotations.pdf' : compilationFilenameTemplate('annotation'), format: this.action === 'export' ? 'pdf' : 'markdown',
        destination: this.action === 'export' ? 'file' : 'vault', formatting: defaultFormatting() },
      relationships: this.action === 'markdown' ? compilationRelationships(this.settings.noteRelationships, this.settings.compilationPreferences) : structuredClone(this.settings.noteRelationships),
    };
    const text = (name: string, value: string, change: (value: string) => void): void => {
      new Setting(this.contentEl).setName(name).addText(input => { input.setValue(value).onChange(change); input.inputEl.setAttribute('aria-label', name); });
    };
    let submit: ButtonComponent | undefined;
    const preview = this.action === 'export' ? undefined : noteGenerationSummary(this.app, this.settings, this.snapshot, async () => {
      if (this.action === 'annotation-notes') return this.contexts.map(context => ({ kind: 'annotation' as const, context }));
      const scope = { ...this.contexts[0], document: { title: options.document.title, count: this.contexts.length } };
      const templates = new Templates(new ObsidianStore(this.app), this.settings);
      const base = resolveVaultFolder(await templates.renderText(options.document.base, scope));
      const path = resolveVaultPath(await templates.renderText(options.document.filename, scope), base, 'md', this.settings.maxFilenameLength);
      return [{ kind: 'compilation', path, title: options.document.title, contexts: this.contexts, body: '' }];
    }, () => this.action === 'annotation-notes' ? { baseOverride: options.baseOverride } : {}, options.relationships, [this.action === 'annotation-notes' ? 'annotation' : 'compilation']);
    if (preview) this.disposePreview = preview.dispose;
    if (this.action === 'annotation-notes') {
      this.contentEl.createEl('p', { text: 'Generate one note per annotation in this operation. Existing notes at the configured paths have their bodies and generated properties replaced.' });
      text('Base directory', options.baseOverride, value => { options.baseOverride = value; preview?.refresh(); });
      new Setting(this.contentEl).setName('Preserve unmanaged fields').addToggle(toggle => toggle.setValue(options.preserveUnmanagedFields).onChange(value => { options.preserveUnmanagedFields = value; }));
      new Setting(this.contentEl).setName('Missing images').addDropdown(dropdown => dropdown.addOptions({ abort: 'Skip annotation', export: 'Export without image' }).setValue(options.missingImagePolicy).onChange(value => { options.missingImagePolicy = value as Settings['missingImagePolicy']; }));
      preview?.controls(this.contentEl);
    } else if (this.action === 'markdown') {
      text('Base directory', options.document.base, value => { options.document.base = value; preview?.refresh(); });
      text('Filename template', options.document.filename, value => { options.document.filename = value; preview?.refresh(); });
      text('Title', options.document.title, value => { options.document.title = value; preview?.refresh(); });
      this.contentEl.createEl('p', { text: 'Combine the annotation body templates directly in one note, with their assets. Existing destinations are not overwritten.' });
      preview?.controls(this.contentEl);
    } else if (this.action === 'export') {
      this.exportOptions(options.document);
    }
    preview?.summary(this.contentEl);
    const status = this.contentEl.createDiv({ cls: 'zaf-operation-status', attr: { role: 'status' } });
    const buttons = this.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.close());
    submit = new ButtonComponent(buttons).setButtonText(this.action === 'export' ? 'Export' : 'Generate').setCta().onClick(async () => {
      if (this.running) return;
      this.running = true; submit!.setDisabled(true);
      try { await this.execute(structuredClone(options), this.controller.signal, message => status.setText(message)); this.running = false; this.close(); }
      catch (error) { status.setText(errorMessage(error)); this.running = false; submit!.setDisabled(false); }
    });
  }

  private exportOptions(options: DocumentOptions): void {
    const references = [...new Set(this.contexts.map(context => scalarText(context.reference.citationKey || context.reference.title || 'Annotations')))];
    options.title = references.length === 1 ? `${references[0]} annotations` : `${this.contexts.length} annotations`;
    options.filename = `${sanitizeFilename(options.title, 160)}.pdf`;
    let filenameInput: import('obsidian').TextComponent;
    let customFilename = false;
    new Setting(this.contentEl).setClass('zaf-export-field').setName('Title').addText(input => {
      input.inputEl.setAttribute('aria-label', 'Title'); input.setValue(options.title).onChange(value => {
        options.title = value;
        if (!customFilename) { options.filename = `${sanitizeFilename(value, 160)}.${documentExtension(options.format)}`; filenameInput.setValue(options.filename); }
      });
    });
    new Setting(this.contentEl).setName('Format').addDropdown(dropdown => {
      dropdown.addOptions({ pdf: 'PDF', html: 'HTML', slides: 'RevealJS slides', 'pdf-slides': 'PDF slides', csv: 'CSV', json: 'JSON' }).setValue(options.format).onChange(value => {
        const previous = documentExtension(options.format); options.format = value as DocumentFormat;
        options.filename = options.filename.replace(new RegExp(`\\.${previous}$`, 'i'), '') + `.${documentExtension(options.format)}`;
        filenameInput.setValue(options.filename); renderFormatting();
      }); dropdown.selectEl.setAttribute('aria-label', 'Format');
    });
    new Setting(this.contentEl).setClass('zaf-export-field').setName('Filename').addText(input => {
      filenameInput = input; input.setValue(options.filename).onChange(value => { options.filename = value; customFilename = true; }); input.inputEl.setAttribute('aria-label', 'Filename');
    });
    new Setting(this.contentEl).setClass('zaf-export-field').setName('Directory').setDesc('The last successful export directory is remembered on this computer.').addText(input => {
      input.setValue(options.base).onChange(value => { options.base = value; }); input.inputEl.setAttribute('aria-label', 'Directory');
    });
    const details = this.contentEl.createEl('details', { cls: 'zaf-export-formatting' });
    details.createEl('summary', { text: 'Formatting options' });
    const container = details.createDiv();
    const fields = this.contentEl.createDiv();
    fields.createEl('h3', { text: 'Fields to include' });
    fields.createEl('p', { text: 'Displayed columns are included by default. All available fields can be included. Rows follow the captured workbench order; field paths are the CSV headers and JSON keys. Values use the readable text shown in the workbench.' });
    exportFields(fields, this.preferences.table, included => { options.fields = included; });
    const renderFormatting = (): void => {
      const tabular = options.format === 'csv' || options.format === 'json';
      details.hidden = tabular; fields.hidden = !tabular;
      if (tabular) return;
      container.empty(); const formatting = options.formatting!;
      new Setting(container).setName('Font').addDropdown(dropdown => dropdown.addOptions({ 'sans-serif': 'Sans serif', serif: 'Serif' }).setValue(formatting.font).onChange(value => { formatting.font = value as typeof formatting.font; }));
      new Setting(container).setName('Font size').addText(input => {
        input.inputEl.type = 'number'; input.inputEl.min = '8'; input.inputEl.max = '72'; input.inputEl.setAttribute('aria-label', 'Font size');
        input.setValue(String(formatting.fontSize)).onChange(value => { formatting.fontSize = Number(value); });
      });
      if (options.format === 'slides' || options.format === 'pdf-slides') {
        new Setting(container).setName('Slide aspect ratio').addDropdown(dropdown => {
          dropdown.addOptions({ '16:9': '16:9', '4:3': '4:3' }).setValue(formatting.slideRatio).onChange(value => { formatting.slideRatio = value as typeof formatting.slideRatio; });
          dropdown.selectEl.setAttribute('aria-label', 'Slide aspect ratio');
        });
        container.createEl('p', { text: 'One annotation per slide. Long annotations may need a smaller font; PDF slides can continue onto additional pages.' });
      } else if (options.format === 'pdf') {
        new Setting(container).setName('Page size').addDropdown(dropdown => dropdown.addOptions({ A4: 'A4', Letter: 'Letter' }).setValue(formatting.pageSize).onChange(value => { formatting.pageSize = value as typeof formatting.pageSize; }));
        new Setting(container).setName('Landscape').addToggle(toggle => toggle.setValue(formatting.landscape).onChange(value => { formatting.landscape = value; }));
      }
      for (const [key, label] of [['includeReference', 'Include reference details'], ['includeComments', 'Include comments'], ['includeZoteroDescriptorTags', 'Include descriptor tags'], ['includeImages', 'Include images']] as const) {
        new Setting(container).setName(label).addToggle(toggle => { toggle.setValue(formatting[key]).onChange(value => { formatting[key] = value; }); toggle.toggleEl.setAttribute('aria-label', label); });
      }
    };
    renderFormatting();
    this.contentEl.createEl('p', { text: 'Existing files are not overwritten. HTML and RevealJS slides work offline.' });
  }
  override onClose(): void { this.disposePreview(); if (this.running) this.controller.abort(); }
}

export function confirmCreateAnnotationNote(app: App, paths: string[], contexts: AnnotationContext[], settings: Settings, snapshot: WorkbenchSnapshot): Promise<{ always: boolean; relationships: NoteRelationship[] } | undefined> {
  return new Promise(resolve => {
    let choice: { always: boolean; relationships: NoteRelationship[] } | undefined;
    const relationships = structuredClone(settings.noteRelationships);
    const preview = noteGenerationSummary(app, settings, snapshot, () => contexts.map(context => ({ kind: 'annotation', context })), () => ({ createOnly: true }), relationships, ['annotation']);
    const modal = new class extends Modal { override onClose(): void { preview.dispose(); resolve(choice); } }(app);
    modal.modalEl.addClass('zaf-modal'); modal.titleEl.setText(paths.length === 1 ? 'Annotation note does not exist' : 'Annotation notes do not exist');
    modal.contentEl.createEl('p', { text: paths.length === 1 ? 'This annotation note does not exist. Would you like to create it?' : `${paths.length} annotation notes do not exist. Would you like to create them?` });
    const list = modal.contentEl.createDiv({ cls: 'zaf-review-items' });
    for (const path of paths) list.createEl('p', { text: path, cls: 'zaf-note-path' });
    preview.controls(modal.contentEl);
    const label = modal.contentEl.createEl('label', { cls: 'zaf-zotero-descriptor-tag-toggle' });
    const checkbox = label.createEl('input', { type: 'checkbox' });
    label.createSpan({ text: 'Always automatically create an annotation note if it does not exist' });
    modal.contentEl.createEl('p', { text: 'You can change this preference in Settings → Annotation workbench.' });
    preview.summary(modal.contentEl);
    const buttons = modal.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => modal.close());
    new ButtonComponent(buttons).setButtonText('Create and open').setCta().onClick(() => { choice = { always: checkbox.checked, relationships }; modal.close(); });
    modal.open();
  });
}
