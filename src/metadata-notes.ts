import { buildZoteroDescriptorTagRecords } from './workbench/zotero-descriptor-tags';
import { projectItemContexts } from './workbench/items';
import { derivedFields } from './note-destinations';
import { NoteOperationCancelled, noteDefinitionLocation, withNoteContext } from './note-errors';
import { evaluateNoteReplacement } from './note-expression-evaluator';
import { compileMetadataNoteFilters, METADATA_NOTE_EXPRESSION_FIELDS, validateMetadataNoteSettings, type MetadataNoteExpressionField, type MetadataNoteKind, type MetadataNoteSettings, type NoteTextExpression } from './metadata-note-settings';
import type { NoteReplacementResult } from './note-expression';
import { parseNote, renderNote, updateNoteProperties, updateProperties } from './note';
import { resolveVaultFolder, resolveVaultPath } from './paths';
import { PropertyOutput, PropertyProcessing } from './property-processing';
import type { Templates } from './templates';
import { isObject, libraryKey, stringValue, type Catalog, type Json, type NotePropertyRule, type Settings, type VaultStore, type ZoteroRecord } from './types';

type MemberKind = 'references' | 'comments' | 'annotations' | 'attachments';
type MemberIDs = Record<MemberKind, string[]>;
type Library = NonNullable<ZoteroRecord['library']>;

export interface MetadataNode {
  id: string;
  kind: MetadataNoteKind;
  name: string;
  key?: string;
  library: Library;
  libraryIdentity: string;
  memberIDs: MemberIDs;
  ownerIDs: string[];
  scope: Record<string, unknown>;
}

export interface MetadataNotePlan {
  node: MetadataNode;
  id: string;
  kind: MetadataNoteKind;
  path: string;
  baseDirectory: string;
  title: string;
  scope: Record<string, unknown>;
  body: string;
  bodyPrepared: boolean;
  properties: Record<string, Json>;
  propertyRules: NotePropertyRule[];
  settings: MetadataNoteSettings;
}

export type MetadataNoteReplacement = (node: MetadataNode, field: MetadataNoteExpressionField, text: string, expression: NoteTextExpression, signal?: AbortSignal) => Promise<NoteReplacementResult>;
export interface MetadataDestinationPreview { title?: string; baseDirectory?: string; path?: string; errors: string[]; }

export interface MetadataNoteWrite extends MetadataNotePlan {
  ids: string[];
  primary: boolean;
  create: boolean;
  text: string;
  preservedProperties?: ReadonlySet<string>;
}

const memberKinds: MemberKind[] = ['references', 'comments', 'annotations', 'attachments'];
const emptyMembers = (): MemberIDs => ({ references: [], comments: [], annotations: [], attachments: [] });

export function metadataNoteID(kind: MetadataNoteKind, libraryIdentity: string, value: string): string {
  return `${kind}:${JSON.stringify([libraryIdentity, value])}`;
}

/** Stable local identity takes precedence over a connection's current user identifier. */
function metadataLibraryIdentity(library: Library, identities: ReadonlyMap<string, string>, record?: ZoteroRecord): string {
  if (record?.local?.libraryIdentity) return record.local.libraryIdentity;
  return identities.get(libraryKey(library, '')) ?? `${library.type}-${library.id}`;
}

