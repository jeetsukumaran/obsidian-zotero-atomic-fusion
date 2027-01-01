import { app as desktopApp, clipboard } from '@electron/remote';
import { shell } from 'electron';
import { ZoteroDescriptorTagsWorkbenchView } from './ui/zotero-descriptor-tags-workbench-view';
import { ZoteroDescriptorTagOperations } from './ui/library-zotero-descriptor-tag-operations';
import { MetadataNoteActions } from './ui/metadata-note-actions';
import { RecordOperations } from './ui/record-operations';
import { confirmBulkOpen } from './ui/bulk-open';
import { filterCommands } from './filter-commands';
import { chooseNoteRecord } from './ui/note-command-picker';
import { validateGlobalFilters } from './filters';
import type { GlobalFilters } from './types';
import { NoteOperationCancelled } from './note-errors';
import { NoteOperations } from './note-operations';
import { validateAggregateDestinations } from './note-destinations';
import { ButtonComponent, Modal, Notice, Plugin, TFile, normalizePath, requestUrl } from 'obsidian';
import { createAssetLoader } from './assets';
import { defaultSettings } from './defaults';
import { loadPluginSettings } from './settings-recovery';
import { recoverSettings } from './ui/settings-recovery-dialog';
import { propertyErrorDecision } from './ui/property-error-dialog';
import { AnnotationExporter } from './exporter';
import { ObsidianStore } from './obsidian-store';
import { Templates } from './templates';
import { libraryKey, errorMessage, isObject, type Catalog, type DatabaseReadMode, type DeviceSettings, type Settings, type ZoteroSource } from './types';
import { AtomicFusionSettingsTab } from './ui/settings-tab';
import { SnapshotProgressNotice } from './ui/snapshot-progress';
import { TemplateFieldsView, TEMPLATE_FIELDS_VIEW } from './ui/template-fields-view';
import type { HttpRequest } from './zotero';
import { ZoteroBackend } from './zotero-backend';
import { WorkbenchView } from './ui/workbench-view';
import { ItemOperations } from './ui/item-operations';
import { ReferenceOperations } from './ui/reference-operations';
import { AnnotationImageActions } from './ui/annotation-image-actions';
import { workbenchIndexes } from './workbench/indexes';
import { referenceOwners } from './reference-records';
import { projectItemCatalog, projectItemContexts } from './workbench/items';
import { WORKBENCH_DEFINITIONS, type WorkbenchViewKind } from './workbench/configuration';
import { WorkbenchSession, type WorkbenchSnapshot } from './workbench/session';
import { projectAnnotationCatalog, projectReferenceCatalog } from './workbench/model';
import { projectReferences, type ReferenceMode } from './workbench/reference-search';
import { AnnotationActionDialog, confirmCreateAnnotationNote, type AnnotationAction, type ActionPresentation } from './ui/annotation-action-dialog';
import { reviewOperation } from './ui/review-dialog';
import { annotationReview, annotationResults } from './ui/annotation-review';
import { planZoteroOpen, type ZoteroOpenKind } from './workbench/zotero-open';
import type { ZoteroWriteClient } from './workbench/write-client';
import { AnnotationWriter, type ZoteroDescriptorTagOrDeleteWrite } from './workbench/writes';
import { exportDocument } from './workbench/documents';
import { printPDF } from './workbench/pdf';
import type { AnnotationContext, NoteLinkContext } from './types';

const DEVICE_KEY = 'zotero-atomic-fusion-device';
const EXPORT_DIRECTORY_KEY = 'zotero-atomic-fusion-export-directory';

