import { referenceOwners } from '../reference-records';
import { libraryKey, type Catalog } from '../types';
import { contextID } from './items';
import { buildZoteroDescriptorTagIndex } from './scope';
import { projectReferenceChildren } from './reference-children';
import { buildZoteroDescriptorTagRecords, scopeZoteroDescriptorTagRecords, type ZoteroDescriptorTagRecord } from './zotero-descriptor-tags';
import type { WorkbenchSnapshot } from './session';

/** Index lifetime is an immutable session snapshot, never a mutable caller-owned catalog. */
export class WorkbenchIndexes {
  readonly owners;
  readonly items;
  readonly references;
  readonly annotations;
  private zoteroDescriptorTagIndex?: ReturnType<typeof buildZoteroDescriptorTagIndex>;
  private childIndex?: ReturnType<typeof projectReferenceChildren>;
  private readonly assignments = new Map<string, ZoteroDescriptorTagRecord[]>();
  constructor(private readonly catalog: Catalog) {
    this.owners = referenceOwners(catalog.items);
    this.items = new Map(catalog.items.map(item => [libraryKey(item.library, item.key), item]));
    this.references = new Map(catalog.references.map(context => [contextID(context), context]));
    this.annotations = new Map(catalog.annotations.map(context => [libraryKey(context.raw.annotation.library, context.raw.annotation.key), context]));
  }
  get zoteroDescriptorTags() { return this.zoteroDescriptorTagIndex ??= buildZoteroDescriptorTagIndex(this.catalog, this.owners); }
  get children() { return this.childIndex ??= projectReferenceChildren(this.catalog, this.owners, this.items); }
  zoteroDescriptorTagRecords(settings: WorkbenchSnapshot['settings'], scope?: ReadonlySet<string>, assignment: 'all' | 'manual' | 'automatic' = 'all'): ZoteroDescriptorTagRecord[] {
    let records = this.assignments.get(assignment);
    if (!records) { records = buildZoteroDescriptorTagRecords(this.catalog, settings, undefined, assignment, this.owners); this.assignments.set(assignment, records); }
    return scope ? scopeZoteroDescriptorTagRecords(records, scope, this.owners) : records;
  }
}
const indexes = new WeakMap<WorkbenchSnapshot, WorkbenchIndexes>();
export function workbenchIndexes(snapshot: WorkbenchSnapshot): WorkbenchIndexes {
  let index = indexes.get(snapshot);
  if (!index) { index = new WorkbenchIndexes(snapshot.catalog); indexes.set(snapshot, index); }
  return index;
}
