import { defaultSettings } from '../src/defaults';
import type { Settings, ZoteroRecord } from '../src/types';

/** Synthetic library for repeatable loading and projection measurements; no personal records. */
export function largeLibraryFixture(settings: Settings = defaultSettings()) {
  const key = (prefix: string, index: number) => prefix + String(index).padStart(7, '0');
  const library = { type: 'user' as const, id: 12345, name: 'Fixture library' };
  const timestamps = { dateAdded: '2024-01-01T12:30:00Z', dateModified: '2024-05-01T12:30:00Z' };
  const collections: ZoteroRecord[] = Array.from({ length: 369 }, (_, index) => ({
    key: key('C', index), version: 1, library,
    data: { name: `Collection ${index}`, parentCollection: index % 3 ? key('C', index - index % 3) : false },
  }));
  const records: ZoteroRecord[] = Array.from({ length: 3443 }, (_, index) => ({
    key: key('R', index), version: 1, library, primaryCreatorType: 'author', data: {
      itemType: 'journalArticle', title: `Reference ${index} about ecology and information theory`, abstractNote: 'Synthetic abstract. '.repeat(20),
      date: '2024-05-01', publicationTitle: 'Fixture Journal', creators: [
        { creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' },
        { creatorType: 'author', firstName: 'Charles', lastName: 'Darwin' },
      ], extra: `Citation Key: fixture${index}`, tags: Array.from({ length: 6 }, (_, zoteroDescriptorTag) => ({ tag: `topic-${(index + zoteroDescriptorTag) % 200}` })),
      collections: [key('C', index % collections.length)], ...timestamps,
    },
  }));
  records.push(...Array.from({ length: 3606 }, (_, index) => ({
    key: key('F', index), version: 1, library, data: { itemType: 'attachment', parentItem: key('R', index % 3443),
      linkMode: 'imported_file', filename: `fixture-${index}.pdf`, contentType: 'application/pdf', tags: [], ...timestamps },
  })));
  records.push(...Array.from({ length: 852 }, (_, index) => ({
    key: key('A', index), version: 1, library, data: { itemType: 'annotation', parentItem: key('F', index % 3606), annotationType: 'highlight',
      annotationText: `Synthetic highlight ${index}. `.repeat(15), annotationComment: 'Synthetic comment',
      annotationPosition: JSON.stringify({ pageIndex: index % 50 }), annotationPageLabel: String(index % 50 + 1),
      annotationSortIndex: String(index).padStart(8, '0'), annotationColor: '#ffd400', tags: [{ tag: `highlight-${index % 30}` }], ...timestamps },
  })));
  records.push(...Array.from({ length: 7 }, (_, index) => ({
    key: key('N', index), version: 1, library,
    data: { itemType: 'note', parentItem: key('R', index), note: '<p>Fixture child note</p>', tags: [], ...timestamps },
  })));
  return { settings, records, collections };
}