/** Direct Zotero descriptor tag assignments and Collection membership supply explicit lists, never an arbitrary Reference scalar. */
export function buildMetadataNodes(catalog: Catalog, settings: Settings): { descriptors: MetadataNode[]; collections: MetadataNode[] } {
  const projected = projectItemContexts(catalog, settings);
  const libraryIdentities = new Map<string, string>();
  for (const item of catalog.items) {
    const key = libraryKey(item.library, '');
    if (item.local?.libraryIdentity && !libraryIdentities.has(key)) libraryIdentities.set(key, item.local.libraryIdentity);
  }
  const contexts = {
    references: new Map(catalog.references.map(context => [libraryKey(context.raw.reference.library, context.raw.reference.key), context])),
    comments: new Map((catalog.comments ?? projected.comments).map(context => [libraryKey(context.raw.comment.library, context.raw.comment.key), context])),
    annotations: new Map(catalog.annotations.map(context => [libraryKey(context.raw.annotation.library, context.raw.annotation.key), context])),
    attachments: new Map((catalog.attachments ?? projected.attachments).map(context => [libraryKey(context.raw.attachment.library, context.raw.attachment.key), context])),
  };
  const members = (ids: MemberIDs): Record<MemberKind, unknown[]> => Object.fromEntries(memberKinds.map(kind => [kind,
    ids[kind].flatMap(id => { const context = contexts[kind].get(id); return context ? [context] : []; })])) as Record<MemberKind, unknown[]>;
  const zt = (library: Library, identity: string) => ({ library, libraryType: library.type, libraryID: library.id, libraryIdentity: identity });
  const descriptors = buildZoteroDescriptorTagRecords(catalog, settings).map((zoteroDescriptorTag): MetadataNode => {
    const libraryIdentity = metadataLibraryIdentity(zoteroDescriptorTag.library, libraryIdentities);
    const id = metadataNoteID('descriptor', libraryIdentity, zoteroDescriptorTag.name);
    const memberIDs = { ...zoteroDescriptorTag.records };
    return { id, kind: 'descriptor', name: zoteroDescriptorTag.name, library: zoteroDescriptorTag.library, libraryIdentity, memberIDs, ownerIDs: zoteroDescriptorTag.owners,
      scope: { zoteroDescriptorTag: { id, name: zoteroDescriptorTag.name, library: zoteroDescriptorTag.library, libraryIdentity, color: zoteroDescriptorTag.color },
        members: members(memberIDs), zt: zt(zoteroDescriptorTag.library, libraryIdentity) } };
  });
  const fallbackLibrary: Library = { type: settings.libraryType, id: Number(settings.libraryID) };
  const collectionByID = new Map(catalog.collections.map(collection => [libraryKey(collection.library ?? fallbackLibrary, collection.key), collection]));
  const collectionMembers = new Map([...collectionByID.keys()].map(id => [id, emptyMembers()]));
  const referenceCollections = new Map<string, MemberIDs[]>();
  for (const context of catalog.references) {
    const reference = context.raw.reference, id = libraryKey(reference.library, reference.key);
    const memberships: MemberIDs[] = [];
    const collectionKeys = reference.data.collections;
    for (const key of new Set(Array.isArray(collectionKeys) ? collectionKeys : [])) {
      if (typeof key !== 'string') continue;
      const members = collectionMembers.get(libraryKey(reference.library, key));
      if (members) { members.references.push(id); memberships.push(members); }
    }
    referenceCollections.set(id, memberships);
  }
  // Visit children in catalog order once, distributing them to their Reference's collections.
  for (const kind of ['comments', 'annotations', 'attachments'] as const) for (const [recordID, context] of contexts[kind]) {
    for (const members of referenceCollections.get(libraryKey(context.raw.reference?.library, context.zt.referenceKey)) ?? []) members[kind].push(recordID);
  }
  const fullPath = (collection: ZoteroRecord): string => {
    if (typeof collection.data.fullPathName === 'string') return collection.data.fullPathName;
    const names: string[] = [], visited = new Set<string>();
    let current: ZoteroRecord | undefined = collection;
    while (current) {
      const library = current.library ?? fallbackLibrary, id = libraryKey(library, current.key);
      if (visited.has(id)) throw new Error(`Collection ${collection.key}: cyclic parent hierarchy.`);
      visited.add(id); names.unshift(stringValue(current.data.name));
      const parent = stringValue(current.data.parentCollection);
      if (!parent) break;
      current = collectionByID.get(libraryKey(library, parent));
      if (!current) throw new Error(`Collection ${collection.key}: parent collection ${parent} is unavailable.`);
    }
    return names.join('/');
  };
  const collections = catalog.collections.filter(collection => !collection.data.deleted).map((collection): MetadataNode => {
    const library = collection.library ?? fallbackLibrary, libraryIdentity = metadataLibraryIdentity(library, libraryIdentities, collection);
    const id = metadataNoteID('collection', libraryIdentity, collection.key), memberIDs = collectionMembers.get(libraryKey(library, collection.key))!;
    const name = stringValue(collection.data.name);
    return { id, kind: 'collection', key: collection.key, name, library, libraryIdentity, memberIDs, ownerIDs: memberIDs.references,
      scope: { collection: { ...collection.data, id, key: collection.key, name, fullPathName: fullPath(collection), library, libraryIdentity },
        members: members(memberIDs), zt: zt(library, libraryIdentity) } };
  });
  return { descriptors, collections };
}

