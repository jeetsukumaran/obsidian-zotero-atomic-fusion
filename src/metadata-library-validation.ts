import { compileMetadataNoteFilters, METADATA_NOTE_EXPRESSION_FIELDS, type MetadataNoteExpressionField, type MetadataNoteKind } from './metadata-note-settings';
import { MetadataNotes, type MetadataNode, type MetadataNoteReplacement } from './metadata-notes';
import { evaluateNoteReplacements } from './note-expression-evaluator';
import { NoteOperations, type NoteRoot } from './note-operations';
import { Templates } from './templates';
import { isObject, stringValue, type Catalog, type Settings, type VaultStore } from './types';

export type LibraryValidationStatus = 'valid' | 'skipped' | 'error';
export interface LibraryValidationRow {
  id: string; name: string; library: string; status: LibraryValidationStatus;
  baseDirectory?: string; path?: string; title?: string; detail: string; hypothetical: boolean;
}

/** Plan each actual note operation without writes; check shared primary destinations together. */
export async function validateMetadataLibrary(vault: VaultStore, settings: Settings, catalog: Catalog, nodes: readonly MetadataNode[], kind: MetadataNoteKind,
  signal: AbortSignal, progress: (done: number, total: number) => void = () => {}): Promise<LibraryValidationRow[]> {
  const noteSettings = settings[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
  const inputs = nodes.map(node => node.kind === 'descriptor' ? node.name : stringValue(isObject(node.scope.collection) ? node.scope.collection.fullPathName : ''));
  const fields = Object.keys(METADATA_NOTE_EXPRESSION_FIELDS) as MetadataNoteExpressionField[];
  const replacements = new Map<MetadataNoteExpressionField, Awaited<ReturnType<typeof evaluateNoteReplacements>>>();
  const invalid = new Map<MetadataNoteExpressionField, Error>();
  for (const field of fields) {
    const expression = noteSettings[`${field}Expression`];
    if (expression.mode !== 'regex') continue;
    try { new RegExp(expression.pattern, expression.flags); }
    catch (error) { invalid.set(field, error instanceof Error ? error : new Error(String(error))); continue; }
    replacements.set(field, await evaluateNoteReplacements(inputs, expression, signal));
  }
  const indices = new Map(nodes.map((node, index) => [node.id, index]));
  const replacement: MetadataNoteReplacement = async (node, field, text, expression, currentSignal) => {
    if (currentSignal?.aborted) throw new Error('Library validation cancelled.');
    const index = node.kind === kind ? indices.get(node.id) : undefined;
    if (index !== undefined && invalid.has(field)) throw invalid.get(field)!;
    const cached = index === undefined ? undefined : replacements.get(field)?.[index];
    if (cached) return cached;
    return (await evaluateNoteReplacements([text], expression, currentSignal))[0]!;
  };
  const notes = new MetadataNotes(vault, new Templates(vault, settings), settings, replacement);
  const operations = new NoteOperations(vault, settings, catalog, { metadataReplacement: replacement });
  const rows: LibraryValidationRow[] = [], shared = new Map<string, { row: LibraryValidationRow; root: NoteRoot }[]>();
  let admitted: ReturnType<typeof compileMetadataNoteFilters> | undefined;
  try { admitted = compileMetadataNoteFilters(noteSettings.filters, kind); } catch { /* The planner reports invalid filters for each record. */ }
  for (const [index, node] of nodes.entries()) {
    if (signal.aborted) throw new Error('Library validation cancelled.');
    const root: NoteRoot = { kind, id: node.id };
    const plan = await operations.plan([root], {}, signal);
    if (signal.aborted) throw new Error('Library validation cancelled.');
    const status: LibraryValidationStatus = plan.errors.length || plan.cancelled ? 'error' : plan.skipped ? 'skipped' : 'valid';
    const filterFields: Record<string, string> = kind === 'descriptor' ? { zoteroDescriptorTag: node.name }
      : { name: node.name, fullPathName: inputs[index]!, key: node.key ?? '' };
    const skipField = fields.find(field => noteSettings[`${field}Expression`].mode === 'regex'
      && noteSettings[`${field}Expression`].nonMatch === 'skip' && replacements.get(field)?.[index]?.matched === false);
    const detail = plan.errors.join('\n') || (status === 'skipped' ? admitted && !admitted(filterFields) ? 'Excluded by note filters.'
      : skipField ? `${METADATA_NOTE_EXPRESSION_FIELDS[skipField]} regular expression did not match; note skipped.` : 'Note skipped.'
      : plan.warnings.join('\n'));
    const actual = plan.roots[0]?.metadata;
    const preview = actual ?? await notes.inspectDestination(node, signal);
    const row: LibraryValidationRow = { id: node.id, name: inputs[index]!, library: node.library.name || node.libraryIdentity,
      status, baseDirectory: preview.baseDirectory, path: preview.path, title: preview.title,
      detail: [detail, ...('errors' in preview ? preview.errors : [])].filter(Boolean).join('\n'), hypothetical: !actual };
    rows.push(row);
    if (status === 'valid' && row.path) {
      const group = shared.get(row.path) ?? []; group.push({ row, root }); shared.set(row.path, group);
    }
    if ((index + 1) % 25 === 0 || index + 1 === nodes.length) {
      progress(index + 1, nodes.length);
      if (typeof window !== 'undefined') await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    }
  }
  for (const group of shared.values()) if (group.length > 1) {
    const plan = await operations.plan(group.map(entry => entry.root), {}, signal);
    if (signal.aborted) throw new Error('Library validation cancelled.');
    if (plan.errors.length) for (const { row } of group) { row.status = 'error'; row.detail = plan.errors.join('\n'); }
  }
  return rows;
}
