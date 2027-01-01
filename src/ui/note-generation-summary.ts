import { NoteOperations, summarizeNoteOperation, type NoteOperationOptions, type NoteRoot, type OperationNote } from '../note-operations';
import type { NoteRelationship } from '../note-relationships';
import { ObsidianStore } from '../obsidian-store';
import { errorMessage, type NoteKind, type Settings } from '../types';
import type { App } from 'obsidian';
import type { WorkbenchSnapshot } from '../workbench/session';
import { NOTE_KIND_LABELS, noteRelationshipControls } from './note-relationship-controls';

/** Distinguish content generation from possible updates to existing related notes. */
export function noteGenerationSummary(app: App, settings: Settings, snapshot: WorkbenchSnapshot,
  roots: () => Promise<NoteRoot[]> | NoteRoot[], options: () => NoteOperationOptions,
  relationships: NoteRelationship[], origins: NoteKind[]) {
  const vault = new ObsidianStore(app);
  const planner = new NoteOperations(vault, { ...settings, propertyErrorPolicy: 'stop' }, snapshot.catalog, { source: snapshot.source });
  let revision = 0, controller = new AbortController();
  let status: HTMLElement | undefined;
  let controls: ReturnType<typeof noteRelationshipControls> | undefined;
  let haveCounts = false;
  const refresh = async (): Promise<void> => {
    const current = ++revision;
    controller.abort(); controller = new AbortController();
    if (status) status.setText('Checking note generation…');
    try {
      const selected = await roots();
      if (current !== revision) return;
      if (controls && !haveCounts) {
        const counts = await planner.relationshipCounts(selected, relationships, controller.signal);
        if (current !== revision) return;
        controls.setCounts(counts); haveCounts = true;
      }
      const plan = await planner.previewPlan(selected, { ...options(), relationships: structuredClone(relationships) }, controller.signal);
      if (current !== revision || !status) return;
      if (plan.errors.length || plan.cancelled) { status.setText(`Unable to count notes: ${plan.errors.join(' ') || 'Planning stopped.'}`); return; }
      const kinds = [...new Set([...origins, ...relationships.filter(row => origins.includes(row.origin)).map(row => row.destination)])];
      const describe = (notes: OperationNote[], includeZero: boolean) => kinds.flatMap(kind => {
        const count = notes.filter(note => note.kind === kind).length;
        if (!count && !includeZero) return [];
        const label = NOTE_KIND_LABELS[kind].toLowerCase();
        return [`${count} ${count === 1 ? label.slice(0, -1) : label}`];
      }).join(', ');
      const { content, other } = summarizeNoteOperation(plan);
      const subject = `${content.length} ${content.length === 1 ? 'note' : 'notes'}`;
      const template = content.length === 1 ? 'its template' : 'their templates';
      const extra = other.length ? ` ${other.length} other existing ${other.length === 1 ? 'note may' : 'notes may'} receive property or backlink updates: ${describe(other, false)}.` : '';
      status.setText(`${subject} will be created or updated from ${template}: ${describe(content, true)}.${extra}`);
    } catch (error) { if (current === revision && status) status.setText(`Unable to count notes: ${errorMessage(error)}`); }
  };
  return {
    controls(container: HTMLElement): void {
      controls = noteRelationshipControls(container.createDiv(), relationships, origins, () => { void refresh(); }, new Map());
      void refresh();
    },
    summary(container: HTMLElement): void { status = container.createEl('p', { cls: 'zaf-note-generation-summary', attr: { role: 'status', 'aria-live': 'polite' } }); status.setText('Checking note generation…'); },
    refresh: (): void => { void refresh(); },
    dispose: (): void => { revision++; controller.abort(); },
  };
}
