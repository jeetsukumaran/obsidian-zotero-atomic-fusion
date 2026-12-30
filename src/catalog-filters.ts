import { scalarText } from './scalar-text';
import { isReference, referenceOwners } from './reference-records';
import { recordZoteroDescriptorTagDigest, withoutZoteroDescriptorTags } from './record-zotero-descriptor-tags';
import { compileFilterRule, FILTER_TARGETS, hasActiveGlobalFilters } from './filters';
import { isObject, libraryKey, type FilterTarget, type FilterSet, type GlobalFilters, type ZoteroRecord } from './types';

/** Arrays match individual values; absent fields supply no values. */
function valuesAt(value: unknown, path: string[]): string[] {
  if (Array.isArray(value)) return value.flatMap(item => valuesAt(item, path));
  if (!path.length) {
    if (isObject(value)) return Object.values(value).flatMap(item => valuesAt(item, []));
    return value === null || value === undefined ? [] : [scalarText(value)];
  }
  return isObject(value) && Object.hasOwn(value, path[0]!) ? valuesAt(value[path[0]!], path.slice(1)) : [];
}

export function filterCollections(collections: ZoteroRecord[], settings: GlobalFilters): ZoteroRecord[] {
  if (!settings.enabled) return collections;
  const compile = (set: FilterSet) => set.enabled ? set.rules.map(rule => ({ field: rule.field, match: compileFilterRule(rule, 'collections') })) : [];
  const inclusions = compile(settings.collections.inclusions), exclusions = compile(settings.collections.exclusions);
  if (!inclusions.length && !exclusions.length) return collections;
  const byID = new Map(collections.map(collection => [libraryKey(collection.library, collection.key), collection]));
  const path = (collection: ZoteroRecord): string => {
    const names: string[] = [], visited = new Set<string>();
    let current: ZoteroRecord | undefined = collection;
    while (current) {
      const id = libraryKey(current.library, current.key);
      if (visited.has(id)) throw new Error(`Collection ${collection.key}: cyclic parent hierarchy.`);
      visited.add(id); names.unshift(scalarText(current.data.name));
      const parent = current.data.parentCollection;
      if (!parent) break;
      current = byID.get(libraryKey(current.library, scalarText(parent)));
      if (!current) throw new Error(`Collection ${collection.key}: parent collection ${scalarText(parent)} is unavailable.`);
    }
    return names.join('/');
  };
  const filtered = collections.filter(collection => {
    const fields = { name: collection.data.name, key: collection.key, fullPathName: path(collection) };
    const matches = (rule: { field: string; match: (values: string[]) => boolean }) => rule.match(valuesAt(fields, [rule.field]));
    return (!inclusions.length || inclusions.some(matches)) && !exclusions.some(matches);
  });
  const visible = new Set(filtered.map(collection => libraryKey(collection.library, collection.key)));
  return filtered.map(collection => {
    let parent = collection.data.parentCollection;
    while (parent && !visible.has(libraryKey(collection.library, scalarText(parent)))) {
      parent = byID.get(libraryKey(collection.library, scalarText(parent)))?.data.parentCollection;
    }
    const data: ZoteroRecord['data'] = { ...collection.data, parentCollection: parent || false };
    delete data.fullPathName;
    return { ...collection, data };
  });
}

/** The catalog ingestion boundary. Every public view, including raw records, uses this result. */
export function filterRecords(records: ZoteroRecord[], settings: GlobalFilters): ZoteroRecord[] {
  if (!hasActiveGlobalFilters(settings)) return records;
  const compile = (set: FilterSet, target: FilterTarget) => set.enabled
    ? set.rules.map(rule => ({ path: rule.field.split('.'), match: compileFilterRule(rule, target) })) : [];
  const accepts = Object.fromEntries((Object.keys(FILTER_TARGETS) as FilterTarget[]).map(target => {
    const inclusions = compile(settings[target].inclusions, target), exclusions = compile(settings[target].exclusions, target);
    return [target, (value: unknown): boolean =>
      (!inclusions.length || inclusions.some(rule => rule.match(valuesAt(value, rule.path))))
      && !exclusions.some(rule => rule.match(valuesAt(value, rule.path)))];
  })) as Record<FilterTarget, (value: unknown) => boolean>;
  const fields = (record: ZoteroRecord): object => ({ ...withoutZoteroDescriptorTags(record.data), key: record.key, version: record.version,
    library: record.library, citationKey: record.citationKey ?? record.data.citationKey, data: record.data,
    zoteroDescriptorTags: Array.isArray(record.data.tags) ? record.data.tags.map(zoteroDescriptorTag => isObject(zoteroDescriptorTag) ? { zoteroDescriptorTag: zoteroDescriptorTag.tag, type: zoteroDescriptorTag.type ?? 0 } : zoteroDescriptorTag) : [] });
  // Record rules see original fields, including tags that Zotero descriptor tag filters subsequently remove.
  const excluded = new Set(records.filter(record => isReference(record) ? !accepts.references(fields(record))
    : record.data.itemType === 'note' ? !accepts.comments(fields(record))
      : record.data.itemType === 'annotation' && !accepts.annotations(fields(record))).map(record => libraryKey(record.library, record.key)));
  const owners = referenceOwners(records);
  const byID = new Map(records.map(record => [libraryKey(record.library, record.key), record]));
  return records.flatMap(record => {
    const id = libraryKey(record.library, record.key);
    if (excluded.has(id) || excluded.has(owners.get(id) ?? '')) return [];
    let parent = record.data.parentItem;
    const visited = new Set<string>();
    while (typeof parent === 'string' && parent) {
      const parentID = libraryKey(record.library, parent);
      if (excluded.has(parentID)) return [];
      if (visited.has(parentID)) break;
      visited.add(parentID); parent = byID.get(parentID)?.data.parentItem;
    }
    if (!Array.isArray(record.data.tags)) return [record];
    const zoteroDescriptorTags = record.data.tags.filter(zoteroDescriptorTag => accepts.zoteroDescriptorTags(isObject(zoteroDescriptorTag) ? { zoteroDescriptorTag: zoteroDescriptorTag.tag, type: zoteroDescriptorTag.type ?? 0 } : zoteroDescriptorTag));
    if (zoteroDescriptorTags.length === record.data.tags.length) return [record];
    return [{ ...record, originalZoteroDescriptorTagDigest: record.originalZoteroDescriptorTagDigest ?? recordZoteroDescriptorTagDigest(record), data: { ...record.data, tags: zoteroDescriptorTags } }];
  });
}
