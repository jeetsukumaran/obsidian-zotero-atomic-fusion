import { setTimeout as delay } from 'node:timers/promises';
import { renderTemplateColumn, type ColumnValue } from './columns';
import { referenceOwners } from '../reference-records';
import { filterRecords } from '../catalog-filters';
import { isObject, libraryKey, type Catalog, type Settings, type ZoteroDescriptorTagColor, type ZoteroDescriptorTagViewExpression, type ZoteroRecord } from '../types';
import type { Templates } from '../templates';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from './configuration';
import { zoteroDescriptorTagExpressionActive, type ZoteroDescriptorTagRegexEvaluator } from './zotero-descriptor-tag-expression';

export type ZoteroDescriptorTagIdentity = { name: string; library: NonNullable<ZoteroRecord['library']> };
export interface ZoteroDescriptorTagRecord extends ZoteroDescriptorTagIdentity {
  id: string;
  color: string;
  records: Record<WorkbenchKind, string[]>;
  availableRecords: Record<WorkbenchKind, string[]>;
  owners: string[];
}
export interface ZoteroDescriptorTagRow {
  id: string; name: string; names: string[]; color: string; library: string; group: string;
  members: ZoteroDescriptorTagRecord[]; records: Record<WorkbenchKind, string[]>; owners: string[];
  availableRecords: Record<WorkbenchKind, string[]>;
  counts: Record<WorkbenchKind, number>; columns: ColumnValue[];
}
export const zoteroDescriptorTagID = (zoteroDescriptorTag: ZoteroDescriptorTagIdentity): string => JSON.stringify([libraryKey(zoteroDescriptorTag.library, ''), zoteroDescriptorTag.name]);
const kinds = Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[];
const emptyRecords = (): Record<WorkbenchKind, string[]> => ({ references: [], comments: [], attachments: [], annotations: [] });
const unique = (values: string[]): string[] => [...new Set(values)];
export function zoteroDescriptorTagMembers(rows: readonly ZoteroDescriptorTagRow[]): ZoteroDescriptorTagRecord[] {
  return [...new Map(rows.flatMap(row => row.members).map(zoteroDescriptorTag => [zoteroDescriptorTag.id, zoteroDescriptorTag])).values()];
}
export function zoteroDescriptorTagRecordIDs(rows: readonly ZoteroDescriptorTagRow[], kind: WorkbenchKind): string[] {
  return unique(rows.flatMap(row => row.records[kind]));
}

