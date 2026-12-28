import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { libraryKey } from '../src/types';
import { readDatabaseRecords, ZoteroDatabase } from '../src/zotero-database';
import { addTrashedReferenceFixture, createDatabaseFixture } from './database-fixture';

const directories: string[] = [];
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'zaf-db-trash-')); directories.push(directory);
  const databasePath = join(directory, 'zotero.sqlite');
  return { db: createDatabaseFixture(databasePath), location: { dataDirectory: directory, databasePath,
    profileDirectory: '', baseAttachmentPath: '', httpPort: 23119, profiles: [], warnings: [] } };
}

describe('database trash visibility', () => {
  it('excludes a trashed Reference and all unmarked descendants before catalog ingestion', async () => {
    const { db, location } = await fixture();
    try {
      const before = readDatabaseRecords(db, 'all');
      addTrashedReferenceFixture(db);
      const after = readDatabaseRecords(db, 'all');
      expect(after.items).toEqual(before.items);
      const catalog = await new ZoteroDatabase(defaultSettings(), location, 'copy').loadCatalog();
      expect(catalog.warnings).toEqual([]);
      expect(catalog.annotations).toHaveLength(3);
      expect(catalog.items.some(item => item.key.startsWith('TRASH'))).toBe(false);
      // The original database still contains every trashed record.
      expect(db.prepare('SELECT count(*) AS count FROM items WHERE itemID >= 101').get()?.count).toBe(5);
    } finally { db.close(); }
  });

  it.each([
    { deleted: [1], removed: [1, 2, 3, 4], annotations: 1 },
    { deleted: [2], removed: [2, 3, 4], annotations: 1 },
    { deleted: [3], removed: [3], annotations: 2 },
    { deleted: [1, 2, 3], removed: [1, 2, 3, 4], annotations: 1 },
  ])('excludes the branch marked at $deleted without affecting another library or live siblings', async ({ deleted, removed, annotations }) => {
    const { db } = await fixture();
    try {
      for (const id of deleted) db.prepare('INSERT INTO deletedItems VALUES (?)').run(id);
      const data = readDatabaseRecords(db, 'all');
      expect(data.items.map(item => item.local!.itemID)).toEqual([1, 2, 3, 4, 11, 12, 13].filter(id => !removed.includes(id)));
      const catalog = buildCatalog(data.items, data.collections, defaultSettings());
      expect(catalog.warnings).toEqual([]); expect(catalog.annotations).toHaveLength(annotations);
      expect(catalog.annotations.some(annotation => annotation.zt.libraryType === 'group' && annotation.zt.itemKey === 'ANNOT001')).toBe(true);
      expect(readDatabaseRecords(db, 'group-77').items.map(item => item.local!.itemID)).toEqual([11, 12, 13]);
      expect(readDatabaseRecords(db, 'user').items.every(item => item.library?.type === 'user')).toBe(true);
    } finally { db.close(); }
  });

  it('preserves live standalone attachments and notes and ignores attachment-note pseudo-parents', async () => {
    const { db } = await fixture();
    try {
      addTrashedReferenceFixture(db);
      db.exec(`UPDATE itemAttachments SET parentItemID = NULL WHERE itemID = 2;
        UPDATE itemNotes SET parentItemID = 101 WHERE itemID = 2;
        INSERT INTO items(itemID,itemTypeID,libraryID,key) VALUES (21,4,1,'LIVENOTE');
        INSERT INTO itemNotes VALUES (21,NULL,'<p>Live standalone note</p>');`);
      const data = readDatabaseRecords(db, 'all'), catalog = buildCatalog(data.items, data.collections, defaultSettings());
      expect(catalog.warnings).toEqual([]); expect(catalog.annotations).toHaveLength(3);
      expect(catalog.references.map(context => libraryKey(context.raw.reference.library, context.raw.reference.key)))
        .toEqual(['user-12345:PARENT01', 'user-12345:ATTACH01', 'group-77:PARENT01', 'user-12345:LIVENOTE']);
      expect(catalog.annotations.filter(annotation => annotation.zt.libraryType === 'user').every(annotation => annotation.zt.referenceKey === 'ATTACH01')).toBe(true);
    } finally { db.close(); }
  });

  it.each(['missing', 'cycle'] as const)('retains diagnostics for a genuinely %s annotation hierarchy', async kind => {
    const { db } = await fixture();
    try {
      addTrashedReferenceFixture(db);
      if (kind === 'missing') db.exec('UPDATE itemAnnotations SET parentItemID = 999 WHERE itemID = 3');
      else db.exec(`UPDATE items SET itemTypeID = 2 WHERE itemID = 1;
        INSERT INTO itemAttachments VALUES (1,2,0,'application/pdf','storage:cycle.pdf');`);
      const data = readDatabaseRecords(db, 'all'), catalog = buildCatalog(data.items, data.collections, defaultSettings());
      expect(data.items.some(item => item.key === 'ANNOT001' && item.library?.type === 'user')).toBe(true);
      expect(catalog.warnings).toEqual(kind === 'missing' ? ['Annotation ANNOT001: containing attachment is unavailable.']
        : ['Annotation ANNOT001: top-level reference is unavailable.', 'Annotation ANNOT002: top-level reference is unavailable.']);
    } finally { db.close(); }
  });
});
