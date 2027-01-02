import { zoteroTimestamp } from '../date-time';
import type { ColumnDefinition } from 'tabulator-tables';
import { isObject, type WorkbenchColumn } from '../types';
import { WORKBENCH_ITEM_FIELDS, type WorkbenchViewKind } from './configuration';

export type WorkbenchSortField = 'dateAdded' | 'dateModified' | 'name' | 'library' | 'relevance' | `column.${string}`;
export type WorkbenchSortDirection = 'asc' | 'desc';
export interface WorkbenchSort { field: WorkbenchSortField; direction: WorkbenchSortDirection; }
export interface WorkbenchSortState { sort?: WorkbenchSort[]; ordinary?: WorkbenchSort[]; }
export interface TableSort { column: string; dir: WorkbenchSortDirection; }

export const DEFAULT_WORKBENCH_SORT: WorkbenchSort = { field: 'dateAdded', direction: 'desc' };
export const WORKBENCH_SORT_DIRECTIONS = { asc: 'Ascending (oldest first, A–Z)', desc: 'Descending (newest first, Z–A)' };
export function workbenchSortDirections(field: WorkbenchSortField): Record<string, string> {
  return field === 'relevance' ? { asc: 'Weakest first', desc: 'Strongest first' } : WORKBENCH_SORT_DIRECTIONS;
}

export function workbenchSortOptions(columns: WorkbenchColumn[], kind: WorkbenchViewKind = 'references'): Record<string, string> {
  return { relevance: 'Relevance', ...(kind === 'zoteroDescriptorTags' ? { name: 'Name', library: 'Library' } : { dateAdded: 'Date added', dateModified: 'Date modified' }),
    ...Object.fromEntries(columns.map(column => [`column.${column.name}`, `Column: ${column.name}`])) };
}

/** Removed or renamed sort columns fall back to the default date order. */
export function normalizeWorkbenchSort(field: unknown, direction: unknown, columns: WorkbenchColumn[], kind: WorkbenchViewKind = 'references'): WorkbenchSort {
  if (typeof field !== 'string' || !Object.hasOwn(workbenchSortOptions(columns, kind), field)) return kind === 'zoteroDescriptorTags' ? { field: 'name', direction: 'asc' } : { ...DEFAULT_WORKBENCH_SORT };
  return { field: field as WorkbenchSortField, direction: direction === 'asc' || direction === 'desc' ? direction : DEFAULT_WORKBENCH_SORT.direction };
}

/** Recognize unformatted native dates independently of the display column's name. */
export function workbenchDateColumn(column: WorkbenchColumn, kind: WorkbenchViewKind): 'dateAdded' | 'dateModified' | undefined {
  if (kind === 'zoteroDescriptorTags') return undefined;
  if (column.content && column.content !== 'text') return undefined;
  const match = /^\{\{\s*(annotation|reference|attachment|comment)\.(dateAdded|dateModified)\s*\}\}$/.exec(column.template.trim());
  return match?.[1] === WORKBENCH_ITEM_FIELDS[kind] ? match[2] as 'dateAdded' | 'dateModified' : undefined;
}

/** Prefer a visible native date column; hidden dates also support customized layouts. */
export function workbenchTableSort(columns: WorkbenchColumn[], kind: WorkbenchViewKind, sort: WorkbenchSort): TableSort[] {
  const resolved = normalizeWorkbenchSort(sort.field, sort.direction, columns, kind);
  const index = columns.findIndex(column => resolved.field === `column.${column.name}` || resolved.field === workbenchDateColumn(column, kind)
    || kind === 'zoteroDescriptorTags' && resolved.field === 'name' && /^\{\{\s*zoteroDescriptorTag\.name\s*\}\}$/.test(column.template.trim()));
  return [{ column: index < 0 ? resolved.field : `c${index}`, dir: resolved.direction }];
}

/** Store column names rather than their current table positions. */
export function workbenchSortFromTable(sorters: readonly { field: string; dir: WorkbenchSortDirection }[], columns: WorkbenchColumn[], kind: WorkbenchViewKind): WorkbenchSort[] {
  const options = workbenchSortOptions(columns, kind);
  return sorters.flatMap(({ field, dir }) => {
    const index = /^c(\d+)$/.exec(field), column = index && columns[Number(index[1])];
    const name = column ? `column.${column.name}` : field;
    return Object.hasOwn(options, name) ? [{ field: name as WorkbenchSortField, direction: dir }] : [];
  });
}

export function restoreWorkbenchSorting(value: unknown): WorkbenchSortState {
  const read = (input: unknown): WorkbenchSort[] | undefined => Array.isArray(input) ? input.filter((item): item is WorkbenchSort =>
    isObject(item) && typeof item.field === 'string' && (item.direction === 'asc' || item.direction === 'desc')) : undefined;
  return isObject(value) ? { sort: read(value.sort), ordinary: read(value.ordinary) } : {};
}

/** Tabulator's last sorter has highest priority. Relevance suspends when evidence is unavailable. */
export function resolveWorkbenchSorting(state: WorkbenchSortState, columns: WorkbenchColumn[], kind: WorkbenchViewKind, configured: WorkbenchSort, ranked: boolean): TableSort[] {
  const options = workbenchSortOptions(columns, kind);
  const valid = (sorts: WorkbenchSort[] | undefined) => sorts?.filter(sort => Object.hasOwn(options, sort.field));
  const saved = valid(state.sort);
  const selected = saved?.length ? saved : [normalizeWorkbenchSort(configured.field, configured.direction, columns, kind)];
  const fallback = configured.field !== 'relevance' ? configured : kind === 'zoteroDescriptorTags' ? { field: 'name', direction: 'asc' } as const
    : kind === 'annotations' && columns.some(column => column.name === 'Order') ? { field: 'column.Order', direction: 'asc' } as const : DEFAULT_WORKBENCH_SORT;
  const ordinary = valid(state.ordinary)?.filter(sort => sort.field !== 'relevance');
  const base = ordinary?.length ? ordinary : [fallback];
  const relevance = selected.some(sort => sort.field === 'relevance');
  const effective = relevance ? ranked ? [...base.filter(sort => !selected.some(item => item.field === sort.field)), ...selected] : base : selected;
  return [{ column: 'id', dir: 'asc' }, ...effective.flatMap(sort => workbenchTableSort(columns, kind, sort))];
}

// Tabulator swaps the arguments for descending sorts. Direction is needed only
// to keep missing dates at the bottom in both directions.
export const workbenchDateSorter: Exclude<ColumnDefinition['sorter'], string | undefined> = (a: unknown, b: unknown, _aRow, _bRow, _column, direction) => {
  const first = zoteroTimestamp(a), second = zoteroTimestamp(b);
  if (!Number.isFinite(first)) return !Number.isFinite(second) ? 0 : direction === 'asc' ? 1 : -1;
  if (!Number.isFinite(second)) return direction === 'asc' ? -1 : 1;
  return first - second;
};

/** Visible timestamp cells use local text but sort by their original instants. */
export function workbenchColumnDateSorter(field: 'dateAdded' | 'dateModified'): ColumnDefinition['sorter'] {
  return (_a, _b, aRow, bRow, column, direction, params) =>
    workbenchDateSorter(aRow.getData()[field], bRow.getData()[field], aRow, bRow, column, direction, params);
}
