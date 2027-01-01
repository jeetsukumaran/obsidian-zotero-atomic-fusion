import { createAssetLoader, type AssetLoader } from './assets';
import { backlinkLink, noteOrigin, BACKLINK_PROPERTIES } from './backlinks';
import { AnnotationExporter, type ExportResult } from './exporter';
import { CommentExporter } from './comment-exporter';
import { buildMetadataNodes, MetadataNotes, type MetadataNode, type MetadataNotePlan, type MetadataNoteReplacement, type MetadataNoteWrite } from './metadata-notes';
import { appendBacklinks, parseNote, renderNote, updateNoteProperties, updateProperties } from './note';
import { aggregateNoteScope, referenceContext } from './note-destinations';
import { NoteOperationCancelled, noteDefinitionLocation, withNoteContext } from './note-errors';
import { loadNoteRelationships, NOTE_KIND_LABELS, relationshipID, type NoteRelationship } from './note-relationships';
import { validateBacklinkProperty } from './properties';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { referenceIdentity } from './reference-records';
import { Templates } from './templates';
import { projectItemContexts } from './workbench/items';
import { errorMessage, libraryKey, stringValue, type AnnotationContext, type Catalog, type CommentContext, type Json, type MissingImagePolicy,
  type NoteDestination, type NoteKind, type NoteLinkContext, type NoteOrigin, type ReferenceContext, type Settings, type VaultStore, type ZoteroRecord, type ZoteroSource } from './types';

export type NoteRoot = { kind: 'annotation'; context: AnnotationContext }
  | { kind: 'comment'; context: CommentContext }
  | { kind: 'citation'; context: ReferenceContext }
  | { kind: 'descriptor'; id: string }
  | { kind: 'collection'; id: string };

export interface NoteOperationOptions {
  relationships?: NoteRelationship[];
  baseOverride?: string;
  createOnly?: boolean;
  updateOnly?: boolean;
  linksOnly?: boolean;
  preserveUnmanagedFields?: boolean;
  missingImagePolicy?: MissingImagePolicy;
}

export interface NoteOperationDependencies {
  loadAssets?: AssetLoader;
  source?: ZoteroSource;
  decidePropertyError?: PropertyErrorDecision;
  metadataReplacement?: MetadataNoteReplacement;
}

export interface OperationNote extends NoteDestination {
  id: string;
  kind: NoteKind;
  context: object;
  origin: NoteOrigin;
  primary: boolean;
  canCreate: boolean;
  regenerate: boolean;
  existedAtPlan: boolean;
  request: NoteRoot;
  metadata?: MetadataNotePlan;
  requiredBy: Set<string>;
}

interface RelationshipTarget { path: string; property: string; link: string; }

interface PlannedRelationship {
  origin: OperationNote;
  owner: OperationNote;
  row: NoteRelationship;
  targets: Array<{ note: OperationNote; forward?: RelationshipTarget; backward?: RelationshipTarget }>;
  failed: boolean;
}

export interface NoteOperationPlan {
  notes: OperationNote[];
  roots: OperationNote[];
  relationships: PlannedRelationship[];
  metadataWrites: MetadataNoteWrite[];
  preview: Record<NoteKind, number> & { roots: number; destinations: number };
  errors: string[];
  warnings: string[];
  skipped: number;
  cancelled: boolean;
  options: NoteOperationOptions;
}

/** A count preview does not contain the content and relationships required for execution. */
export type NoteOperationPreview = Pick<NoteOperationPlan, 'notes' | 'preview' | 'errors' | 'cancelled' | 'options'>;

/** Separate content generation from possible property or link updates, counting each file once. */
export function summarizeNoteOperation(plan: Pick<NoteOperationPlan, 'notes' | 'options'>): { content: OperationNote[]; other: OperationNote[] } {
  const paths = new Map<string, { note: OperationNote; content: boolean }>();
  for (const note of plan.notes) {
    const content = note.regenerate && (!plan.options.linksOnly || !note.existedAtPlan);
    const previous = paths.get(note.path);
    if (!previous || content && !previous.content) paths.set(note.path, { note, content });
  }
  const summary: { content: OperationNote[]; other: OperationNote[] } = { content: [], other: [] };
  for (const entry of paths.values()) summary[entry.content ? 'content' : 'other'].push(entry.note);
  return summary;
}

interface RenderedNote { body: string; properties: Record<string, Json>; files: Map<string, Uint8Array>; preserve: boolean; replaceAssets?: boolean; propertiesOnly?: boolean; }

