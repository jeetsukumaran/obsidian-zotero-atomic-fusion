import type { ExportResult } from './exporter';
import { NoteOperations, catalogForContexts, type NoteOperationOptions } from './note-operations';
import { referenceContext } from './note-destinations';
import { referenceIdentity } from './reference-records';
import type { PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import type { TypedNoteIntegration } from './typed-note-workflows';
import type { Catalog, NoteLinkContext, ReferenceContext, Settings, VaultStore } from './types';

/** Preserve workbench order while deduplicating owning References. */
export function citationNoteTargets(contexts: NoteLinkContext[]): { references: ReferenceContext[]; skipped: number } {
  const references = new Map<string, ReferenceContext>(), skipped = new Set<string>();
  for (const context of contexts) {
    const reference = referenceContext(context);
    if (!reference) { skipped.add('annotation' in context ? context.zt.stableID : referenceIdentity(context)); continue; }
    references.set(referenceIdentity(reference), reference);
  }
  return { references: [...references.values()], skipped: skipped.size };
}

export interface CitationNoteDestination { path: string; title: string; context: ReferenceContext; exists: boolean; }
export interface CitationNoteExportOptions extends NoteOperationOptions { catalog?: Catalog; }

/** Citation exports enter the same one-hop operation planner as every other note kind. */
export class CitationNoteExporter {
  private readonly templates: Templates;
  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly typedNotes?: TypedNoteIntegration,
    private readonly decidePropertyError?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
  }

  async destination(context: ReferenceContext, baseOverride?: string): Promise<CitationNoteDestination> {
    const note = await this.templates.citationNoteDestination(context, this.settings, baseOverride);
    return { ...note, exists: this.vault.exists(note.path) };
  }

  async export(contexts: NoteLinkContext[], options: CitationNoteExportOptions = {},
    onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<CitationNoteDestination>> {
    const { references, skipped } = citationNoteTargets(contexts);
    const operation = new NoteOperations(this.vault, this.settings, options.catalog ?? catalogForContexts(contexts),
      { typedNotes: this.typedNotes, decidePropertyError: this.decidePropertyError });
    const result = await operation.execute(references.map(context => ({ kind: 'citation', context })), options, onProgress, signal);
    return { ...result, skipped: result.skipped + skipped, notes: result.notes.filter(note => note.kind === 'citation')
      .map(note => ({ path: note.path, title: note.title, context: note.context as ReferenceContext, exists: this.vault.exists(note.path) })) };
  }
}
