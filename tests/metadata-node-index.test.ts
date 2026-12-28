import { describe, expect, it, vi } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { buildMetadataNodes } from '../src/metadata-notes';
import { libraryKey, type ZoteroRecord } from '../src/types';
import { fixture } from './fixtures';

describe('metadata collection membership indexing', () => {
  it('reads each Reference membership and local identity once regardless of collection count', () => {
    const settings = defaultSettings(), data = fixture(settings);
    data.collections.push(...Array.from({ length: 400 }, (_, index) => ({ key: `C${String(index).padStart(7, '0')}`,
      version: 1, library: data.records[0]!.library, data: { name: `Empty ${index}`, parentCollection: false } })));
    const catalog = buildCatalog(data.records, data.collections, settings);
    const memberships = vi.fn(() => ['COLLECT2']), localIdentity = vi.fn(() => undefined);
    Object.defineProperty(data.records[0]!.data, 'collections', { get: memberships });
    for (const record of data.records) Object.defineProperty(record, 'local', { get: localIdentity });
    const nodes = buildMetadataNodes(catalog, settings);
    expect(nodes.collections).toHaveLength(402);
    expect(nodes.collections.find(node => node.key === 'COLLECT2')!.memberIDs.annotations).toHaveLength(2);
    expect(memberships).toHaveBeenCalledOnce();
    expect(localIdentity).toHaveBeenCalledTimes(data.records.length);
  });

  it('preserves child order, overlapping memberships, library separation, and filtered ownership', () => {
    const settings = defaultSettings(), user = { type: 'user' as const, id: 1 }, group = { type: 'group' as const, id: 1 };
    const item = (key: string, data: ZoteroRecord['data'], library = user as ZoteroRecord['library']): ZoteroRecord => ({ key, version: 1, library, data });
    const records = [
      item('REFER001', { itemType: 'book', title: 'First', collections: ['COLLECT1', 'COLLECT1', 'COLLECT2'] }),
      item('REFER002', { itemType: 'book', title: 'Second', collections: ['COLLECT1'] }),
      item('REFER001', { itemType: 'book', title: 'Group', collections: ['COLLECT1'] }, group),
      item('ATTACH02', { itemType: 'attachment', parentItem: 'REFER002' }),
      item('ATTACH01', { itemType: 'attachment', parentItem: 'REFER001' }),
      item('ATTACH01', { itemType: 'attachment', parentItem: 'REFER001' }, group),
      item('COMMENT2', { itemType: 'note', parentItem: 'REFER002' }),
      item('COMMENT1', { itemType: 'note', parentItem: 'REFER001' }),
      item('COMMENT1', { itemType: 'note', parentItem: 'REFER001' }, group),
      item('ANNOT002', { itemType: 'annotation', parentItem: 'ATTACH02', annotationType: 'highlight' }),
      item('ANNOT001', { itemType: 'annotation', parentItem: 'ATTACH01', annotationType: 'highlight' }),
      item('ANNOT001', { itemType: 'annotation', parentItem: 'ATTACH01', annotationType: 'highlight' }, group),
    ];
    const collections = [item('COLLECT1', { name: 'Main' }), item('COLLECT2', { name: 'Other' }), item('COLLECT1', { name: 'Group main' }, group)];
    const nodes = buildMetadataNodes(buildCatalog(records, collections, settings), settings);
    expect(nodes.collections.map(node => node.memberIDs)).toEqual([
      { references: ['user-1:REFER001', 'user-1:REFER002'], comments: ['user-1:COMMENT2', 'user-1:COMMENT1'],
        annotations: ['user-1:ANNOT001', 'user-1:ANNOT002'], attachments: ['user-1:ATTACH02', 'user-1:ATTACH01'] },
      { references: ['user-1:REFER001'], comments: ['user-1:COMMENT1'], annotations: ['user-1:ANNOT001'], attachments: ['user-1:ATTACH01'] },
      { references: ['group-1:REFER001'], comments: ['group-1:COMMENT1'], annotations: ['group-1:ANNOT001'], attachments: ['group-1:ATTACH01'] },
    ]);
    for (const node of nodes.collections) {
      expect(node.ownerIDs).toBe(node.memberIDs.references);
      const members = node.scope.members as { annotations: { raw: { annotation: ZoteroRecord } }[] };
      expect(members.annotations.map(context => libraryKey(context.raw.annotation.library, context.raw.annotation.key))).toEqual(node.memberIDs.annotations);
    }
    settings.globalFilters.references.exclusions.rules = [{ field: 'title', predicate: 'equals', value: 'Second' }];
    const filtered = buildMetadataNodes(buildCatalog(records, collections, settings), settings);
    expect(filtered.collections[0]!.memberIDs).toEqual(nodes.collections[1]!.memberIDs);
  });
});