function validateTitle(title: string): void {
  // eslint-disable-next-line no-control-regex -- Reject line breaks and syntax that cannot be represented as a vault link label.
  if (!title || /[\x00-\x1f\x7f[\]|]/.test(title)) throw new Error('Note titles must contain text without line breaks, control characters, brackets, or |.');
}

/** Plan destinations once, merge intentional shared files, and preserve existing dependency bodies. */
export class MetadataNotes {
  constructor(private readonly vault: VaultStore, private readonly templates: Templates, private readonly settings: Settings,
    private readonly replacement: MetadataNoteReplacement = (_node, _field, text, expression, signal) => evaluateNoteReplacement(text, expression, signal)) {}

  async plan(node: MetadataNode, processing = new PropertyProcessing(this.settings.propertyErrorPolicy), signal?: AbortSignal,
    options: { content?: boolean } = {}): Promise<MetadataNotePlan | undefined> {
    const plan = await withNoteContext(this.description(node), () => this.planDestination(node, signal));
    return !plan || options.content === false ? plan : this.content(plan, processing, signal);
  }

  private description(node: MetadataNode): string {
    const label = node.kind === 'descriptor' ? 'Descriptor' : 'Collection';
    return `${label} note ${JSON.stringify(node.name)} (${node.libraryIdentity}${node.key ? `, ${node.key}` : ''}); definition: ${noteDefinitionLocation(node.kind)}`;
  }

