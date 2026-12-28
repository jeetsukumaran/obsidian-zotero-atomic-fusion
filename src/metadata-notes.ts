import { buildTagRecords } from './workbench/tags';
import { projectItemContexts } from './workbench/items';
import { derivedFields } from './note-destinations';
import { evaluateNoteMatches, evaluateNoteReplacement } from './note-expression-evaluator';
import { compileMetadataNoteFilters, validateMetadataNoteSettings, type MetadataNoteExpressionField, type MetadataNoteKind, type MetadataNoteSettings } from './metadata-note-settings';
import { parseNote, renderNote, updateNoteProperties, updateProperties } from './note';
import { resolveVaultFolder, resolveVaultPath } from './paths';
import { PropertyOutput, PropertyProcessing } from './property-processing';
import { loadTypeRules, resolveMappedNote, type TypeRule } from './type-mappings';
import { MetadataNoteCreationCancelled, validateTypedNoteSettings, type PreparedTypedNote, type TypedNoteIntegration, type UnmatchedTagChoice } from './typed-note-workflows';
import type { Templates } from './templates';
import { isObject, libraryKey, propertyName, stringValue, type Catalog, type Json, type NotePropertyRule, type Settings, type VaultStore, type ZoteroRecord } from './types';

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
  typeAssignment?: { property: string; value: string };
  preparedNote?: PreparedTypedNote;
}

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

