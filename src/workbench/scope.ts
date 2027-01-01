import { scalarText } from '../scalar-text';
import { referenceOwners } from '../reference-records';
import { isObject, libraryKey, type Catalog, type ZoteroDescriptorTagViewExpression } from '../types';
import { zoteroDescriptorTagViewExpression } from './zotero-descriptor-tag-expression';
import type { WorkbenchKind } from './configuration';

export const ZOTERO_DESCRIPTOR_TAG_SOURCES = { references: 'References', annotations: 'Annotations', attachments: 'Attachments', notes: 'Notes' } as const;
export const FILTER_SCOPES = { references: 'References', annotations: 'Annotations', attachments: 'Attachments', notes: 'Child notes' } as const;
export const REFERENCE_INCLUSIONS = { attachments: 'Has attachments', notes: 'Has child notes', annotations: 'Has annotations' } as const;
export type ReferenceInclusion = keyof typeof REFERENCE_INCLUSIONS;
export type ZoteroDescriptorTagSource = keyof typeof ZOTERO_DESCRIPTOR_TAG_SOURCES;
export const ZOTERO_DESCRIPTOR_TAG_CONDITIONS = ['include', 'require', 'exclude'] as const;
export type ZoteroDescriptorTagCondition = typeof ZOTERO_DESCRIPTOR_TAG_CONDITIONS[number];
export interface ZoteroDescriptorTagConditionGroup { id: string; label: string; names: string[]; condition: ZoteroDescriptorTagCondition; }
/** A standalone attachment can match as a Reference without matching as an attachment row. */
export interface ZoteroDescriptorTagMatches { references: string[]; rows: string[]; }
export interface WorkbenchScope { libraries?: string[]; collections?: string[]; zoteroDescriptorTagIDs?: ZoteroDescriptorTagMatches; inclusionReferenceIDs?: string[]; }
export interface ScopeItem { id: string; queryRecordID?: string; library: string; collections: string[]; }
export interface WorkbenchSidebarState {
  libraries?: string[];
  collection: string;
  collectionSearch: string;
  descendants: boolean;
  inclusions: ReferenceInclusion[];
  zoteroDescriptorTagSources: ZoteroDescriptorTagSource[];
  filterScope: ZoteroDescriptorTagSource[];
  zoteroDescriptorTagConditions: Record<string, ZoteroDescriptorTagCondition>;
  zoteroDescriptorTagConditionGroups: ZoteroDescriptorTagConditionGroup[];
  zoteroDescriptorTagGrouping: ZoteroDescriptorTagViewExpression;
  zoteroDescriptorTagConflation: ZoteroDescriptorTagViewExpression;
  zoteroDescriptorTagSearch: string;
  collapsed: string[];
  expandedSections: string[];
  collectionExpansion: Record<string, boolean>;
}
export function sidebarState(value: unknown = {}): WorkbenchSidebarState {
  const state = isObject(value) ? value : {};
  const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
  return {
    libraries: Array.isArray(state.libraries) ? strings(state.libraries) : undefined,
    collection: typeof state.collection === 'string' ? state.collection : '', descendants: state.descendants !== false,
    inclusions: strings(state.inclusions).filter((key): key is ReferenceInclusion => Object.hasOwn(REFERENCE_INCLUSIONS, key)),
    zoteroDescriptorTagSources: Array.isArray(state.zoteroDescriptorTagSources) ? strings(state.zoteroDescriptorTagSources).filter((key): key is ZoteroDescriptorTagSource => Object.hasOwn(ZOTERO_DESCRIPTOR_TAG_SOURCES, key)) : Object.keys(ZOTERO_DESCRIPTOR_TAG_SOURCES) as ZoteroDescriptorTagSource[],
    filterScope: Array.isArray(state.filterScope) ? strings(state.filterScope).filter((key): key is ZoteroDescriptorTagSource => Object.hasOwn(FILTER_SCOPES, key)) : Object.keys(FILTER_SCOPES) as ZoteroDescriptorTagSource[],
    zoteroDescriptorTagConditions: Object.assign(Object.create(null) as Record<string, ZoteroDescriptorTagCondition>, Object.fromEntries(isObject(state.zoteroDescriptorTagConditions) ? Object.entries(state.zoteroDescriptorTagConditions).filter((entry): entry is [string, ZoteroDescriptorTagCondition] => ZOTERO_DESCRIPTOR_TAG_CONDITIONS.some(condition => condition === entry[1])) : [])),
    zoteroDescriptorTagConditionGroups: Array.isArray(state.zoteroDescriptorTagConditionGroups) ? state.zoteroDescriptorTagConditionGroups.flatMap(group => {
      if (!isObject(group) || typeof group.id !== 'string' || typeof group.label !== 'string' || !ZOTERO_DESCRIPTOR_TAG_CONDITIONS.some(condition => condition === group.condition)) return [];
      const names = strings(group.names);
      return names.length ? [{ id: group.id, label: group.label, names, condition: group.condition as ZoteroDescriptorTagCondition }] : [];
    }) : [],
    zoteroDescriptorTagGrouping: zoteroDescriptorTagViewExpression(state.zoteroDescriptorTagGrouping),
    zoteroDescriptorTagConflation: zoteroDescriptorTagViewExpression(state.zoteroDescriptorTagConflation),
    collectionSearch: typeof state.collectionSearch === 'string' ? state.collectionSearch : '',
    zoteroDescriptorTagSearch: typeof state.zoteroDescriptorTagSearch === 'string' ? state.zoteroDescriptorTagSearch : '',
    collapsed: Array.isArray(state.collapsed) ? strings(state.collapsed) : ['libraries', 'collections', 'zotero-descriptor-tag-sources', 'filter-scope'],
    expandedSections: strings(state.expandedSections),
    collectionExpansion: Object.fromEntries(isObject(state.collectionExpansion) ? Object.entries(state.collectionExpansion).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean') : []),
  };
}

/** Clear filtering choices while retaining sidebar presentation choices. */
export function clearSidebarFilters(state: WorkbenchSidebarState): WorkbenchSidebarState {
  return sidebarState({ zoteroDescriptorTagGrouping: state.zoteroDescriptorTagGrouping, zoteroDescriptorTagConflation: state.zoteroDescriptorTagConflation, expandedSections: state.expandedSections });
}

/** Both search modes apply the same intersection of sidebar scopes and the query. */
export function scopePredicate(scope: WorkbenchScope, target: keyof ZoteroDescriptorTagMatches = 'rows'): (item: ScopeItem) => boolean {
  const libraries = scope.libraries && new Set(scope.libraries), collections = scope.collections && new Set(scope.collections), zoteroDescriptorTags = scope.zoteroDescriptorTagIDs && new Set(scope.zoteroDescriptorTagIDs[target]), inclusionReferenceIDs = scope.inclusionReferenceIDs && new Set(scope.inclusionReferenceIDs);
  return item => (!libraries || libraries.has(item.library)) && (!collections || item.collections.some(id => collections.has(id)))
    && (!zoteroDescriptorTags || zoteroDescriptorTags.has(item.queryRecordID ?? item.id)) && (!inclusionReferenceIDs || inclusionReferenceIDs.has(item.id));
}

type SourceZoteroDescriptorTags = Record<ZoteroDescriptorTagSource, Set<string>>;
type ZoteroDescriptorTagFilterState = Pick<WorkbenchSidebarState, 'filterScope' | 'zoteroDescriptorTagConditions' | 'zoteroDescriptorTagConditionGroups'>;
export interface ZoteroDescriptorTagIndex {
  families: Map<string, SourceZoteroDescriptorTags>;
  owners: Map<string, string>;
  items: Map<string, { scope: Exclude<ZoteroDescriptorTagSource, 'references'>; zoteroDescriptorTags: Set<string> }>;
}

/** A Reference must have every requested child type; standalone items are not their own children. */
export function matchingReferenceInclusions(index: ZoteroDescriptorTagIndex, inclusions: readonly ReferenceInclusion[]): string[] | undefined {
  if (!inclusions.length) return undefined;
  const types = new Map<string, Set<ReferenceInclusion>>();
  for (const [id, item] of index.items) {
    const owner = index.owners.get(id);
    if (!owner || owner === id) continue;
    const found = types.get(owner) ?? new Set<ReferenceInclusion>();
    found.add(item.scope); types.set(owner, found);
  }
  return [...types].filter(([, found]) => inclusions.every(type => found.has(type))).map(([id]) => id);
}

/** Index native Zotero descriptor tags by Reference family once; standalone notes differ from child notes. */
export function buildZoteroDescriptorTagIndex(catalog: Catalog, resolved = referenceOwners(catalog.items)): ZoteroDescriptorTagIndex {
  const owners = new Map<string, string>(), families = new Map<string, SourceZoteroDescriptorTags>();
  const items: ZoteroDescriptorTagIndex['items'] = new Map();
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key), owner = resolved.get(id);
    if (!owner || item.data.linkMode === 'embedded_image') continue;
    owners.set(id, owner);
    const family = families.get(owner) ?? { references: new Set<string>(), annotations: new Set<string>(), attachments: new Set<string>(), notes: new Set<string>() };
    families.set(owner, family);
    const zoteroDescriptorTags = new Set<string>();
    for (const zoteroDescriptorTag of Array.isArray(item.data.tags) ? item.data.tags : []) {
      if (!isObject(zoteroDescriptorTag) || typeof zoteroDescriptorTag.tag !== 'string' || !zoteroDescriptorTag.tag) continue;
      zoteroDescriptorTags.add(zoteroDescriptorTag.tag);
      if (id === owner) family.references.add(zoteroDescriptorTag.tag);
      if (item.data.itemType === 'annotation') family.annotations.add(zoteroDescriptorTag.tag);
      if (item.data.itemType === 'attachment') family.attachments.add(zoteroDescriptorTag.tag);
      if (item.data.itemType === 'note') family.notes.add(zoteroDescriptorTag.tag);
    }
    if (item.data.itemType === 'attachment' || id !== owner && ['annotation', 'note'].includes(scalarText(item.data.itemType))) {
      items.set(id, { scope: item.data.itemType === 'annotation' ? 'annotations' : item.data.itemType === 'attachment' ? 'attachments' : 'notes', zoteroDescriptorTags });
    }
  }
  return { families, owners, items };
}
export function hasZoteroDescriptorTagConditions(state: ZoteroDescriptorTagFilterState): boolean {
  return Object.keys(state.zoteroDescriptorTagConditions).length > 0 || state.zoteroDescriptorTagConditionGroups.length > 0;
}
function zoteroDescriptorTagConditionPredicate(state: ZoteroDescriptorTagFilterState): (zoteroDescriptorTags: ReadonlySet<string>) => boolean {
  const entries = [...Object.entries(state.zoteroDescriptorTagConditions).map(([name, condition]) => ({ names: [name], condition })), ...state.zoteroDescriptorTagConditionGroups];
  const include = entries.filter(entry => entry.condition === 'include');
  const require = entries.filter(entry => entry.condition === 'require');
  const exclude = entries.filter(entry => entry.condition === 'exclude');
  const matches = (entry: { names: string[] }, tags: ReadonlySet<string>): boolean => entry.names.some(name => tags.has(name));
  return tags => require.every(entry => matches(entry, tags)) && (!include.length || include.some(entry => matches(entry, tags))) && !exclude.some(entry => matches(entry, tags));
}
export function matchingZoteroDescriptorTagIDs(index: ZoteroDescriptorTagIndex, state: ZoteroDescriptorTagFilterState, kind: WorkbenchKind): ZoteroDescriptorTagMatches | undefined {
  if (!hasZoteroDescriptorTagConditions(state)) return undefined;
  const { families } = evaluateZoteroDescriptorTags(index, state);
  const references = [...families], matchesItem = itemZoteroDescriptorTagPredicate(index, state);
  const rows = kind === 'references' ? references : [...index.items.keys()].filter(id => families.has(index.owners.get(id)!) && matchesItem({ id }));
  return { references, rows };
}