export default class AtomicFusionPlugin extends Plugin {
  override settings: Settings = defaultSettings();
  device: DeviceSettings = { profileDirectory: '', dataDirectory: '', readMode: 'auto' };
  get location() { return this.backend.location; }
  get locationError() { return this.backend.locationError; }
  get libraries() { return this.backend.libraries; }
  get activeReadMode() { return this.backend.activeReadMode; }
  connectionStatus = '';
  connectionRefreshing = false;
  private readonly snapshotProgress = new SnapshotProgressNotice(() => this.settings.showSnapshotProgress, message => new Notice(message, 0));
  readonly session = new WorkbenchSession(async () => {
    const settings = structuredClone(this.settings);
    const source = await this.client(settings);
    const catalog = await this.catalog(source);
    for (const warning of catalog.warnings) console.warn('[Zotero Atomic Fusion]', warning);
    const references = projectReferences(catalog);
    return { catalog, references, source, settings };
  }, (snapshot, kind) => {
    if (kind === 'comments' || kind === 'attachments') return projectItemCatalog(snapshot.catalog, kind, snapshot.settings, new Templates(new ObsidianStore(this.app)), snapshot.references, undefined, workbenchIndexes(snapshot));
    const project = kind === 'annotations' ? projectAnnotationCatalog : projectReferenceCatalog;
    return project(snapshot.catalog, snapshot.settings, new Templates(new ObsidianStore(this.app)), snapshot.references);
  }, progress => {
    if (progress.stage === 'loading') this.snapshotProgress.start();
    else if (progress.stage === 'preparing') this.snapshotProgress.update(`Preparing ${WORKBENCH_DEFINITIONS[progress.kind].noun} rows…`);
    else this.snapshotProgress.finish();
  });
  readonly recordOperations = new RecordOperations(this);
  readonly itemOperations = new ItemOperations(this);
  readonly referenceOperations = new ReferenceOperations(this);
  readonly imageActions = new AnnotationImageActions();
  readonly zoteroDescriptorTagOperations = new ZoteroDescriptorTagOperations(this);
  readonly metadataNoteActions = new MetadataNoteActions(this);
  private readonly http: HttpRequest = async (url, options) => {
    // Zotero closes browser-style Electron requests unless the application opts in with this header.
    const response = await requestUrl({ url, method: options?.method ?? 'GET', body: options?.body,
      headers: { 'Zotero-API-Version': '3', 'Zotero-Allowed-Request': '1', Accept: 'application/json', ...(options?.body ? { 'Content-Type': 'application/json' } : {}), ...options?.headers }, throw: false });
    return { status: response.status, headers: response.headers, text: response.text };
  };
  readonly backend = new ZoteroBackend(this.http, () => ({ settings: this.settings, device: this.device }), () => {
    if (!this.active) return;
    this.settingsTab?.updateConnectionStatus();
    const read = this.backend.readStatus;
    if (read.state === 'checking' && read.detail) this.snapshotProgress.update(read.detail);
  });
  writeClient(endpoint: string): ZoteroWriteClient {
    return this.backend.writeClient(endpoint);
  }
  private busy = false;
  private readonly writers = new Map<string, AnnotationWriter>();
  private settingsTab!: AtomicFusionSettingsTab;
  private saveQueue: Promise<void> = Promise.resolve();
  private active = false;
  private exportDirectory = '';
  private openingTemplateFields?: Promise<void>;

