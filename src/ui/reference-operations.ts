import { app as desktopApp, clipboard, dialog } from '@electron/remote';
import { propertyErrorDecision } from './property-error-dialog';
import { ButtonComponent, Modal, Notice, Setting, TFile, htmlToMarkdown } from 'obsidian';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type AtomicFusionPlugin from '../main';
import { copyCitations, referenceBibliography, type BibliographyFormat, type CitationFormat } from '../reference-bibliography';
import { CitationNoteExporter } from '../citation-notes';
import { NoteOperations } from '../note-operations';
import type { NoteRelationship } from '../note-relationships';
import { createAssetLoader } from '../assets';
import { noteGenerationSummary } from './note-generation-summary';
import { referenceIdentity } from '../reference-records';
import { ObsidianStore } from '../obsidian-store';
import { errorMessage, type ReferenceContext } from '../types';
import type { WorkbenchSnapshot } from '../workbench/session';
import { ReferenceWriter, type ZoteroDescriptorTagOrDeleteWrite, type ReferenceTitleWrite, type WriteOutcome } from '../workbench/writes';
import { writeProgress } from './write-progress';
import type { WriteProgress } from '../workbench/write-client';
import { editReferenceTitle } from './reference-title-dialog';
import { confirmBulkOpen } from './bulk-open';
import { reviewOperation } from './review-dialog';
import { referenceReview, referenceResults } from './reference-review';

export const GENERATE_CITATION_NOTES_LABEL = 'Generate citation notes';
const EXPORT_DIRECTORY_KEY = 'zotero-atomic-fusion-reference-export-directory';

/** Reference effects share catalog locking, note generation, and Zotero transport with annotations. */
export class ReferenceOperations {
  private readonly writers = new Map<string, ReferenceWriter>();
  constructor(private readonly owner: AtomicFusionPlugin) {}

  private writer(endpoint: string): ReferenceWriter {
    let writer = this.writers.get(endpoint);
    if (!writer) { writer = new ReferenceWriter(this.owner.writeClient(endpoint)); this.writers.set(endpoint, writer); }
    return writer;
  }

  async editTitles(input: ReferenceContext[], snapshot: WorkbenchSnapshot, scope: string): Promise<void> {
    const contexts = [...new Map(structuredClone(input).map(context => [referenceIdentity(context), context])).values()];
    for (const [index, context] of contexts.entries()) {
      const saved = await editReferenceTitle(this.owner.app, context, `Reference ${index + 1} of ${contexts.length} · ${scope}`, async (title, signal, progress) => {
        const outcomes = await this.updateTitles({ kind: 'set-title', title }, [context], snapshot, signal, progress);
        if (signal.aborted) return;
        const outcome = outcomes[0];
        if (!outcome || outcome.status === 'failed' || outcome.status === 'unknown') {
          throw new Error(outcome ? `${outcome.status === 'unknown' ? 'Check in Zotero. ' : ''}${outcome.detail}` : 'Title update was not completed.');
        }
      });
      if (!saved) break;
    }
  }

  async sentenceCaseTitles(input: ReferenceContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    const contexts = structuredClone(input);
    const outcomes = await writeProgress(this.owner.app, 'Set title casing: sentence case', (signal, progress) =>
      this.updateTitles({ kind: 'sentence-case' }, contexts, snapshot, signal, progress));
    const changed = outcomes.filter(outcome => outcome.status === 'changed').length;
    const unchanged = outcomes.filter(outcome => outcome.status === 'unchanged').length;
    new Notice(`${changed} ${changed === 1 ? 'title' : 'titles'} updated, ${unchanged} unchanged.`, 6000);
    const errors = outcomes.filter(outcome => outcome.status === 'failed' || outcome.status === 'unknown')
      .map(outcome => `${outcome.id}: ${outcome.status === 'unknown' ? 'Check in Zotero. ' : ''}${outcome.detail}`);
    const unattempted = new Set(contexts.map(referenceIdentity)).size - outcomes.length;
    if (unattempted) errors.push(`${unattempted} ${unattempted === 1 ? 'reference was' : 'references were'} not attempted.`);
    if (errors.length) this.owner.report('Set title casing: sentence case', errors);
  }