/** Qualifying assignments can introduce a descriptor tag row; disabled item classes cannot. */
export function qualifyingZoteroDescriptorTagIDs(index: ZoteroDescriptorTagIndex, state: ZoteroDescriptorTagFilterState): Set<string> {
  return evaluateZoteroDescriptorTags(index, state).qualifying;
}

function evaluateZoteroDescriptorTags(index: ZoteroDescriptorTagIndex, state: ZoteroDescriptorTagFilterState): { families: Set<string>; qualifying: Set<string> } {
  const matches = zoteroDescriptorTagConditionPredicate(state);
  const scopes = new Set(state.filterScope), excluded = [...Object.entries(state.zoteroDescriptorTagConditions).filter(([, condition]) => condition === 'exclude').map(([name]) => name), ...state.zoteroDescriptorTagConditionGroups.filter(group => group.condition === 'exclude').flatMap(group => group.names)];
  const families = new Set<string>(), qualifying = new Set<string>(), blocked = new Set<string>();
  for (const [id, family] of index.families) {
    if (!scopes.has('references')) continue;
    if (excluded.some(name => family.references.has(name))) { blocked.add(id); continue; }
    if (matches(family.references)) { families.add(id); qualifying.add(id); }
  }
  for (const [id, item] of index.items) {
    const owner = index.owners.get(id)!;
    if (id === owner || blocked.has(owner) || !scopes.has(item.scope) || !matches(item.zoteroDescriptorTags)) continue;
    families.add(owner); qualifying.add(id);
  }
  return { families, qualifying };
}

