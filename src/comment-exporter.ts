import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { commentMarkdown } from './comment-content';
import type { ExportResult } from './exporter';
import { noteOrigin } from './backlinks';
import { renderNote } from './note';
import { NoteOperations, type NoteOperationOptions } from './note-operations';
import { PropertyProcessing, type PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import { errorMessage, libraryKey, type Catalog, type CommentContext, type NoteDestination, type Settings, type VaultStore, type ZoteroSource } from './types';

export interface CommentDestination extends NoteDestination { context: CommentContext; }
export interface CommentExportOptions extends NoteOperationOptions { catalog?: Catalog; }

/** Render Comment content without scheduling any related notes. */
export class CommentExporter {
  readonly templates: Templates;
  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly catalog: Catalog,
    readonly source: ZoteroSource, private readonly decide?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
  }
  destination(context: CommentContext, baseOverride?: string): Promise<CommentDestination> {
    return this.templates.commentDestination(context, this.settings, baseOverride);
  }
  async renderContent(context: CommentContext, inlineImages = false, warnings: string[] = [], notePath?: string) {
    const files = new Map<string, Uint8Array>(), replacements = new Map<string, string>();
    const embeddedImages = new Set<string>();
    const keys = new Set<string>();
    commentMarkdown(context.comment.note, ({ key }) => { keys.add(key); return ''; });
    for (const key of keys) {
      let bytes: Buffer, extension: string;
      try {
        if (!this.settings.importImages) { replacements.set(key, ''); continue; }
        const item = this.catalog.items.find(record => libraryKey(record.library, record.key) === libraryKey(context.raw.comment.library, key)
          && record.data.itemType === 'attachment' && record.data.linkMode === 'embedded_image' && record.data.parentItem === context.zt.itemKey && !record.data.deleted);
        if (!item) throw new Error(`Embedded image ${key} is unavailable in this Comment note.`);
        const url = new URL(await this.source.attachmentFileURL(item));
        if (url.protocol !== 'file:' || url.hostname && url.hostname !== 'localhost') throw new Error(`Embedded image ${key} is not a local file.`);
        const file = fileURLToPath(url); extension = extname(file).slice(1).toLowerCase();
        if (!['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'].includes(extension)) throw new Error(`Unsupported embedded image format: ${extension}`);
        bytes = await readFile(file);
      } catch (error) {
        if (this.settings.missingImagePolicy === 'abort') throw error;
        warnings.push(errorMessage(error)); replacements.set(key, `[Image ${key} unavailable]`); continue;
      }
      const uri = `data:image/${extension === 'jpg' ? 'jpeg' : extension};base64,${bytes.toString('base64')}`;
      if (inlineImages) { embeddedImages.add(uri); replacements.set(key, `![Note image](${uri})`); }
      else {
        const parentPath = notePath ?? context.comment.vaultNotePath ?? (await this.destination(context)).path;
        const path = await this.templates.assetDestination(context, this.settings, { key, kind: 'image', extension }, parentPath);
        const previous = files.get(path);
        if (previous && !Buffer.from(previous).equals(bytes)) throw new Error(`Different assets render to ${path}.`);
        files.set(path, bytes); replacements.set(key, `![[${path}]]`);
      }
    }
    const scope = { ...context, comment: { ...context.comment, note: commentMarkdown(context.comment.note, ({ key }) => replacements.get(key) ?? '') } };
    return { scope, files, embeddedImages };
  }
  async renderEntry(context: CommentContext, inlineImages = false, warnings: string[] = [], notePath?: string) {
    const entry = await this.renderContent(context, inlineImages, warnings, notePath);
    return { ...entry, body: await this.templates.renderTextTemplate('commentBody', this.settings, entry.scope) };
  }
  propertyProcessing(warnings: string[] = []): PropertyProcessing {
    return new PropertyProcessing(this.settings.propertyErrorPolicy, warnings, this.decide);
  }
  async renderClipboardBody(context: CommentContext): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [], destination = await this.destination(context);
    const entry = await this.renderEntry({ ...destination.context, origin: noteOrigin(destination.context, destination.path, 'comment', destination.title) }, true, warnings);
    return { text: entry.body, warnings };
  }
  async renderMarkdown(context: CommentContext, operation?: PropertyProcessing): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [], processing = operation ?? this.propertyProcessing(warnings);
    if (this.settings.commentNoteModality === 'aggregate') {
      const coordinator = new NoteOperations(this.vault, this.settings, this.catalog, { source: this.source, decidePropertyError: this.decide });
      const result = await coordinator.renderClipboardAggregates([{ kind: 'comment', context }], processing);
      return { text: result.notes[0]!, warnings: [...warnings, ...result.warnings] };
    }
    const destination = await this.destination(context);
    const entry = await this.renderEntry({ ...destination.context, origin: noteOrigin(destination.context, destination.path, 'comment', destination.title) }, true, warnings);
    const properties = await this.templates.noteProperties('comment', this.settings, entry.scope, processing);
    const coordinator = new NoteOperations(this.vault, this.settings, this.catalog, { source: this.source, decidePropertyError: this.decide });
    const links = await coordinator.forwardProperties({ kind: 'comment', context }, processing, Object.keys(properties));
    return { text: renderNote(undefined, { ...entry, properties: { ...properties, ...links } }), warnings };
  }
  async export(contexts: CommentContext[], options: CommentExportOptions = {}, signal?: AbortSignal): Promise<ExportResult<CommentDestination>> {
    const operation = new NoteOperations(this.vault, this.settings, options.catalog ?? this.catalog,
      { source: this.source, decidePropertyError: this.decide });
    const result = await operation.execute(contexts.map(context => ({ kind: 'comment', context })), options, undefined, signal);
    return { ...result, notes: result.notes.filter(note => note.kind === 'comment').map(note => ({ path: note.path, title: note.title, context: note.context as CommentContext })) };
  }
}
