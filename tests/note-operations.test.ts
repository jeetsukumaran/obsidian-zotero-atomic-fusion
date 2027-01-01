import { describe, expect, it, vi } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { catalogForContexts, NoteOperations, summarizeNoteOperation, type NoteRoot } from '../src/note-operations';
import { buildMetadataNodes, MetadataNotes } from '../src/metadata-notes';
import { defaultNoteRelationships, relationshipID } from '../src/note-relationships';
import { parseNote } from '../src/note';
import { Templates } from '../src/templates';
import { libraryKey, type NoteKind, type Settings } from '../src/types';
import { fixture, MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

function configure(settings: Settings, pairs: Array<[NoteKind, NoteKind]>) {
  settings.noteRelationships = defaultNoteRelationships().map(row => ({ ...row,
    forwardLink: pairs.some(([origin, destination]) => row.origin === origin && row.destination === destination),
    createDestination: pairs.some(([origin, destination]) => row.origin === origin && row.destination === destination),
    backlink: pairs.some(([origin, destination]) => row.origin === origin && row.destination === destination) }));
  return settings.noteRelationships;
}
const properties = (vault: MemoryVault, path: string) => parseNote(vault.files.get(path) as string).document.toJS() as Record<string, unknown>;
const link = (path: string) => `[[${path.slice(0, -3)}]]`;
function setup() {
  const settings = defaultSettings(); settings.importImages = false; settings.importAttachment = false;
  const data = itemFixture(settings), vault = new MemoryVault();
  const operation = () => new NoteOperations(vault, settings, data.catalog, { source: data.source, loadAssets: async () => [] });
  const root: NoteRoot = { kind: 'annotation', context: data.catalog.annotations[0]! };
  return { settings, data, vault, operation, root };
}

describe('one-hop note operations', () => {
  it('reuses resolved destinations and counts the same files without preparing note content', async () => {
    const { settings, data, operation } = setup();
    settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate';
    configure(settings, [['citation', 'annotation'], ['citation', 'comment'], ['citation', 'descriptor'], ['citation', 'collection']]);
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    const planner = operation(), rows = settings.noteRelationships.filter(row => row.origin === 'citation');
    const destination = vi.spyOn(Templates.prototype, 'annotationDestination');
    const content = vi.spyOn(MetadataNotes.prototype, 'content');
    try {
      await planner.relationshipCounts([root], rows);
      const resolutions = destination.mock.calls.length;
      expect(resolutions).toBeGreaterThan(0);
      const preview = await planner.previewPlan([root], { relationships: rows });
      expect(preview.errors).toEqual([]);
      expect(destination).toHaveBeenCalledTimes(resolutions);
      expect(content).not.toHaveBeenCalled();
      const full = await operation().plan([root], { relationships: rows });
      expect(full.errors).toEqual([]);
      expect(preview.preview).toEqual(full.preview);
      expect(summarizeNoteOperation(preview).content.map(note => note.path).sort())
        .toEqual(summarizeNoteOperation(full).content.map(note => note.path).sort());
      expect(content).toHaveBeenCalled();
      expect(preview).not.toHaveProperty('relationships');
      expect((await operation().executePlan(full)).errors).toEqual([]);
      for (const options of [{}, { createOnly: true }, { updateOnly: true }, { linksOnly: true }]) {
        const light = await planner.previewPlan([root], { ...options, relationships: rows });
        const actual = await operation().plan([root], { ...options, relationships: rows });
        expect(light.errors).toEqual([]); expect(actual.errors).toEqual([]);
        expect(light.preview).toEqual(actual.preview);
        expect(summarizeNoteOperation(light)).toMatchObject({
          content: summarizeNoteOperation(actual).content.map(note => expect.objectContaining({ path: note.path })),
          other: summarizeNoteOperation(actual).other.map(note => expect.objectContaining({ path: note.path })),
        });
      }
    } finally { destination.mockRestore(); content.mockRestore(); }
  });

  it('separates regenerated files from existing related files receiving property or link updates', async () => {
    const { settings, data, vault, operation } = setup();
    settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate';
    configure(settings, [['citation', 'annotation'], ['citation', 'comment']]);
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    expect((await operation().execute([root])).errors).toEqual([]);
    for (const row of settings.noteRelationships) if (row.origin === 'citation') row.createDestination = false;
    const plan = await operation().plan([root]);
    expect(plan.errors).toEqual([]);
    const summary = summarizeNoteOperation(plan);
    expect(summary.content.map(note => note.kind)).toEqual(['citation']);
    expect(summary.other.map(note => note.kind).sort()).toEqual(['annotation', 'comment']);
    const bodies = new Map(summary.other.map(note => [note.path, parseNote(vault.files.get(note.path) as string).body]));
    expect((await operation().executePlan(plan)).errors).toEqual([]);
    for (const [path, body] of bodies) expect(parseNote(vault.files.get(path) as string).body).toBe(body);
    for (const row of settings.noteRelationships) if (row.origin === 'citation' && (row.destination === 'annotation' || row.destination === 'comment')) row.createDestination = true;
    const updated = summarizeNoteOperation(await operation().plan([root]));
    expect(updated.content.map(note => note.kind).sort()).toEqual(['annotation', 'citation', 'comment']);
    expect(updated.other).toEqual([]);
    const linksOnly = summarizeNoteOperation(await operation().plan([root], { linksOnly: true }));
    expect(linksOnly.content).toEqual([]);
    expect(linksOnly.other.map(note => note.kind).sort()).toEqual(['annotation', 'citation', 'comment']);
  });

  it('counts distinct related note destinations independently of selected relationship choices', async () => {
    const { settings, data, operation } = setup();
    const rows = settings.noteRelationships.filter(row => row.origin === 'citation');
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    const count = await operation().relationshipCounts([root, root], rows);
    const annotations = rows.find(row => row.destination === 'annotation')!;
    expect(count.get(relationshipID(annotations))).toBe(2);
    annotations.createDestination = true;
    expect(await operation().relationshipCounts([root, root], rows)).toEqual(count);
    settings.annotationNoteModality = 'aggregate'; settings.commentNoteModality = 'aggregate';
    const aggregated = await operation().relationshipCounts([root, root], rows);
    expect(aggregated.get(relationshipID(annotations))).toBe(1);
    expect(aggregated.get(relationshipID(rows.find(row => row.destination === 'comment')!))).toBe(1);
  });

  it('leaves a related count unavailable when its destination is invalid without blocking disabled relationships', async () => {
    const { settings, data, operation } = setup();
    settings.annotationNoteModality = 'aggregate'; settings.aggregateAnnotationFilenameTemplate = '{{ aggregateNote.vaultNotePath }}';
    for (const row of settings.noteRelationships) if (row.origin === 'citation' && row.destination === 'annotation') {
      row.forwardLink = false; row.backlink = false; row.createDestination = false;
    }
    const root: NoteRoot = { kind: 'citation', context: data.catalog.references[0]! };
    const rows = settings.noteRelationships.filter(row => row.origin === 'citation');
    expect((await operation().relationshipCounts([root], rows)).get('citation:annotation')).toBeNull();
    expect((await operation().plan([root])).errors).toEqual([]);
  });

  it('defaults to links except for Collection destinations without creating missing notes', () => {
    const rows = defaultNoteRelationships();
    expect(rows).toHaveLength(18);
    expect(rows.every(row => row.forwardLink === (row.destination !== 'collection') && !row.createDestination && row.backlink === (row.destination !== 'collection') && row.forwardTitle === '' && row.backlinkTitle === '')).toBe(true);
    expect(rows.find(row => row.origin === 'annotation' && row.destination === 'citation')?.forwardProperty).toBe('reference-citation-note');
    expect(rows.find(row => row.origin === 'descriptor' && row.destination === 'citation')?.forwardProperty).toBe('reference-citations');
  });

  it('creates only the requested note with default relationship settings', async () => {
    const { vault, operation, root } = setup();
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    expect(result.notes.map(note => note.kind)).toEqual(['annotation']);
    expect(vault.markdownFiles()).toHaveLength(1);
    const fields = properties(vault, result.notes[0]!.path);
    expect(fields['reference-citation-note']).toBeDefined();
    expect(fields['descriptor-notes']).toBeDefined();
    expect(fields['reference-collection-notes']).toBeUndefined();
  });

  it('links generated Annotation and Descriptor notes by default when both are selected from a Citation note', async () => {
    const { settings, data, vault, operation } = setup();
    for (const row of settings.noteRelationships) if (row.origin === 'citation') row.createDestination = true;
    const result = await operation().execute([{ kind: 'citation', context: data.catalog.references[0]! }]);
    expect(result.errors).toEqual([]);
    const annotation = result.notes.find(note => note.kind === 'annotation' && note.id.includes('ANNOT001'))!;
    const descriptor = result.notes.find(note => note.kind === 'descriptor' && note.id.includes('theory'))!;
    expect(annotation).toBeDefined(); expect(descriptor).toBeDefined();
    expect(properties(vault, descriptor.path)['reference-annotations']).toContain(link(annotation.path));
    expect(properties(vault, annotation.path)['descriptor-notes']).toContain(link(descriptor.path));
  });

  it('creates only direct destinations; a generated Tag cannot request a Citation through its defaults', async () => {
    const { settings, data, vault, operation, root } = setup();
    configure(settings, [['annotation', 'descriptor'], ['descriptor', 'citation']]);
    const plan = await operation().plan([root]);
    expect(plan.errors).toEqual([]);
    expect(plan.preview).toMatchObject({ annotation: 1, descriptor: 3, citation: 0, roots: 1, destinations: 3 });
    const result = await operation().executePlan(plan);
    expect(result.errors).toEqual([]);
    expect(vault.markdownFiles()).toHaveLength(4);
    const citation = await new Templates(vault, settings).citationNoteDestination(data.catalog.references[0]!, settings);
    expect(vault.exists(citation.path)).toBe(false);
  });

  it('cross-links already scheduled Citation and Tag dependencies without applying reciprocal settings to the explicit root', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'descriptor'], ['annotation', 'citation'], ['citation', 'descriptor'], ['descriptor', 'citation'], ['citation', 'annotation']]);
    const citationRow = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!;
    citationRow.forwardLink = false; citationRow.backlink = false;
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    const citation = result.notes.find(note => note.kind === 'citation')!, zoteroDescriptorTag = result.notes.find(note => note.kind === 'descriptor')!;
    const annotation = result.notes.find(note => note.kind === 'annotation')!;
    expect(properties(vault, citation.path)['descriptor-notes']).toEqual(result.notes.filter(note => note.kind === 'descriptor').map(note => link(note.path)));
    expect(properties(vault, zoteroDescriptorTag.path)['reference-citations']).toEqual([link(citation.path)]);
    expect(properties(vault, annotation.path)).not.toHaveProperty('reference-citation-note');
    expect(properties(vault, citation.path)).not.toHaveProperty('reference-annotations');
    expect(result.notes.filter(note => note.kind === 'annotation')).toHaveLength(1);
  });

  it.each([false, true])('creates destinations independently from forward links and backlinks (forward=%s)', async forward => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    const row = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!;
    row.forwardLink = forward; row.backlink = !forward;
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    const annotation = result.notes.find(note => note.kind === 'annotation')!, citation = result.notes.find(note => note.kind === 'citation')!;
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual(forward ? [link(citation.path)] : undefined);
    expect(properties(vault, citation.path)['reference-annotations']).toEqual(forward ? undefined : [link(annotation.path)]);
  });

  it('writes unresolved forward links with creation off and backfills only existing destinations', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!.createDestination = false;
    let result = await operation().execute([root]);
    expect(result.errors).toEqual([]); expect(vault.markdownFiles()).toHaveLength(1);
    const annotation = result.notes[0]!, target = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual([link(target)]);
    vault.files.set(target, '# Personal citation body');
    result = await operation().execute([root]);
    expect(result.errors).toEqual([]); expect(result.updated).toBe(1);
    expect(parseNote(await vault.read(target)).body.trim()).toBe('# Personal citation body');
    expect(properties(vault, target)['reference-annotations']).toEqual([link(annotation.path)]);
  });

  it('keeps links from other existing annotations when updating a single annotation', async () => {
    const { settings, data, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    const other: NoteRoot = { kind: 'annotation', context: data.catalog.annotations[1]! };
    const first = await operation().execute([root]);
    const second = await operation().execute([other]);
    expect(first.errors).toEqual([]); expect(second.errors).toEqual([]);
    const citation = first.notes.find(note => note.kind === 'citation')!;
    const paths = [first, second].map(result => link(result.notes.find(note => note.kind === 'annotation')!.path));
    const updated = await operation().execute([root]);
    expect(updated.errors).toEqual([]);
    expect(properties(vault, citation.path)['reference-annotations']).toEqual(expect.arrayContaining(paths));
    expect(properties(vault, citation.path)['reference-annotations']).toHaveLength(2);
    const partial = new NoteOperations(vault, settings, catalogForContexts([data.catalog.annotations[0]!]), { loadAssets: async () => [] });
    expect((await partial.execute([root])).errors).toEqual([]);
    expect(properties(vault, citation.path)['reference-annotations']).toEqual(expect.arrayContaining(paths));
  });

  it('retains links outside the one-hop scope on a related note', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation'], ['citation', 'descriptor']]);
    const path = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    vault.files.set(path, '---\ndescriptor-notes: ["[[Other descriptor]]"]\n---\nCitation');
    expect((await operation().execute([root])).errors).toEqual([]);
    expect(properties(vault, path)['descriptor-notes']).toEqual(['[[Other descriptor]]']);
  });

  it('updates existing metadata properties when destination creation is off without replacing its body', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'descriptor']]);
    const row = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'descriptor')!;
    row.createDestination = false;
    settings.descriptorNotes.properties = [{ name: 'reviewed', template: 'true', type: 'checkbox', ifExists: 'overwrite' }];
    const plan = await operation().plan([root]);
    const target = plan.relationships.flatMap(relation => relation.targets).find(target => target.note.kind === 'descriptor')!.note.path;
    vault.files.set(target, '---\nreviewed: false\n---\n# Handwritten Tag body');
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    expect(properties(vault, target).reviewed).toBe(true);
    expect(parseNote(await vault.read(target)).body).toBe('# Handwritten Tag body');
  });

  it('regenerates existing dependent bodies when creation or update is selected', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    const path = 'References/Sources/L/lovelace2024/@lovelace2024.md'; vault.files.set(path, '# Personal citation body');
    settings.citationNoteBodyTemplate = 'Related citation body';
    expect((await operation().execute([root])).errors).toEqual([]);
    expect(parseNote(await vault.read(path)).body.trim()).toBe('Related citation body');
    settings.citationNoteBodyTemplate = 'New explicit citation body';
    const citation = (await operation().plan([root])).notes.find(note => note.kind === 'citation')!;
    expect((await operation().execute([citation.request])).errors).toEqual([]);
    expect(parseNote(await vault.read(path)).body.trim()).toBe('New explicit citation body');
    expect(properties(vault, path)['reference-annotations']).toHaveLength(1);
  });

  it('treats an existing create-only root as a dependency when another root needs it', async () => {
    const { settings, data, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    settings.citationNoteProperties.push({ name: 'reviewed', type: 'checkbox', template: 'true' });
    settings.citationNoteBodySource = 'file'; settings.citationNoteBodyTemplatePath = 'missing-body-template.md';
    const path = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    vault.files.set(path, '---\nreviewed: false\npersonal: keep\n---\n# Handwritten citation');
    const coordinator = operation(), plan = await coordinator.plan([root, { kind: 'citation', context: data.catalog.references[0]! }], { createOnly: true });
    expect(plan.errors).toEqual([]); expect(plan.skipped).toBe(1);
    expect(plan.roots.map(note => note.kind)).toEqual(['annotation']);
    expect(plan.notes.find(note => note.kind === 'citation')?.primary).toBe(false);
    const result = await coordinator.executePlan(plan);
    expect(result.errors).toEqual([]); expect(result.created).toBe(1); expect(result.updated).toBe(1);
    expect(parseNote(await vault.read(path)).body).toBe('# Handwritten citation');
    expect(properties(vault, path)).toMatchObject({ reviewed: true, personal: 'keep', 'reference-annotations': [link(plan.roots[0]!.path)] });
  });

  it('resolves a skipped update-only root at its default destination when needed as a dependency', async () => {
    const { settings, data, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    const templates = new Templates(vault, settings), baseOverride = 'Selected notes';
    const annotation = await templates.annotationDestination(data.catalog.annotations[0]!, settings, baseOverride);
    const citation = await templates.citationNoteDestination(data.catalog.references[0]!, settings);
    const skipped = await templates.citationNoteDestination(data.catalog.references[0]!, settings, baseOverride);
    vault.files.set(annotation.path, 'Existing annotation');
    vault.files.set(citation.path, '# Handwritten citation');
    const coordinator = operation(), plan = await coordinator.plan([root, { kind: 'citation', context: data.catalog.references[0]! }], { updateOnly: true, baseOverride });
    expect(plan.errors).toEqual([]); expect(plan.skipped).toBe(1);
    expect(plan.notes.find(note => note.kind === 'citation')).toMatchObject({ path: citation.path, primary: false });
    const result = await coordinator.executePlan(plan);
    expect(result.errors).toEqual([]); expect(vault.exists(skipped.path)).toBe(false);
    expect(parseNote(await vault.read(citation.path)).body.trim()).toBe('');
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual([link(citation.path)]);
  });

  it('uses Tag direct members for Annotation/Comment rows and owning References for Citation rows', async () => {
    const { settings, data, vault, operation } = setup();
    configure(settings, [['descriptor', 'citation'], ['descriptor', 'annotation'], ['descriptor', 'comment']]);
    const index = buildMetadataNodes(data.catalog, settings);
    const theory = index.descriptors.find(zoteroDescriptorTag => zoteroDescriptorTag.name === 'theory')!;
    const result = await operation().execute([{ kind: 'descriptor', id: theory.id }]);
    expect(result.errors).toEqual([]);
    expect(result.notes.map(note => note.kind).sort()).toEqual(['annotation', 'citation', 'descriptor']);
    expect(result.notes.find(note => note.kind === 'annotation')!.context).toMatchObject({ zt: { itemKey: 'ANNOT001' } });
    expect(vault.markdownFiles()).toHaveLength(3);
  });

  it('inherits Collection membership for child notes and relates Tags through containing References', async () => {
    const { settings, data, operation } = setup();
    configure(settings, [['collection', 'citation'], ['collection', 'annotation'], ['collection', 'comment'], ['collection', 'descriptor']]);
    const collection = buildMetadataNodes(data.catalog, settings).collections.find(node => node.key === 'COLLECT2')!;
    const plan = await operation().plan([{ kind: 'collection', id: collection.id }]);
    expect(plan.errors).toEqual([]);
    expect(plan.preview).toMatchObject({ collection: 1, citation: 1, annotation: 2, comment: 2, descriptor: 4 });
  });

  it('keeps related metadata in catalog order across several shared Reference owners', async () => {
    const settings = defaultSettings(), data = fixture(settings);
    configure(settings, [['collection', 'descriptor']]);
    data.records.push({ key: 'PARENT02', version: 1, library: data.records[0]!.library,
      data: { key: 'PARENT02', itemType: 'book', title: 'Second Reference', tags: [{ tag: 'islands' }, { tag: 'second' }], collections: ['COLLECT2'] } });
    data.records.push({ key: 'PARENT03', version: 1, library: data.records[0]!.library,
      data: { key: 'PARENT03', itemType: 'book', title: 'Unrelated Reference', tags: [{ tag: 'unrelated' }], collections: ['COLLECT1'] } });
    const catalog = buildCatalog(data.records, data.collections, settings), index = buildMetadataNodes(catalog, settings);
    const collection = index.collections.find(node => node.key === 'COLLECT2')!;
    const expected = index.descriptors.flatMap(node => catalog.references.filter(context => {
      const id = libraryKey(context.raw.reference.library, context.raw.reference.key);
      return collection.ownerIDs.includes(id) && node.ownerIDs.includes(id);
    }).map(() => node.id));
    const plan = await new NoteOperations(new MemoryVault(), settings, catalog).plan([{ kind: 'collection', id: collection.id }]);
    expect(plan.errors).toEqual([]);
    const relation = plan.relationships.find(item => item.origin.primary && item.row.destination === 'descriptor')!;
    expect(relation.targets.map(target => target.note.id)).toEqual(expected);
    expect(expected.length).toBeGreaterThan(index.descriptors.length - 1);
  });

  it('conflates raw tags to one file while retaining raw Zotero descriptor tag text in relationship templates', async () => {
    const settings = defaultSettings(); settings.importImages = false;
    configure(settings, [['annotation', 'descriptor']]);
    settings.descriptorNotes.baseDirectory = 'Tags'; settings.descriptorNotes.filenameTemplate = "{{ zoteroDescriptorTag.name | split: '.' | last }}";
    settings.descriptorNotes.titleTemplate = "{{ zoteroDescriptorTag.name | split: '.' | last }}"; settings.descriptorNotes.bodyTemplate = '# {{ descriptorNote.title }}';
    const row = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'descriptor')!;
    row.forwardTitle = '{{ zoteroDescriptorTag.name }}'; row.backlinkTitle = "{{ zoteroDescriptorTag.name | split: '.' | first }} {{ zt.itemKey }}";
    const records = fixture(settings).records; records[2]!.data.tags = [{ tag: 'supports.islands' }, { tag: 'contradicts.islands' }];
    records[0]!.data.tags = [];
    const catalog = buildCatalog(records, [], settings), vault = new MemoryVault();
    const operation = new NoteOperations(vault, settings, catalog, { loadAssets: async () => [] });
    const result = await operation.execute([{ kind: 'annotation', context: catalog.annotations[0]! }]);
    expect(result.errors).toEqual([]); expect(vault.markdownFiles()).toHaveLength(2);
    const annotation = result.notes.find(note => note.kind === 'annotation')!;
    expect(properties(vault, annotation.path)['descriptor-notes']).toEqual(['[[Tags/islands|supports.islands]]', '[[Tags/islands|contradicts.islands]]']);
    expect(properties(vault, 'Tags/islands.md')['reference-annotations']).toEqual([
      `[[${annotation.path.slice(0, -3)}|supports ANNOT001]]`, `[[${annotation.path.slice(0, -3)}|contradicts ANNOT001]]`,
    ]);
  });

  it('rebuilds enabled relationship properties and preserves disabled directions', async () => {
    const { settings, vault, operation, root } = setup();
    settings.preserveUnmanagedFields = false; settings.citationNotePreserveUnmanagedFields = false;
    configure(settings, [['annotation', 'citation']]);
    const row = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!;
    row.forwardTitle = 'Old'; row.backlinkTitle = 'Old backlink';
    let result = await operation().execute([root]); expect(result.errors).toEqual([]);
    const annotation = result.notes.find(note => note.kind === 'annotation')!, citation = result.notes.find(note => note.kind === 'citation')!;
    await vault.processFrontMatter(annotation.path, properties => { (properties['reference-citation-note'] as string[]).push('[[Manual]]'); });
    await vault.processFrontMatter(citation.path, properties => { (properties['reference-annotations'] as string[]).push('[[Another manual]]'); });
    row.forwardTitle = 'New'; row.backlink = false;
    result = await operation().execute([root]); expect(result.errors).toEqual([]); expect(result.updated).toBe(2);
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual([`[[${citation.path.slice(0, -3)}|New]]`]);
    expect(properties(vault, citation.path)['reference-annotations']).toEqual([`[[${annotation.path.slice(0, -3)}|Old backlink]]`, '[[Another manual]]']);
    expect((await operation().execute([citation.request])).errors).toEqual([]);
    expect(properties(vault, citation.path)['reference-annotations']).toContain('[[Another manual]]');
  });

  it('checks all target and asset collisions before the first write', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    settings.filenameTemplate = '/same'; settings.citationNoteFilenameTemplate = '/same';
    const result = await operation().execute([root]);
    expect(result.errors.join()).toContain('Multiple note kinds'); expect(vault.writes).toBe(0);
  });

  it('reports metadata and ordinary note path collisions in both previews and generation', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'descriptor']]);
    settings.filenameTemplate = '/same'; settings.descriptorNotes.filenameTemplate = '/same';
    const preview = await operation().previewPlan([root]);
    const result = await operation().execute([root]);
    expect(preview.errors.join()).toContain('destination collides');
    expect(result.errors.join()).toContain('destination collides');
    expect(vault.writes).toBe(0);
  });

  it('leaves existing roots unchanged in links-only operations while creating requested destinations', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'descriptor']]);
    const path = (await operation().plan([root])).roots[0]!.path;
    vault.files.set(path, '# My origin body');
    const result = await operation().execute([root], { linksOnly: true });
    expect(result.errors).toEqual([]); expect(result.created).toBe(3); expect(result.updated).toBe(1);
    expect(parseNote(await vault.read(path)).body.trim()).toBe('# My origin body');
    expect(properties(vault, path)['descriptor-notes']).toHaveLength(3);
  });

  it('returns cancellation without writes and does not create dependents of a failed root', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'descriptor']]);
    const controller = new AbortController(); controller.abort();
    expect((await operation().execute([root], {}, undefined, controller.signal)).cancelled).toBe(true);
    expect(vault.writes).toBe(0);
    vault.create = async () => { throw new Error('Write failed'); };
    const result = await operation().execute([root]);
    expect(result.errors.join()).toContain('Write failed'); expect(vault.writes).toBe(0);
  });
  it('reports a metadata note created while cancellation is requested and stops subsequent writes', async () => {
    const { settings, data, vault } = setup(); configure(settings, []);
    const zoteroDescriptorTags = buildMetadataNodes(data.catalog, settings).descriptors;
    const controller = new AbortController(), create = vault.create.bind(vault);
    vault.create = async (path, content) => { await create(path, content); controller.abort(); };
    const result = await new NoteOperations(vault, settings, data.catalog)
      .execute(zoteroDescriptorTags.map(zoteroDescriptorTag => ({ kind: 'descriptor' as const, id: zoteroDescriptorTag.id })), {}, undefined, controller.signal);
    expect(result.cancelled).toBe(true); expect(result.created).toBe(1);
    expect(result.notes).toHaveLength(1);
    const [note] = result.notes;
    expect(parseNote(await vault.read(note!.path)).body.trim()).toBe(`# ${zoteroDescriptorTags[0]!.name}`);
    expect(vault.writes).toBe(1);
  });

  it('rejects competing custom property writers consistently in clipboard and note generation', async () => {
    const { settings, data, vault } = setup(); configure(settings, [['annotation', 'citation']]);
    settings.properties = [{ name: 'reference-citation-note', type: 'text', template: 'Manual' }];
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    await expect(exporter.renderMarkdown(data.catalog.annotations[0]!)).rejects.toThrow('conflicts with a configured property');
    expect((await exporter.export([data.catalog.annotations[0]!])).errors.join()).toContain('conflicts with a configured property');
    expect(vault.writes).toBe(0);
  });

  it.each(['descriptor', 'collection'] as const)('preserves Tag data when %s is the relationship origin', async kind => {
    const settings = defaultSettings(); settings.importImages = false;
    configure(settings, [[kind, kind === 'descriptor' ? 'collection' : 'descriptor']]);
    settings.descriptorNotes.filenameTemplate = "{{ zoteroDescriptorTag.name | split: '.' | last }}"; settings.descriptorNotes.titleTemplate = "{{ zoteroDescriptorTag.name | split: '.' | last }}";
    const row = settings.noteRelationships.find(row => row.origin === kind && row.destination === (kind === 'descriptor' ? 'collection' : 'descriptor'))!;
    row.forwardTitle = "{{ zoteroDescriptorTag.name | split: '.' | first }}:{{ zoteroDescriptorTag.name }}:{{ zt.referenceKey }}";
    const input = fixture(settings); input.records[2]!.data.tags = [{ tag: 'supports.islands' }];
    const catalog = buildCatalog(input.records, input.collections, settings), vault = new MemoryVault();
    const nodes = buildMetadataNodes(catalog, settings), node = kind === 'descriptor' ? nodes.descriptors.find(zoteroDescriptorTag => zoteroDescriptorTag.name === 'supports.islands')! : nodes.collections.find(collection => collection.key === 'COLLECT2')!;
    const result = await new NoteOperations(vault, settings, catalog, { loadAssets: async () => [] }).execute([{ kind, id: node.id }]);
    expect(result.errors).toEqual([]);
    const origin = result.notes.find(note => note.kind === kind)!;
    expect((properties(vault, origin.path)[row.forwardProperty] as string[]).some(link => link.includes('|supports:supports.islands:PARENT01]]'))).toBe(true);
  });

  it('updates configured properties on an existing Citation dependency while preserving its body with creation disabled', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'citation']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!.createDestination = false;
    settings.citationNoteProperties.push({ name: 'reviewed', type: 'checkbox', template: 'true' });
    const path = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    vault.files.set(path, '---\nreviewed: false\npersonal: keep\n---\nEdited citation body');
    settings.citationNoteBodySource = 'file'; settings.citationNoteBodyTemplatePath = 'missing-body-template.md';
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    expect(properties(vault, path)).toMatchObject({ reviewed: true, personal: 'keep', title: 'The evolution of island diversity' });
    expect(parseNote(await vault.read(path)).body).toBe('Edited citation body');
  });

  it('retains literal manual relationship properties when their directions are disabled without ledger history', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, []); settings.preserveUnmanagedFields = false;
    const path = (await operation().plan([root])).roots[0]!.path;
    vault.files.set(path, '---\nreference-citation-note: ["[[Manual citation]]"]\nunmanaged: remove\n---\nOld annotation body');
    expect((await operation().execute([root])).errors).toEqual([]);
    expect(properties(vault, path)['reference-citation-note']).toEqual(['[[Manual citation]]']);
    expect(properties(vault, path)).not.toHaveProperty('unmanaged');
  });

  it('does not read missing-destination body templates when creation is disabled', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'descriptor']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'descriptor')!.createDestination = false;
    settings.descriptorNotes.bodySource = 'file'; settings.descriptorNotes.bodyTemplatePath = 'Missing tag template.md';
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]); expect(vault.markdownFiles()).toHaveLength(1);
    expect(properties(vault, result.notes[0]!.path)['descriptor-notes']).toEqual(['[[References/Descriptors/islands]]', '[[References/Descriptors/evolution]]', '[[References/Descriptors/theory]]']);
  });

  it('does not evaluate an existing Tag dependency body and rejects a disappeared destination without creating it', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'descriptor']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'descriptor')!.createDestination = false;
    settings.descriptorNotes.bodySource = 'file'; settings.descriptorNotes.bodyTemplatePath = 'Missing tag template.md';
    vault.files.set('References/Descriptors/theory.md', '# Existing Tag');
    const coordinator = operation(), plan = await coordinator.plan([root]); expect(plan.errors).toEqual([]);
    vault.files.delete('References/Descriptors/theory.md');
    const result = await coordinator.executePlan(plan);
    expect(result.errors.join()).toContain('disappeared'); expect(vault.writes).toBe(0); expect(vault.files.size).toBe(0);
  });

  it('keeps a dependent body created concurrently after planning', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'citation']]);
    const create = vault.create.bind(vault), citationPath = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    vault.create = async (path, text) => {
      await create(path, text);
      if (path !== citationPath) vault.files.set(citationPath, '# Concurrent citation body');
    };
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    expect(parseNote(await vault.read(citationPath)).body.trim()).toBe('# Concurrent citation body');
    expect(properties(vault, citationPath)['citation-key']).toBe('lovelace2024');
  });

});