  override async onload(): Promise<void> {
    this.active = true;
    this.register(() => { this.active = false; this.backend.reset(); this.snapshotProgress.dispose(); });
    this.register(() => this.imageActions.dispose());
    const directory = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.settings = await loadPluginSettings(this.app.vault.adapter, normalizePath(`${directory}/data.json`),
      (error, reset) => recoverSettings(this.app, error, reset));
    const exportDirectory: unknown = this.app.loadLocalStorage(EXPORT_DIRECTORY_KEY);
    if (typeof exportDirectory === 'string') this.exportDirectory = exportDirectory;
    const device: unknown = this.app.loadLocalStorage(DEVICE_KEY);
    if (isObject(device)) {
      this.device = {
        profileDirectory: typeof device.profileDirectory === 'string' ? device.profileDirectory : '',
        dataDirectory: typeof device.dataDirectory === 'string' ? device.dataDirectory : '',
        readMode: ['auto', 'reflink', 'copy', 'immutable'].includes(String(device.readMode)) ? device.readMode as DatabaseReadMode : 'auto',
      };
    }
    this.settingsTab = new AtomicFusionSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    for (const kind of Object.keys(WORKBENCH_DEFINITIONS) as WorkbenchViewKind[]) {
      this.registerView(WORKBENCH_DEFINITIONS[kind].view, leaf => kind === 'zoteroDescriptorTags' ? new ZoteroDescriptorTagsWorkbenchView(leaf, this) : new WorkbenchView(leaf, this, kind));
      const label = WORKBENCH_DEFINITIONS[kind].title;
      this.addCommand({ id: kind === 'zoteroDescriptorTags' ? 'open-zotero-descriptor-tags-workbench' : `open-${kind}-workbench`, name: `${label}: Open workbench`, callback: () => { void this.openWorkbench({}, 'tab', kind).catch(error => this.report('Open workbench', [errorMessage(error)])); } });
    }
    for (const [kind, label] of [['citation', 'References: Create citation note'], ['comment', 'Child notes: Create commentary note'], ['annotation', 'Annotations: Create annotation note']] as const) {
      this.addCommand({ id: `create-${kind}-note`, name: label, callback: () => { void chooseNoteRecord(this, kind).catch(error => this.report('Create note', [errorMessage(error)])); } });
    }
    for (const command of filterCommands(() => this.settings.globalFilters, settings => this.setGlobalFilters(settings))) {
      this.addCommand({ ...command, callback: () => { void command.callback().catch(error => this.report('Global filters', [errorMessage(error)])); } });
    }
    for (const kind of ['descriptor', 'collection'] as const) this.addCommand({ id: `create-${kind}-note`, name: kind === 'descriptor' ? 'Descriptor tags: Create descriptor note' : 'Collections: Create collection note', callback: () => {
      void this.metadataNoteActions.choose(kind).catch(error => this.report('Create metadata note', [errorMessage(error)]));
    } });
    this.addCommand({ id: 'find-and-replace-zotero-descriptor-tags', name: 'Descriptor tags: Find and replace in Zotero', callback: () => this.zoteroDescriptorTagOperations.open() });
    this.registerView(TEMPLATE_FIELDS_VIEW, leaf => new TemplateFieldsView(leaf, () => this.templateContexts()));
    this.addCommand({ id: 'browse-template-fields', name: 'Templates: See variables', callback: () => { void this.openTemplateFields(); } });
    this.app.workspace.onLayoutReady(() => { if (this.active) void this.refreshLocation(); });
  }

  openTemplateFields(): Promise<void> {
    if (this.openingTemplateFields) return this.openingTemplateFields;
    this.openingTemplateFields = (async () => {
      const existing = this.app.workspace.getLeavesOfType(TEMPLATE_FIELDS_VIEW)[0];
      if (existing) { await this.app.workspace.revealLeaf(existing); return; }
      const leaf = this.app.workspace.openPopoutLeaf({ size: { width: 1000, height: 760 } });
      try {
        await leaf.setViewState({ type: TEMPLATE_FIELDS_VIEW, active: true });
        await this.app.workspace.revealLeaf(leaf);
      } catch (error) { leaf.detach(); throw error; }
    })().catch(error => { new Notice(`Could not open template variables: ${errorMessage(error)}`, 8000); })
      .finally(() => { this.openingTemplateFields = undefined; });
    return this.openingTemplateFields;
  }

  async saveSettings(): Promise<void> {
    const snapshot = structuredClone(this.settings);
    this.saveQueue = this.saveQueue.catch(() => {}).then(() => this.saveData(snapshot));
    await this.saveQueue;
    this.snapshotProgress.sync();
  }

  async setGlobalFilters(filters: GlobalFilters): Promise<void> {
    validateGlobalFilters(filters);
    let saved = false;
    try {
      await this.session.reconfigure(async () => {
        const previous = this.settings.globalFilters;
        this.settings.globalFilters = structuredClone(filters);
        try { await this.saveSettings(); }
        catch (error) { this.settings.globalFilters = previous; throw error; }
        saved = true;
        this.settingsTab?.update();
      });
    } catch (error) {
      if (!saved) throw error;
      new Notice(`Global filters saved. Library refresh failed: ${errorMessage(error)} Refresh the workbench before continuing.`, 10000);
    }
  }

  searchReferences(snapshot: WorkbenchSnapshot, text: string, mode: ReferenceMode, library?: string): Promise<string[]> {
    return this.backend.search(snapshot.catalog, snapshot.settings, text, mode, library);
  }

  async saveDevice(): Promise<void> {
    this.app.saveLocalStorage(DEVICE_KEY, this.device);
    this.invalidateConnection();
    await this.refreshLocation();
  }

  async refreshLocation(): Promise<void> {
    await this.backend.refreshLocation();
  }

