import { relationshipID, type NoteRelationship } from '../note-relationships';
import type { NoteKind } from '../types';

export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  citation: 'Citation notes', annotation: 'Annotation notes', comment: 'Comment notes',
  descriptor: 'Descriptor notes', collection: 'Collection notes', compilation: 'Compilations',
};

type RelationshipChoice = 'forwardLink' | 'createDestination' | 'backlink';

const CHOICES: { key: RelationshipChoice; label: string; title: string; description: string }[] = [
  { key: 'forwardLink', label: 'Forward link', title: 'Create/update forward link', description: 'Create or update the link from this note to the related note.' },
  { key: 'createDestination', label: 'Create missing', title: 'Create destination if missing', description: 'Create the related note if missing. Existing bodies are preserved; configured properties and links are updated.' },
  { key: 'backlink', label: 'Backlink', title: 'Create/update backlink', description: 'Create or update the link from the related note back to this note.' },
];

export function setRelationshipChoices(relation: NoteRelationship, value: boolean): void {
  for (const { key } of CHOICES) relation[key] = value;
}

/** Shared selection controls leave ownership of settings or draft updates to the caller. */
export function noteRelationshipSelection(container: HTMLElement, select: (value: boolean) => void): void {
  const actions = container.createDiv({ cls: 'zaf-note-relationship-actions', attr: { role: 'group', 'aria-label': 'Select relationship choices' } });
  for (const [label, value] of [['All', true], ['None', false]] as const) {
    const button = actions.createEl('button', { text: label, attr: { type: 'button', 'aria-label': `Select ${label.toLowerCase()}` } });
    button.addEventListener('click', () => select(value));
  }
}

/** The caller owns updates so settings and operation drafts never share mutations. */
export function noteRelationshipMatrix(container: HTMLElement, relationships: readonly NoteRelationship[], changed: (relation: NoteRelationship, key: RelationshipChoice, value: boolean) => void, counts?: ReadonlyMap<string, number>): { refresh(): void } {
  const inputs: { input: HTMLInputElement; relation: NoteRelationship; key: RelationshipChoice }[] = [];
  const origins = new Set(relationships.map(row => row.origin));
  const table = container.createEl('table', { cls: 'zaf-note-relationship-matrix', attr: { 'aria-label': 'Links and related notes' } });
  const header = table.createEl('thead').createEl('tr');
  header.createEl('th', { text: origins.size > 1 ? 'From → To' : 'Related note', attr: { scope: 'col' } });
  for (const choice of CHOICES) header.createEl('th', { text: choice.label, attr: { scope: 'col', title: choice.description } });
  const body = table.createEl('tbody');
  for (const relation of relationships) {
    const label = `${NOTE_KIND_LABELS[relation.origin]} → ${NOTE_KIND_LABELS[relation.destination]}`;
    const row = body.createEl('tr', { cls: 'zaf-note-relationship-row' });
    const name = origins.size > 1 ? label : NOTE_KIND_LABELS[relation.destination];
    row.createEl('th', { text: counts ? `${name} (${counts.get(relationshipID(relation)) ?? 0})` : name, attr: { scope: 'row' } });
    for (const choice of CHOICES) {
      const target = row.createEl('td').createEl('label', { cls: 'zaf-note-relationship-choice', attr: { title: choice.description } });
      const input = target.createEl('input', { type: 'checkbox', attr: { 'aria-label': `${label}: ${choice.title}` } });
      input.checked = relation[choice.key];
      input.addEventListener('change', () => changed(relation, choice.key, input.checked));
      inputs.push({ input, relation, key: choice.key });
    }
  }
  return { refresh: () => { for (const { input, relation, key } of inputs) input.checked = relation[key]; } };
}

/** Operation drafts contain only temporary choices; property names remain central settings. */
export function noteRelationshipControls(container: HTMLElement, relationships: NoteRelationship[], origins: NoteKind[], changed?: () => void, counts?: ReadonlyMap<string, number>): void {
  const section = container.createDiv({ cls: 'zaf-note-relationship-controls' });
  const visible = relationships.filter(row => origins.includes(row.origin));
  const header = section.createDiv({ cls: 'zaf-note-relationship-header' });
  header.createEl('h3', { text: 'Links and related notes', cls: 'zaf-note-relationship-heading' });
  noteRelationshipSelection(header, value => {
    for (const relation of visible) setRelationshipChoices(relation, value);
    matrix.refresh(); changed?.();
  });
  section.createEl('p', { cls: 'setting-item-description', text: origins.length === 1 && origins[0] === 'compilation'
    ? 'Choices are remembered after successful generation. Each row is independent; related notes do not create further notes.'
    : 'For this operation only. Each row is independent; related notes do not create further notes.' });
  const matrix = noteRelationshipMatrix(section, visible, (relation, key, value) => {
    relation[key] = value; changed?.();
  }, counts);
}
