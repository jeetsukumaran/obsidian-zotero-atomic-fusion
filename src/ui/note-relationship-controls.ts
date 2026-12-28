import { Setting } from 'obsidian';
import type { NoteRelationship } from '../note-relationships';
import type { NoteKind } from '../types';

export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  citation: 'Citation notes', annotation: 'Annotation notes', comment: 'Comment notes',
  tag: 'Tag notes', collection: 'Collection notes', compilation: 'Compilations',
};

/** Operation drafts contain only temporary choices; property names remain central settings. */
export function noteRelationshipControls(container: HTMLElement, relationships: NoteRelationship[], origins: NoteKind[], changed?: () => void): void {
  const section = container.createEl('details', { cls: 'zaf-note-relationship-controls' });
  section.createEl('summary', { text: 'Links and related notes' });
  section.createEl('p', { cls: 'setting-item-description', text: 'These choices apply only to this operation. Each selected note is a starting point; related notes do not expand into further notes. Property names and display text use Metadata → Relationship link property names in settings.' });
  for (const relation of relationships.filter(row => origins.includes(row.origin))) {
    const group = section.createEl('details', { cls: 'zaf-note-relationship-row' });
    group.createEl('summary', { text: `${NOTE_KIND_LABELS[relation.origin]} → ${NOTE_KIND_LABELS[relation.destination]}` });
    for (const [key, title] of [
      ['forwardLink', 'Create/update forward link'], ['createDestination', 'Create destination if missing'], ['backlink', 'Create/update backlink'],
    ] as const) {
      new Setting(group).setName(title).addToggle(input => {
        input.toggleEl.setAttribute('aria-label', `${NOTE_KIND_LABELS[relation.destination]}: ${title}`);
        input.setValue(relation[key]).onChange(value => { relation[key] = value; changed?.(); });
      });
    }
  }
}
