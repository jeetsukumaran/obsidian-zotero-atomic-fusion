import type { Tabulator } from './tabulator';

/** Select all active rows in the focused workbench table. */
export function workbenchSelectAll(grid: HTMLElement, currentTable: () => Tabulator | undefined): void {
  grid.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key.toLowerCase() !== 'a' || event.altKey || event.shiftKey || event.ctrlKey === event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.tabulator-row') || target.closest('.zaf-workbench-grid, .zaf-embedded-grid') !== grid
      || target.closest('input, textarea, select, button, [contenteditable]:not([contenteditable="false"])')) return;
    const table = currentTable();
    if (!table) return;
    event.preventDefault(); event.stopPropagation();
    table.selectRow(table.getRows('active'));
  });
}
