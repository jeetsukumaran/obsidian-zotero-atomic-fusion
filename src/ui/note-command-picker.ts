import { FuzzySuggestModal, Notice, type App } from 'obsidian';
import type AtomicFusionPlugin from '../main';
import { errorMessage, stringValue, type AnnotationContext, type CommentContext, type ReferenceContext } from '../types';
import { projectItemContexts } from '../workbench/items';

type Choice = { label: string; select: () => void };

/** Select a single catalog record and open its existing note generation dialog. */
export async function chooseNoteRecord(owner: AtomicFusionPlugin, kind: 'citation' | 'comment' | 'annotation'): Promise<void> {
  const snapshot = await owner.session.ensureCatalog();
  const referenceLabel = (context: Pick<ReferenceContext, 'reference' | 'zt'>): string => stringValue(context.reference.title || context.reference.citationKey || context.zt.referenceKey);
  let choices: Choice[];
  if (kind === 'citation') {
    choices = snapshot.catalog.references.map(context => ({ label: `${referenceLabel(context)} · ${context.zt.referenceKey}`,
      select: () => owner.referenceOperations.generate([context], 'Selected reference') }));
  } else if (kind === 'comment') {
    choices = projectItemContexts(snapshot.catalog, snapshot.settings).comments.map((context: CommentContext) => ({
      label: `${stringValue(context.comment.note).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || context.zt.itemKey} · ${referenceLabel(context)} · ${context.zt.itemKey}`,
      select: () => owner.itemOperations.generateComments([context], snapshot) }));
  } else {
    choices = snapshot.catalog.annotations.map((context: AnnotationContext) => ({
      label: `${stringValue(context.annotation.highlight || context.annotation.comment || context.annotation.annotationType).slice(0, 120) || context.zt.itemKey} · ${referenceLabel(context)} · ${context.zt.itemKey}`,
      select: () => owner.annotationAction('annotation-notes', [context], snapshot, { targetLabel: 'Selected annotation', table: { availableFields: [], displayedFields: [], rows: [] } }) }));
  }
  if (!choices.length) { new Notice('No matching Zotero records are available.'); return; }
  new NoteRecordPicker(owner.app, choices.map(choice => ({ ...choice, select: () => {
    try { owner.session.assertGlobalFilters(snapshot.settings); choice.select(); }
    catch (error) { owner.report('Create note', [errorMessage(error)]); }
  } })), kind).open();
}

class NoteRecordPicker extends FuzzySuggestModal<Choice> {
  constructor(app: App, private readonly choices: Choice[], kind: string) { super(app); this.setPlaceholder(`Choose a Zotero ${kind === 'citation' ? 'reference' : kind === 'comment' ? 'child note' : 'annotation'}…`); }
  override getItems(): Choice[] { return this.choices; }
  override getItemText(choice: Choice): string { return choice.label; }
  override onChooseItem(choice: Choice): void { choice.select(); }
}
