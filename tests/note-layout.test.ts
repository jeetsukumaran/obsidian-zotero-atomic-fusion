import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { CitationNoteExporter } from '../src/citation-notes';
import { CommentExporter } from '../src/comment-exporter';
import { AnnotationExporter } from '../src/exporter';
import { buildMetadataNodes } from '../src/metadata-notes';
import { parseNote } from '../src/note';
import { NoteOperations, type NoteRoot } from '../src/note-operations';
import { projectItemContexts } from '../src/workbench/items';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

describe('default note layout', () => {
  it.each(['citation', 'annotation', 'comment', 'descriptor', 'collection'] as const)('starts default %s aliases with the exact title property', async kind => {
    const input = itemFixture(), vault = new MemoryVault();
    input.records[0]!.data.title = 'A title: "quoted", with commas\nand another line';
    input.settings.headingTemplate = 'Annotation: "quoted", with commas';
    input.settings.commentTitleTemplate = 'Comment: "quoted", with commas';
    input.settings.descriptorNotes.titleTemplate = 'Descriptor: "quoted", with commas';
    input.settings.collectionNotes.titleTemplate = 'Collection: "quoted", with commas';
    input.settings.noteRelationships.forEach(row => { row.forwardLink = false; row.createDestination = false; row.backlink = false; });
    const catalog = buildCatalog(input.records, input.collections, input.settings);
    const metadata = buildMetadataNodes(catalog, input.settings);
    const roots: Record<typeof kind, NoteRoot> = {
      citation: { kind: 'citation', context: catalog.references[0]! },
      annotation: { kind: 'annotation', context: catalog.annotations[0]! },
      comment: { kind: 'comment', context: projectItemContexts(catalog, input.settings).comments[0]! },
      descriptor: { kind: 'descriptor', id: metadata.descriptors[0]!.id },
      collection: { kind: 'collection', id: metadata.collections[0]!.id },
    };
    const result = await new NoteOperations(vault, input.settings, catalog, { source: input.source, loadAssets: async () => [] }).execute([roots[kind]]);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.created).toBe(1);
    const fields = parseNote(await vault.read(result.notes[0]!.path)).document.toJS();
    expect(fields.title).toBe(kind === 'citation' ? input.records[0]!.data.title : `${kind[0]!.toUpperCase()}${kind.slice(1)}: "quoted", with commas`);
    expect(fields.aliases).toEqual([fields.title]);
  });

  it.each([true, false])('groups all primary notes by the parent key (citation key available: %s)', async hasCitationKey => {
    const input = itemFixture();
    for (const row of input.settings.noteRelationships) {
      row.createDestination = false;
      row.forwardLink = row.backlink = ['annotation', 'comment'].includes(row.origin) && row.destination === 'citation';
    }
    if (!hasCitationKey) input.records[0]!.data.extra = '';
    input.records[2]!.data.annotationText = 'Shared heading';
    const secondAttachmentAnnotation = structuredClone(input.records[2]!);
    secondAttachmentAnnotation.key = secondAttachmentAnnotation.data.key = 'ANNOT003';
    secondAttachmentAnnotation.data.parentItem = 'ATTACH02';
    input.records.push(secondAttachmentAnnotation);
    const catalog = buildCatalog(input.records, input.collections, input.settings);
    const { comments } = projectItemContexts(catalog, input.settings);
    comments[0]!.comment.dateAdded = '2024-01-02T03:04:05';
    comments[1]!.comment.dateAdded = '2024-01-02T03:04:06';
    comments[1]!.comment.note = '<p> </p>';
    const vault = new MemoryVault();
    const citation = await new CitationNoteExporter(vault, input.settings).export(catalog.references.filter(context => context.zt.referenceKey === 'PARENT01'));
    const annotations = await new AnnotationExporter(vault, input.settings, async () => []).export(
      catalog.annotations.filter(context => context.annotation.key !== 'ANNOT002'));
    const commentNotes = await new CommentExporter(vault, input.settings, catalog, input.source).export(comments);
    expect([...citation.errors, ...annotations.errors, ...commentNotes.errors]).toEqual([]);
    const key = hasCitationKey ? 'lovelace2024' : 'PARENT01';
    const base = `References/Sources/${key[0]!.toUpperCase()}/${key}`;
    const citationPath = `${base}/@${key}.md`;
    expect(citation.notes.map(note => note.path)).toEqual([citationPath]);
    expect(annotations.notes.map(note => note.path).sort()).toEqual([
      `${base}/${key}__ATTACH01__00012-000001__Shared heading.md`,
      `${base}/${key}__ATTACH02__00012-000001__Shared heading.md`,
    ]);
    expect(commentNotes.notes.map(note => note.path)).toEqual([
      `${base}/${key}--20240102030405__First research question.md`,
      `${base}/${key}--20240102030406.md`,
    ]);
    expect(vault.files.size).toBe(5);
    for (const note of [...annotations.notes, ...commentNotes.notes]) {
      expect(parseNote(await vault.read(note.path)).document.toJS()['reference-citation-note']).toEqual([`[[${citationPath.slice(0, -3)}]]`]);
    }
  });

  it('reports identical Comment timestamps and titles before writing colliding destinations', async () => {
    const input = itemFixture(), vault = new MemoryVault();
    for (const context of input.comments) {
      context.comment.dateAdded = '2024-01-02T03:04:05';
      context.comment.note = '';
    }
    const result = await new CommentExporter(vault, input.settings, input.catalog, input.source).export(input.comments);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('Multiple comment notes');
    expect(result.created).toBe(0);
    expect(vault.writes).toBe(0);
  });
});