  invalidateConnection(): void {
    this.backend.reset(); this.connectionStatus = ''; this.session.invalidate();
  }

  private async client(settings: Settings): Promise<ZoteroSource> {
    this.connectionStatus = '';
    return this.backend.source(settings);
  }

  private async catalog(client: ZoteroSource): Promise<Catalog> {
    this.connectionStatus = '';
    return this.recordCatalog(await client.loadCatalog());
  }

  private recordCatalog(catalog: Catalog): Catalog {
    const owners = referenceOwners(catalog.items);
    let comments = 0, attachments = 0;
    for (const item of catalog.items) {
      const id = libraryKey(item.library, item.key), owner = owners.get(id);
      if (!owner || item.data.linkMode === 'embedded_image') continue;
      if (item.data.itemType === 'attachment') attachments++;
      if (item.data.itemType === 'note' && owner !== id) comments++;
    }
    this.connectionStatus = `${catalog.references.length} references, ${comments} child notes, ${attachments} attachments, ${catalog.annotations.length} annotations, and ${catalog.collections.length} collections`;
    this.settingsTab?.updateConnectionStatus();
    return catalog;
  }

  async testConnection(): Promise<void> {
    await this.guarded(async () => {
      this.connectionStatus = '';
      this.connectionRefreshing = true;
      this.settingsTab?.updateConnectionStatus();
      try {
        const catalog = await this.backend.checkConnection(async () => {
          await this.session.refresh();
          if (!this.session.snapshot || this.session.needsRefresh) throw new Error('Zotero connection settings changed. Connect again to refresh the library.');
          return this.session.snapshot.catalog;
        });
        new Notice(`Reads connected: ${this.connectionStatus}. HTTP writes: ${this.backend.writeStatus.state === 'working' ? 'API reachable' : 'unavailable'}.`, 6000);
        if (catalog.warnings.length) this.report('Connection details', catalog.warnings);
      } finally { this.connectionRefreshing = false; this.settingsTab?.updateConnectionStatus(); }
    });
  }

  async templateContexts() {
    const settings = structuredClone(this.settings);
    const { catalog } = await this.session.ensureCatalog();
    const items = projectItemContexts(catalog, settings);
    return [...await new Templates(new ObsidianStore(this.app)).prepareAll(catalog.annotations, settings), ...catalog.references, ...items.comments, ...items.attachments];
  }

  private async guarded(action: () => Promise<void>): Promise<void> {
    if (this.busy) { new Notice('An annotation operation is already running.'); return; }
    this.busy = true;
    try { await action(); }
    catch (error) { console.error('[Zotero Atomic Fusion]', error); this.report('Zotero Atomic Fusion', [errorMessage(error)]); }
    finally { this.busy = false; }
  }

  async openWorkbench(state: Record<string, unknown> = {}, location: 'tab' | 'window' = 'tab', kind: WorkbenchViewKind = 'annotations'): Promise<void> {
    const leaf = this.app.workspace.getLeaf(location);
    try {
      await leaf.setViewState({ type: WORKBENCH_DEFINITIONS[kind].view, active: true, state });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) { leaf.detach(); throw error; }
  }

  async renderDataDirectory(context: AnnotationContext, settings: Settings): Promise<string> {
    return new Templates(new ObsidianStore(this.app), settings).renderText(settings.zoteroDataDirectory, context);
  }

