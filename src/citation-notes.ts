import { referenceIdentity } from './reference-records';
import type { ExportResult } from './exporter';
import { LinkedNotes } from './linked-notes';
import { appendBacklinks, parseNote, renderNote, type Backlink } from './note';
import { noteOrigin } from './backlinks';
import { LinkRelationshipStore } from './link-relationships';
import { resolveNoteLinks } from './note-links';
import { referenceContext } from './note-destinations';
import { validateBacklinkProperty } from './properties';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, type Json, type NoteOrigin, type NoteLinkContext, type ReferenceContext, type Settings, type VaultStore } from './types';

export interface CorrespondingCitationNoteOptions {
  enabled: boolean;
  setAnnotationProperty: boolean;
  annotationProperty: string;
  addBacklinks: boolean;
  backlinkProperty: string;
  backlinkDisplayTitle: string;
}

export function defaultCorrespondingCitationNotes(settings: Settings): CorrespondingCitationNoteOptions {
  return { enabled: false, setAnnotationProperty: true, annotationProperty: 'reference-citation-note', addBacklinks: true,
    backlinkProperty: settings.correspondingCitationNoteBacklinkProperty, backlinkDisplayTitle: settings.correspondingCitationNoteBacklinkDisplayTitle };
}

export function citationNotePropertyNames(settings: Settings): string[] {
  return [...settings.citationNoteProperties.map(row => row.name), ...settings.citationNoteLinks.map(profile => profile.propertyName),
    ...settings.citationNoteMetadataProperties.flatMap(profile => profile.properties.map(row => row.name))];
}

/** Preserve Liquid templates for per-annotation evaluation, including names that resolve to blank. */
export function correspondingCitationNoteOptions(options: CorrespondingCitationNoteOptions | undefined): CorrespondingCitationNoteOptions | undefined {
  return options?.enabled ? { ...options, annotationProperty: options.annotationProperty.trim() } : undefined;
}

/** Preserve workbench order while deduplicating parent references across attachments. */
export function citationNoteTargets(contexts: NoteLinkContext[]): { references: ReferenceContext[]; skipped: number } {
  const references = new Map<string, ReferenceContext>();
  const skipped = new Set<string>();
  for (const context of contexts) {
    const reference = referenceContext(context);
    if (!reference) { skipped.add('annotation' in context ? context.zt.stableID : referenceIdentity(context)); continue; }
    const id = referenceIdentity(context);
    if (references.has(id)) continue;
    references.set(id, reference);
  }
  return { references: [...references.values()], skipped: skipped.size };
}

export interface CitationNoteDestination { path: string; title: string; context: ReferenceContext; exists: boolean; }
export interface CitationNotePlan { notes: CitationNoteDestination[]; reservedPaths: string[]; skipped: number; errors: string[]; cancelled: boolean; }
export interface CitationBacklinkRequest { origin: NoteOrigin; path: string; backlink?: Backlink; }
export interface CitationNoteExportOptions {
  propertyProcessing?: PropertyProcessing;
  baseOverride?: string;
  preserveUnmanagedFields?: boolean;
  reservedPaths?: Set<string>;
  createOnly?: boolean;
  /** Backlinks from successfully written Annotation or Comment notes, with stable ownership. */
  noteBacklinks?: CitationBacklinkRequest[];
}

