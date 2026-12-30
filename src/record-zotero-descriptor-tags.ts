import { scalarText } from './scalar-text';
import { createHash } from 'node:crypto';
import { isObject, type Fields, type ZoteroRecord } from './types';

/** Opaque comparison value: excluded names never need to survive in catalog records. */
export function recordZoteroDescriptorTagDigest(record: ZoteroRecord): string {
  const zoteroDescriptorTags = (Array.isArray(record.data.tags) ? record.data.tags : []).flatMap(zoteroDescriptorTag =>
    isObject(zoteroDescriptorTag) ? [[scalarText(zoteroDescriptorTag.tag), Number(zoteroDescriptorTag.type ?? 0)]] : [])
    .sort((a, b) => a[0] === b[0] ? Number(a[1]) - Number(b[1]) : String(a[0]) < String(b[0]) ? -1 : 1);
  return createHash('sha256').update(JSON.stringify(zoteroDescriptorTags)).digest('hex');
}

/** Keep native Zotero descriptor tag fields in raw records only. */
export function withoutZoteroDescriptorTags(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'tags'));
}
