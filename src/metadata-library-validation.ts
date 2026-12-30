import { compileMetadataNoteFilters, METADATA_NOTE_EXPRESSION_FIELDS, type MetadataNoteExpressionField, type MetadataNoteKind } from './metadata-note-settings';
import type { MetadataNode, MetadataNoteReplacement } from './metadata-notes';
import { evaluateNoteReplacements } from './note-expression-evaluator';
import { NoteOperations, type NoteRoot } from './note-operations';
import { isObject, stringValue, type Catalog, type Settings, type VaultStore } from './types';

export type LibraryValidationStatus = 'valid' | 'skipped' | 'error';
export interface LibraryValidationRow {
  id: string; name: string; library: string; status: LibraryValidationStatus;
  baseDirectory?: string; path?: string; title?: string; detail: string; hypothetical: boolean;
}

/** Plan each record independently without writing notes. */
export async function validateMetadataLibrary(vault: VaultStore, settings: Settings, catalog: Catalog, nodes: readonly MetadataNode[], kind: MetadataNoteKind,
  signal: AbortSignal, progress: (done: number, total: number) => void = () => {}): Promise<LibraryValidationRow[]> {
  const noteSettings = settings[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
  const inputs = nodes.map(node => node.kind === 'descriptor' ? node.name : stringValue(isObject(node.scope.collection) ? node.scope.collection.fullPathName : ''));
  const fields = Object.keys(METADATA_NOTE_EXPRESSION_FIELDS) as MetadataNoteExpressionField[];
  type Batch = { indices: Map<string, number>; replacements: Map<MetadataNoteExpressionField, Awaited<ReturnType<typeof evaluateNoteReplacements>>>;
    invalid: Map<MetadataNoteExpressionField, Error> };
  const batches = new Map<MetadataNoteKind, Batch>();
  const replacement: MetadataNoteReplacement = async (node, field, text, expression, currentSignal) => {
    if (currentSignal?.aborted) throw new Error('Library validation cancelled.');
    const batch = batches.get(node.kind), index = batch?.indices.get(node.id);
    if (index !== undefined && batch?.invalid.has(field)) throw batch.invalid.get(field)!;
    const cached = index === undefined ? undefined : batch?.replacements.get(field)?.[index];
    if (cached) return cached;
    return (await evaluateNoteReplacements([text], expression, currentSignal))[0]!;
  };
  const operations = new NoteOperations(vault, settings, catalog, { metadataReplacement: replacement });
  const other: MetadataNoteKind = kind === 'descriptor' ? 'collection' : 'descriptor';
  const kinds: MetadataNoteKind[] = [kind];
  if (settings.noteRelationships.some(row => row.origin === kind && row.destination === other && (row.forwardLink || row.createDestination || row.backlink))) kinds.push(other);
  const owners = new Set(nodes.flatMap(node => node.ownerIDs));
  for (const currentKind of kinds) {
    const records = currentKind === kind ? nodes : operations.metadataNodesFor(currentKind).filter(node => node.ownerIDs.some(id => owners.has(id)));
    const batch: Batch = { indices: new Map(records.map((node, index) => [node.id, index])), replacements: new Map(), invalid: new Map() };
    batches.set(currentKind, batch);
    const texts = records.map(node => node.kind === 'descriptor' ? node.name : stringValue(isObject(node.scope.collection) ? node.scope.collection.fullPathName : ''));
    const options = settings[currentKind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
    for (const field of fields) {
      const expression = options[`${field}Expression`];
      if (expression.mode !== 'regex' || !records.length) continue;
      try { new RegExp(expression.pattern, expression.flags); }
      catch (error) { batch.invalid.set(field, error instanceof Error ? error : new Error(String(error))); continue; }
      batch.replacements.set(field, await evaluateNoteReplacements(texts, expression, signal));
    }
  }
  const rows: LibraryValidationRow[] = [];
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
      && noteSettings[`${field}Expression`].nonMatch === 'skip' && batches.get(kind)?.replacements.get(field)?.[index]?.matched === false);
    const detail = plan.errors.join('\n') || (status === 'skipped' ? admitted && !admitted(filterFields) ? 'Excluded by note filters.'
      : skipField ? `${METADATA_NOTE_EXPRESSION_FIELDS[skipField]} regular expression did not match; note skipped.` : 'Note skipped.'
      : plan.warnings.join('\n'));
    const actual = plan.roots[0]?.metadata;
    const preview = actual ?? await operations.inspectMetadataDestination(node, signal);
    const row: LibraryValidationRow = { id: node.id, name: inputs[index]!, library: node.library.name || node.libraryIdentity,
      status, baseDirectory: preview.baseDirectory, path: preview.path, title: preview.title,
      detail: [detail, ...('errors' in preview ? preview.errors : [])].filter(Boolean).join('\n'), hypothetical: !actual };
    rows.push(row);
    if ((index + 1) % 25 === 0 || index + 1 === nodes.length) {
      progress(index + 1, nodes.length);
      if (typeof window !== 'undefined') await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    }
  }
  return rows;
}