  private async updateTitles(operation: ReferenceTitleWrite, contexts: ReferenceContext[], snapshot: WorkbenchSnapshot, signal?: AbortSignal, progress?: WriteProgress): Promise<WriteOutcome[]> {
    let refresh = false;
    try {
      return await this.owner.session.run(async () => {
        this.owner.session.assertGlobalFilters(snapshot.settings);
        const writer = this.writer(snapshot.settings.endpoint);
        const review = await writer.review(contexts, operation, signal, (done, total) => progress?.(`Checking items: ${done} of ${total}…`));
        if (signal?.aborted) return [];
        refresh = true; this.owner.session.invalidate();
        return writer.apply(review, undefined, signal, progress);
      });
    } finally {
      if (refresh) {
        try { await this.owner.session.refresh({ preserveView: true }); }
        catch (error) { this.owner.report('Workbench refresh failed', [`Title-write results are retained. Refresh before continuing. ${errorMessage(error)}`]); }
      }
    }
  }

  async openCitationNotes(input: ReferenceContext[]): Promise<void> {
    const contexts = [...new Map(structuredClone(input).map(context => [referenceIdentity(context), context])).values()], settings = structuredClone(this.owner.settings), app = this.owner.app;
    try {
      await this.owner.session.run(async () => {
        this.owner.session.assertGlobalFilters(settings);
        const vault = new ObsidianStore(app), exporter = new CitationNoteExporter(vault, settings, propertyErrorDecision(app));
        const notes = await Promise.all(contexts.map(context => exporter.destination(context)));
        const relationships = structuredClone(settings.noteRelationships);
        if (!await confirmBulkOpen(app, 'Open citation notes', notes.length, settings.bulkOpenWarningThreshold,
          `Open ${notes.length} citation notes in Obsidian tabs. Missing notes may need to be created.`)) return;
        const missing = notes.filter(note => !vault.exists(note.path));
        if (missing.length && !settings.autoCreateCitationNote) {
          const choice = await this.confirmCreation(missing, relationships, settings, this.owner.session.snapshot!);
          if (!choice) return;
          if (choice.always) { this.owner.settings.autoCreateCitationNote = true; await this.owner.saveSettings(); }
        }
        if (missing.length) {
          const snapshot = this.owner.session.snapshot!;
          const result = await new NoteOperations(vault, settings, snapshot.catalog, { source: snapshot.source,
            loadAssets: createAssetLoader(settings, snapshot.source), decidePropertyError: propertyErrorDecision(app) })
            .execute(missing.map(note => ({ kind: 'citation' as const, context: note.context })), { createOnly: true, relationships });
          if (result.warnings.length) this.owner.report('Citation note details', result.warnings);
          if (result.cancelled) { if (result.errors.length) this.owner.report('Citation note errors', result.errors); return; }
          if (result.errors.length) throw new Error(result.errors.join('\n'));
        }
        for (const note of notes) {
          const file = app.vault.getAbstractFileByPath(note.path);
          if (!(file instanceof TFile)) throw new Error(`No citation note file at ${note.path}.`);
          await app.workspace.getLeaf('tab').openFile(file);
        }
      });
    } catch (error) { this.owner.report('Open citation notes', [errorMessage(error)]); }
  }

