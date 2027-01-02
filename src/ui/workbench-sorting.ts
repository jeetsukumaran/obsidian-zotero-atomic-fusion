import type { Tabulator } from 'tabulator-tables';
import type { WorkbenchColumn } from '../types';
import type { WorkbenchViewKind } from '../workbench/configuration';
import { resolveWorkbenchSorting, workbenchSortFromTable, type TableSort, type WorkbenchSort, type WorkbenchSortState } from '../workbench/sorting';

/** Synchronize header clicks, saved preferences, and temporary search fallbacks for every table. */
export class WorkbenchSorting {
  private ready = false;
  private disposed = false;
  private expected: TableSort[];
  constructor(private readonly table: Tabulator, private readonly columns: WorkbenchColumn[], private readonly kind: WorkbenchViewKind,
    private readonly configured: WorkbenchSort, private readonly state: WorkbenchSortState, private readonly changed: () => void,
    private ranked = false) {
    this.expected = this.resolve();
    table.on('tableBuilt', () => { this.ready = true; this.apply(); });
    table.on('tableDestroyed', () => { this.disposed = true; });
    table.on('dataSorted', sorters => {
      if (!this.ready || this.disposed) return;
      const actual = sorters.map(({ field, dir }) => ({ column: field, dir }));
      if (JSON.stringify(actual) === JSON.stringify(this.expected)) return;
      state.sort = workbenchSortFromTable(sorters, columns, kind);
      const ordinary = state.sort.filter(sort => sort.field !== 'relevance');
      if (ordinary.length) state.ordinary = ordinary;
      this.changed();
      // Apply tie-breakers after Tabulator completes the header-triggered sort.
      queueMicrotask(() => this.apply());
    });
  }
  update(ranked: boolean): void { this.ranked = ranked; this.apply(); }
  status(searching: boolean): string | undefined {
    return searching && !this.ranked && (this.state.sort ?? [this.configured]).some(sort => sort.field === 'relevance')
      ? 'Relevance unavailable for this query; using ordinary order.' : undefined;
  }
  private resolve(): TableSort[] { return resolveWorkbenchSorting(this.state, this.columns, this.kind, this.configured, this.ranked); }
  private apply(): void {
    if (!this.ready || this.disposed) return;
    this.expected = this.resolve();
    const actual = this.table.getSorters().map(({ field, dir }) => ({ column: field, dir }));
    if (JSON.stringify(actual) !== JSON.stringify(this.expected)) this.table.setSort(this.expected.map(sort => ({ ...sort })));
  }
}