/** Index direct assignments once. Reference membership never comes from a child's Zotero descriptor tags. */
export function buildZoteroDescriptorTagRecords(catalog: Catalog, settings: Settings, ownerScope?: ReadonlySet<string>, assignment: 'all' | 'manual' | 'automatic' = 'all', owners = referenceOwners(catalog.items)): ZoteroDescriptorTagRecord[] {
  const result = new Map<string, ZoteroDescriptorTagRecord>();
  if (ownerScope) return scopeZoteroDescriptorTagRecords(buildZoteroDescriptorTagRecords(catalog, settings, undefined, assignment, owners), ownerScope, owners);
  const libraries = catalog.zoteroDescriptorTagLibraries ?? [];
  const colorsFor = (library: ZoteroDescriptorTagIdentity['library']): ZoteroDescriptorTagColor[] | undefined => libraries.find(entry => entry.library.type === library.type
    && (entry.library.id === library.id || library.type === 'user' && (entry.library.id === 0 || library.id === 0)))?.colors;
  const add = (zoteroDescriptorTag: ZoteroDescriptorTagIdentity): ZoteroDescriptorTagRecord => {
    const id = zoteroDescriptorTagID(zoteroDescriptorTag);
    let record = result.get(id);
    if (!record) {
      const colors = colorsFor(zoteroDescriptorTag.library);
      const records = emptyRecords();
      record = { ...zoteroDescriptorTag, id, color: colors ? colors.find(color => color.name === zoteroDescriptorTag.name)?.color ?? '' : 'Unavailable',
        records, availableRecords: records, owners: [] };
      result.set(id, record);
    }
    return record;
  };
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key), owner = owners.get(id);
    if (!owner || item.data.linkMode === 'embedded_image') continue;
    for (const zoteroDescriptorTag of Array.isArray(item.data.tags) ? item.data.tags : []) {
      if (!isObject(zoteroDescriptorTag) || typeof zoteroDescriptorTag.tag !== 'string' || !zoteroDescriptorTag.tag || assignment === 'manual' && zoteroDescriptorTag.type === 1 || assignment === 'automatic' && zoteroDescriptorTag.type !== 1) continue;
      const entry = add({ name: zoteroDescriptorTag.tag, library: item.library ?? { type: 'user', id: 0 } });
      const assigned: WorkbenchKind[] = [];
      if (id === owner) assigned.push('references');
      if (item.data.itemType === 'attachment') assigned.push('attachments');
      if (item.data.itemType === 'note' && id !== owner) assigned.push('comments');
      if (item.data.itemType === 'annotation') assigned.push('annotations');
      for (const kind of assigned) entry.records[kind].push(id);
      entry.owners.push(owner);
    }
  }
  // Colored names can remain in Zotero without any live assignments. Apply the Zotero descriptor tag ingestion policy to them too.
  if (!ownerScope && assignment === 'all') for (const { library, colors } of libraries) for (const color of colors ?? []) {
    const probe: ZoteroRecord = { key: 'TAGCOLOR', version: 0, library, data: { itemType: 'book', tags: [{ tag: color.name }] } };
    const filtered = filterRecords([probe], { ...settings.globalFilters, references: { inclusions: { enabled: false, rules: [] }, exclusions: { enabled: false, rules: [] } } });
    if (filtered[0]?.data.tags && (filtered[0].data.tags as unknown[]).length) {
      const actual = catalog.items.find(item => item.library?.type === library.type && (item.library.id === library.id || library.type === 'user' && library.id === 0))?.library ?? library;
      add({ name: color.name, library: actual });
    }
  }
  return [...result.values()].map(zoteroDescriptorTag => {
    const records = Object.fromEntries(kinds.map(kind => [kind, unique(zoteroDescriptorTag.records[kind])])) as ZoteroDescriptorTagRecord['records'];
    zoteroDescriptorTag.owners = unique(zoteroDescriptorTag.owners); zoteroDescriptorTag.records = records; zoteroDescriptorTag.availableRecords = records;
    return zoteroDescriptorTag;
  });
}

export function scopeZoteroDescriptorTagRecords(zoteroDescriptorTags: ZoteroDescriptorTagRecord[], scope: ReadonlySet<string>, owners: ReadonlyMap<string, string>): ZoteroDescriptorTagRecord[] {
  return zoteroDescriptorTags.filter(zoteroDescriptorTag => zoteroDescriptorTag.owners.some(owner => scope.has(owner))).map(zoteroDescriptorTag => ({ ...zoteroDescriptorTag,
    owners: zoteroDescriptorTag.owners.filter(owner => scope.has(owner)),
    records: Object.fromEntries(kinds.map(kind => [kind, zoteroDescriptorTag.records[kind].filter(id => scope.has(owners.get(id)!))])) as ZoteroDescriptorTagRecord['records'],
  }));
}

/** Apply descriptor tag conditions to assignments after library and Reference scoping. */
export function filterZoteroDescriptorTagAssignments(zoteroDescriptorTags: ZoteroDescriptorTagRecord[], qualifying: ReadonlySet<string>,
  matchesChild: (item: { id: string }) => boolean, owners: ReadonlyMap<string, string>): ZoteroDescriptorTagRecord[] {
  return zoteroDescriptorTags.filter(tag => kinds.some(kind => tag.records[kind].some(id => qualifying.has(id)))).map(tag => {
    const records = Object.fromEntries(kinds.map(kind => [kind, kind === 'references' ? tag.records[kind] : tag.records[kind].filter(id => matchesChild({ id }))])) as ZoteroDescriptorTagRecord['records'];
    return { ...tag, records, owners: unique(kinds.flatMap(kind => records[kind].flatMap(id => owners.get(id) ?? []))) };
  });
}

