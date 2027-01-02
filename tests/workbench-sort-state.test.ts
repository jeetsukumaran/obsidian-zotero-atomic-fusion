import { describe, expect, it } from 'vitest';
import type { Tabulator } from 'tabulator-tables';
import { WorkbenchSorting } from '../src/ui/workbench-sorting';
import { resolveWorkbenchSorting, restoreWorkbenchSorting, workbenchSortFromTable, workbenchSortOptions, type WorkbenchSortState, type TableSort } from '../src/workbench/sorting';

const columns = [{ name: 'Title', template: '{{ reference.title }}' }];
const configured = { field: 'dateAdded', direction: 'desc' } as const;

class Table {
  sorts: TableSort[];
  callbacks = new Map<string, ((...args: unknown[]) => void)[]>();
  constructor(sorts: TableSort[]) { this.sorts = sorts; }
  on(name: string, callback: (...args: unknown[]) => void) { this.callbacks.set(name, [...this.callbacks.get(name) ?? [], callback]); }
  emit(name: string, ...args: unknown[]) { this.callbacks.get(name)?.forEach(callback => callback(...args)); }
  getSorters() { return this.sorts.map(({ column, dir }) => ({ field: column, dir })); }
  setSort(sorts: TableSort[]) { this.sorts = sorts; this.emit('dataSorted', this.getSorters()); }
}

describe('shared table sorting state', () => {
  it('restores ordinary order after clearing a query and resumes relevance for the next query', async () => {
    const state: WorkbenchSortState = {};
    const table = new Table(resolveWorkbenchSorting(state, columns, 'references', configured, false));
    let saved = 0;
    const sorting = new WorkbenchSorting(table as unknown as Tabulator, columns, 'references', configured, state, () => saved++);
    table.emit('tableBuilt'); sorting.update(true);
    table.setSort([{ column: 'c0', dir: 'asc' }]); await Promise.resolve();
    table.setSort([{ column: 'relevance', dir: 'desc' }]); await Promise.resolve();
    expect(table.sorts).toEqual([{ column: 'id', dir: 'asc' }, { column: 'c0', dir: 'asc' }, { column: 'relevance', dir: 'desc' }]);
    const persisted = JSON.stringify(state);
    sorting.update(false);
    expect(table.sorts).toEqual([{ column: 'id', dir: 'asc' }, { column: 'c0', dir: 'asc' }]);
    table.emit('dataSorted', table.getSorters());
    expect(JSON.stringify(state)).toBe(persisted);
    sorting.update(true);
    expect(table.sorts.at(-1)).toEqual({ column: 'relevance', dir: 'desc' });
    expect(saved).toBe(2);
    expect(resolveWorkbenchSorting(restoreWorkbenchSorting(JSON.parse(persisted)), columns, 'references', configured, true)).toEqual(table.sorts);
    table.setSort([{ column: 'c0', dir: 'desc' }]); await Promise.resolve();
    sorting.update(false); sorting.update(true);
    expect(table.sorts.at(-1)).toEqual({ column: 'c0', dir: 'desc' });
    expect(table.sorts.some(sort => sort.column === 'relevance')).toBe(false);
  });

  it('keeps new-tab relevance defaults while falling back for searches without rankable evidence', () => {
    const state: WorkbenchSortState = {}, preference = { field: 'relevance', direction: 'desc' } as const;
    expect(resolveWorkbenchSorting(state, columns, 'references', preference, false).at(-1)).toEqual({ column: 'dateAdded', dir: 'desc' });
    expect(resolveWorkbenchSorting(state, columns, 'references', preference, true).at(-1)).toEqual({ column: 'relevance', dir: 'desc' });
    expect(resolveWorkbenchSorting(state, [{ name: 'Order', template: '' }], 'annotations', preference, false).at(-1)).toEqual({ column: 'c0', dir: 'asc' });
    expect(workbenchSortOptions(columns, 'zoteroDescriptorTags')).not.toHaveProperty('dateAdded');
    expect(resolveWorkbenchSorting(state, columns, 'zoteroDescriptorTags', preference, false).at(-1)).toEqual({ column: 'name', dir: 'asc' });
  });

  it('maps reordered columns by name and drops removed columns and internal ID sorting', () => {
    const saved = workbenchSortFromTable([{ field: 'id', dir: 'asc' }, { field: 'c0', dir: 'desc' }], columns, 'references');
    expect(saved).toEqual([{ field: 'column.Title', direction: 'desc' }]);
    expect(resolveWorkbenchSorting({ sort: saved }, [{ name: 'Other', template: '' }, ...columns], 'references', configured, false).at(-1)).toEqual({ column: 'c1', dir: 'desc' });
    expect(resolveWorkbenchSorting({ sort: saved }, [], 'references', configured, false).at(-1)).toEqual({ column: 'dateAdded', dir: 'desc' });
  });
});