export class CitationNoteExporter {
  private readonly templates: Templates;

  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly typedNotes?: TypedNoteIntegration,
    private readonly sharedLinkedNotes?: LinkedNotes, private readonly decidePropertyError?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
  }

  async destination(context: ReferenceContext, baseOverride?: string): Promise<CitationNoteDestination> {
    const note = await this.templates.citationNoteDestination(context, this.settings, baseOverride);
    return { ...note, exists: this.vault.exists(note.path) };
  }

  async plan(contexts: NoteLinkContext[], options: CitationNoteExportOptions = {}, signal?: AbortSignal): Promise<CitationNotePlan> {
    const { references, skipped } = citationNoteTargets(contexts);
    const plan: CitationNotePlan = { notes: [], reservedPaths: [], skipped, errors: [], cancelled: false };
    const planned: CitationNoteDestination[] = [];
    const destinations = new Map<string, number>();
    for (const context of references) {
      if (signal?.aborted) { plan.cancelled = true; return plan; }
      try {
        const note = await this.destination(context, options.baseOverride);
        planned.push(note);
        destinations.set(note.path, (destinations.get(note.path) ?? 0) + 1);
      } catch (error) { plan.errors.push(`${context.zt.referenceKey}: ${errorMessage(error)}`); }
    }
    plan.reservedPaths = [...destinations.keys()];
    for (const note of planned) {
      if (destinations.get(note.path)! > 1) plan.errors.push(`${note.context.zt.referenceKey}: Multiple references render to ${note.path}. Give them distinct filenames in the template.`);
      else if (options.reservedPaths?.has(note.path)) plan.errors.push(`${note.context.zt.referenceKey}: A citation note collides with another output: ${note.path}`);
      else plan.notes.push(note);
    }
    return plan;
  }

  async export(contexts: NoteLinkContext[], options: CitationNoteExportOptions = {},
    onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<CitationNoteDestination>> {
    return this.exportPlan(await this.plan(contexts, options, signal), options, onProgress, signal);
  }

  async exportPlan(plan: CitationNotePlan, options: CitationNoteExportOptions = {},
    onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<CitationNoteDestination>> {
    const result: ExportResult<CitationNoteDestination> = { notes: [], created: 0, updated: 0, unchanged: 0, skipped: plan.skipped, errors: [...plan.errors], warnings: [], cancelled: plan.cancelled };
    const processing = options.propertyProcessing ?? new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.decidePropertyError);
    if (plan.skipped) result.warnings.push(`${plan.skipped} annotations have no parent reference and were skipped.`);
    if (plan.cancelled) return result;
    this.templates.profileStore.reset();
    const relationships = new LinkRelationshipStore(this.vault);
    const linkedNotes = this.sharedLinkedNotes ?? new LinkedNotes(this.vault, this.templates, this.typedNotes);
    let profiles;
    try { profiles = await linkedNotes.validateProfiles(this.settings.citationNoteLinks, processing); }
    catch (error) { result.errors.push(errorMessage(error)); result.cancelled = error instanceof PropertyProcessingStopped; return result; }
    const reserved = new Set([...plan.reservedPaths, ...options.reservedPaths ?? []]);
    const preserve = options.preserveUnmanagedFields ?? this.settings.citationNotePreserveUnmanagedFields;
    for (const [index, destination] of plan.notes.entries()) {
      if (signal?.aborted) { result.cancelled = true; break; }
      const { path, title, context } = destination;
      try {
        if (options.createOnly && this.vault.exists(path)) { result.unchanged++; result.notes.push({ path, title, context, exists: true }); continue; }
        if (options.reservedPaths?.has(path)) throw new Error(`A citation note collides with another output: ${path}`);
        const origin = noteOrigin(context, path, 'citation', title);
        const scope = { ...context, origin };
        const backlinks = [...options.noteBacklinks ?? []].filter(request => request.path === path);
        const body = await this.templates.renderTextTemplate('citationNoteBody', this.settings, scope);
        const links = await resolveNoteLinks(profiles, scope,
          (template, scope) => this.templates.renderText(template, scope), target => linkedNotes.resolveTypedTarget(target), processing, signal);
        const note = { body, properties: await this.templates.noteProperties('citation', this.settings, scope, links, processing) };
        const validBacklinks: CitationBacklinkRequest[] = [];
        for (const request of backlinks) {
          try { if (request.backlink) validateBacklinkProperty(request.backlink.property, Object.keys(note.properties)); validBacklinks.push(request); }
          catch (error) { await processing.failure(error, 'Citation-note backlink'); }
        }
        const linkedWrites = await linkedNotes.prepare(links.targets, path, reserved, signal, processing);
        const exists = this.vault.exists(path);
        if (options.createOnly && exists) { result.unchanged++; result.notes.push({ path, title, context, exists: true }); continue; }
        const oldText = exists ? await this.vault.read(path) : undefined;
        const render = (current?: string): string => {
          const properties = { ...note.properties };
          const previous = current ? (parseNote(current).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json> : {};
          for (const request of validBacklinks) {
            const name = request.backlink?.property;
            if (name && Object.hasOwn(previous, name)) Object.defineProperty(properties, name, {
              value: appendBacklinks(previous[name], [], name), enumerable: true, writable: true, configurable: true,
            });
          }
          return renderNote(current, { ...note, properties }, preserve);
        };
        const text = render(oldText);
        const sameContent = oldText !== undefined && parseNote(oldText).body.trim() === parseNote(text).body.trim()
          && JSON.stringify(parseNote(oldText).document.toJS()) === JSON.stringify(parseNote(text).document.toJS());
        if (signal?.aborted) { result.cancelled = true; break; }
        if (!exists) { await this.vault.create(path, text); result.created++; }
        else if (sameContent) result.unchanged++;
        else { await this.vault.process(path, render); result.updated++; }
        result.notes.push({ path, title, context, exists: true });
        await relationships.rememberOrigin(origin, Object.fromEntries(links.properties));
        for (const request of validBacklinks) await relationships.reconcile(request.origin,
          new Map([['corresponding', request.backlink ? [{ path, ...request.backlink }] : []]]), [], 'citation');
        const failed = this.settings.citationNoteLinks.map(binding => binding.id).filter(id => !profiles.some(profile => profile.id === id) || links.failedBindings.has(id));
        await linkedNotes.writeAll(linkedWrites, origin, profiles.map(profile => profile.id), failed);
      } catch (error) {
        if (error instanceof LinkedNoteCreationCancelled) { result.cancelled = true; break; }
        result.errors.push(`${context.zt.referenceKey}: ${errorMessage(error)}`);
        if (error instanceof PropertyProcessingStopped) { result.cancelled = true; break; }
      } finally { onProgress?.(index + 1, plan.notes.length); }
    }
    return result;
  }
}