function combine(members: ZoteroDescriptorTagRecord[], name: string, id: string): ZoteroDescriptorTagRow {
  const records = members.length === 1 ? members[0]!.records : Object.fromEntries(kinds.map(kind => [kind, unique(members.flatMap(zoteroDescriptorTag => zoteroDescriptorTag.records[kind]))])) as ZoteroDescriptorTagRecord['records'];
  const availableRecords = members.every(zoteroDescriptorTag => zoteroDescriptorTag.records === zoteroDescriptorTag.availableRecords) ? records : members.length === 1 ? members[0]!.availableRecords : Object.fromEntries(kinds.map(kind => [kind, unique(members.flatMap(zoteroDescriptorTag => zoteroDescriptorTag.availableRecords[kind]))])) as ZoteroDescriptorTagRecord['availableRecords'];
  const colors = unique(members.map(zoteroDescriptorTag => zoteroDescriptorTag.color));
  return { id, name, names: unique(members.map(zoteroDescriptorTag => zoteroDescriptorTag.name)), color: colors.length === 1 ? colors[0]! : 'Mixed',
    library: unique(members.map(zoteroDescriptorTag => zoteroDescriptorTag.library.name || libraryKey(zoteroDescriptorTag.library, '').slice(0, -1))).join(', '),
    members, records, availableRecords, owners: unique(members.flatMap(zoteroDescriptorTag => zoteroDescriptorTag.owners)), group: '', columns: [],
    counts: Object.fromEntries(kinds.map(kind => [kind, records[kind].length])) as ZoteroDescriptorTagRow['counts'] };
}

export interface SidebarDescriptorTagRow { id: string; name: string; names: string[]; group: string; }
export const sidebarDescriptorTagRowID = (names: readonly string[]): string => JSON.stringify([...names].sort());

/** The sidebar combines names across its selected libraries and keeps their native identities for filtering. */
export async function projectSidebarDescriptorTags(names: string[], records: ZoteroDescriptorTagRecord[], templates: Templates, settings: Settings,
  options: ZoteroDescriptorTagProjectionOptions = {}): Promise<SidebarDescriptorTagRow[]> {
  const byName = new Map<string, ZoteroDescriptorTagRecord[]>();
  const wanted = new Set(names);
  for (const record of records) if (wanted.has(record.name)) {
    const members = byName.get(record.name) ?? []; members.push(record); byName.set(record.name, members);
  }
  const sourceRows = names.map(name => {
    const empty = emptyRecords();
    const members = byName.get(name) ?? [{ id: name, name, library: { type: 'user' as const, id: 0 }, color: '', records: empty, availableRecords: empty, owners: [] }];
    return combine(members, name, sidebarDescriptorTagRowID([name]));
  });
  const labels = await zoteroDescriptorTagExpressionLabels(sourceRows, options.conflate, templates, settings, options);
  const unions = new Map<string, { label: string; rows: ZoteroDescriptorTagRow[] }>();
  for (const [index, row] of sourceRows.entries()) {
    options.signal?.throwIfAborted();
    const label = labels[index] || row.name;
    const key = labels[index] ? `label:${label}` : `name:${row.name}`;
    const union = unions.get(key) ?? { label, rows: [] }; union.rows.push(row); unions.set(key, union);
  }
  const rows = [...unions.values()].map(union => {
    const members = union.rows.flatMap(row => row.members), names = unique(union.rows.map(row => row.name));
    return combine(members, union.label, sidebarDescriptorTagRowID(names));
  });
  const groups = await zoteroDescriptorTagExpressionLabels(rows, options.group, templates, settings, options);
  return rows.map((row, index) => ({ id: row.id, name: row.name, names: unique(row.members.map(member => member.name)).sort(),
    group: zoteroDescriptorTagExpressionActive(options.group) ? groups[index] || 'Ungrouped' : '' }));
}
export function zoteroDescriptorTagPreviewRow(record: ZoteroDescriptorTagRecord): ZoteroDescriptorTagRow {
  return combine([record], record.name, record.id);
}
export function zoteroDescriptorTagScope(row: ZoteroDescriptorTagRow): object {
  return { zoteroDescriptorTag: { name: row.name, names: row.names, color: row.color, library: row.library, counts: row.counts,
    libraries: unique(row.members.map(zoteroDescriptorTag => libraryKey(zoteroDescriptorTag.library, '').slice(0, -1))),
    members: row.members.map(zoteroDescriptorTag => ({ name: zoteroDescriptorTag.name, color: zoteroDescriptorTag.color, library: zoteroDescriptorTag.library })) } };
}

