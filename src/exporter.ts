import type { AssetLoader } from './assets';
import { noteOrigin } from './backlinks';
import { renderNote } from './note';
import { NoteOperations, catalogForContexts, type NoteOperationOptions } from './note-operations';
import { PropertyProcessing, type PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import type { AnnotationContext, AnnotationNoteDestination, Catalog, MissingImagePolicy, NoteDestination, Settings, VaultStore, ZoteroSource } from './types';

export interface ExportResult<N extends NoteDestination = AnnotationNoteDestination> {
  notes: N[];
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  errors: string[];
  warnings: string[];
  cancelled: boolean;
}

export interface AnnotationExportOptions extends NoteOperationOptions { catalog?: Catalog; source?: ZoteroSource; }

/** Render annotation content; NoteOperations schedules and writes every note kind. */
export class AnnotationExporter {
  readonly templates: Templates;
  constructor(private readonly vault: VaultStore, private readonly settings: Settings, readonly loadAssets: AssetLoader, private readonly decidePropertyError?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
  }

  async destination(context: AnnotationContext, baseOverride?: string): Promise<AnnotationNoteDestination> {
    return this.templates.annotationDestination(context, this.settings, baseOverride);
  }

  async renderEntry(context: AnnotationContext, base: string, policy: MissingImagePolicy = this.settings.missingImagePolicy, warnings: string[] = [], notePath?: string) {
    const scope = { ...context, annotation: { ...context.annotation, image: null as AnnotationContext['annotation']['image'] },
      annotationsBase: base, assets: [] as { key: string; kind: string; path: string; extension: string }[] };
    const assets = await this.loadAssets(context, await this.templates.renderText(this.settings.zoteroDataDirectory, scope), policy === 'export'
      ? error => { warnings.push(`${context.reference.citationKey || context.zt.attachmentKey} / ${context.zt.itemKey}: ${error.message} Continuing without this image.`); } : undefined);
    const files = new Map<string, Uint8Array>();
    for (const asset of assets) {
      const details = { key: asset.key, kind: asset.kind, extension: asset.extension };
      const parentPath = notePath ?? context.annotation.vaultNotePath ?? (await this.destination(context, base)).path;
      const path = await this.templates.assetDestination(scope, this.settings, details, parentPath);
      if (files.has(path) && !Buffer.from(files.get(path)!).equals(asset.bytes)) throw new Error(`Different assets render to ${path}.`);
      files.set(path, asset.bytes); scope.assets.push({ ...details, path });
      if (asset.kind === 'image') scope.annotation.image = { path };
    }
    return { body: await this.templates.renderTextTemplate('body', this.settings, scope), scope, files };
  }

  propertyProcessing(warnings: string[] = []): PropertyProcessing {
    return new PropertyProcessing(this.settings.propertyErrorPolicy, warnings, this.decidePropertyError);
  }

  async renderClipboardBody(context: AnnotationContext): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [], destination = await this.destination(context);
    const entry = await this.renderEntry({ ...destination.context!, origin: noteOrigin(destination.context!, destination.path, 'annotation', destination.title) },
      destination.annotationsBase!, this.settings.missingImagePolicy, warnings);
    return { text: entry.body, warnings };
  }

  async renderMarkdown(context: AnnotationContext, operation?: PropertyProcessing): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [], processing = operation ?? this.propertyProcessing(warnings);
    if (this.settings.annotationNoteModality === 'aggregate') {
      const coordinator = new NoteOperations(this.vault, this.settings, catalogForContexts([context]), { loadAssets: this.loadAssets, decidePropertyError: this.decidePropertyError });
      const result = await coordinator.renderClipboardAggregates([{ kind: 'annotation', context }], processing);
      return { text: result.notes[0]!, warnings: [...warnings, ...result.warnings] };
    }
    const destination = await this.destination(context);
    const entry = await this.renderEntry({ ...destination.context!, origin: noteOrigin(destination.context!, destination.path, 'annotation', destination.title) },
      destination.annotationsBase!, this.settings.missingImagePolicy, warnings);
    const properties = await this.templates.properties(this.settings, entry.scope, processing);
    const coordinator = new NoteOperations(this.vault, this.settings, catalogForContexts([context]), { loadAssets: this.loadAssets, decidePropertyError: this.decidePropertyError });
    const links = await coordinator.forwardProperties({ kind: 'annotation', context }, processing, Object.keys(properties));
    return { text: renderNote(undefined, { body: entry.body, properties: { ...properties, ...links } }), warnings };
  }

  async export(contexts: AnnotationContext[], options: AnnotationExportOptions = {}, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult> {
    const operation = new NoteOperations(this.vault, this.settings, options.catalog ?? catalogForContexts(contexts),
      { loadAssets: this.loadAssets, source: options.source, decidePropertyError: this.decidePropertyError });
    const result = await operation.execute(contexts.map(context => ({ kind: 'annotation', context })), options, onProgress, signal);
    return { ...result, notes: result.notes.filter(note => note.kind === 'annotation').map(note => ({ path: note.path, title: note.title, context: note.context as AnnotationContext })) };
  }
}