/** Enabled child classes match their own tags; disabled classes remain visible. */
export function itemZoteroDescriptorTagPredicate(index: ZoteroDescriptorTagIndex, state: ZoteroDescriptorTagFilterState): (item: Pick<ScopeItem, 'id' | 'queryRecordID'>) => boolean {
  const matches = zoteroDescriptorTagConditionPredicate(state), scopes = new Set(state.filterScope);
  return item => {
    const id = item.queryRecordID ?? item.id, record = index.items.get(id);
    if (!record || !scopes.has(record.scope)) return true;
    return matches(record.zoteroDescriptorTags);
  };
}
export function zoteroDescriptorTagFamilies(index: ZoteroDescriptorTagIndex, rows: readonly ScopeItem[], scope: WorkbenchScope): Set<string> {
  return new Set(rows.filter(scopePredicate(scope)).map(row => index.owners.get(row.queryRecordID ?? row.id) ?? row.id));
}
export function zoteroDescriptorTagNames(index: ZoteroDescriptorTagIndex, rows: readonly ScopeItem[], scope: WorkbenchScope, sources: readonly ZoteroDescriptorTagSource[]): string[] {
  const names = new Set<string>();
  const families = zoteroDescriptorTagFamilies(index, rows, scope);
  for (const id of families) {
    const family = index.families.get(id);
    if (family) for (const source of sources) for (const name of family[source]) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