export interface ZoteroDescriptorTagProjectionOptions {
  conflate?: ZoteroDescriptorTagViewExpression;
  group?: ZoteroDescriptorTagViewExpression;
  regex?: ZoteroDescriptorTagRegexEvaluator;
  signal?: AbortSignal;
}

export async function zoteroDescriptorTagExpressionLabels(rows: ZoteroDescriptorTagRow[], expression: ZoteroDescriptorTagViewExpression | undefined,
  templates: Templates, settings: Settings, options: ZoteroDescriptorTagProjectionOptions = {}): Promise<string[]> {
  options.signal?.throwIfAborted();
  if (!expression || !zoteroDescriptorTagExpressionActive(expression)) return rows.map(row => row.name);
  if (expression.mode === 'regex') {
    if (!options.regex) throw new Error('Descriptor tag regular expressions require a worker evaluator.');
    return options.regex(rows.map(row => row.name), expression);
  }
  const values: string[] = [];
  for (const [index, row] of rows.entries()) {
    options.signal?.throwIfAborted();
    values.push((await templates.renderText(expression.template, zoteroDescriptorTagScope(row), settings)).trim());
    if (index % 100 === 99) await delay(0);
  }
  return values;
}

/** Conflation and grouping render labels only; original identities and assignments remain explicit. */
export async function projectZoteroDescriptorTags(zoteroDescriptorTags: ZoteroDescriptorTagRecord[], templates: Templates, settings: Settings, options: ZoteroDescriptorTagProjectionOptions = {}): Promise<ZoteroDescriptorTagRow[]> {
  const labels = async (rows: ZoteroDescriptorTagRow[], expression?: ZoteroDescriptorTagViewExpression): Promise<string[]> => {
    return zoteroDescriptorTagExpressionLabels(rows, expression, templates, settings, options);
  };
  const unions = new Map<string, { name: string; members: ZoteroDescriptorTagRecord[] }>();
  const names = settings.zoteroDescriptorTagWorkbenchColumns.map(column => column.name.trim().toLowerCase());
  if (names.some(name => !name) || new Set(names).size !== names.length) throw new Error('Descriptor tag column names must be nonempty and unique.');
  const conflated = zoteroDescriptorTagExpressionActive(options.conflate) ? await labels(zoteroDescriptorTags.map(zoteroDescriptorTag => combine([zoteroDescriptorTag], zoteroDescriptorTag.name, zoteroDescriptorTag.id)), options.conflate) : zoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.name);
  for (const [index, zoteroDescriptorTag] of zoteroDescriptorTags.entries()) {
    options.signal?.throwIfAborted();
    const name = conflated[index]!;
    // Empty expression results stay separate, preventing accidental union of unrelated Zotero descriptor tags.
    const id = zoteroDescriptorTagExpressionActive(options.conflate) && name ? `union:${JSON.stringify([libraryKey(zoteroDescriptorTag.library, ''), name])}` : zoteroDescriptorTag.id;
    const group = unions.get(id) ?? { name: name || zoteroDescriptorTag.name, members: [] };
    group.members.push(zoteroDescriptorTag); unions.set(id, group);
    if (index % 100 === 99) await delay(0);
  }
  const rows = [...unions].map(([id, entry]) => combine(entry.members, entry.name, id));
  const groups = await labels(rows, options.group);
  for (const [index, row] of rows.entries()) {
    options.signal?.throwIfAborted();
    const scope = zoteroDescriptorTagScope(row);
    row.group = zoteroDescriptorTagExpressionActive(options.group) ? groups[index] || 'Ungrouped' : '';
    row.columns = await Promise.all(settings.zoteroDescriptorTagWorkbenchColumns.map(column => renderTemplateColumn(column, scope, settings, templates)));
    if (index % 100 === 99) await delay(0);
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.library.localeCompare(b.library));
}
