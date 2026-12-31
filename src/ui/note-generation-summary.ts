import { NoteOperations, type NoteOperationOptions, type NoteRoot } from '../note-operations';
import type { NoteRelationship } from '../note-relationships';
import { ObsidianStore } from '../obsidian-store';
import { errorMessage, type NoteKind, type Settings } from '../types';
import type { App } from 'obsidian';
import type { WorkbenchSnapshot } from '../workbench/session';
import { NOTE_KIND_LABELS, noteRelationshipControls } from './note-relationship-controls';

/** Use the generation planner to report body generation, excluding link-only updates. */
export function noteGenerationSummary(app: App, settings: Settings, snapshot: WorkbenchSnapshot,
  roots: () => Promise<NoteRoot[]> | NoteRoot[], options: () => NoteOperationOptions,
  relationships: NoteRelationship[], origins: NoteKind[]) {
  const vault = new ObsidianStore(app);
  const operation = () => new NoteOperations(vault, { ...settings, propertyErrorPolicy: 'stop' }, snapshot.catalog, { source: snapshot.source });
  let revision = 0, controller = new AbortController();
  let status: HTMLElement | undefined;
  let matrixContainer: HTMLElement | undefined;
  const refresh = async (): Promise<void> => {
    const current = ++revision;
    controller.abort(); controller = new AbortController();
    if (status) status.setText('Checking note generation…');
    try {
      const selected = await roots(), planner = operation();
      if (current !== revision) return;
      if (matrixContainer && !matrixContainer.hasChildNodes()) {
        noteRelationshipControls(matrixContainer, relationships, origins, () => { void refresh(); }, planner.relationshipCounts(selected, relationships));
      }
      const plan = await planner.plan(selected, { ...options(), relationships: structuredClone(relationships) }, controller.signal);
      if (current !== revision || !status) return;
      if (plan.errors.length || plan.cancelled) { status.setText(`Unable to count notes: ${plan.errors.join(' ') || 'Planning stopped.'}`); return; }
      const byPath = new Map(plan.notes.filter(note => note.primary && !plan.options.linksOnly || !vault.exists(note.path)).map(note => [note.path, note]));
      const kinds = [...new Set([...origins, ...relationships.filter(row => origins.includes(row.origin)).map(row => row.destination)])];
      const detail = kinds.map(kind => {
        const count = [...byPath.values()].filter(note => note.kind === kind).length;
        const label = NOTE_KIND_LABELS[kind].toLowerCase();
        return `${count} ${count === 1 ? label.slice(0, -1) : label}`;
      }).join(', ');
      status.setText(`${byPath.size} ${byPath.size === 1 ? 'note' : 'notes'} will be generated: ${detail}.`);
    } catch (error) { if (current === revision && status) status.setText(`Unable to count notes: ${errorMessage(error)}`); }
  };
  return {
    controls(container: HTMLElement): void { matrixContainer = container.createDiv(); void refresh(); },
    summary(container: HTMLElement): void { status = container.createEl('p', { cls: 'zaf-note-generation-summary', attr: { role: 'status', 'aria-live': 'polite' } }); status.setText('Checking note generation…'); },
    refresh: (): void => { void refresh(); },
    dispose: (): void => { revision++; controller.abort(); },
  };
}