/** Direct Tag assignments and Collection membership supply explicit lists, never an arbitrary Reference scalar. */
export function buildMetadataNodes(catalog: Catalog, settings: Settings): { tags: MetadataNode[]; collections: MetadataNode[] } {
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
  const tags = buildTagRecords(catalog, settings).map((tag): MetadataNode => {
    const libraryIdentity = metadataLibraryIdentity(tag.library, libraryIdentities);
    const id = metadataNoteID('tag', libraryIdentity, tag.name);
    const memberIDs = { ...tag.records };
    return { id, kind: 'tag', name: tag.name, library: tag.library, libraryIdentity, memberIDs, ownerIDs: tag.owners,
      scope: { tag: { id, name: tag.name, library: tag.library, libraryIdentity, color: tag.color },
        members: members(memberIDs), zt: zt(tag.library, libraryIdentity) } };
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
  return { tags, collections };
}

function validateTitle(title: string): void {
  // eslint-disable-next-line no-control-regex -- Reject line breaks and syntax that cannot be represented as a vault link label.
  if (!title || /[\x00-\x1f\x7f[\]|]/.test(title)) throw new Error('Note titles must contain text without line breaks, control characters, brackets, or |.');
}

/** Plan destinations once, merge intentional shared files, and preserve existing dependency bodies. */
export class MetadataNotes {
  private readonly rules = new Map<string, TypeRule[]>();
  private readonly prepared = new Map<string, PreparedTypedNote>();
  private readonly destinationTypes = new Map<string, string>();
  private readonly unmatched = new Map<string, UnmatchedTagChoice>();
  private allUnmatched?: UnmatchedTagChoice;

  constructor(private readonly vault: VaultStore, private readonly templates: Templates, private readonly settings: Settings,
    private readonly typedNotes?: TypedNoteIntegration) {}

  async plan(node: MetadataNode, processing = new PropertyProcessing(this.settings.propertyErrorPolicy), signal?: AbortSignal,
    options: { content?: boolean } = {}): Promise<MetadataNotePlan | undefined> {
    this.checkCancelled(signal);
    const settings = structuredClone(this.settings[node.kind === 'tag' ? 'tagNotes' : 'collectionNotes']);
    const maxFilenameLength = this.settings.maxFilenameLength;
    validateMetadataNoteSettings(settings, node.kind);
    const collection = isObject(node.scope.collection) ? node.scope.collection : undefined;
    const filterFields: Record<string, string> = node.kind === 'tag' ? { tag: node.name }
      : { name: node.name, fullPathName: stringValue(collection?.fullPathName), key: node.key ?? '' };
    if (!compileMetadataNoteFilters(settings.filters, node.kind)(filterFields)) return undefined;
    const [match] = await evaluateNoteMatches({ values: [{ name: node.name, fullPathName: stringValue(collection?.fullPathName) || undefined }],
      expression: settings.expression }, signal);
    if (!match) return undefined;
    const rawFields = node.scope[node.kind];
    const fields = isObject(rawFields) ? rawFields : { name: node.name };
    const input = { ...node.scope, [node.kind]: { ...fields, match }, match }, noteField = node.kind === 'tag' ? 'tagNote' : 'collectionNote';
    const client = this.typedNotes?.client();
    let noteType = validateTypedNoteSettings(settings, client), mappedTitle: string | undefined;
    if (settings.creationMode === 'typed-note-workflows' && settings.typeSource !== 'fixed') {
      const rulesKey = JSON.stringify([settings.typeSource, settings.typeMappings, settings.typeMappingPath]);
      let rules = this.rules.get(rulesKey);
      if (!rules) { rules = await loadTypeRules(settings, path => this.vault.read(path)); this.rules.set(rulesKey, rules); }
      const mapped = resolveMappedNote(rules, node.name, client!.getNoteTypes());
      mappedTitle = mapped?.title;
      if (mapped) noteType = mapped.noteType;
      else {
        let choice = this.allUnmatched ?? this.unmatched.get(node.id);
        if (!choice) {
          choice = await this.typedNotes!.chooseUnmatched(node.name, client!.getNoteTypes());
          if (!choice) throw new MetadataNoteCreationCancelled();
          this.unmatched.set(node.id, choice);
          if (choice.applyToAll) this.allUnmatched = choice;
        }
        if (!choice.noteType) return undefined;
        noteType = choice.noteType;
      }
      noteType = validateTypedNoteSettings({ ...settings, noteType, typeSource: 'fixed' }, client);
    }
    let preparedNote: PreparedTypedNote | undefined;
    const scope = (read: (name: string) => Promise<string>) => ({ ...input, [noteField]: {
      title: () => read('title'), vaultNotePath: () => read('path'),
    } });
    const renderField = (field: MetadataNoteExpressionField, read: (name: string) => Promise<string>): Promise<string> => {
      const expression = settings[`${field}Expression`];
      if (expression.mode === 'regex') return evaluateNoteReplacement(node.kind === 'tag' ? node.name : stringValue(collection?.fullPathName), expression, signal);
      return field === 'baseDirectory' ? this.templates.renderText(settings.baseDirectory, scope(read))
        : this.templates.renderTextSource(settings[`${field}Source`], settings[`${field}Template`], settings[`${field}TemplatePath`], scope(read));
    };
    const { read } = derivedFields({
      title: async read => {
        const title = (mappedTitle ?? await renderField('title', read)).trim();
        validateTitle(title); return title;
      },
      baseDirectory: async read => resolveVaultFolder(await renderField('baseDirectory', read)),
      path: async read => {
        if (settings.creationMode === 'typed-note-workflows') {
          const title = await read('title'), key = JSON.stringify([noteType, title]);
          preparedNote = this.prepared.get(key);
          if (!preparedNote) { preparedNote = await client!.prepareNote({ noteType, title }); this.prepared.set(key, preparedNote); }
          const previous = this.destinationTypes.get(preparedNote.path);
          if (previous && previous !== noteType) throw new Error(`Metadata note ${preparedNote.path}: conflicting note types.`);
          this.destinationTypes.set(preparedNote.path, noteType);
          return preparedNote.path;
        }
        const base = await read('baseDirectory');
        return resolveVaultPath(await renderField('filename', read),
          base, 'md', maxFilenameLength, settings.filenameAutoSanitize);
      },
    }, `${node.kind === 'tag' ? 'Tag' : 'Collection'} note ${JSON.stringify(node.name)} (${node.libraryIdentity}${node.key ? `, ${node.key}` : ''})`);
    const title = await read('title'), path = await read('path');
    const baseDirectory = settings.creationMode === 'template' ? await read('baseDirectory') : path.slice(0, Math.max(0, path.lastIndexOf('/')));
    this.checkCancelled(signal);
    const resolved = { ...input, [noteField]: { title, vaultNotePath: path } };
    const typeAssignment = noteType ? { property: propertyName(client!.getNoteTypePropertyName()), value: noteType } : undefined;
    const plan: MetadataNotePlan = { node, id: node.id, kind: node.kind, path, baseDirectory, title, scope: resolved, body: '', bodyPrepared: false, properties: {},
      propertyRules: [], settings, typeAssignment, preparedNote };
    return options.content === false ? plan : this.content(plan, processing, signal);
  }

  /** Resolve content only for scheduled writes; existing dependencies do not need a body template. */
  async content(plan: MetadataNotePlan, processing = new PropertyProcessing(this.settings.propertyErrorPolicy), signal?: AbortSignal,
    options: { body?: boolean } = {}): Promise<MetadataNotePlan> {
    this.checkCancelled(signal);
    const { settings, scope, typeAssignment } = plan;
    const output = await this.templates.renderPropertyRows(settings.properties, scope, this.settings, processing,
      new PropertyOutput(new Set(typeAssignment ? [typeAssignment.property] : [])), `${plan.kind} note ${plan.path}, property`);
    const body = options.body !== false && settings.creationMode === 'template'
      ? await this.templates.renderTextSource(settings.bodySource, settings.bodyTemplate, settings.bodyTemplatePath, scope) : plan.body;
    this.checkCancelled(signal);
    return { ...plan, body, bodyPrepared: options.body !== false && settings.creationMode === 'template',
      properties: output.values, propertyRules: [...output.rules.values()] };
  }

  async prepare(plans: MetadataNotePlan[], options: { primaryIDs?: ReadonlySet<string>; reservedPaths?: ReadonlySet<string> } = {}): Promise<MetadataNoteWrite[]> {
    const grouped = new Map<string, MetadataNoteWrite>();
    for (const plan of plans) {
      if (options.reservedPaths?.has(plan.path)) throw new Error(`Metadata note ${plan.path}: destination collides with another generated note or asset.`);
      const previous = grouped.get(plan.path), primary = options.primaryIDs?.has(plan.id) ?? false;
      if (previous) {
        if (previous.kind !== plan.kind || previous.title !== plan.title || previous.body !== plan.body
          || previous.settings.creationMode !== plan.settings.creationMode || JSON.stringify(previous.typeAssignment) !== JSON.stringify(plan.typeAssignment)) {
          throw new Error(`Metadata note ${plan.path}: conflicting titles, bodies, kinds, or types from ${[...previous.ids, plan.id].join(', ')}.`);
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
        if (plan.preparedNote) await plan.preparedNote.create();
        else await this.vault.create(plan.path, this.render(plan, '', true));
        created = true;
      } catch (error) { if (!this.vault.exists(plan.path)) throw error; }
    }
    this.checkCancelled(signal);
    if (plan.settings.creationMode === 'template' && plan.primary && !created) {
      await this.vault.process(plan.path, current => this.render(plan, current, false));
      return;
    }
    const current = await this.vault.read(plan.path);
    if (updateNoteProperties(current, this.properties(plan), undefined, plan.propertyRules) !== current) {
      await this.vault.processFrontMatter(plan.path, properties => { updateProperties(properties, this.properties(plan), undefined, plan.propertyRules); });
    }
  }

  private properties(plan: MetadataNotePlan): Record<string, Json> {
    return plan.typeAssignment ? { ...plan.properties, [plan.typeAssignment.property]: plan.typeAssignment.value } : plan.properties;
  }

  private render(plan: MetadataNoteWrite, current: string, creating: boolean): string {
    const incoming = this.properties(plan);
    if (plan.settings.creationMode === 'typed-note-workflows' || !creating && !plan.primary) return updateNoteProperties(current, incoming, undefined, plan.propertyRules);
    if (!plan.bodyPrepared) throw new Error(`Metadata note ${plan.path}: its body was not prepared for creation or replacement. Plan the note operation again.`);
    const properties = (parseNote(current).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json>;
    updateProperties(properties, incoming, undefined, plan.propertyRules);
    const retained = plan.settings.preserveUnmanagedFields ? properties
      : Object.fromEntries([...new Set([...Object.keys(incoming), ...(plan.preservedProperties ?? [])])]
        .filter(name => Object.hasOwn(properties, name)).map(name => [name, properties[name]!])) as Record<string, Json>;
    return renderNote(undefined, { body: plan.body, properties: retained });
  }

  private checkCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new MetadataNoteCreationCancelled();
  }
}
