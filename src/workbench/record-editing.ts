import { scalarText } from '../scalar-text';
import { isObject, libraryKey, type Fields, type NoteLinkContext, type ZoteroRecord } from '../types';
import { recordZoteroDescriptorTagNames, replaceRecordZoteroDescriptorTags, type ZoteroDescriptorTaggedItem } from './zotero-descriptor-tag-replacement';

export interface EditableField { name: string; label: string; multiline: boolean; }
export type ZoteroDescriptorTagEditScope = 'all' | 'selected';
export interface RecordEditWrite {
  kind: 'edit-records';
  fieldsByType: Record<string, string[]>;
  patches: Record<string, Fields>;
}

export function editableItems(contexts: NoteLinkContext[]): ZoteroDescriptorTaggedItem[] {
  return [...new Map(contexts.map(context => {
    const record = 'annotation' in context.raw ? context.raw.annotation : 'comment' in context.raw ? context.raw.comment
      : 'attachment' in context.raw ? context.raw.attachment : context.raw.reference;
    const id = libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, record.key);
    return [id, { record, zt: { libraryType: context.zt.libraryType, libraryID: context.zt.libraryID, stableID: id } }];
  })).values()];
}

const PROTECTED_FIELDS = new Set(['key', 'version', 'itemType', 'parentItem', 'dateAdded', 'dateModified', 'deleted', 'inPublications',
  'tags', 'collections', 'relations', 'creators', 'linkMode', 'path', 'filename', 'contentType', 'charset', 'md5', 'mtime',
  'annotationType', 'annotationPosition', 'annotationSortIndex', 'annotationAuthorName', '__proto__', 'constructor', 'prototype']);
const FIELD_LABELS: Record<string, string> = { note: 'Note (HTML)', annotationText: 'Annotation text', annotationComment: 'Annotation comment',
  annotationColor: 'Annotation color', annotationPageLabel: 'Page label', url: 'URL', DOI: 'DOI', ISBN: 'ISBN', ISSN: 'ISSN' };

/** Ordinary metadata comes from Zotero's schema; special item content uses Zotero's item JSON fields. */
export function editableFields(record: ZoteroRecord, fieldsByType: Record<string, string[]>): EditableField[] {
  const type = scalarText(record.data.itemType);
  const names = type === 'note' ? ['note'] : type === 'attachment' ? ['title', 'url', 'accessDate', 'note']
    : type === 'annotation' ? [...(['highlight', 'underline'].includes(scalarText(record.data.annotationType)) ? ['annotationText'] : []),
      'annotationComment', 'annotationColor', 'annotationPageLabel'] : fieldsByType[type] ?? [];
  return names.filter(name => !PROTECTED_FIELDS.has(name)).map(name => ({ name,
    label: FIELD_LABELS[name] ?? name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase()),
    multiline: ['note', 'abstractNote', 'extra', 'annotationText', 'annotationComment'].includes(name) }));
}

export function commonEditableFields(items: ZoteroDescriptorTaggedItem[], fieldsByType: Record<string, string[]>): EditableField[] {
  const fields = items.map(item => editableFields(item.record, fieldsByType));
  return (fields[0] ?? []).filter(field => fields.every(list => list.some(other => other.name === field.name)));
}

