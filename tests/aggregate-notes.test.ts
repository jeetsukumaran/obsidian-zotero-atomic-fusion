import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { parseNote } from '../src/note';
import { buildMetadataNodes } from '../src/metadata-notes';
import { NoteOperations, type NoteRoot } from '../src/note-operations';
import { PropertyProcessing } from '../src/property-processing';
import { previewTemplate } from '../src/template-preview';
import { Templates } from '../src/templates';
import { projectItemContexts } from '../src/workbench/items';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

describe('aggregate notes', () => {
  it('defaults to atomic and retains separate aggregate settings', () => {
    const settings = loadSettings({ annotationNoteModality: 'aggregate', aggregateAnnotationTitleTemplate: 'Custom' });
    expect(settings.commentNoteModality).toBe('atomic');
    expect(settings.aggregateAnnotationTitleTemplate).toBe('Custom');
    expect(settings.headingTemplate).toBe(defaultSettings().headingTemplate);
  });

  it('groups only selected annotations and comments, and replaces the aggregate on a later subset', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate';
    settings.importImages = false; settings.importAttachment = false;
    const data = itemFixture(settings), vault = new MemoryVault();
    const operations = new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] });
    const roots: NoteRoot[] = [
      ...data.catalog.annotations.map(context => ({ kind: 'annotation' as const, context })),
      ...data.comments.map(context => ({ kind: 'comment' as const, context })),
    ];
    const result = await operations.execute(roots);
    expect(result.errors).toEqual([]); expect(result.created).toBe(2);
    const annotations = result.notes.find(note => note.kind === 'annotation')!, comments = result.notes.find(note => note.kind === 'comment')!;
    expect(annotations.path).toBe('References/Sources/L/lovelace2024/lovelace2024--Annotations--ATTACH01--Article PDF.md');
    expect(comments.path).toBe('References/Sources/L/lovelace2024/lovelace2024--Comments.md');
    const annotationText = await vault.read(annotations.path), commentText = await vault.read(comments.path);
    expect(annotationText).toContain('# lovelace2024--Annotations--ATTACH01--Article PDF');
    expect(annotationText).toContain('## Diversity depends on isolation.');
    expect(annotationText).toContain('Species richness across islands');
    expect(commentText).toContain('# lovelace2024--Comments');
    expect(commentText).toContain('## First research question');
    expect(commentText).toContain('## Second hypothesis');
    expect(parseNote(annotationText).document.toJS()).not.toHaveProperty('annotation-key');
    expect(parseNote(commentText).document.toJS()).not.toHaveProperty('comment-key');
    const annotationFields = parseNote(annotationText).document.toJS(), commentFields = parseNote(commentText).document.toJS();
    expect(annotationFields['zotero-key']).toEqual(['ANNOT001', 'ANNOT002']);
    expect(annotationFields['zotero-link']).toEqual(data.catalog.annotations.map(context => context.zt.annotationURI));
    expect(commentFields['zotero-key']).toEqual(['COMMENT1', 'COMMENT2']);
    expect(commentFields['zotero-link']).toEqual(data.comments.map(context => context.zt.itemURI));
    const subset = await operations.execute([roots[0]!, roots[2]!]);
    expect(subset.errors).toEqual([]); expect(subset.updated).toBe(2);
    expect(await vault.read(annotations.path)).not.toContain('Species richness across islands');
    expect(await vault.read(comments.path)).not.toContain('Second hypothesis');
    expect(parseNote(await vault.read(annotations.path)).document.toJS()['zotero-key']).toEqual(['ANNOT001']);
    expect(parseNote(await vault.read(comments.path)).document.toJS()['zotero-key']).toEqual(['COMMENT1']);
  });

  it('can split annotation destinations by attachment without exposing annotation fields to aggregate templates', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.importImages = false;
    settings.aggregateAnnotationFilenameTemplate = '{{ sourceKey }}/{{ attachment.key }}-{{ annotation.key }}';
    settings.aggregateAnnotationTitleTemplate = '{{ attachment.title }}';
    const data = itemFixture(settings);
    const other = structuredClone(data.records[2]!); other.key = other.data.key = 'ANNOT003'; other.data.parentItem = 'ATTACH02';
    data.records.push(other);
    const catalog = buildCatalog(data.records, data.collections, settings), vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, catalog, { source: data.source, loadAssets: async () => [] })
      .execute(catalog.annotations.map(context => ({ kind: 'annotation', context })));
    expect(result.errors).toEqual([]); expect(result.created).toBe(2);
    expect(result.notes.map(note => note.path).sort()).toEqual(['References/Sources/lovelace2024/ATTACH01-.md', 'References/Sources/lovelace2024/ATTACH02-.md']);
    expect(await vault.read(result.notes.find(note => note.path.includes('ATTACH02'))!.path)).toContain('# Supplement');
  });

  it.each([true, false])('defaults to a separate annotation note for each attachment (citation key available: %s)', async hasCitationKey => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.importImages = false;
    const data = itemFixture(settings), other = structuredClone(data.records[2]!);
    if (!hasCitationKey) data.records[0]!.data.extra = '';
    other.key = other.data.key = 'ANNOT003'; other.data.parentItem = 'ATTACH02'; other.data.annotationText = 'Supplement annotation';
    data.records.push(other);
    const catalog = buildCatalog(data.records, data.collections, settings), vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, catalog, { source: data.source, loadAssets: async () => [] })
      .execute(catalog.annotations.map(context => ({ kind: 'annotation', context })));
    expect(result.errors).toEqual([]);
    const key = hasCitationKey ? 'lovelace2024' : 'PARENT01';
    const base = `References/Sources/${key[0]!.toUpperCase()}/${key}`;
    expect(result.notes.map(note => note.path).sort()).toEqual([
      `${base}/${key}--Annotations--ATTACH01--Article PDF.md`, `${base}/${key}--Annotations--ATTACH02--Supplement.md`,
    ]);
    expect(await vault.read(`${base}/${key}--Annotations--ATTACH01--Article PDF.md`)).toContain(`# ${key}--Annotations--ATTACH01--Article PDF`);
    expect(await vault.read(`${base}/${key}--Annotations--ATTACH01--Article PDF.md`)).not.toContain('Supplement annotation');
    expect(await vault.read(`${base}/${key}--Annotations--ATTACH02--Supplement.md`)).toContain(`# ${key}--Annotations--ATTACH02--Supplement`);
    expect(await vault.read(`${base}/${key}--Annotations--ATTACH02--Supplement.md`)).toContain('Supplement annotation');
  });

  it('omits an empty attachment title and sanitizes a title in the filename', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate';
    const data = itemFixture(settings), vault = new MemoryVault();
    data.records[1]!.data.title = '';
    let catalog = buildCatalog(data.records, data.collections, settings);
    let destination = await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings);
    expect(destination.path).toMatch(/lovelace2024--Annotations--ATTACH01\.md$/);
    expect(destination.title).toBe('lovelace2024--Annotations--ATTACH01');
    data.records[1]!.data.title = 'Appendix: Model?';
    catalog = buildCatalog(data.records, data.collections, settings);
    destination = await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings);
    expect(destination.path).toMatch(/lovelace2024--Annotations--ATTACH01--Appendix- Model-\.md$/);
    expect(destination.title).toBe('lovelace2024--Annotations--ATTACH01--Appendix: Model?');
  });

  it('includes inherited and selected descriptor tags in aggregate notes and attachment properties in Annotation notes', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate'; settings.importImages = false;
    const data = itemFixture(settings);
    data.records[3]!.data.tags = [{ tag: 'second-annotation' }];
    data.records.find(record => record.key === 'COMMENT2')!.data.tags = [{ tag: 'second-comment' }];
    const catalog = buildCatalog(data.records, data.collections, settings), comments = projectItemContexts(catalog, settings).comments, vault = new MemoryVault();
    const operations = new NoteOperations(vault, settings, catalog, { source: data.source, loadAssets: async () => [] });
    const roots: NoteRoot[] = [...catalog.annotations.map(context => ({ kind: 'annotation' as const, context })), ...comments.map(context => ({ kind: 'comment' as const, context }))];
    const result = await operations.execute(roots);
    expect(result.errors).toEqual([]);
    const annotation = result.notes.find(note => note.kind === 'annotation')!, comment = result.notes.find(note => note.kind === 'comment')!;
    const annotationFields = parseNote(await vault.read(annotation.path)).document.toJS();
    const commentFields = parseNote(await vault.read(comment.path)).document.toJS();
    expect(annotationFields['descriptor-tags']).toEqual(['islands', 'evolution', 'theory', 'second-annotation']);
    expect(annotationFields).toMatchObject({ 'reference-attachment-key': 'ATTACH01', 'reference-attachment-title': 'Article PDF' });
    expect(annotationFields['descriptor-notes']).toEqual(expect.arrayContaining(['[[References/Descriptors/islands]]', '[[References/Descriptors/theory]]', '[[References/Descriptors/second-annotation]]']));
    expect(commentFields['descriptor-tags']).toEqual(['question', 'islands', 'evolution', 'second-comment']);
    expect((await operations.execute([roots[0]!, roots[2]!])).errors).toEqual([]);
    expect(parseNote(await vault.read(annotation.path)).document.toJS()['descriptor-tags']).toEqual(['islands', 'evolution', 'theory']);
    expect(parseNote(await vault.read(comment.path)).document.toJS()['descriptor-tags']).toEqual(['question', 'islands', 'evolution']);
  });

  it('includes attachment metadata and inherited descriptor tags in atomic Annotation notes', async () => {
    const settings = defaultSettings(); settings.importImages = false;
    const data = itemFixture(settings), vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] })
      .execute([{ kind: 'annotation', context: data.catalog.annotations[0]! }]);
    expect(result.errors).toEqual([]);
    const fields = parseNote(await vault.read(result.notes[0]!.path)).document.toJS();
    expect(fields).toMatchObject({ 'reference-attachment-key': 'ATTACH01', 'reference-attachment-title': 'Article PDF',
      'descriptor-tags': ['islands', 'evolution', 'theory'] });
  });

  it('regenerates existing aggregate related notes when requested from a Reference', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate'; settings.importImages = false;
    for (const row of settings.noteRelationships) row.createDestination = row.origin === 'citation' && (row.destination === 'annotation' || row.destination === 'comment');
    const data = itemFixture(settings), vault = new MemoryVault();
    const operations = new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] });
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    const initial = await operations.execute([root]); expect(initial.errors).toEqual([]);
    const related = initial.notes.filter(note => note.kind === 'annotation' || note.kind === 'comment');
    expect(related).toHaveLength(2);
    for (const note of related) vault.files.set(note.path, '---\npersonal: keep\n---\nOld body');
    const plan = await operations.plan([root]);
    expect(plan.preview).toMatchObject({ citation: 1, annotation: 1, comment: 1, roots: 1, destinations: 2 });
    const result = await operations.executePlan(plan); expect(result.errors).toEqual([]);
    for (const note of related) {
      const text = await vault.read(note.path);
      expect(text).not.toContain('Old body'); expect(parseNote(text).document.toJS().personal).toBe('keep');
    }
    expect(await vault.read(related.find(note => note.kind === 'annotation')!.path)).toContain('Species richness across islands');
    expect(await vault.read(related.find(note => note.kind === 'comment')!.path)).toContain('Second hypothesis');
  });

  it.each(['atomic', 'aggregate'] as const)('counts and updates existing related notes across kinds in %s mode', async modality => {
    const settings = defaultSettings(); settings.annotationNoteModality = modality; settings.commentNoteModality = modality; settings.importImages = false;
    settings.citationNoteBodyTemplate = 'Citation body'; settings.descriptorNotes.bodyTemplate = 'Descriptor body'; settings.collectionNotes.bodyTemplate = 'Collection body';
    for (const row of settings.noteRelationships) row.createDestination = row.origin === 'citation';
    const data = itemFixture(settings), vault = new MemoryVault();
    const operations = new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] });
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    const initial = await operations.execute([root]); expect(initial.errors).toEqual([]);
    for (const note of initial.notes) vault.files.set(note.path, '---\npersonal: keep\n---\nOld body');
    const rows = settings.noteRelationships.filter(row => row.origin === 'citation');
    const counts = await operations.relationshipCounts([root], rows), plan = await operations.plan([root]);
    expect(plan.errors).toEqual([]);
    expect(plan.preview).toMatchObject({ citation: 1, annotation: modality === 'aggregate' ? 1 : 2, comment: modality === 'aggregate' ? 1 : 2 });
    expect(counts.get('citation:annotation')).toBe(plan.preview.annotation);
    expect(counts.get('citation:comment')).toBe(plan.preview.comment);
    expect(counts.get('citation:descriptor')).toBe(plan.preview.descriptor);
    expect(counts.get('citation:collection')).toBe(plan.preview.collection);
    expect(plan.preview.roots + plan.preview.destinations).toBe(new Set(initial.notes.map(note => note.path)).size);
    const result = await operations.executePlan(plan); expect(result.errors).toEqual([]); expect(result.updated).toBe(initial.notes.length);
    for (const note of result.notes) {
      const text = await vault.read(note.path);
      expect(text).not.toContain('Old body');
      expect(parseNote(text).document.toJS().personal).toBe('keep');
      if (note.kind === 'citation') expect(parseNote(text).document.toJS().type).toBe('Reference--Citation');
    }
  });

  it('uses each related note type’s unmanaged-property setting during regeneration', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate'; settings.importImages = false;
    for (const row of settings.noteRelationships) row.createDestination = row.origin === 'citation' && (row.destination === 'annotation' || row.destination === 'comment');
    const data = itemFixture(settings), vault = new MemoryVault();
    const operations = new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] });
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    const initial = await operations.execute([root]); expect(initial.errors).toEqual([]);
    for (const note of initial.notes) vault.files.set(note.path, '---\npersonal: keep\n---\nOld body');
    const result = await operations.execute([root], { preserveUnmanagedFields: false }); expect(result.errors).toEqual([]);
    expect(parseNote(await vault.read(result.notes.find(note => note.kind === 'citation')!.path)).document.toJS()).not.toHaveProperty('personal');
    for (const note of result.notes.filter(note => note.kind === 'annotation' || note.kind === 'comment')) {
      expect(parseNote(await vault.read(note.path)).document.toJS().personal).toBe('keep');
    }
  });

  it('rejects collisions between References before writing', async () => {
    const settings = defaultSettings(); settings.commentNoteModality = 'aggregate'; settings.aggregateCommentFilenameTemplate = 'same';
    const data = itemFixture(settings), reference = structuredClone(data.records[0]!);
    reference.key = reference.data.key = 'PARENT02'; reference.data.extra = 'Citation Key: second';
    const comment = structuredClone(data.records.find(record => record.key === 'COMMENT1')!);
    comment.key = comment.data.key = 'COMMENT3'; comment.data.parentItem = 'PARENT02';
    data.records.push(reference, comment);
    const catalog = buildCatalog(data.records, data.collections, settings), contexts = projectItemContexts(catalog, settings).comments;
    const vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, catalog, { source: data.source }).execute(contexts.map(context => ({ kind: 'comment', context })));
    expect(result.errors[0]).toContain('Multiple comment notes'); expect(vault.writes).toBe(0);
  });

  it('resolves aggregate templates and title for the settings preview', async () => {
    const settings = defaultSettings(); settings.commentNoteModality = 'aggregate';
    const data = itemFixture(settings), destination = await new Templates(new MemoryVault(), settings).commentDestination(data.comments[0]!, settings);
    expect(destination.title).toBe('lovelace2024--Comments');
    expect(destination.context.comment.title).toBe('First research question');
    expect(destination.context.aggregateNote?.vaultNotePath).toBe(destination.path);
    expect((await previewTemplate('aggregateCommentFilename', settings, new MemoryVault(), { comment: data.comments[0]! })).result).toBe(destination.path);
  });

  it('keeps fenced code unchanged when nesting entry headings', async () => {
    const settings = defaultSettings(); settings.commentNoteModality = 'aggregate'; settings.importImages = false;
    settings.commentBodyTemplate = '# {{ comment.title }}\n\n```markdown\n# literal\n```\n\n## Detail';
    const data = itemFixture(settings), vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, data.catalog, { source: data.source }).execute([{ kind: 'comment', context: data.comments[0]! }]);
    expect(result.errors).toEqual([]);
    const text = await vault.read(result.notes[0]!.path);
    expect(text).toContain('## First research question');
    expect(text).toContain('```markdown\n# literal\n```');
    expect(text).toContain('### Detail');
  });

  it('rejects differing aggregate titles or attachment properties for one destination', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.importImages = false;
    settings.aggregateAnnotationFilenameTemplate = '{{ sourceKey }}--Annotations';
    settings.aggregateAnnotationProperties = settings.aggregateAnnotationProperties.filter(property => !property.name.startsWith('reference-attachment-'));
    const data = itemFixture(settings), other = structuredClone(data.records[2]!);
    other.key = other.data.key = 'ANNOT003'; other.data.parentItem = 'ATTACH02'; data.records.push(other);
    const catalog = buildCatalog(data.records, data.collections, settings), vault = new MemoryVault();
    const operation = () => new NoteOperations(vault, settings, catalog, { source: data.source, loadAssets: async () => [] });
    const roots: NoteRoot[] = catalog.annotations.map(context => ({ kind: 'annotation', context }));
    settings.aggregateAnnotationTitleTemplate = '{{ attachment.title }}';
    expect((await operation().execute(roots)).errors.join(' ')).toContain('Aggregate titles differ');
    expect(vault.writes).toBe(0);
    settings.aggregateAnnotationTitleTemplate = '{{ sourceKey }}--Annotations';
    settings.aggregateAnnotationProperties.push({ name: 'attachment', type: 'text', template: '{{ attachment.key }}' });
    expect((await operation().execute(roots)).errors.join(' ')).toContain('Aggregate properties differ');
    expect(vault.writes).toBe(0);
  });

  it('groups related notes and writes a single backlink to each aggregate destination', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate'; settings.importImages = false;
    for (const row of settings.noteRelationships) row.createDestination = row.origin === 'citation' && (row.destination === 'annotation' || row.destination === 'comment');
    const data = itemFixture(settings), vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] })
      .execute([{ kind: 'citation', context: data.catalog.references[0]! }]);
    expect(result.errors).toEqual([]); expect(result.created).toBe(3);
    const citation = result.notes.find(note => note.kind === 'citation')!;
    const fields = parseNote(await vault.read(citation.path)).document.toJS();
    expect(fields['reference-annotations']).toEqual(['[[References/Sources/L/lovelace2024/lovelace2024--Annotations--ATTACH01--Article PDF]]']);
    expect(fields['reference-comments']).toEqual(['[[References/Sources/L/lovelace2024/lovelace2024--Comments]]']);
    expect(await vault.read(result.notes.find(note => note.kind === 'comment')!.path)).toContain('Second hypothesis');
  });

  it('does not backfill links for unselected annotations that share a regenerated aggregate path', async () => {
    const settings = defaultSettings(); settings.annotationNoteModality = 'aggregate'; settings.importImages = false;
    for (const row of settings.noteRelationships) {
      row.forwardLink = false; row.createDestination = false;
      row.backlink = row.origin === 'annotation' && row.destination === 'descriptor';
    }
    const data = itemFixture(settings); data.records[3]!.data.tags = [{ tag: 'unselected-only' }];
    const catalog = buildCatalog(data.records, data.collections, settings), vault = new MemoryVault();
    const descriptor = buildMetadataNodes(catalog, settings).descriptors.find(node => node.name === 'unselected-only')!;
    const result = await new NoteOperations(vault, settings, catalog, { source: data.source, loadAssets: async () => [] })
      .execute([{ kind: 'annotation', context: catalog.annotations[0]! }, { kind: 'descriptor', id: descriptor.id }]);
    expect(result.errors).toEqual([]);
    const fields = parseNote(await vault.read(result.notes.find(note => note.kind === 'descriptor')!.path)).document.toJS();
    expect(fields['reference-annotations'] ?? []).toEqual([]);
  });

  it('copies one aggregate per destination without writing files', async () => {
    const settings = defaultSettings(); settings.commentNoteModality = 'aggregate'; settings.importImages = false;
    const data = itemFixture(settings), vault = new MemoryVault();
    const result = await new NoteOperations(vault, settings, data.catalog, { source: data.source })
      .renderClipboardAggregates(data.comments.map(context => ({ kind: 'comment', context })), new PropertyProcessing('stop'));
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]).toContain('## First research question');
    expect(result.notes[0]).toContain('## Second hypothesis');
    expect(result.notes[0]).toContain('reference-citation-note');
    expect(vault.writes).toBe(0);
  });
});