/** Nest entry headings beneath the aggregate title without changing fenced code. */
function aggregateEntry(body: string, heading: string): string {
  let fence = '';
  const lines = body.trim().split('\n').map(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = '';
      return line;
    }
    return fence ? line : line.replace(/^( {0,3})(#{1,5})(?=\s|$)/, '$1#$2');
  });
  if (!/^ {0,3}##\s/.test(lines[0] ?? '')) lines.unshift(`## ${heading.replace(/\s+/g, ' ').trim()}`, '');
  return lines.join('\n');
}

/** Standalone exporter calls retain supplied records; workbench actions pass their complete captured catalog. */
export function catalogForContexts(contexts: NoteLinkContext[]): Catalog {
  const records = new Map<string, ZoteroRecord>(), references = new Map<string, ReferenceContext>();
  const annotations: AnnotationContext[] = [], comments: CommentContext[] = [], collections = new Map<string, ZoteroRecord>();
  for (const context of contexts) {
    for (const record of Object.values(context.raw)) if (record) records.set(libraryKey(record.library, record.key), record);
    const reference = referenceContext(context);
    if (reference) references.set(referenceIdentity(reference), reference);
    if ('annotation' in context) annotations.push(context);
    if ('comment' in context) comments.push(context);
    for (const collection of context.collections) if (typeof collection.key === 'string') {
      const library = context.raw.reference?.library ?? ('annotation' in context ? context.raw.annotation.library : undefined);
      collections.set(libraryKey(library, collection.key), { key: collection.key, version: 0, library, data: collection });
    }
  }
  return { partial: true, items: [...records.values()], references: [...references.values()], annotations, comments, collections: [...collections.values()], warnings: [] };
}

/** Expand only explicit roots, preflight every destination, then write notes and reconcile generated edges. */
export class NoteOperations {
  private readonly templates: Templates;
  private metadata: MetadataNotes;
  private readonly metadataNodes: MetadataNode[];
  private readonly metadataByID: ReadonlyMap<string, MetadataNode>;
  private readonly metadataByKind: Record<MetadataNode['kind'], readonly MetadataNode[]>;
  private readonly metadataOrder: ReadonlyMap<string, number>;
  private metadataOwners?: Record<MetadataNode['kind'], Map<string, MetadataNode[]>>;
  private referenceOwners?: Map<string, ReferenceContext[]>;
  private referenceOrder?: ReadonlyMap<ReferenceContext, number>;
  private readonly previewDestinations = new Map<string, OperationNote | undefined>();
  private readonly references: ReferenceContext[];
  private readonly annotations: AnnotationContext[];
  private readonly comments: CommentContext[];
  private readonly source: ZoteroSource;
  private readonly annotationsExporter: AnnotationExporter;
  private readonly commentsExporter: CommentExporter;

  private isAggregate(kind: NoteKind): boolean {
    return kind === 'annotation' ? this.settings.annotationNoteModality === 'aggregate'
      : kind === 'comment' && this.settings.commentNoteModality === 'aggregate';
  }

  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly catalog: Catalog,
    private readonly dependencies: NoteOperationDependencies = {}) {
    this.templates = new Templates(vault, settings);
    this.metadata = new MetadataNotes(vault, this.templates, settings, dependencies.metadataReplacement);
    const index = buildMetadataNodes(catalog, settings);
    this.metadataByKind = { descriptor: index.descriptors, collection: index.collections };
    this.metadataNodes = [...index.descriptors, ...index.collections];
    this.metadataByID = new Map(this.metadataNodes.map(node => [node.id, node]));
    this.metadataOrder = new Map(this.metadataNodes.map((node, index) => [node.id, index]));
    this.references = catalog.references;
    this.annotations = catalog.annotations;
    this.comments = catalog.comments ?? projectItemContexts(catalog, settings).comments;
    this.source = dependencies.source ?? { loadCatalog: async () => catalog,
      attachmentFileURL: async () => { throw new Error('The Zotero connection is required to read this attachment.'); } };
    this.annotationsExporter = new AnnotationExporter(vault, settings, dependencies.loadAssets ?? createAssetLoader(settings, this.source), dependencies.decidePropertyError);
    this.commentsExporter = new CommentExporter(vault, settings, catalog, this.source, dependencies.decidePropertyError);
  }

  metadataNodesFor(kind: MetadataNode['kind']): readonly MetadataNode[] { return this.metadataByKind[kind]; }

  /** Count distinct related note destinations for each row, independently of its choices. */
  async relationshipCounts(roots: readonly NoteRoot[], rows: readonly NoteRelationship[], signal?: AbortSignal): Promise<Map<string, number | null>> {
    const counts = new Map<string, number | null>(), resolved = this.previewDestinations;
    const processing = new PropertyProcessing('stop');
    for (const row of rows) {
      const paths = new Set<string>(); let unavailable = false;
      for (const root of roots) if (root.kind === row.origin) for (const candidate of this.candidates(root, row.destination)) {
        this.checkCancelled(signal);
        const id = this.rootID(candidate.request);
        try {
          if (!resolved.has(id)) resolved.set(id, await this.resolve(candidate.request, false, {}, processing, signal));
          const target = resolved.get(id);
          if (target) paths.add(target.path);
        } catch (error) {
          if (signal?.aborted || error instanceof NoteOperationCancelled) throw error;
          unavailable = true;
        }
      }
      counts.set(relationshipID(row), unavailable ? null : paths.size);
    }
    return counts;
  }

  /** Inspect the same destination fields when a root cannot produce a complete plan. */
  inspectMetadataDestination(node: MetadataNode, signal?: AbortSignal) { return this.metadata.inspectDestination(node, signal); }

  private rootID(root: NoteRoot): string {
    if (root.kind === 'descriptor' || root.kind === 'collection') return root.id;
    return `${root.kind}:${root.kind === 'citation' ? referenceIdentity(root.context) : root.context.zt.stableID}`;
  }

  private describe(root: NoteRoot): string {
    const definition = noteDefinitionLocation(root.kind);
    if (root.kind === 'descriptor' || root.kind === 'collection') {
      const node = this.metadataByID.get(root.id);
      return `${definition}, ${JSON.stringify(node?.name ?? root.id)} (${node?.libraryIdentity ?? root.id})`;
    }
    const { context } = root, reference = `${stringValue(context.reference.citationKey) || context.zt.referenceKey} (${context.zt.libraryIdentity}, ${context.zt.referenceKey})`;
    return `${definition}, Reference ${reference}${root.kind === 'citation' ? '' : `, ${root.kind} ${root.kind === 'annotation' ? stringValue(root.context.annotation.key) : root.context.comment.key}`}`;
  }

  private async resolve(root: NoteRoot, primary: boolean, options: NoteOperationOptions, processing: PropertyProcessing, signal?: AbortSignal): Promise<OperationNote | undefined> {
    this.checkCancelled(signal);
    const id = this.rootID(root), base = primary ? options.baseOverride : undefined;
    let destination: NoteDestination, context: object, metadata: MetadataNotePlan | undefined;
    if (root.kind === 'descriptor' || root.kind === 'collection') {
      const node = this.metadataByID.get(root.id);
      if (!node || node.kind !== root.kind) throw new Error(`The selected ${root.kind} is no longer in the catalog.`);
      metadata = await this.metadata.plan(node, processing, signal, { content: false });
      if (!metadata) return undefined;
      destination = metadata; context = metadata.scope;
    } else {
      const resolved = root.kind === 'annotation' ? await this.templates.annotationDestination(root.context, this.settings, base)
        : root.kind === 'comment' ? await this.templates.commentDestination(root.context, this.settings, base)
          : await this.templates.citationNoteDestination(root.context, this.settings, base);
      destination = resolved; context = resolved.context;
    }
    const origin: NoteOrigin = root.kind === 'annotation' || root.kind === 'comment' || root.kind === 'citation'
      ? noteOrigin(context as NoteLinkContext, destination.path, root.kind, destination.title)
      : { id, recordID: id, kind: root.kind, title: destination.title, vaultNotePath: destination.path, backlinkProperty: BACKLINK_PROPERTIES[root.kind] };
    return { ...destination, id, kind: root.kind, context: { ...context, origin }, origin, primary, canCreate: primary, regenerate: primary,
      existedAtPlan: this.vault.exists(destination.path), request: root, metadata, requiredBy: new Set() };
  }

  private recordID(context: NoteLinkContext, kind: 'citation' | 'annotation' | 'comment'): string {
    const record = kind === 'annotation' ? (context as AnnotationContext).raw.annotation : kind === 'comment' ? (context as CommentContext).raw.comment : context.raw.reference;
    return libraryKey(record?.library, record?.key ?? context.zt.referenceKey);
  }

  private ownerID(context: NoteLinkContext): string {
    return libraryKey(context.raw.reference?.library, context.zt.referenceKey);
  }

  /** Reuse membership indexes across roots while preserving catalog order. */
  private metadataForOwners(kind: MetadataNode['kind'], owners: readonly string[]): MetadataNode[] {
    if (!this.metadataOwners) {
      this.metadataOwners = { descriptor: new Map(), collection: new Map() };
      for (const node of this.metadataNodes) for (const owner of node.ownerIDs) {
        const index = this.metadataOwners[node.kind], records = index.get(owner) ?? [];
        records.push(node); index.set(owner, records);
      }
    }
    const index = this.metadataOwners[kind];
    if (owners.length === 1) return index.get(owners[0]!) ?? [];
    return [...new Set(owners.flatMap(owner => index.get(owner) ?? []))]
      .sort((a, b) => this.metadataOrder.get(a.id)! - this.metadataOrder.get(b.id)!);
  }

  private referencesForOwners(owners: readonly string[]): ReferenceContext[] {
    if (!this.referenceOwners) {
      this.referenceOwners = new Map();
      this.referenceOrder = new Map(this.references.map((reference, index) => [reference, index]));
      for (const reference of this.references) {
        const id = this.ownerID(reference), records = this.referenceOwners.get(id) ?? [];
        records.push(reference); this.referenceOwners.set(id, records);
      }
    }
    if (owners.length === 1) return this.referenceOwners.get(owners[0]!) ?? [];
    return [...new Set(owners.flatMap(owner => this.referenceOwners!.get(owner) ?? []))]
      .sort((a, b) => this.referenceOrder!.get(a)! - this.referenceOrder!.get(b)!);
  }

  private candidates(root: NoteRoot, destination: NoteRelationship['destination']): Array<{ request: NoteRoot; context?: NoteLinkContext }> {
    if (root.kind === 'descriptor' || root.kind === 'collection') {
      const node = this.metadataByID.get(root.id)!;
      if (destination === 'citation') return this.referencesForOwners(node.ownerIDs)
        .map(context => ({ request: { kind: 'citation', context }, context }));
      if (destination === 'annotation') return this.annotations.filter(context => node.memberIDs.annotations.includes(this.recordID(context, 'annotation'))
        || root.kind === 'descriptor' && node.memberIDs.references.includes(this.ownerID(context)))
        .map(context => ({ request: { kind: 'annotation', context }, context }));
      if (destination === 'comment') return this.comments.filter(context => node.memberIDs.comments.includes(this.recordID(context, 'comment'))
        || root.kind === 'descriptor' && node.memberIDs.references.includes(this.ownerID(context)))
        .map(context => ({ request: { kind: 'comment', context }, context }));
      const references = this.referencesForOwners(node.ownerIDs);
      return this.metadataForOwners(destination, node.ownerIDs).flatMap(other => references
        .filter(context => other.ownerIDs.includes(this.ownerID(context)))
        .map(context => ({ request: { kind: other.kind, id: other.id }, context })));
    }
    const context = root.context, owner = this.ownerID(context);
    if (destination === 'citation') {
      const reference = referenceContext(context);
      return reference ? [{ request: { kind: 'citation', context: reference }, context }] : [];
    }
    if (destination === 'annotation') return this.annotations.filter(annotation => this.ownerID(annotation) === owner)
      .map(annotation => ({ request: { kind: 'annotation', context: annotation }, context: annotation }));
    if (destination === 'comment') return this.comments.filter(comment => this.ownerID(comment) === owner)
      .map(comment => ({ request: { kind: 'comment', context: comment }, context: comment }));
    const memberKind = root.kind === 'annotation' ? 'annotations' : root.kind === 'comment' ? 'comments' : 'references';
    const metadata = destination === 'collection' || root.kind === 'citation' ? this.metadataForOwners(destination, [owner])
      : this.metadataByKind[destination].filter(node => node.memberIDs[memberKind].includes(this.recordID(context, root.kind))
        || node.memberIDs.references.includes(owner));
    return metadata.map(node => ({ request: { kind: node.kind, id: node.id }, context }));
  }

  private relationScope(origin: OperationNote, target: OperationNote, member?: NoteLinkContext): object {
    // A concrete record supplies Reference fields only for the relationship being rendered.
    const record = origin.metadata ? target.metadata ? member ?? {} : target.context : origin.context;
    const fields = target.context as Record<string, unknown>;
    const field = { annotation: 'annotation', comment: 'comment', citation: 'citationNote', descriptor: 'descriptorNote', collection: 'collectionNote' }[target.kind];
    const destinationFields = Object.hasOwn(fields, field) ? { [field]: fields[field] } : {};
    return { ...(target.metadata?.scope ?? {}), ...(origin.metadata?.scope ?? {}), ...record, ...destinationFields,
      origin: origin.origin, destination: target.origin };
  }

  private async appendTarget(relation: PlannedRelationship, target: OperationNote, member: NoteLinkContext | undefined, processing: PropertyProcessing): Promise<void> {
    const { origin, row } = relation, scope = this.relationScope(origin, target, member);
    const edge: PlannedRelationship['targets'][number] = { note: target };
    try {
      if (row.forwardLink) {
        const property = (await this.templates.renderText(row.forwardProperty, scope)).trim();
        if (property) edge.forward = { path: origin.path, property: validateBacklinkProperty(property),
          link: backlinkLink(target.path, await this.templates.renderText(row.forwardTitle, scope)) };
      }
      if (row.backlink) {
        const property = (await this.templates.renderText(row.backlinkProperty, scope)).trim();
        if (property) edge.backward = { path: target.path, property: validateBacklinkProperty(property),
          link: backlinkLink(origin.path, await this.templates.renderText(row.backlinkTitle, scope)) };
      }
    } catch (error) { relation.failed = true; await processing.failure(error, `Relationship ${relationshipID(row)}`); }
    relation.targets.push(edge);
  }

  async plan(roots: NoteRoot[], options: NoteOperationOptions = {}, signal?: AbortSignal): Promise<NoteOperationPlan> {
    return this.buildPlan(roots, options, signal, false);
  }

  /** Count scheduled destinations without preparing content or relationship properties. */
  async previewPlan(roots: NoteRoot[], options: NoteOperationOptions = {}, signal?: AbortSignal): Promise<NoteOperationPreview> {
    const { notes, preview, errors, cancelled, options: resolvedOptions } = await this.buildPlan(roots, options, signal, true);
    return { notes, preview, errors, cancelled, options: resolvedOptions };
  }

  private async buildPlan(roots: NoteRoot[], options: NoteOperationOptions, signal: AbortSignal | undefined, preview: boolean): Promise<NoteOperationPlan> {
    this.metadata = new MetadataNotes(this.vault, this.templates, this.settings, this.dependencies.metadataReplacement);
    const plan: NoteOperationPlan = { notes: [], roots: [], relationships: [], metadataWrites: [], errors: [], warnings: [], skipped: 0, cancelled: false, options: { ...options },
      preview: { annotation: 0, comment: 0, citation: 0, descriptor: 0, collection: 0, roots: 0, destinations: 0 } };
    const processing = new PropertyProcessing(this.settings.propertyErrorPolicy, plan.warnings, this.dependencies.decidePropertyError);
    const resolved = new Map<string, OperationNote | undefined>(), scheduled = new Map<string, OperationNote>();
    try {
      const rows = loadNoteRelationships(options.relationships ?? this.settings.noteRelationships);
      plan.options.relationships = rows;
      for (const root of new Map(roots.map(root => [this.rootID(root), root])).values()) {
        const note = await withNoteContext(this.describe(root), () => this.resolve(root, true, options, processing, signal));
        if (!note || options.createOnly && this.vault.exists(note.path) || options.updateOnly && !this.vault.exists(note.path)) { plan.skipped++; continue; }
        resolved.set(note.id, note);
        plan.roots.push(note); scheduled.set(note.id, note);
      }
      // Dependencies are never appended to this roots array, so expansion is exactly one hop.
      for (const root of plan.roots) for (const row of rows.filter(row => row.origin === root.kind)) {
        const relation: PlannedRelationship = { origin: root, owner: root, row, targets: [], failed: false };
        plan.relationships.push(relation);
        if (!row.forwardLink && !row.createDestination && !row.backlink) continue;
        for (const candidate of this.candidates(root.request, row.destination)) {
          this.checkCancelled(signal);
          const id = this.rootID(candidate.request);
          let target = resolved.get(id);
          if (!resolved.has(id)) {
            if (preview && this.previewDestinations.has(id)) {
              const cached = this.previewDestinations.get(id);
              target = cached ? { ...cached, existedAtPlan: this.vault.exists(cached.path), requiredBy: new Set() } : undefined;
            } else {
              target = await withNoteContext(`${this.describe(root.request)} → related ${NOTE_KIND_LABELS[row.destination]} notes`,
                () => this.resolve(candidate.request, false, options, processing, signal));
              if (preview) this.previewDestinations.set(id, target ? { ...target, requiredBy: new Set() } : undefined);
            }
            resolved.set(id, target);
          }
          if (!target) continue;
          if (row.createDestination || this.vault.exists(target.path)) {
            target.canCreate ||= row.createDestination;
            target.regenerate ||= row.createDestination && (!options.createOnly || !this.vault.exists(target.path));
            target.requiredBy.add(root.id); scheduled.set(target.id, target);
          }
          if (!preview) await this.appendTarget(relation, target, candidate.context, processing);
        }
      }
      if (!preview) for (const owner of plan.roots) {
        const members = [...scheduled.values()].filter(note => !note.primary && note.requiredBy.has(owner.id));
        for (const origin of members) for (const row of rows.filter(row => row.origin === origin.kind)) {
          const relation: PlannedRelationship = { origin, owner, row, targets: [], failed: false };
          plan.relationships.push(relation);
          if (!row.forwardLink && !row.backlink) continue;
          for (const candidate of this.candidates(origin.request, row.destination)) {
            const target = members.find(note => note.id === this.rootID(candidate.request));
            if (!target) continue;
            await this.appendTarget(relation, target, candidate.context, processing);
          }
        }
      }
      plan.notes = [...scheduled.values()];
      const ordinary = plan.notes.filter(note => !note.metadata), paths = new Map<string, OperationNote>();
      for (const note of ordinary) {
        const previous = paths.get(note.path);
        if (previous && previous.id !== note.id && !(previous.kind === note.kind && this.isAggregate(note.kind)
          && this.ownerID(previous.context as NoteLinkContext) === this.ownerID(note.context as NoteLinkContext))) {
          throw new Error(`Multiple ${previous.kind === note.kind ? `${note.kind} notes` : 'note kinds'} render to ${note.path}. Choose distinct filenames.`);
        }
        paths.set(note.path, note);
      }
      for (const note of plan.notes) if (note.metadata && paths.has(note.path)) {
        throw new Error(`Metadata note ${note.path}: destination collides with another generated note or asset.`);
      }
      if (!preview) {
        const regeneratePaths = new Set(plan.notes.filter(note => note.regenerate && (!options.linksOnly || !this.vault.exists(note.path))).map(note => note.path));
        for (const note of plan.notes) if (note.metadata) {
          note.metadata = await this.metadata.content(note.metadata, processing, signal, { body: regeneratePaths.has(note.path) || !this.vault.exists(note.path) });
        }
        plan.metadataWrites = await this.metadata.prepare(plan.notes.flatMap(note => note.metadata ? [note.metadata] : []),
          { primaryIDs: new Set(plan.notes.filter(note => note.regenerate && (!options.linksOnly || !this.vault.exists(note.path))).map(note => note.id)), reservedPaths: new Set(paths.keys()) });
      }
      const unique = new Map(plan.notes.map(note => [note.path, note]));
      for (const note of unique.values()) plan.preview[note.kind]++;
      plan.preview.roots = new Set(plan.roots.map(note => note.path)).size;
      plan.preview.destinations = unique.size - plan.preview.roots;
    } catch (error) {
      plan.cancelled = signal?.aborted === true || error instanceof NoteOperationCancelled || error instanceof PropertyProcessingStopped;
      if (!(error instanceof NoteOperationCancelled) && !signal?.aborted) plan.errors.push(errorMessage(error));
    }
    return plan;
  }

  /** Clipboard rendering uses exactly the planned forward edges, with no writes. */
  async forwardProperties(root: NoteRoot, processing?: PropertyProcessing, occupied: string[] = []): Promise<Record<string, string[]>> {
    const plan = await this.plan([root], { relationships: this.settings.noteRelationships.map(row => ({ ...row, createDestination: false, backlink: false })) });
    if (plan.cancelled) throw new NoteOperationCancelled();
    if (plan.errors.length) {
      if (processing) await processing.failure(new Error(plan.errors.join('\n')), 'Note relationships');
      else throw new Error(plan.errors.join('\n'));
    }
    const properties: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
    for (const relation of plan.relationships) if (relation.origin.primary && !relation.failed) for (const { forward } of relation.targets) if (forward) {
      if (occupied.includes(forward.property)) throw new Error(`Relationship property “${forward.property}” conflicts with a configured property in ${forward.path}.`);
      properties[forward.property] = appendBacklinks(properties[forward.property], [forward.link], forward.property);
    }
    return properties;
  }

  async execute(roots: NoteRoot[], options: NoteOperationOptions = {}, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<OperationNote>> {
    return this.executePlan(await this.plan(roots, options, signal), onProgress, signal);
  }

  private async render(note: OperationNote, options: NoteOperationOptions, processing: PropertyProcessing, warnings: string[]): Promise<RenderedNote> {
    if ((!note.regenerate || options.linksOnly) && this.vault.exists(note.path) && (note.kind === 'annotation' || note.kind === 'comment' || note.kind === 'citation')) {
      return { body: '', files: new Map<string, Uint8Array>(), preserve: true, propertiesOnly: true,
        properties: await this.templates.noteProperties(note.kind, this.settings, note.context as NoteLinkContext, processing) };
    }
    if (note.kind === 'annotation') {
      const context = note.context as AnnotationContext;
      const entry = await this.annotationsExporter.renderEntry(context, context.annotationsBase!, options.missingImagePolicy ?? this.settings.missingImagePolicy, warnings, note.path);
      return { body: entry.body, files: entry.files, replaceAssets: true, properties: await this.templates.properties(this.settings, entry.scope, processing), preserve: (note.primary ? options.preserveUnmanagedFields : undefined) ?? this.settings.preserveUnmanagedFields };
    }
    if (note.kind === 'comment') {
      const entry = await this.commentsExporter.renderEntry(note.context as CommentContext, false, warnings, note.path);
      return { body: entry.body, files: entry.files, properties: await this.templates.noteProperties('comment', this.settings, entry.scope, processing), preserve: (note.primary ? options.preserveUnmanagedFields : undefined) ?? this.settings.commentPreserveUnmanagedFields };
    }
    const context = note.context as ReferenceContext;
    return { body: await this.templates.renderTextTemplate('citationNoteBody', this.settings, context), files: new Map<string, Uint8Array>(),
      properties: await this.templates.noteProperties('citation', this.settings, context, processing), preserve: (note.primary ? options.preserveUnmanagedFields : undefined) ?? this.settings.citationNotePreserveUnmanagedFields };
  }

  private async renderAggregate(notes: OperationNote[], options: NoteOperationOptions, processing: PropertyProcessing, warnings: string[], inlineImages = false): Promise<RenderedNote> {
    const first = notes.find(note => note.primary) ?? notes[0]!;
    const preserve = (first.primary ? options.preserveUnmanagedFields : undefined) ?? (first.kind === 'annotation' ? this.settings.preserveUnmanagedFields : this.settings.commentPreserveUnmanagedFields);
    const properties = await this.aggregateProperties(notes, processing);
    const files = new Map<string, Uint8Array>(), entries: string[] = [];
    for (const note of notes) {
      const context = note.context as AnnotationContext | CommentContext;
      const entry = note.kind === 'annotation'
        ? await this.annotationsExporter.renderEntry(context as AnnotationContext, (context as AnnotationContext).annotationsBase!, options.missingImagePolicy ?? this.settings.missingImagePolicy, warnings, first.path)
        : await this.commentsExporter.renderEntry(context as CommentContext, inlineImages, warnings, first.path);
      for (const [path, bytes] of entry.files) {
        const previous = files.get(path);
        if (previous && !Buffer.from(previous).equals(bytes)) throw new Error(`Different assets render to ${path}.`);
        files.set(path, bytes);
      }
      const heading = note.kind === 'annotation' ? (context as AnnotationContext).annotation.heading : (context as CommentContext).comment.title;
      entries.push(aggregateEntry(entry.body, heading));
    }
    return { body: `# ${first.title.replace(/\s+/g, ' ').trim()}\n\n${entries.join('\n\n')}`, files, properties, preserve,
      replaceAssets: first.kind === 'annotation' };
  }

  private async aggregateProperties(notes: OperationNote[], processing: PropertyProcessing): Promise<Record<string, Json>> {
    const first = notes.find(note => note.primary) ?? notes[0]!;
    const mappings = first.kind === 'annotation' ? this.settings.aggregateAnnotationProperties : this.settings.aggregateCommentProperties;
    const members = notes.map(note => note.context as AnnotationContext | CommentContext);
    let properties: Record<string, Json> | undefined;
    for (const note of notes) {
      const context = note.context as AnnotationContext | CommentContext;
      if (note.title !== first.title) throw new Error(`Aggregate titles differ for ${first.path}. Include the distinguishing fields in the filename.`);
      const fields = await this.templates.renderProperties(mappings, aggregateNoteScope(context, members), this.settings, processing);
      if (properties && JSON.stringify(properties) !== JSON.stringify(fields)) throw new Error(`Aggregate properties differ for ${first.path}. Include the distinguishing fields in the filename.`);
      properties = fields;
    }
    return properties ?? {};
  }

  /** Render selected aggregate notes for the clipboard without writing notes or assets. */
  async renderClipboardAggregates(roots: NoteRoot[], processing: PropertyProcessing): Promise<{ notes: string[]; warnings: string[] }> {
    const plan = await this.plan(roots, { relationships: this.settings.noteRelationships.map(row => ({ ...row, createDestination: false, backlink: false })) });
    if (plan.cancelled) throw new NoteOperationCancelled();
    if (plan.errors.length) throw new Error(plan.errors.join('\n'));
    const groups = new Map<string, OperationNote[]>(), warnings = [...plan.warnings], notes: string[] = [];
    for (const note of plan.roots) {
      const group = groups.get(note.path) ?? []; group.push(note); groups.set(note.path, group);
    }
    for (const group of groups.values()) {
      const content = await this.renderAggregate(group, {}, processing, warnings, true);
      const properties = { ...content.properties };
      for (const relation of plan.relationships) if (group.includes(relation.origin) && !relation.failed) for (const { forward } of relation.targets) if (forward) {
        if (Object.hasOwn(content.properties, forward.property)) throw new Error(`Relationship property “${forward.property}” conflicts with a configured property in ${forward.path}.`);
        properties[forward.property] = appendBacklinks(properties[forward.property], [forward.link], forward.property);
      }
      notes.push(renderNote(undefined, { body: content.body, properties }));
    }
    return { notes, warnings };
  }

  async executePlan(plan: NoteOperationPlan, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<OperationNote>> {
    const result: ExportResult<OperationNote> = { notes: [], created: 0, updated: 0, unchanged: 0, skipped: plan.skipped,
      errors: [...plan.errors], warnings: [...plan.warnings], cancelled: plan.cancelled };
    if (plan.errors.length || plan.cancelled) return result;
    const processing = new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.dependencies.decidePropertyError);
    const rendered = new Map<string, RenderedNote>(), allAssets = new Map<string, Uint8Array>(), renderFailures = new Set<string>();
    const aggregateGroups = new Map<string, OperationNote[]>(), aggregateRendered = new Map<string, RenderedNote>(), processedAssets = new Set<string>();
    for (const note of plan.notes) if (this.isAggregate(note.kind)) {
      const group = aggregateGroups.get(note.path) ?? []; group.push(note); aggregateGroups.set(note.path, group);
    }
    const preserved = new Map<string, Set<string>>(), activeProperties = new Map<string, Set<string>>();
    const literalRelationshipProperties = (plan.options.relationships ?? []).flatMap(row => [row.forwardProperty, row.backlinkProperty])
      .map(name => name.trim()).filter(name => name && !name.includes('{{') && !name.includes('{%'));
    try {
      this.checkCancelled(signal);
      for (const note of plan.notes) {
        if (!note.canCreate && !this.vault.exists(note.path)) throw new Error(`Destination disappeared during planning: ${note.path}. Run the note operation again.`);
        const names = new Set<string>();
        for (const relation of plan.relationships) for (const edge of relation.targets) {
          if (edge.forward?.path === note.path) names.add(edge.forward.property);
          if (edge.backward?.path === note.path) names.add(edge.backward.property);
        }
        activeProperties.set(note.path, names);
        preserved.set(note.path, new Set([...names, ...literalRelationshipProperties]));
        if (note.metadata || note.primary && this.vault.exists(note.path) && plan.options.linksOnly) continue;
        let content: RenderedNote;
        try {
          const group = aggregateGroups.get(note.path) ?? [];
          const prior = aggregateRendered.get(note.path);
          const regenerating = group.filter(other => other.regenerate && (!plan.options.linksOnly || !this.vault.exists(other.path)));
          content = prior ?? (regenerating.length
            ? await this.renderAggregate(regenerating, plan.options, processing, result.warnings)
            : group.length ? { body: '', files: new Map<string, Uint8Array>(), preserve: true, propertiesOnly: true, properties: {} }
              : await this.render(note, plan.options, processing, result.warnings));
          if (group.length) aggregateRendered.set(note.path, content);
        }
        catch (error) {
          if (signal?.aborted || error instanceof NoteOperationCancelled || error instanceof PropertyProcessingStopped) throw error;
          const context = note.kind === 'annotation' ? note.context as AnnotationContext : undefined;
          const location = context ? `${context.reference.citationKey || context.zt.attachmentKey} / ${context.zt.itemKey}` : note.path;
          renderFailures.add(note.id); result.errors.push(`${location}: ${errorMessage(error)}`); continue;
        }
        for (const name of names) if (Object.hasOwn(content.properties, name)) throw new Error(`Relationship property “${name}” conflicts with a configured property in ${note.path}.`);
        rendered.set(note.id, content);
        if (processedAssets.has(note.path)) continue;
        processedAssets.add(note.path);
        for (const [path, bytes] of content.files) {
          if (plan.notes.some(target => target.path === path)) throw new Error(`An asset collides with a generated note: ${path}`);
          const previous = allAssets.get(path);
          if (previous && !Buffer.from(previous).equals(bytes)) throw new Error(`Different assets render to ${path}.`);
          if (!content.replaceAssets && this.vault.exists(path) && !Buffer.from(await this.vault.readBinary(path)).equals(bytes)) throw new Error(`Asset destination contains different content: ${path}`);
          allAssets.set(path, bytes);
        }
      }
      for (const write of plan.metadataWrites) {
        write.preservedProperties = preserved.get(write.path);
        if (plan.options.linksOnly && this.vault.exists(write.path)) write.primary = false;
        for (const name of activeProperties.get(write.path) ?? []) if (Object.hasOwn(write.properties, name)) throw new Error(`Relationship property “${name}” conflicts with a configured property in ${write.path}.`);
      }
    } catch (error) {
      result.cancelled = signal?.aborted === true || error instanceof NoteOperationCancelled || error instanceof PropertyProcessingStopped;
      if (!(error instanceof NoteOperationCancelled) && !signal?.aborted) result.errors.push(errorMessage(error));
      return result;
    }
    const written = new Set<string>(), primarySuccess = new Set<string>(), initialText = new Map<string, string | undefined>();
    const ordered = [...plan.notes].sort((a, b) => Number(b.primary) - Number(a.primary));
    for (const [index, note] of ordered.entries()) {
      if (signal?.aborted) { result.cancelled = true; break; }
      if (renderFailures.has(note.id)) continue;
      if (written.has(note.path)) { if (note.primary) primarySuccess.add(note.id); continue; }
      if (!note.primary && ![...note.requiredBy].some(id => primarySuccess.has(id))) continue;
      try {
        const existed = this.vault.exists(note.path), before = existed ? await this.vault.read(note.path) : undefined;
        initialText.set(note.path, before);
        if (!existed && !note.canCreate) throw new Error(`Destination disappeared during this operation: ${note.path}. Run the note operation again.`);
        if (note.metadata) {
          const write = plan.metadataWrites.find(write => write.path === note.path)!;
          if (!note.primary && write.create && existed) write.primary = false;
          await this.metadata.write(write, signal);
        } else {
          const content = rendered.get(note.id);
          if (content?.propertiesOnly && !existed) throw new Error(`Destination disappeared during this operation: ${note.path}. Run the note operation again.`);
          if (content && (content.propertiesOnly || !note.primary && !note.existedAtPlan && existed)) {
            if (updateNoteProperties(before!, content.properties) !== before) await this.vault.processFrontMatter(note.path, properties => {
              updateProperties(properties, content.properties);
            });
          } else if (content) {
            for (const [path, bytes] of content.files) {
              if (!this.vault.exists(path)) await this.vault.createBinary(path, bytes);
              else if (content.replaceAssets && !Buffer.from(await this.vault.readBinary(path)).equals(bytes)) await this.vault.writeBinary(path, bytes);
            }
            this.checkCancelled(signal);
            const render = (current?: string): string => {
              const properties = { ...content.properties };
              const previous = current ? (parseNote(current).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json> : {};
              for (const name of preserved.get(note.path) ?? []) if (Object.hasOwn(previous, name) && !Object.hasOwn(content.properties, name)) properties[name] = previous[name]!;
              return renderNote(current, { body: content.body, properties }, content.preserve);
            };
            if (!existed) await this.vault.create(note.path, render());
            else if (before !== render(before)) await this.vault.process(note.path, render);
          }
        }
        if (!this.vault.exists(note.path)) throw new Error(`The note was not created: ${note.path}`);
        written.add(note.path); result.notes.push(note);
        if (note.primary) primarySuccess.add(note.id);
      } catch (error) {
        result.cancelled = signal?.aborted === true || error instanceof NoteOperationCancelled || error instanceof PropertyProcessingStopped;
        if (initialText.has(note.path) && this.vault.exists(note.path) && !written.has(note.path)) {
          written.add(note.path); result.notes.push(note);
        }
        if (!(error instanceof NoteOperationCancelled) && !signal?.aborted) result.errors.push(`${note.path}: ${errorMessage(error)}`);
        if (result.cancelled) break;
      } finally { onProgress?.(index + 1, ordered.length); }
    }
    if (!result.cancelled) {
      try { await this.writeRelationships(plan, written, primarySuccess, processing, signal); }
      catch (error) {
        result.cancelled = signal?.aborted === true || error instanceof NoteOperationCancelled;
        if (!result.cancelled) result.errors.push(errorMessage(error));
      }
    }
    for (const note of result.notes) {
      const before = initialText.get(note.path);
      if (before === undefined) result.created++;
      else if (before === await this.vault.read(note.path)) result.unchanged++;
      else result.updated++;
    }
    return result;
  }

  private async writeRelationships(plan: NoteOperationPlan, written: Set<string>, successful: Set<string>, processing: PropertyProcessing, signal?: AbortSignal): Promise<void> {
    if (plan.relationships.some(relation => successful.has(relation.owner.id) && relation.failed)) return;
    const rows = plan.options.relationships ?? this.settings.noteRelationships;
    const values = new Map<string, Map<string, string[]>>();
    const add = (edge: RelationshipTarget): void => {
      if (!written.has(edge.path)) return;
      const properties = values.get(edge.path) ?? new Map<string, string[]>();
      properties.set(edge.property, appendBacklinks(properties.get(edge.property), [edge.link], edge.property));
      values.set(edge.path, properties);
    };
    const designate = (path: string, template: string): void => {
      if (!written.has(path) || !template.trim() || template.includes('{{') || template.includes('{%')) return;
      const property = validateBacklinkProperty(template.trim());
      const properties = values.get(path) ?? new Map<string, string[]>();
      if (!properties.has(property)) properties.set(property, []);
      values.set(path, properties);
    };
    for (const note of plan.notes) if (written.has(note.path)) for (const row of rows) {
      if (row.origin === note.kind && row.forwardLink) designate(note.path, row.forwardProperty);
      if (row.destination === note.kind && row.backlink) designate(note.path, row.backlinkProperty);
    }
    for (const relation of plan.relationships) {
      if (!successful.has(relation.owner.id) || relation.failed || !this.vault.exists(relation.origin.path)) continue;
      for (const { note, forward, backward } of relation.targets) {
        if (forward) add(forward);
        if (backward && this.vault.exists(note.path)) add(backward);
      }
    }
    const targets = new Map(plan.notes.filter(note => written.has(note.path)).map(note => [note.id, note]));
    const selected = new Map(plan.notes.filter(note => !note.primary || successful.has(note.id)).map(note => [note.id, note]));
    const targetKinds = new Set([...targets.values()].map(note => note.kind));
    const requests: NoteRoot[] = [
      ...this.references.map(context => ({ kind: 'citation' as const, context })),
      ...this.annotations.map(context => ({ kind: 'annotation' as const, context })),
      ...this.comments.map(context => ({ kind: 'comment' as const, context })),
      ...this.metadataNodes.map(node => ({ kind: node.kind, id: node.id })),
    ];
    for (const request of requests) {
      this.checkCancelled(signal);
      const id = this.rootID(request);
      if (selected.has(id)) continue;
      for (const row of rows.filter(row => row.origin === request.kind && row.backlink && targetKinds.has(row.destination))) {
        const candidates = this.candidates(request, row.destination).filter(candidate => targets.has(this.rootID(candidate.request)));
        if (!candidates.length) continue;
        const origin = await this.resolve(request, false, {}, processing, signal);
        if (!origin || !this.vault.exists(origin.path)) continue;
        // A regenerated aggregate contains only its selected records, even when other records share its path.
        if (this.isAggregate(request.kind) && written.has(origin.path)) continue;
        const relation: PlannedRelationship = { origin, owner: origin, row, targets: [], failed: false };
        for (const candidate of candidates) await this.appendTarget(relation, targets.get(this.rootID(candidate.request))!, candidate.context, processing);
        if (!relation.failed) for (const { backward } of relation.targets) if (backward) add(backward);
      }
    }
    const restrictedForward = new Map<string, Set<string>>();
    for (const relation of plan.relationships) if (!relation.origin.primary && relation.row.forwardLink) {
      const names = restrictedForward.get(relation.origin.path) ?? new Set<string>();
      const name = relation.row.forwardProperty.trim();
      if (name && !name.includes('{{') && !name.includes('{%')) names.add(name);
      for (const target of relation.targets) if (target.forward) names.add(target.forward.property);
      restrictedForward.set(relation.origin.path, names);
    }
    for (const [path, properties] of values) {
      this.checkCancelled(signal);
      const before = (parseNote(await this.vault.read(path)).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, unknown>;
      for (const [name, links] of properties) if ((this.catalog.partial || restrictedForward.get(path)?.has(name))
        && Object.hasOwn(before, name)) {
        const destinations = new Set([...links.map(link => /^\[\[([^\]|]+)/.exec(link)?.[1]),
          ...(this.catalog.partial ? plan.roots.filter(root => successful.has(root.id)).map(root => root.path.replace(/\.md$/i, '')) : [])]);
        const retained = appendBacklinks(before[name], [], name).filter(link => !destinations.has(/^\[\[([^\]|]+)/.exec(link)?.[1]));
        properties.set(name, appendBacklinks(retained, links, name));
      }
      const changes = [...properties].filter(([name, links]) => links.length > 0 || Object.hasOwn(before, name));
      if (!changes.some(([name, links]) => JSON.stringify(before[name]) !== JSON.stringify(links))) continue;
      await this.vault.processFrontMatter(path, current => {
        for (const [name, links] of changes) Object.defineProperty(current, name, { value: links, enumerable: true, writable: true, configurable: true });
      });
    }
  }

  private checkCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new NoteOperationCancelled();
  }
}
