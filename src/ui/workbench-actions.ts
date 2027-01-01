import type { Menu } from 'obsidian';
import type AtomicFusionPlugin from '../main';
import type { NoteLinkContext } from '../types';
import { associatedItems } from '../workbench/associated-items';
import { WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import { contextID } from '../workbench/items';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { ExportTable } from '../workbench/tabular';
import { ANNOTATION_ACTION_LABELS, type ActionPresentation } from './annotation-action-dialog';
import { GENERATE_CITATION_NOTES_LABEL } from './reference-operations';
import { writeClipboardValues } from './clipboard-values';

export function workbenchMenuActions(owner: AtomicFusionPlugin, enabled: boolean, available: () => boolean) {
  return (menu: Menu, title: string, action: () => void | Promise<void>, disabled = false): void => {
    menu.addItem(item => item.setTitle(title).setDisabled(!enabled || disabled || !available()).onClick(() => {
      if (enabled && !disabled && available()) void Promise.resolve().then(action).catch(error => owner.report(title, [String(error)]));
    }));
  };
}

export function workbenchSubmenu(menu: Menu, title: string, enabled: boolean, build: (submenu: Menu) => void): void {
  menu.addItem(item => build(item.setTitle(title).setDisabled(!enabled).setSubmenu()));
}

const EMPTY_TABLE: ExportTable = { availableFields: [], displayedFields: [], rows: [] };

export function clipboardValueActions(menu: Menu, owner: AtomicFusionPlugin, groups: Array<[string, string[]]>, available: () => boolean): void {
  const add = workbenchMenuActions(owner, true, available);
  for (const [verb, append] of [['Copy', false], ['Append', true]] as const) {
    for (const [noun, values] of groups) add(menu, `${verb} ${noun} to clipboard`, () => writeClipboardValues(values, append), !values.some(Boolean));
  }
}

export function associatedNoteMenus(menu: Menu, owner: AtomicFusionPlugin, associated: ReturnType<typeof associatedItems>, kind: WorkbenchKind | 'zoteroDescriptorTags',
  snapshot: WorkbenchSnapshot | undefined, label: string, available: () => boolean, table = EMPTY_TABLE): void {
  const enabled = !!snapshot && available();
  const add = workbenchMenuActions(owner, enabled, available);
  const title = (type: WorkbenchKind, name: string) => kind === type ? name : `Associated ${name.toLowerCase()}`;

  const citation = () => workbenchSubmenu(menu, title('references', 'Citation notes'), enabled && associated.references.length > 0, child => {
    add(child, 'Open citation notes', () => owner.referenceOperations.openCitationNotes(associated.references), !associated.references.length);
    child.addSeparator();
    add(child, GENERATE_CITATION_NOTES_LABEL, () => owner.referenceOperations.generate(associated.references, label), !associated.references.length);
    child.addSeparator();
    clipboardValueActions(child, owner, [['reference citation keys', associated.references.map(context => context.reference.citationKey ?? '')],
      ['reference zotero keys', associated.references.map(context => context.zt.referenceKey)]], available);
  });
  const annotations = () => workbenchSubmenu(menu, title('annotations', 'Annotation notes'), enabled && associated.annotations.length > 0, child => {
    const contexts = associated.annotations;
    const presentation: ActionPresentation = { table, targetLabel: label };
    add(child, 'Open annotation notes', () => owner.openAnnotationNotes(contexts, snapshot!), !contexts.length);
    child.addSeparator();
    add(child, ANNOTATION_ACTION_LABELS['annotation-notes'], () => owner.annotationAction('annotation-notes', contexts, snapshot!, presentation), !contexts.length);
    add(child, 'Copy annotations to clipboard', () => owner.copyAnnotationNotes(contexts, snapshot!, false), !contexts.length);
    add(child, 'Copy annotation notes to clipboard', () => owner.copyAnnotationNotes(contexts, snapshot!, true), !contexts.length);
    child.addSeparator();
    clipboardValueActions(child, owner, [['annotation keys', contexts.map(context => context.zt.itemKey)]], available);
  });
  const comments = () => workbenchSubmenu(menu, title('comments', 'Comment notes'), enabled && associated.comments.length > 0, child => {
    const contexts = associated.comments;
    add(child, 'Open comment notes', () => owner.itemOperations.openComments(contexts, snapshot!), !contexts.length);
    child.addSeparator();
    add(child, 'Generate comment notes', () => owner.itemOperations.generateComments(contexts, snapshot!), !contexts.length);
    add(child, 'Copy comments to clipboard', () => owner.itemOperations.copyComments(contexts, snapshot!, false), !contexts.length);
    add(child, 'Copy comment notes to clipboard', () => owner.itemOperations.copyComments(contexts, snapshot!, true), !contexts.length);
    child.addSeparator();
    clipboardValueActions(child, owner, [['child keys', contexts.map(context => context.zt.itemKey)]], available);
  });
  if (kind === 'annotations') { annotations(); citation(); }
  else if (kind === 'comments') { comments(); citation(); annotations(); }
  else { citation(); if (kind === 'attachments') { annotations(); comments(); } else { comments(); annotations(); } }
}

/** Every workbench uses these labels, note operations, and association rules. */
export function noteActionMenus(menu: Menu, owner: AtomicFusionPlugin, targets: NoteLinkContext[], kind: WorkbenchKind,
  snapshot: WorkbenchSnapshot | undefined, label: string, available: () => boolean, table = EMPTY_TABLE): ReturnType<typeof associatedItems> {
  const associated = associatedItems(targets, kind, snapshot);
  const add = workbenchMenuActions(owner, !!snapshot && targets.length > 0, available);
  associatedNoteMenus(menu, owner, associated, kind, snapshot, label, available, table);
  const metadataOrigins = kind === 'attachments' ? [...associated.references, ...associated.comments, ...associated.annotations] : targets;
  menu.addSeparator();
  if (kind === 'attachments') add(menu, 'Create notes for attachment descriptor tags', () => owner.metadataNoteActions.attachmentZoteroDescriptorTags(associated.attachments, snapshot!));
  else add(menu, 'Create and link descriptor notes', () => owner.metadataNoteActions.link('descriptor', metadataOrigins, snapshot!));
  add(menu, 'Create and link collection notes', () => owner.metadataNoteActions.link('collection', metadataOrigins, snapshot!));
  return associated;
}

export function associatedWorkbenchActions(menu: Menu, owner: AtomicFusionPlugin, kind: WorkbenchKind,
  associated: ReturnType<typeof associatedItems>, available: () => boolean, subset: (replace: boolean) => void, embedded = false): void {
  const selected = associated[kind];
  const add = workbenchMenuActions(owner, selected.length > 0, available);
  workbenchSubmenu(menu, 'Open workbench for', selected.length > 0 && available(), child => {
    add(child, `Selected ${WORKBENCH_DEFINITIONS[kind].title}`, () => subset(false));
    child.addSeparator();
    for (const type of ['references', 'comments', 'attachments', 'annotations'] as const) {
      if (type === kind) continue;
      const targets = associated[type];
      add(child, `Associated ${WORKBENCH_DEFINITIONS[type].title}`,
        () => owner.openWorkbench({ pool: targets.map(contextID) }, 'tab', type), !targets.length);
    }
    if (!embedded) {
      child.addSeparator();
      add(child, 'Reopen this workbench with selection', () => subset(true));
    }
  });
}

export function zoteroEditActions(menu: Menu, owner: AtomicFusionPlugin, targets: NoteLinkContext[], snapshot: WorkbenchSnapshot | undefined,
  label: string, available: () => boolean): void {
  const add = workbenchMenuActions(owner, !!snapshot && targets.length > 0, available);
  add(menu, 'Edit fields…', () => owner.recordOperations.editFields(targets, snapshot!, label));
  add(menu, 'Edit descriptor tags…', () => owner.recordOperations.editZoteroDescriptorTags(targets, snapshot!, label));
  menu.addSeparator();
}