  private confirmCreation(notes: Array<{ path: string; context: ReferenceContext }>, relationships: NoteRelationship[], settings: import('../types').Settings, snapshot: WorkbenchSnapshot): Promise<{ always: boolean } | undefined> {
    return new Promise(resolve => {
      let result: { always: boolean } | undefined;
      const preview = noteGenerationSummary(this.owner.app, settings, snapshot, () => notes.map(note => ({ kind: 'citation', context: note.context })), () => ({ createOnly: true }), relationships, ['citation']);
      const modal = new class extends Modal { override onClose(): void { preview.dispose(); resolve(result); } }(this.owner.app);
      modal.modalEl.addClass('zaf-modal'); modal.titleEl.setText('Citation notes do not exist');
      modal.contentEl.createEl('p', { text: `Create and open ${notes.length} missing citation notes? Existing notes are opened without regeneration.` });
      const list = modal.contentEl.createDiv({ cls: 'zaf-review-items' });
      for (const note of notes) list.createEl('p', { text: note.path, cls: 'zaf-note-path' });
      let always = false;
      preview.controls(modal.contentEl);
      new Setting(modal.contentEl).setName('Always automatically create missing citation notes').addToggle(toggle => toggle.onChange(value => { always = value; }));
      preview.summary(modal.contentEl);
      const buttons = modal.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
      new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => modal.close());
      new ButtonComponent(buttons).setButtonText('Create and open').setCta().onClick(() => { result = { always }; modal.close(); });
      modal.open();
    });
  }

  generate(input: ReferenceContext[], scope: string): void {
    const contexts = [...new Map(structuredClone(input).map(context => [referenceIdentity(context), context])).values()], settings = structuredClone(this.owner.settings), app = this.owner.app;
    const controller = new AbortController(); let running = false;
    let disposePreview = (): void => {};
    const modal = new class extends Modal { override onClose(): void { disposePreview(); if (running) controller.abort(); } }(app);
    modal.modalEl.addClass('zaf-modal'); modal.titleEl.setText(GENERATE_CITATION_NOTES_LABEL);
    modal.contentEl.createEl('p', { text: `${contexts.length} ${contexts.length === 1 ? 'reference' : 'references'} · ${scope}` });
    let baseOverride = settings.citationNotesBase, preserveUnmanagedFields = settings.citationNotePreserveUnmanagedFields;
    modal.contentEl.createEl('p', { text: 'Generate one note per reference. Existing notes have their bodies and generated properties replaced.' });
    let refreshPreview = (): void => {};
    new Setting(modal.contentEl).setName('Base directory').addText(input => { input.setValue(baseOverride).onChange(value => { baseOverride = value; refreshPreview(); }); input.inputEl.setAttribute('aria-label', 'Base directory'); });
    new Setting(modal.contentEl).setName('Preserve unmanaged fields').addToggle(toggle => toggle.setValue(preserveUnmanagedFields).onChange(value => { preserveUnmanagedFields = value; }));
    const relationships = structuredClone(settings.noteRelationships);
    const preview = noteGenerationSummary(app, settings, this.owner.session.snapshot!, () => contexts.map(context => ({ kind: 'citation', context })), () => ({ baseOverride }), relationships, ['citation']);
    refreshPreview = preview.refresh; disposePreview = preview.dispose;
    preview.controls(modal.contentEl); preview.summary(modal.contentEl);
    const status = modal.contentEl.createDiv({ cls: 'zaf-operation-status', attr: { role: 'status' } });
    const buttons = modal.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => modal.close());
    const submit = new ButtonComponent(buttons).setButtonText('Generate').setCta().onClick(async () => {
      if (running) return;
      running = true; submit.setDisabled(true);
      // Freeze the inputs before the first asynchronous operation.
      const options = { baseOverride, preserveUnmanagedFields, relationships: structuredClone(relationships) };
      try {
        await this.owner.session.run(async () => {
          this.owner.session.assertGlobalFilters(settings);
          const snapshot = this.owner.session.snapshot!;
          const operation = new NoteOperations(new ObsidianStore(app), settings, snapshot.catalog, { source: snapshot.source,
            loadAssets: createAssetLoader(settings, snapshot.source), decidePropertyError: propertyErrorDecision(app) });
          const result = await operation.execute(contexts.map(context => ({ kind: 'citation' as const, context })), options,
            (done, total) => status.setText(`${done} / ${total}`), controller.signal);
          if (result.warnings.length) this.owner.report('Citation note details', result.warnings);
          if (result.cancelled) { if (result.errors.length) this.owner.report('Citation note errors', result.errors); return; }
          new Notice(`${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged.`, 6000);
          if (result.errors.length) throw new Error(result.errors.join('\n'));
        });
        running = false; modal.close();
      } catch (error) { status.setText(errorMessage(error)); running = false; submit.setDisabled(false); }
    });
    modal.open();
  }

  async copy(input: ReferenceContext[], format: CitationFormat | BibliographyFormat): Promise<void> {
    const contexts = structuredClone(input);
    await this.owner.session.run(async () => {
      const text = format === 'pandoc' || format === 'latex' ? copyCitations(contexts, format) : referenceBibliography(contexts, format);
      clipboard.writeText(text); new Notice(`${contexts.length} ${contexts.length === 1 ? 'reference' : 'references'} copied as ${format === 'apa' ? 'APA' : format}.`);
    });
  }

  async exportFile(input: ReferenceContext[], format: BibliographyFormat): Promise<void> {
    const contexts = structuredClone(input);
    await this.owner.session.run(async () => {
      const extension = format === 'bibtex' ? 'bib' : 'md';
      const text = referenceBibliography(contexts, format, format === 'apa');
      const saved: unknown = this.owner.app.loadLocalStorage(EXPORT_DIRECTORY_KEY);
      const directory = typeof saved === 'string' && saved ? saved : desktopApp.getPath('documents');
      const choice = await dialog.showSaveDialog({ title: 'Export references', defaultPath: join(directory, `References.${extension}`), filters: [{ name: format === 'bibtex' ? 'BibTeX' : 'Markdown (APA)', extensions: [extension] }] });
      if (choice.canceled || !choice.filePath) return;
      const path = choice.filePath.toLowerCase().endsWith(`.${extension}`) ? choice.filePath : `${choice.filePath}.${extension}`;
      try { await writeFile(path, format === 'apa' ? htmlToMarkdown(text).trim() + '\n' : text, { encoding: 'utf8', flag: 'wx' }); }
      catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') throw new Error(`Destination already exists: ${path}. Choose another filename.`);
        throw error;
      }
      this.owner.app.saveLocalStorage(EXPORT_DIRECTORY_KEY, dirname(path));
      new Notice(`Created ${path}`, 8000);
    });
  }

  async review(operation: ZoteroDescriptorTagOrDeleteWrite, input: ReferenceContext[], snapshot: WorkbenchSnapshot, scope: string): Promise<void> {
    const contexts = structuredClone(input); let refresh = false;
    try {
      await this.owner.session.run(async () => {
        this.owner.session.assertGlobalFilters(snapshot.settings);
        const endpoint = snapshot.settings.endpoint;
        const activeWriter = this.writer(endpoint), deleting = operation.kind === 'delete';
        await reviewOperation(this.owner.app, {
          title: deleting ? 'Delete references in Zotero' : 'Review Zotero reference descriptor tag changes', summary: `${contexts.length} ${contexts.length === 1 ? 'reference' : 'references'} · ${scope}`,
          description: deleting ? 'Permanently delete these references and all their child notes, attachments, and annotations from Zotero. Managed attachment files are also removed. Items are not moved to the trash. Generated Obsidian notes are kept.' : 'Review reference descriptor tags before and after this change. Annotation descriptor tags are kept.',
          confirmLabel: deleting ? 'Permanently delete' : 'Apply descriptor tag changes', destructive: deleting,
          prepare: async (signal, progress) => referenceReview(await activeWriter.review(contexts, operation, signal,
            (done, total) => progress(`Reading references: ${done} of ${total}…`)), scope),
          apply: async (review, signal, progress) => {
            refresh = true; this.owner.session.invalidate();
            const outcomes = await activeWriter.apply(review, undefined, signal, progress);
            return referenceResults(review, outcomes, signal.aborted);
          },
        });
      });
    } catch (error) { this.owner.report('Zotero reference operation', [errorMessage(error)]); }
    finally {
      if (refresh) try { await this.owner.session.refresh(); }
      catch (error) { this.owner.report('Refresh required', [errorMessage(error)]); }
    }
  }
}
