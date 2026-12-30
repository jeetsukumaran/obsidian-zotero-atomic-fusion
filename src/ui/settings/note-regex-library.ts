import { ButtonComponent, DropdownComponent } from 'obsidian';
import { compileMetadataNoteFilters, type MetadataNoteKind, type MetadataNoteSettings, type NoteTextExpression } from '../../metadata-note-settings';
import { evaluateNoteReplacements } from '../../note-expression-evaluator';
import { errorMessage, isObject, stringValue } from '../../types';
import type { SettingsContext } from './context';

type Row = { library: string; before: string; after: string; outcome: string; inclusion: string };
type Column = keyof Row;

/** Check the current unsaved expression against the shared library snapshot. */
export function noteRegexLibrary(container: HTMLElement, ctx: SettingsContext, kind: MetadataNoteKind,
  expression: NoteTextExpression, settings: MetadataNoteSettings): { invalidate(): void; dispose(): void } {
  const root = container.createDiv({ cls: 'zaf-regex-library' });
  const button = new ButtonComponent(root).setButtonText('Check library');
  const status = root.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' } });
  const results = root.createDiv();
  let controller: AbortController | undefined, active = true, revision = 0;
  const invalidate = (): void => {
    revision++; controller?.abort(); controller = undefined; button.setDisabled(false); status.empty(); results.empty();
  };
  button.onClick(() => {
    invalidate(); controller = new AbortController();
    const signal = controller.signal, current = revision, draft = structuredClone(expression);
    status.setText('Checking library…'); button.setDisabled(true);
    void (async () => {
      try {
        if (!draft.pattern.trim()) throw new Error('Enter a regular expression.');
        new RegExp(draft.pattern, draft.flags);
        await ctx.previews.ensure();
        if (!active || signal.aborted || revision !== current) return;
        const nodes = ctx.previews.metadataNodes(kind), admitted = compileMetadataNoteFilters(settings.filters, kind);
        const inputs = nodes.map(node => kind === 'descriptor' ? node.name : stringValue(isObject(node.scope.collection) ? node.scope.collection.fullPathName : ''));
        const outputs = await evaluateNoteReplacements(inputs, draft, signal);
        if (!active || signal.aborted || revision !== current) return;
        const rows = nodes.map((node, index): Row => {
          const before = inputs[index]!, result = outputs[index]!;
          const included = admitted(kind === 'descriptor' ? { zoteroDescriptorTag: node.name }
            : { name: node.name, fullPathName: before, key: node.key ?? '' });
          return { library: node.library.name || node.libraryIdentity, before, after: result.matched || draft.nonMatch === 'unchanged' ? result.value : '—',
            outcome: result.matched ? result.value === before ? 'Matched, unchanged' : 'Transformed'
              : draft.nonMatch === 'error' ? 'Non-match: error' : draft.nonMatch === 'skip' ? 'Non-match: skipped' : 'Non-match: unchanged',
            inclusion: included ? 'Included' : 'Excluded' };
        });
        status.setText(`${rows.length} library records checked. Results show raw replacement text before path processing.`);
        showResults(results, rows);
      } catch (error) { if (active && !signal.aborted && revision === current) status.setText(`Library check failed: ${errorMessage(error)}`); }
      finally { if (active && revision === current) button.setDisabled(false); }
    })();
  });
  return { invalidate, dispose: () => { active = false; invalidate(); root.remove(); } };
}

function showResults(container: HTMLElement, rows: Row[]): void {
  container.empty();
  const controls = container.createDiv({ cls: 'zaf-regex-library-controls' });
  const outcomes = ['All outcomes', ...new Set(rows.map(row => row.outcome))];
  const filter = new DropdownComponent(controls);
  filter.selectEl.setAttribute('aria-label', 'Filter library check outcomes');
  for (const outcome of outcomes) filter.addOption(outcome, outcome);
  const inclusion = new DropdownComponent(controls);
  inclusion.selectEl.setAttribute('aria-label', 'Filter note eligibility');
  for (const value of ['All records', 'Included', 'Excluded']) inclusion.addOption(value, value);
  const tableArea = container.createDiv({ cls: 'zaf-regex-library-table' });
  const pagination = container.createDiv({ cls: 'zaf-regex-library-controls' });
  const columns: Array<[Column, string]> = [['before', 'Before'], ['after', 'After'], ['outcome', 'Outcome'], ['inclusion', 'Note filters'], ['library', 'Library']];
  let sort: Column = 'before', descending = false, page = 0;
  const render = (): void => {
    const filtered = rows.filter(row => (filter.getValue() === 'All outcomes' || row.outcome === filter.getValue())
      && (inclusion.getValue() === 'All records' || row.inclusion === inclusion.getValue()))
      .sort((a, b) => a[sort].localeCompare(b[sort]) * (descending ? -1 : 1));
    tableArea.empty(); pagination.empty();
    const table = tableArea.createEl('table', { cls: 'zaf-review-table', attr: { 'aria-label': 'Library regex check' } });
    const head = table.createEl('thead').createEl('tr');
    for (const [key, label] of columns) {
      const cell = head.createEl('th', { attr: { scope: 'col', 'aria-sort': sort === key ? descending ? 'descending' : 'ascending' : 'none' } });
      new ButtonComponent(cell).setButtonText(label).onClick(() => { descending = sort === key && !descending; sort = key; page = 0; render(); });
    }
    const body = table.createEl('tbody'), start = page * 50;
    for (const row of filtered.slice(start, start + 50)) {
      const tr = body.createEl('tr');
      for (const [key] of columns) tr.createEl('td', { text: row[key] || '—' });
    }
    pagination.createSpan({ text: filtered.length ? `${start + 1}–${Math.min(start + 50, filtered.length)} of ${filtered.length}` : 'No records', attr: { role: 'status' } });
    if (filtered.length > 50) {
      new ButtonComponent(pagination).setButtonText('Previous').setDisabled(page === 0).onClick(() => { page--; render(); });
      new ButtonComponent(pagination).setButtonText('Next').setDisabled(start + 50 >= filtered.length).onClick(() => { page++; render(); });
    }
  };
  filter.onChange(() => { page = 0; render(); }); inclusion.onChange(() => { page = 0; render(); });
  render();
}