  async openAnnotationNotes(contexts: AnnotationContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    try {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const settings = structuredClone(this.settings);
        const exporter = new AnnotationExporter(new ObsidianStore(this.app), settings, createAssetLoader(settings, snapshot.source), propertyErrorDecision(this.app));
        const destinations = await Promise.all(contexts.map(context => exporter.destination(structuredClone(context))));
        if (settings.annotationNoteModality === 'aggregate') validateAggregateDestinations(destinations.map(destination => ({ path: destination.path, context: destination.context! })));
        const paths = [...new Set(destinations.map(destination => destination.path))];
        if (!await confirmBulkOpen(this.app, 'Open annotation notes', paths.length, this.settings.bulkOpenWarningThreshold,
          `Open ${paths.length} annotation notes in Obsidian tabs. Missing notes may need to be created. Opening many tabs can slow Obsidian.`)) return;
        const missing = destinations.filter(destination => !this.app.vault.getAbstractFileByPath(destination.path));
        if (missing.length) {
          let relationships = structuredClone(settings.noteRelationships);
          if (!this.settings.autoCreateAnnotationNote) {
            const choice = await confirmCreateAnnotationNote(this.app, [...new Set(missing.map(destination => destination.path))], missing.map(destination => destination.context!), settings, snapshot);
            if (!choice) return;
            relationships = choice.relationships;
            if (choice.always) { this.settings.autoCreateAnnotationNote = true; await this.saveSettings(); }
          }
          // Notes created while the prompt was open must also be opened without replacement.
          const result = await exporter.export(missing.map(destination => destination.context!), { createOnly: true, relationships, catalog: snapshot.catalog, source: snapshot.source });
          if (result.errors.length) throw new Error(result.errors.join('\n'));
          if (result.warnings.length) this.report('Annotation note details', result.warnings);
          if (result.cancelled) return;
        }
        for (const path of paths) {
          const file = this.app.vault.getAbstractFileByPath(path);
          if (!(file instanceof TFile)) throw new Error(`No annotation note file at ${path}.`);
          await this.app.workspace.getLeaf('tab').openFile(file);
        }
      });
    } catch (error) { this.report('Open annotation notes', [errorMessage(error)]); }
  }

  async copyAnnotationNotes(contexts: AnnotationContext[], snapshot: WorkbenchSnapshot, fullNotes: boolean): Promise<void> {
    try {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const settings = structuredClone(this.settings);
        const exporter = new AnnotationExporter(new ObsidianStore(this.app), settings, createAssetLoader(settings, snapshot.source), propertyErrorDecision(this.app));
        const annotationNotes: string[] = [], warnings: string[] = [];
        const processing = exporter.propertyProcessing(warnings);
        if (fullNotes && settings.annotationNoteModality === 'aggregate') {
          const operation = new NoteOperations(new ObsidianStore(this.app), settings, snapshot.catalog, { source: snapshot.source, loadAssets: exporter.loadAssets, decidePropertyError: propertyErrorDecision(this.app) });
          const result = await operation.renderClipboardAggregates(contexts.map(context => ({ kind: 'annotation', context: structuredClone(context) })), processing);
          annotationNotes.push(...result.notes); warnings.push(...result.warnings);
        } else for (const context of contexts) {
          const result = fullNotes ? await exporter.renderMarkdown(structuredClone(context), processing) : await exporter.renderClipboardBody(structuredClone(context));
          annotationNotes.push(result.text); warnings.push(...result.warnings);
        }
        clipboard.writeText(annotationNotes.join('\n\n---\n\n'));
        new Notice(`${annotationNotes.length} ${fullNotes ? 'annotation notes' : 'annotations'} copied to clipboard.`);
        if (warnings.length) this.report('Clipboard generation details', warnings);
      });
    } catch (error) { if (!(error instanceof NoteOperationCancelled)) this.report('Copy annotations to clipboard', [errorMessage(error)]); }
  }

  async openZoteroTargets(contexts: NoteLinkContext[], kind: ZoteroOpenKind): Promise<void> {
    try {
      await this.session.run(async () => {
        const plan = planZoteroOpen(contexts, kind);
        if (plan.unavailableReason) throw new Error(plan.unavailableReason);
        if (!plan.count) return;
        const description = kind === 'annotations'
          ? `Open ${plan.count} annotations in ${plan.count} Zotero attachment readers. Opening many documents can slow Zotero.`
          : `Select ${plan.count} distinct references together in the Zotero library. This replaces Zotero's current item selection.`;
        if (!await confirmBulkOpen(this.app, `Open ${kind} in Zotero`, plan.count, this.settings.bulkOpenWarningThreshold, description)) return;
        for (const uri of plan.uris) await shell.openExternal(uri);
      });
    } catch (error) { this.report('Open in Zotero', [errorMessage(error)]); }
  }

  annotationAction(action: AnnotationAction, contexts: AnnotationContext[], snapshot: WorkbenchSnapshot, presentation: ActionPresentation): void {
    const targets = structuredClone(contexts);
    const captured = structuredClone(presentation);
    if (action === 'delete') {
      void this.reviewAnnotations({ kind: 'delete' }, targets, snapshot, captured);
      return;
    }
    // The catalog stays tied to its source; output settings belong to this new action.
    // Capture once so edits in another window cannot change an open dialog's export.
    const actionSettings = structuredClone(this.settings);
    const directory = this.exportDirectory || (action === 'export' ? desktopApp.getPath('documents') : '');
    new AnnotationActionDialog(this.app, action, targets, actionSettings, snapshot, { directory, ...captured }, async (options, signal, progress) => {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const settings = action === 'export' && options.document.formatting?.includeImages === false ? { ...actionSettings, importImages: false } : actionSettings;
        const vault = new ObsidianStore(this.app);
        const exporter = new AnnotationExporter(vault, settings, createAssetLoader(settings, snapshot.source), propertyErrorDecision(this.app));
        if (action === 'annotation-notes') {
          const result = await exporter.export(targets, { ...options, catalog: snapshot.catalog, source: snapshot.source }, (done, total) => progress(`${done} / ${total}`), signal);
          for (const error of result.errors) console.error('[Zotero Atomic Fusion]', error);
          for (const warning of result.warnings) console.warn('[Zotero Atomic Fusion]', warning);
          const summary = `${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped, ${result.errors.length} failed${result.cancelled ? ' (stopped)' : ''}.`;
          new Notice(summary, 8000);
          if (result.errors.length || result.warnings.length) this.report('Annotation note export', [summary, ...result.errors, ...result.warnings]);
        } else {
          progress('Rendering annotations…');
          const result = await exportDocument(vault, exporter, settings, targets, options.document, printPDF, signal, captured.table.rows);
          this.exportDirectory = options.document.base.trim(); this.app.saveLocalStorage(EXPORT_DIRECTORY_KEY, this.exportDirectory);
          new Notice(`Created ${result.path}`, 8000);
          if (result.warnings.length) this.report('Export details', result.warnings);
        }
      });
    }).open();
  }

  private async reviewAnnotations(operation: ZoteroDescriptorTagOrDeleteWrite, targets: AnnotationContext[], snapshot: WorkbenchSnapshot, presentation: ActionPresentation): Promise<void> {
    let refresh = false;
    try {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const endpoint = snapshot.settings.endpoint;
        let writer = this.writers.get(endpoint);
        if (!writer) { writer = new AnnotationWriter(this.writeClient(endpoint)); this.writers.set(endpoint, writer); }
        const activeWriter = writer;
        const deleting = operation.kind === 'delete';
        await reviewOperation(this.app, {
          renderMarkdown: snapshot.settings.renderMarkdown,
          title: deleting ? 'Delete annotations in Zotero' : 'Review descriptor tag changes',
          summary: `${targets.length} ${targets.length === 1 ? 'annotation' : 'annotations'} · ${presentation.targetLabel}`,
          description: deleting ? 'Deletion is permanent; annotations are not moved to the trash. References, PDFs, and generated notes are kept.' : 'Review the tags before and after this change. Other tags are kept.',
          confirmLabel: deleting ? 'Permanently delete' : 'Apply descriptor tag changes', destructive: deleting,
          prepare: async (signal, progress) => annotationReview(await activeWriter.review(targets, operation, signal,
            (done, total) => progress(`Reading annotations: ${done} of ${total}…`)), presentation.targetLabel),
          apply: async (review, signal, progress) => {
            refresh = true; this.session.invalidate();
            const outcomes = await activeWriter.apply(review, undefined, signal, progress);
            return annotationResults(review, outcomes, signal.aborted);
          },
        });
      });
    } catch (error) { this.report('Zotero operation could not start', [errorMessage(error)]); }
    finally {
      if (refresh) {
        try { await this.session.refresh(); }
        catch (error) { this.report('Refresh required', [`The Zotero operation finished, but refreshing failed: ${errorMessage(error)}. Refresh before starting another operation.`]); }
      }
    }
  }

  report(title: string, messages: string[]): void {
    const modal = new Modal(this.app);
    modal.titleEl.setText(title);
    for (const message of messages) modal.contentEl.createEl('p', { text: message });
    new ButtonComponent(modal.contentEl).setButtonText('Close').onClick(() => modal.close());
    modal.open();
  }
}