  private async planDestination(node: MetadataNode, signal?: AbortSignal): Promise<MetadataNotePlan | undefined> {
    this.checkCancelled(signal);
    const settings = structuredClone(this.settings[node.kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes']);
    validateMetadataNoteSettings(settings, node.kind);
    const collection = isObject(node.scope.collection) ? node.scope.collection : undefined;
    const filterFields: Record<string, string> = node.kind === 'descriptor' ? { zoteroDescriptorTag: node.name }
      : { name: node.name, fullPathName: stringValue(collection?.fullPathName), key: node.key ?? '' };
    if (!compileMetadataNoteFilters(settings.filters, node.kind)(filterFields)) return undefined;
    const regexInput = node.kind === 'descriptor' ? node.name : stringValue(collection?.fullPathName);
    const skipResults = new Map<MetadataNoteExpressionField, string>();
    for (const field of Object.keys(METADATA_NOTE_EXPRESSION_FIELDS) as MetadataNoteExpressionField[]) {
      const expression = settings[`${field}Expression`];
      if (expression.mode !== 'regex' || expression.nonMatch !== 'skip') continue;
      const result = await this.replacement(node, field, regexInput, expression, signal);
      if (!result.matched) return undefined;
      skipResults.set(field, result.value);
    }
    const { read, input, noteField } = this.destinationFields(node, settings, regexInput, skipResults, signal);
    const title = await read('title'), path = await read('path');
    const baseDirectory = await read('baseDirectory');
    this.checkCancelled(signal);
    const resolved = { ...input, [noteField]: { title, vaultNotePath: path } };
    const plan: MetadataNotePlan = { node, id: node.id, kind: node.kind, path, baseDirectory, title, scope: resolved, body: '', bodyPrepared: false, properties: {},
      propertyRules: [], settings };
    return plan;
  }

  /** Best-effort destination fields for diagnostics; non-matches retain their input. */
  async inspectDestination(node: MetadataNode, signal?: AbortSignal): Promise<MetadataDestinationPreview> {
    this.checkCancelled(signal);
    const settings = structuredClone(this.settings[node.kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes']);
    for (const field of Object.keys(METADATA_NOTE_EXPRESSION_FIELDS) as MetadataNoteExpressionField[]) settings[`${field}Expression`].nonMatch = 'unchanged';
    const collection = isObject(node.scope.collection) ? node.scope.collection : undefined;
    const input = node.kind === 'descriptor' ? node.name : stringValue(collection?.fullPathName);
    const { read } = this.destinationFields(node, settings, input, new Map(), signal);
    const preview: MetadataDestinationPreview = { errors: [] };
    for (const field of ['title', 'baseDirectory', 'path'] as const) {
      try { preview[field] = await read(field); }
      catch (error) { this.checkCancelled(signal); preview.errors.push(error instanceof Error ? error.message : String(error)); }
    }
    return preview;
  }

  private destinationFields(node: MetadataNode, settings: MetadataNoteSettings, regexInput: string,
    skipResults: Map<MetadataNoteExpressionField, string>, signal?: AbortSignal) {
    const metadataField = node.kind === 'descriptor' ? 'zoteroDescriptorTag' : 'collection';
    const rawFields = node.scope[metadataField];
    const fields = isObject(rawFields) ? rawFields : { name: node.name };
    const input = { ...node.scope, [metadataField]: fields }, noteField = node.kind === 'descriptor' ? 'descriptorNote' : 'collectionNote';
    const scope = (read: (name: string) => Promise<string>) => ({ ...input, [noteField]: {
      title: () => read('title'), vaultNotePath: () => read('path'),
    } });
    const renderField = async (field: MetadataNoteExpressionField, read: (name: string) => Promise<string>): Promise<string> => {
      const expression = settings[`${field}Expression`];
      if (expression.mode === 'regex') {
        if (skipResults.has(field)) return skipResults.get(field)!;
        const result = await this.replacement(node, field, regexInput, expression, signal);
        if (!result.matched && expression.nonMatch === 'error') throw new Error(`${METADATA_NOTE_EXPRESSION_FIELDS[field]} regular expression did not match ${JSON.stringify(regexInput)}.`);
        return result.value;
      }
      return field === 'baseDirectory' ? this.templates.renderText(settings.baseDirectory, scope(read))
        : this.templates.renderTextSource(settings[`${field}Source`], settings[`${field}Template`], settings[`${field}TemplatePath`], scope(read));
    };
    const { read } = derivedFields({
      title: async read => {
        const title = (await renderField('title', read)).trim();
        validateTitle(title); return title;
      },
      baseDirectory: async read => resolveVaultFolder(await renderField('baseDirectory', read)),
      path: async read => {
        const base = await read('baseDirectory');
        return resolveVaultPath(await renderField('filename', read),
          base, 'md', this.settings.maxFilenameLength, settings.filenameAutoSanitize);
      },
    }, 'Destination');
    return { read, input, noteField };
  }

  /** Resolve content only for scheduled writes; existing dependencies do not need a body template. */
  async content(plan: MetadataNotePlan, processing = new PropertyProcessing(this.settings.propertyErrorPolicy), signal?: AbortSignal,
    options: { body?: boolean } = {}): Promise<MetadataNotePlan> {
    return withNoteContext(this.description(plan.node), () => this.renderContent(plan, processing, signal, options));
  }

  private async renderContent(plan: MetadataNotePlan, processing: PropertyProcessing, signal: AbortSignal | undefined,
    options: { body?: boolean }): Promise<MetadataNotePlan> {
    this.checkCancelled(signal);
    const { settings, scope } = plan;
    const output = await this.templates.renderPropertyRows(settings.properties, scope, this.settings, processing,
      new PropertyOutput(), `${plan.kind} note ${plan.path}, property`);
    const body = options.body !== false
      ? await this.templates.renderTextSource(settings.bodySource, settings.bodyTemplate, settings.bodyTemplatePath, scope) : plan.body;
    this.checkCancelled(signal);
    return { ...plan, body, bodyPrepared: options.body !== false,
      properties: output.values, propertyRules: [...output.rules.values()] };
  }

  async prepare(plans: MetadataNotePlan[], options: { primaryIDs?: ReadonlySet<string>; reservedPaths?: ReadonlySet<string> } = {}): Promise<MetadataNoteWrite[]> {
    const grouped = new Map<string, MetadataNoteWrite>();
    for (const plan of plans) {
      if (options.reservedPaths?.has(plan.path)) throw new Error(`Metadata note ${plan.path}: destination collides with another generated note or asset.`);
      const previous = grouped.get(plan.path), primary = options.primaryIDs?.has(plan.id) ?? false;
      if (previous) {
        if (previous.kind !== plan.kind || previous.title !== plan.title || previous.body !== plan.body) {
          throw new Error(`Metadata note ${plan.path}: conflicting titles, bodies, or note kinds from ${[...previous.ids, plan.id].join(', ')}.`);
        }
        for (const rule of plan.propertyRules) {
          const name = rule.name, incoming = plan.properties[name]!;
          const priorRule = previous.propertyRules.find(row => row.name === name);
          if (!priorRule) { previous.properties[name] = incoming; previous.propertyRules.push(rule); continue; }
          if (priorRule.type !== rule.type || (priorRule.ifExists ?? 'overwrite') !== (rule.ifExists ?? 'overwrite')) throw new Error(`Metadata note ${plan.path}: conflicting policies for property “${name}”.`);
          if (JSON.stringify(previous.properties[name]) === JSON.stringify(incoming)) continue;
          if (rule.ifExists !== 'append' || !Array.isArray(incoming) || !Array.isArray(previous.properties[name])) throw new Error(`Metadata note ${plan.path}: conflicting values for property “${name}”. Use an append list to combine assignments.`);
          previous.properties[name] = [...new Map([...previous.properties[name], ...incoming].map(value => [JSON.stringify(value), value])).values()];
        }
        previous.ids.push(plan.id); previous.primary ||= primary; previous.bodyPrepared &&= plan.bodyPrepared;
      } else grouped.set(plan.path, { ...plan, properties: { ...plan.properties }, propertyRules: [...plan.propertyRules],
        ids: [plan.id], primary, create: !this.vault.exists(plan.path), text: '' });
    }
    for (const write of grouped.values()) {
      const current = write.create ? '' : await this.vault.read(write.path);
      write.text = this.render(write, current, write.create);
    }
    return [...grouped.values()];
  }

  async write(plan: MetadataNoteWrite, signal?: AbortSignal): Promise<void> {
    this.checkCancelled(signal);
    let created = false;
    if (!this.vault.exists(plan.path)) {
      try {
        await this.vault.create(plan.path, this.render(plan, '', true));
        created = true;
      } catch (error) { if (!this.vault.exists(plan.path)) throw error; }
    }
    this.checkCancelled(signal);
    if (plan.primary && !created) {
      await this.vault.process(plan.path, current => this.render(plan, current, false));
      return;
    }
    const current = await this.vault.read(plan.path);
    if (updateNoteProperties(current, plan.properties, undefined, plan.propertyRules) !== current) {
      await this.vault.processFrontMatter(plan.path, properties => { updateProperties(properties, plan.properties, undefined, plan.propertyRules); });
    }
  }

  private render(plan: MetadataNoteWrite, current: string, creating: boolean): string {
    const incoming = plan.properties;
    if (!creating && !plan.primary) return updateNoteProperties(current, incoming, undefined, plan.propertyRules);
    if (!plan.bodyPrepared) throw new Error(`Metadata note ${plan.path}: its body was not prepared for creation or replacement. Plan the note operation again.`);
    const properties = (parseNote(current).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json>;
    updateProperties(properties, incoming, undefined, plan.propertyRules);
    const retained = plan.settings.preserveUnmanagedFields ? properties
      : Object.fromEntries([...new Set([...Object.keys(incoming), ...(plan.preservedProperties ?? [])])]
        .filter(name => Object.hasOwn(properties, name)).map(name => [name, properties[name]!])) as Record<string, Json>;
    return renderNote(undefined, { body: plan.body, properties: retained });
  }

  private checkCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new NoteOperationCancelled();
  }
}