export function recordEditPatch(record: ZoteroRecord, operation: RecordEditWrite, id: string): Fields {
  const patch = operation.patches[id];
  if (!patch || !Object.keys(patch).length) throw new Error('No changes were captured for this item.');
  const allowed = new Set(editableFields(record, operation.fieldsByType).map(field => field.name));
  for (const [name, value] of Object.entries(patch)) {
    if (name === 'tags') {
      if (!Array.isArray(value) || value.some(zoteroDescriptorTag => !isObject(zoteroDescriptorTag) || typeof zoteroDescriptorTag.tag !== 'string' || !zoteroDescriptorTag.tag.trim())) throw new Error('Invalid Zotero descriptor tag list.');
    } else if (!allowed.has(name) || typeof value !== 'string') throw new Error(`Field ${name} cannot be edited on this item.`);
    if (name === 'annotationColor' && !/^#[0-9a-f]{6}$/i.test(scalarText(value))) throw new Error('Annotation color must be a six-digit hex color, such as #ffd400.');
  }
  return structuredClone(patch);
}

export function fieldEditPatches(items: ZoteroDescriptorTaggedItem[], fields: Record<string, string>): Record<string, Fields> {
  return Object.fromEntries(items.flatMap(item => {
    const patch = Object.fromEntries(Object.entries(fields).filter(([name, value]) => value !== scalarText(item.record.data[name] ?? '')));
    return Object.keys(patch).length ? [[item.zt.stableID, patch]] : [];
  }));
}

/** Stages native item Zotero descriptor tags with separate selection and library scopes. */
export class ZoteroDescriptorTagEditorDraft {
  private readonly zoteroDescriptorTags = new Map<string, Fields[]>();
  private readonly vocabulary = new Set<string>();
  private readonly selected: Set<string>;
  private readonly originalNames: Set<string>;
  constructor(readonly items: ZoteroDescriptorTaggedItem[], selectedIDs: string[], names: string[] = []) {
    this.selected = new Set(selectedIDs);
    this.originalNames = new Set(names);
    this.reset();
  }
  get selectionCount(): number { return this.selected.size; }
  reset(): void {
    this.vocabulary.clear();
    for (const name of this.originalNames) this.vocabulary.add(name);
    for (const item of this.items) this.zoteroDescriptorTags.set(item.zt.stableID,
      structuredClone((Array.isArray(item.record.data.tags) ? item.record.data.tags : []).filter(isObject)) as Fields[]);
    for (const item of this.items) for (const name of recordZoteroDescriptorTagNames(item.record)) this.vocabulary.add(name);
  }
  /** Add lazily loaded Zotero descriptor tag scope records without replacing staged selection edits. */
  include(items: ZoteroDescriptorTaggedItem[]): void {
    const known = new Set(this.items.map(item => item.zt.stableID));
    for (const item of items) {
      if (known.has(item.zt.stableID)) continue;
      known.add(item.zt.stableID); this.items.push(item);
      this.zoteroDescriptorTags.set(item.zt.stableID, structuredClone((item.record.data.tags ?? []) as Fields[]));
      for (const name of recordZoteroDescriptorTagNames(item.record)) { this.vocabulary.add(name); this.originalNames.add(name); }
    }
  }
  names(): string[] { return [...this.vocabulary]; }
  assignmentCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const id of this.selected) for (const name of new Set((this.zoteroDescriptorTags.get(id) ?? []).map(zoteroDescriptorTag => scalarText(zoteroDescriptorTag.tag)))) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }
  assignedCount(name: string): number {
    return this.assignmentCounts().get(name) ?? 0;
  }
  affectedCount(name: string, scope: ZoteroDescriptorTagEditScope): number {
    return [...this.zoteroDescriptorTags].filter(([id, zoteroDescriptorTags]) => (scope === 'all' || this.selected.has(id)) && zoteroDescriptorTags.some(zoteroDescriptorTag => zoteroDescriptorTag.tag === name)).length;
  }
  assign(name: string): void {
    name = name.trim().normalize();
    if (!name) throw new Error('Enter a Zotero descriptor tag name.');
    this.vocabulary.add(name);
    for (const id of this.selected) {
      const zoteroDescriptorTags = this.zoteroDescriptorTags.get(id);
      if (zoteroDescriptorTags && !zoteroDescriptorTags.some(zoteroDescriptorTag => zoteroDescriptorTag.tag === name)) zoteroDescriptorTags.push({ tag: name });
    }
  }
  unassign(name: string): void { for (const id of this.selected) this.zoteroDescriptorTags.set(id, (this.zoteroDescriptorTags.get(id) ?? []).filter(zoteroDescriptorTag => zoteroDescriptorTag.tag !== name)); }
  rename(before: string, after: string, scope: ZoteroDescriptorTagEditScope): void {
    after = after.trim().normalize();
    if (!after) throw new Error('Enter a Zotero descriptor tag name.');
    this.vocabulary.add(after);
    for (const item of this.items) {
      if (scope === 'selected' && !this.selected.has(item.zt.stableID)) continue;
      const record = { ...item.record, data: { ...item.record.data, tags: this.zoteroDescriptorTags.get(item.zt.stableID)! } };
      this.zoteroDescriptorTags.set(item.zt.stableID, replaceRecordZoteroDescriptorTags(record, [{ before, after }]) as Fields[]);
    }
    if (!this.affectedCount(before, 'all')) this.vocabulary.delete(before);
  }
  delete(name: string, scope: ZoteroDescriptorTagEditScope): void {
    for (const [id, zoteroDescriptorTags] of this.zoteroDescriptorTags) {
      if (scope === 'all' || this.selected.has(id)) this.zoteroDescriptorTags.set(id, zoteroDescriptorTags.filter(zoteroDescriptorTag => zoteroDescriptorTag.tag !== name));
    }
    if (!this.affectedCount(name, 'all')) this.vocabulary.delete(name);
  }
  patches(): Record<string, Fields> {
    return Object.fromEntries(this.items.flatMap(item => {
      const zoteroDescriptorTags = this.zoteroDescriptorTags.get(item.zt.stableID)!;
      return JSON.stringify(zoteroDescriptorTags) === JSON.stringify(item.record.data.tags ?? []) ? [] : [[item.zt.stableID, { tags: zoteroDescriptorTags }]];
    }));
  }
}

export function editValue(value: unknown): string {
  if (Array.isArray(value)) return value.flatMap(zoteroDescriptorTag => isObject(zoteroDescriptorTag) && typeof zoteroDescriptorTag.tag === 'string' ? [zoteroDescriptorTag.tag] : []).join(', ') || '—';
  return scalarText(value ?? '') || '—';
}
