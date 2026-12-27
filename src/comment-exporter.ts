import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CitationNoteExporter, citationNotePropertyNames, type CitationBacklinkRequest } from './citation-notes';
import { commentMarkdown } from './comment-content';
import type { ExportResult } from './exporter';
import { LinkedNotes } from './linked-notes';
import { noteOrigin, renderBacklink } from './backlinks';
import { LinkRelationshipStore } from './link-relationships';
import { resolveNoteLinks } from './note-links';
import { renderNote } from './note';
import { resolveVaultPath } from './paths';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { referenceIdentity } from './reference-records';
import { Templates } from './templates';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, libraryKey, type Catalog, type CommentContext, type NoteDestination, type Settings, type VaultStore, type ZoteroSource } from './types';

export interface CommentDestination extends NoteDestination { context: CommentContext; }
export interface CommentExportOptions { createOnly?: boolean; updateOnly?: boolean; baseOverride?: string; citationNotes?: boolean; }

/** Comment outputs share destinations, properties, linked notes, and Citation-note infrastructure. */
export class CommentExporter {
  readonly templates: Templates;
  private linked: LinkedNotes;
  private markdownOperation?: PropertyProcessing;
  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly catalog: Catalog,
    private readonly source: ZoteroSource, private readonly typed?: TypedNoteIntegration, private readonly decide?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
    this.linked = new LinkedNotes(vault, this.templates, typed);
  }
  destination(context: CommentContext, baseOverride?: string): Promise<CommentDestination> {
    return this.templates.commentDestination(context, this.settings, baseOverride);
  }
  async renderContent(context: CommentContext, inlineImages = false, warnings: string[] = []) {
    const files = new Map<string, Uint8Array>(), replacements = new Map<string, string>();
    const embeddedImages = new Set<string>();
    const keys = new Set<string>();
    commentMarkdown(context.comment.note, ({ key }) => { keys.add(key); return ''; });
    for (const key of keys) {
      try {
        if (!this.settings.importImages) { replacements.set(key, ''); continue; }
        const item = this.catalog.items.find(record => libraryKey(record.library, record.key) === libraryKey(context.raw.comment.library, key)
          && record.data.itemType === 'attachment' && record.data.linkMode === 'embedded_image' && record.data.parentItem === context.zt.itemKey && !record.data.deleted);
        if (!item) throw new Error(`Embedded image ${key} is unavailable in this Comment note.`);
        const url = new URL(await this.source.attachmentFileURL(item));
        if (url.protocol !== 'file:' || url.hostname && url.hostname !== 'localhost') throw new Error(`Embedded image ${key} is not a local file.`);
        const file = fileURLToPath(url), extension = extname(file).slice(1).toLowerCase();
        if (!['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'].includes(extension)) throw new Error(`Unsupported embedded image format: ${extension}`);
        const bytes = await readFile(file);
        const path = resolveVaultPath(`${context.zt.libraryIdentity}/${context.zt.itemKey}/${key}`, `${context.commentsBase || this.settings.commentsBase}/_assets`, extension, this.settings.maxFilenameLength);
        files.set(path, bytes);
        const uri = `data:image/${extension === 'jpg' ? 'jpeg' : extension};base64,${bytes.toString('base64')}`;
        if (inlineImages) embeddedImages.add(uri);
        replacements.set(key, inlineImages ? `![Note image](${uri})` : `![[${path}]]`);
      } catch (error) {
        if (this.settings.missingImagePolicy === 'abort') throw error;
        warnings.push(errorMessage(error)); replacements.set(key, `[Image ${key} unavailable]`);
      }
    }
    const scope = { ...context, comment: { ...context.comment, note: commentMarkdown(context.comment.note, ({ key }) => replacements.get(key) ?? '') } };
    return { scope, files, embeddedImages };
  }
  async renderEntry(context: CommentContext, inlineImages = false, warnings: string[] = []) {
    const entry = await this.renderContent(context, inlineImages, warnings);
    return { ...entry, body: await this.templates.renderTextTemplate('commentBody', this.settings, entry.scope) };
  }
  private async render(context: CommentContext, processing: PropertyProcessing, warnings: string[], inlineImages = false, signal?: AbortSignal) {
    const entry = await this.renderEntry(context, inlineImages, warnings);
    const profiles = await this.linked.validateProfiles(this.settings.commentNoteLinks, processing);
    const links = await resolveNoteLinks(profiles, entry.scope,
      (text, scope) => this.templates.renderText(text, scope), target => this.linked.resolveTypedTarget(target), processing, signal);
    const properties = await this.templates.noteProperties('comment', this.settings, entry.scope, links, processing);
    return { ...entry, properties, links, profiles };
  }
  propertyProcessing(warnings: string[] = []): PropertyProcessing {
    return new PropertyProcessing(this.settings.propertyErrorPolicy, warnings, this.decide);
  }
  async renderMarkdown(context: CommentContext, operation?: PropertyProcessing): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [], processing = operation ?? this.propertyProcessing(warnings);
    if (this.markdownOperation !== processing) {
      this.templates.profileStore.reset();
      this.linked = new LinkedNotes(this.vault, this.templates, this.typed);
      this.markdownOperation = processing;
    }
    const entry = await this.render((await this.destination(context)).context, processing, warnings, true);
    return { text: renderNote(undefined, entry), warnings };
  }
  async export(contexts: CommentContext[], options: CommentExportOptions = {}, signal?: AbortSignal): Promise<ExportResult<CommentDestination>> {
    this.templates.profileStore.reset();
    this.linked = new LinkedNotes(this.vault, this.templates, this.typed);
    const relationships = new LinkRelationshipStore(this.vault);
    const result: ExportResult<CommentDestination> = { notes: [], created: 0, updated: 0, unchanged: 0, skipped: 0, errors: [], warnings: [], cancelled: false };
    const processing = new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.decide);
    const planned: CommentDestination[] = [];
    for (const context of new Map(contexts.map(context => [context.zt.stableID, context])).values()) {
      if (signal?.aborted) { result.cancelled = true; return result; }
      try { planned.push(await this.destination(context, options.baseOverride)); }
      catch (error) { result.errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`); }
    }
    const citationNotes = new CitationNoteExporter(this.vault, this.settings, this.typed, this.linked, this.decide);
    const reserved = new Set(planned.map(note => note.path));
    const citationPlan = await citationNotes.plan(planned.map(note => note.context), { reservedPaths: reserved }, signal);
    if (citationPlan.errors.length || citationPlan.cancelled) { result.errors.push(...citationPlan.errors); result.cancelled = citationPlan.cancelled; return result; }
    citationPlan.notes.forEach(note => reserved.add(note.path));
    const backlinks: CitationBacklinkRequest[] = [], successful = new Set<string>();
    const writtenAssets = new Map<string, Uint8Array>();
    for (const destination of planned) {
      if (signal?.aborted) { result.cancelled = true; break; }
      const { path, context } = destination;
      try {
        if (planned.filter(note => note.path === path).length > 1) throw new Error(`Multiple child notes render to ${path}. Choose distinct filenames.`);
        const exists = this.vault.exists(path);
        if (options.createOnly && exists || options.updateOnly && !exists) { result.skipped++; continue; }
        const origin = noteOrigin(context, path);
        const entry = await this.render({ ...context, origin }, processing, result.warnings, false, signal);
        const backlinkFailures = processing.failures;
        const backlink = await renderBacklink(this.templates, this.settings.commentBacklinkProperty, this.settings.commentBacklinkDisplayTitle,
          entry.scope, path, citationNotePropertyNames(this.settings), processing);
        const backlinkFailed = backlinkFailures !== processing.failures;
        for (const [asset, bytes] of entry.files) {
          if (reserved.has(asset)) throw new Error(`An image collides with a generated note: ${asset}`);
          const previous = writtenAssets.get(asset);
          if (previous && !Buffer.from(previous).equals(bytes)) throw new Error(`Different images render to ${asset}.`);
          if (this.vault.exists(asset) && !Buffer.from(await this.vault.readBinary(asset)).equals(bytes)) throw new Error(`Image destination contains different content: ${asset}`);
        }
        const linkedWrites = await this.linked.prepare(entry.links.targets, path, new Set([...reserved, ...entry.files.keys(), ...writtenAssets.keys()]), signal, processing);
        const old = exists ? await this.vault.read(path) : undefined, text = renderNote(old, entry, this.settings.commentPreserveUnmanagedFields);
        if (signal?.aborted) { result.cancelled = true; break; }
        for (const [asset, bytes] of entry.files) { if (!this.vault.exists(asset)) await this.vault.createBinary(asset, bytes); writtenAssets.set(asset, bytes); }
        if (!exists) { await this.vault.create(path, text); result.created++; }
        else if (old === text) result.unchanged++;
        else { await this.vault.process(path, current => renderNote(current, entry, this.settings.commentPreserveUnmanagedFields)); result.updated++; }
        result.notes.push(destination); successful.add(referenceIdentity(context));
        if (!backlinkFailed) backlinks.push({ origin, path: context.citationNote!.vaultNotePath!, backlink });
        await relationships.rememberOrigin(origin, Object.fromEntries(entry.links.properties));
        for (const write of linkedWrites) reserved.add(write.path);
        const failed = this.settings.commentNoteLinks.map(binding => binding.id).filter(id => !entry.profiles.some(profile => profile.id === id) || entry.links.failedBindings.has(id));
        await this.linked.writeAll(linkedWrites, origin, entry.profiles.map(profile => profile.id), failed);
      } catch (error) {
        result.errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`);
        if (error instanceof PropertyProcessingStopped || error instanceof LinkedNoteCreationCancelled) { result.cancelled = true; break; }
      }
    }
    if (!result.cancelled && !signal?.aborted) {
      if (options.citationNotes) {
        result.citationNotes = await citationNotes.exportPlan({ ...citationPlan, notes: citationPlan.notes.filter(note => successful.has(referenceIdentity(note.context))) },
          { noteBacklinks: backlinks, propertyProcessing: processing, reservedPaths: new Set([...planned.map(note => note.path), ...writtenAssets.keys()]) }, undefined, signal);
        result.errors.push(...result.citationNotes.errors); result.warnings.push(...result.citationNotes.warnings); result.cancelled = result.citationNotes.cancelled;
      } else for (const request of backlinks) if (this.vault.exists(request.path)) {
        try { await relationships.reconcile(request.origin, new Map([['corresponding', request.backlink ? [{ path: request.path, ...request.backlink }] : []]]), [], 'citation'); }
        catch (error) { result.errors.push(`${request.path}: ${errorMessage(error)}`); }
      }
    }
    return result;
  }
}
