import { ButtonComponent, setIcon } from 'obsidian';
import { RichContentRenderer } from '../rich-content';
import { renderRichContent } from './rich-content';
import type { ReviewCell, ReviewTable } from './review-dialog';

/** Preview and result tables share cell rendering, pagination, and renderer disposal. */
export class ReviewTableView {
  private readonly contentRenderer = new RichContentRenderer();
  private table?: ReviewTable;
  private page = 0;
  private label = 'Change preview';
  private readonly pageSize: number;
  private sortColumn = 0;
  private descending = false;
  constructor(private readonly preview: HTMLElement, private readonly pagination: HTMLElement,
    private readonly options: { renderMarkdown?: boolean; pageSize?: number; noun?: string; sortable?: boolean; showPageHint?: boolean; rowClass?(cells: ReviewCell[]): string } = {}) {
    this.pageSize = options.pageSize ?? 50;
  }
  show(table: ReviewTable, label = 'Change preview'): void {
    this.table = table; this.label = label; this.page = 0; this.renderPage();
  }
  dispose(): void { this.contentRenderer.clear(); }

  private renderPage(): void {
    if (!this.table) return;
    const { columns } = this.table;
    const rows = this.options.sortable ? [...this.table.rows].sort((a, b) => {
      const text = (cell: ReviewCell | undefined): string => typeof cell === 'string' ? cell : cell && 'text' in cell ? cell.text : cell?.before ?? '';
      return text(a[this.sortColumn]).localeCompare(text(b[this.sortColumn])) * (this.descending ? -1 : 1);
    }) : this.table.rows;
    this.contentRenderer.clear();
    this.preview.empty(); this.preview.scrollTop = 0; this.pagination.empty();
    const table = this.preview.createEl('table', { cls: 'zaf-review-table', attr: { 'aria-label': this.label } });
    const head = table.createEl('thead').createEl('tr');
    columns.forEach((column, index) => {
      const cell = head.createEl('th', { attr: { scope: 'col' } }); cell.style.width = `${column.width}%`;
      if (!this.options.sortable) { cell.setText(column.label); return; }
      const selected = index === this.sortColumn;
      cell.setAttribute('aria-sort', selected ? this.descending ? 'descending' : 'ascending' : 'none');
      const button = cell.createEl('button', { cls: 'zaf-review-table-sort', attr: { type: 'button' } });
      button.createSpan({ text: column.label });
      const icon = button.createSpan({ cls: 'zaf-review-table-sort-icon', attr: { 'aria-hidden': 'true' } });
      setIcon(icon, selected ? this.descending ? 'arrow-down' : 'arrow-up' : 'arrow-up-down');
      button.addEventListener('click', () => {
        this.descending = selected && !this.descending; this.sortColumn = index; this.page = 0; this.renderPage();
        this.preview.querySelectorAll<HTMLButtonElement>('.zaf-review-table-sort')[index]?.focus();
      });
    });
    const body = table.createEl('tbody');
    const start = this.page * this.pageSize;
    for (const cells of rows.slice(start, start + this.pageSize)) {
      const row = body.createEl('tr');
      if (this.options.rowClass) row.className = this.options.rowClass(cells);
      for (const value of cells) {
        const cell = row.createEl('td');
        if (typeof value === 'string') cell.setText(value || '—');
        else if ('before' in value) {
          for (const [label, text] of [['Before', value.before], ['After', value.after]]) {
            const block = cell.createDiv({ cls: 'zaf-review-change' });
            block.createSpan({ cls: 'zaf-review-cell-label', text: label }); block.createSpan({ text: text || '—' });
          }
        } else {
          const markdown = value.markdown === true && this.options.renderMarkdown !== false;
          renderRichContent(cell.createDiv({ cls: `zaf-review-cell-title${value.tone ? ` is-${value.tone}` : ''}` }), value.text, this.contentRenderer, markdown);
          if (value.detail) {
            const detail = cell.createDiv({ cls: 'zaf-review-cell-detail' });
            if (value.detailLabel) detail.createDiv({ cls: 'zaf-review-cell-label', text: `${value.detailLabel}:` });
            renderRichContent(detail.createDiv(), value.detail, this.contentRenderer, markdown);
          }
        }
      }
    }
    this.pagination.createSpan({ text: rows.length ? `${start + 1}–${Math.min(start + this.pageSize, rows.length)} of ${rows.length}${this.options.noun ? ` ${this.options.noun}` : ''}` : `No ${this.options.noun ?? 'items'}`, attr: { role: 'status' } });
    if (rows.length > this.pageSize) {
      if (this.options.showPageHint !== false) this.pagination.createSpan({ cls: 'zaf-review-page-hint', text: 'All items are included.' });
      new ButtonComponent(this.pagination).setButtonText('Previous').setDisabled(this.page === 0).onClick(() => { this.page--; this.renderPage(); });
      new ButtonComponent(this.pagination).setButtonText('Next').setDisabled(start + this.pageSize >= rows.length).onClick(() => { this.page++; this.renderPage(); });
    }
  }
}
