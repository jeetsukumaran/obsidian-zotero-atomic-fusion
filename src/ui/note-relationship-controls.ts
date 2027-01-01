import { relationshipID, type NoteRelationship } from '../note-relationships';
import type { NoteKind } from '../types';

export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  citation: 'Citation notes', annotation: 'Annotation notes', comment: 'Comment notes',
  descriptor: 'Descriptor notes', collection: 'Collection notes',
};

type RelationshipChoice = 'forwardLink' | 'createDestination' | 'backlink';
export type RelationshipSelection = 'generate' | 'link' | 'clear';

const CHOICES: { key: RelationshipChoice; label: string; title: string; description: string }[] = [
  { key: 'createDestination', label: 'Generate', title: 'Generate', description: 'Create the related note if missing, or regenerate its body and configured properties if it exists.' },
  { key: 'forwardLink', label: 'Forward link', title: 'Create/update forward link', description: 'Create or update the link from this note to the related note.' },
  { key: 'backlink', label: 'Backlink', title: 'Create/update backlink', description: 'Create or update the link from the related note back to this note.' },
];

export function setRelationshipChoices(relation: NoteRelationship, selection: RelationshipSelection): void {
  if (selection === 'clear') for (const { key } of CHOICES) relation[key] = false;
  else if (selection === 'generate') relation.createDestination = true;
  else { relation.forwardLink = true; relation.backlink = true; }
}

/** Shared selection controls leave ownership of settings or draft updates to the caller. */
export function noteRelationshipSelection(container: HTMLElement, select: (selection: RelationshipSelection) => void): void {
  const actions = container.createDiv({ cls: 'zaf-note-relationship-actions', attr: { role: 'group', 'aria-label': 'Select relationship choices' } });
  for (const [label, selection] of [['Generate all', 'generate'], ['Link all', 'link'], ['Clear', 'clear']] as const) {
    const button = actions.createEl('button', { text: label, attr: { type: 'button' } });
    button.addEventListener('click', () => select(selection));
  }
}

/** The caller owns updates so settings and operation drafts never share mutations. */
export function noteRelationshipMatrix(container: HTMLElement, relationships: readonly NoteRelationship[], changed: (relation: NoteRelationship, key: RelationshipChoice, value: boolean) => void, counts?: ReadonlyMap<string, number | null>): { refresh(): void; setCounts(counts: ReadonlyMap<string, number | null>): void } {
  const inputs: { input: HTMLInputElement; relation: NoteRelationship; key: RelationshipChoice }[] = [];
  const countLabels: { heading: HTMLElement; relation: NoteRelationship; name: string }[] = [];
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
    const heading = row.createEl('th', { text: name, attr: { scope: 'row' } });
    countLabels.push({ heading, relation, name });
    for (const choice of CHOICES) {
      const target = row.createEl('td').createEl('label', { cls: 'zaf-note-relationship-choice', attr: { title: choice.description } });
      const input = target.createEl('input', { type: 'checkbox', attr: { 'aria-label': `${label}: ${choice.title}` } });
      input.checked = relation[choice.key];
      input.addEventListener('change', () => changed(relation, choice.key, input.checked));
      inputs.push({ input, relation, key: choice.key });
    }
  }
  const setCounts = (values: ReadonlyMap<string, number | null>) => {
    for (const { heading, relation, name } of countLabels) {
      const count = values.get(relationshipID(relation));
      heading.setText(`${name} (${count === undefined ? '…' : count === null ? '?' : count})`);
    }
  };
  if (counts) setCounts(counts);
  return { refresh: () => { for (const { input, relation, key } of inputs) input.checked = relation[key]; }, setCounts };
}

/** Operation drafts contain only temporary choices; property names remain central settings. */
export function noteRelationshipControls(container: HTMLElement, relationships: NoteRelationship[], origins: NoteKind[], changed?: () => void, counts?: ReadonlyMap<string, number | null>): { setCounts(counts: ReadonlyMap<string, number | null>): void } {
  const section = container.createDiv({ cls: 'zaf-note-relationship-controls' });
  const visible = relationships.filter(row => origins.includes(row.origin));
  const header = section.createDiv({ cls: 'zaf-note-relationship-header' });
  header.createEl('h3', { text: 'Links and related notes', cls: 'zaf-note-relationship-heading' });
  noteRelationshipSelection(header, value => {
    for (const relation of visible) setRelationshipChoices(relation, value);
    matrix.refresh(); changed?.();
  });
  section.createEl('p', { cls: 'setting-item-description', text: 'For this operation only. Each row is independent; related notes do not create further notes. A ? count means a destination could not be resolved.' });
  const matrix = noteRelationshipMatrix(section, visible, (relation, key, value) => {
    relation[key] = value; changed?.();
  }, counts);
  return { setCounts: values => matrix.setCounts(values) };
}
