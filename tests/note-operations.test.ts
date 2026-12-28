import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { MetadataNoteCreationCancelled } from '../src/typed-note-workflows';
import { NoteOperations, type NoteRoot } from '../src/note-operations';
import { buildMetadataNodes } from '../src/metadata-notes';
import { defaultNoteRelationships } from '../src/note-relationships';
import { parseNote } from '../src/note';
import { Templates } from '../src/templates';
import type { NoteKind, Settings } from '../src/types';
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
  it('defines the complete directed table with independent enabled defaults and no reverse Compilation creation', () => {
    const rows = defaultNoteRelationships();
    expect(rows).toHaveLength(23);
    expect(rows.every(row => row.forwardLink && row.createDestination && row.backlink && row.forwardTitle === '' && row.backlinkTitle === '')).toBe(true);
    expect(rows.some(row => String(row.destination) === 'compilation')).toBe(false);
    expect(rows.find(row => row.origin === 'annotation' && row.destination === 'citation')?.forwardProperty).toBe('reference-citation-note');
    expect(rows.find(row => row.origin === 'tag' && row.destination === 'citation')?.forwardProperty).toBe('reference-citations');
  });

  it('creates only direct destinations; a generated Tag cannot request a Citation through its defaults', async () => {
    const { settings, data, vault, operation, root } = setup();
    configure(settings, [['annotation', 'tag'], ['tag', 'citation']]);
    const plan = await operation().plan([root]);
    expect(plan.errors).toEqual([]);
    expect(plan.preview).toMatchObject({ annotation: 1, tag: 1, citation: 0, roots: 1, destinations: 1 });
    const result = await operation().executePlan(plan);
    expect(result.errors).toEqual([]);
    expect(vault.markdownFiles()).toHaveLength(2);
    const citation = await new Templates(vault, settings).citationNoteDestination(data.catalog.references[0]!, settings);
    expect(vault.exists(citation.path)).toBe(false);
  });

  it('cross-links already scheduled Citation and Tag dependencies without applying reciprocal settings to the explicit root', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'tag'], ['annotation', 'citation'], ['citation', 'tag'], ['tag', 'citation'], ['citation', 'annotation']]);
    const citationRow = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!;
    citationRow.forwardLink = false; citationRow.backlink = false;
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    const citation = result.notes.find(note => note.kind === 'citation')!, tag = result.notes.find(note => note.kind === 'tag')!;
    const annotation = result.notes.find(note => note.kind === 'annotation')!;
    expect(properties(vault, citation.path)['reference-tag-notes']).toEqual([link(tag.path)]);
    expect(properties(vault, tag.path)['reference-citations']).toEqual([link(citation.path)]);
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
    const annotation = result.notes[0]!, target = 'Sources/Notes/lovelace2024/@lovelace2024.md';
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual([link(target)]);
    vault.files.set(target, '# Personal citation body');
    result = await operation().execute([root]);
    expect(result.errors).toEqual([]); expect(result.updated).toBe(1);
    expect(parseNote(await vault.read(target)).body.trim()).toBe('# Personal citation body');
    expect(properties(vault, target)['reference-annotations']).toEqual([link(annotation.path)]);
  });

  it('updates existing metadata properties when destination creation is off without replacing its body', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'tag']]);
    const row = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'tag')!;
    row.createDestination = false;
    settings.tagNotes.properties = [{ name: 'reviewed', template: 'true', type: 'checkbox', ifExists: 'overwrite' }];
    const plan = await operation().plan([root]);
    const target = plan.relationships.flatMap(relation => relation.targets).find(target => target.note.kind === 'tag')!.note.path;
    vault.files.set(target, '---\nreviewed: false\n---\n# Handwritten Tag body');
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]);
    expect(properties(vault, target).reviewed).toBe(true);
    expect(parseNote(await vault.read(target)).body).toBe('# Handwritten Tag body');
  });

  it('preserves existing dependent bodies but refreshes them when selected explicitly', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'citation']]);
    const path = 'Sources/Notes/lovelace2024/@lovelace2024.md'; vault.files.set(path, '# Personal citation body');
    expect((await operation().execute([root])).errors).toEqual([]);
    expect(parseNote(await vault.read(path)).body.trim()).toBe('# Personal citation body');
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
    const path = 'Sources/Notes/lovelace2024/@lovelace2024.md';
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
    expect(parseNote(await vault.read(citation.path)).body.trim()).toBe('# Handwritten citation');
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual([link(citation.path)]);
  });

  it('uses Tag direct members for Annotation/Comment rows and owning References for Citation rows', async () => {
    const { settings, data, vault, operation } = setup();
    configure(settings, [['tag', 'citation'], ['tag', 'annotation'], ['tag', 'comment']]);
    const index = buildMetadataNodes(data.catalog, settings);
    const theory = index.tags.find(tag => tag.name === 'theory')!;
    const result = await operation().execute([{ kind: 'tag', id: theory.id }]);
    expect(result.errors).toEqual([]);
    expect(result.notes.map(note => note.kind).sort()).toEqual(['annotation', 'citation', 'tag']);
    expect(result.notes.find(note => note.kind === 'annotation')!.context).toMatchObject({ zt: { itemKey: 'ANNOT001' } });
    expect(vault.markdownFiles()).toHaveLength(3);
  });

  it('inherits Collection membership for child notes and relates Tags through containing References', async () => {
    const { settings, data, operation } = setup();
    configure(settings, [['collection', 'citation'], ['collection', 'annotation'], ['collection', 'comment'], ['collection', 'tag']]);
    const collection = buildMetadataNodes(data.catalog, settings).collections.find(node => node.key === 'COLLECT2')!;
    const plan = await operation().plan([{ kind: 'collection', id: collection.id }]);
    expect(plan.errors).toEqual([]);
    expect(plan.preview).toMatchObject({ collection: 1, citation: 1, annotation: 2, comment: 2, tag: 4 });
  });

  it('conflates raw tags to one file while retaining raw tag text and capture groups in relationship templates', async () => {
    const settings = defaultSettings(); settings.importImages = false;
    configure(settings, [['annotation', 'tag']]);
    settings.tagNotes.baseDirectory = 'Tags'; settings.tagNotes.filenameTemplate = '{{ match.values.topic }}';
    settings.tagNotes.titleTemplate = '{{ match.values.topic }}'; settings.tagNotes.bodyTemplate = '# {{ match.values.topic }}';
    settings.tagNotes.expression = { mode: 'regex', input: 'name', pattern: '^([^.]+)\\.(.+)$', flags: '', replacements: [{ name: 'topic', replacement: '$2' }, { name: 'predicate', replacement: '$1' }] };
    const row = settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'tag')!;
    row.forwardTitle = '{{ tag.name }}'; row.backlinkTitle = '{{ match.values.predicate }} {{ zt.itemKey }}';
    const records = fixture(settings).records; records[2]!.data.tags = [{ tag: 'supports.islands' }, { tag: 'contradicts.islands' }];
    const catalog = buildCatalog(records, [], settings), vault = new MemoryVault();
    const operation = new NoteOperations(vault, settings, catalog, { loadAssets: async () => [] });
    const result = await operation.execute([{ kind: 'annotation', context: catalog.annotations[0]! }]);
    expect(result.errors).toEqual([]); expect(vault.markdownFiles()).toHaveLength(2);
    const annotation = result.notes.find(note => note.kind === 'annotation')!;
    expect(properties(vault, annotation.path)['reference-tag-notes']).toEqual(['[[Tags/islands|supports.islands]]', '[[Tags/islands|contradicts.islands]]']);
    expect(properties(vault, 'Tags/islands.md')['reference-annotations']).toEqual([
      `[[${annotation.path.slice(0, -3)}|supports ANNOT001]]`, `[[${annotation.path.slice(0, -3)}|contradicts ANNOT001]]`,
    ]);
  });

  it('replaces its enabled relationship labels while preserving incoming links, manual values and disabled directions', async () => {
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
    result = await operation().execute([root]); expect(result.errors).toEqual([]); expect(result.updated).toBe(1);
    expect(properties(vault, annotation.path)['reference-citation-note']).toEqual(['[[Manual]]', `[[${citation.path.slice(0, -3)}|New]]`]);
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

  it('leaves existing roots unchanged in links-only operations while creating requested destinations', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'tag']]);
    const path = (await operation().plan([root])).roots[0]!.path;
    vault.files.set(path, '# My origin body');
    const result = await operation().execute([root], { linksOnly: true });
    expect(result.errors).toEqual([]); expect(result.created).toBe(1); expect(result.updated).toBe(1);
    expect(parseNote(await vault.read(path)).body.trim()).toBe('# My origin body');
    expect(properties(vault, path)['reference-tag-notes']).toHaveLength(1);
  });

  it('returns cancellation without writes and does not create dependents of a failed root', async () => {
    const { settings, vault, operation, root } = setup();
    configure(settings, [['annotation', 'tag']]);
    const controller = new AbortController(); controller.abort();
    expect((await operation().execute([root], {}, undefined, controller.signal)).cancelled).toBe(true);
    expect(vault.writes).toBe(0);
    vault.create = async () => { throw new Error('Write failed'); };
    const result = await operation().execute([root]);
    expect(result.errors.join()).toContain('Write failed'); expect(vault.writes).toBe(0); expect(vault.linkState).toBeUndefined();
  });
  it('reports a native note created while cancellation is requested and stops subsequent mutations', async () => {
    const { settings, data, vault } = setup(); configure(settings, []);
    settings.tagNotes.creationMode = 'typed-note-workflows'; settings.tagNotes.noteType = 'Topic';
    const tag = buildMetadataNodes(data.catalog, settings).tags.find(node => node.name === 'theory')!;
    const controller = new AbortController();
    const operation = new NoteOperations(vault, settings, data.catalog, { typedNotes: {
      client: () => ({ getNoteTypes: () => ['Topic'], getNoteTypePropertyName: () => 'type', prepareNote: async () => ({ path: 'Native/Theory.md',
        create: async () => { await vault.create('Native/Theory.md', '# Native body'); controller.abort(); return { path: 'Native/Theory.md' }; } }) }),
      chooseUnmatched: async () => undefined,
    } });
    const result = await operation.execute([{ kind: 'tag', id: tag.id }], {}, undefined, controller.signal);
    expect(result.cancelled).toBe(true); expect(result.created).toBe(1);
    expect(result.notes.map(note => note.path)).toEqual(['Native/Theory.md']);
    expect(await vault.read('Native/Theory.md')).toBe('# Native body'); expect(vault.linkState).toBeUndefined();
  });

  it('propagates native mapping cancellation from clipboard generation without partial Markdown', async () => {
    const { settings, data, vault } = setup(); configure(settings, [['annotation', 'tag']]);
    settings.tagNotes.creationMode = 'typed-note-workflows'; settings.tagNotes.typeSource = 'inline'; settings.tagNotes.typeMappings = '';
    const exporter = new AnnotationExporter(vault, settings, async () => [], {
      client: () => ({ getNoteTypes: () => ['Topic'], getNoteTypePropertyName: () => 'type', prepareNote: async () => { throw new Error('No type was chosen'); } }),
      chooseUnmatched: async () => undefined,
    });
    await expect(exporter.renderMarkdown(data.catalog.annotations[0]!)).rejects.toBeInstanceOf(MetadataNoteCreationCancelled);
    expect(vault.writes).toBe(0);
  });

  it('rejects competing custom property writers consistently in clipboard and note generation', async () => {
    const { settings, data, vault } = setup(); configure(settings, [['annotation', 'citation']]);
    settings.properties = [{ name: 'reference-citation-note', type: 'text', template: 'Manual' }];
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    await expect(exporter.renderMarkdown(data.catalog.annotations[0]!)).rejects.toThrow('conflicts with a configured property');
    expect((await exporter.export([data.catalog.annotations[0]!])).errors.join()).toContain('conflicts with a configured property');
    expect(vault.writes).toBe(0);
  });

  it.each(['tag', 'collection'] as const)('preserves Tag captures when %s is the relationship origin', async kind => {
    const settings = defaultSettings(); settings.importImages = false;
    configure(settings, [[kind, kind === 'tag' ? 'collection' : 'tag']]);
    settings.tagNotes.expression = { mode: 'regex', input: 'name', pattern: '^(?<predicate>supports)\\.(?<topic>.+)$', flags: '', replacements: [] };
    settings.tagNotes.filenameTemplate = '{{ match.groups.topic }}'; settings.tagNotes.titleTemplate = '{{ match.groups.topic }}';
    settings.collectionNotes.expression = { mode: 'regex', input: 'name', pattern: '^(?<name>.+)$', flags: '', replacements: [] };
    const row = settings.noteRelationships.find(row => row.origin === kind && row.destination === (kind === 'tag' ? 'collection' : 'tag'))!;
    row.forwardTitle = '{{ match.groups.predicate }}:{{ tag.name }}:{{ zt.referenceKey }}';
    const input = fixture(settings); input.records[2]!.data.tags = [{ tag: 'supports.islands' }];
    const catalog = buildCatalog(input.records, input.collections, settings), vault = new MemoryVault();
    const nodes = buildMetadataNodes(catalog, settings), node = kind === 'tag' ? nodes.tags.find(tag => tag.name === 'supports.islands')! : nodes.collections.find(collection => collection.key === 'COLLECT2')!;
    const result = await new NoteOperations(vault, settings, catalog, { loadAssets: async () => [] }).execute([{ kind, id: node.id }]);
    expect(result.errors).toEqual([]);
    const origin = result.notes.find(note => note.kind === kind)!;
    expect((properties(vault, origin.path)[row.forwardProperty] as string[])[0]).toContain('|supports:supports.islands:PARENT01]]');
  });

  it('updates configured properties on an existing Citation dependency while preserving its body with creation disabled', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'citation']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation')!.createDestination = false;
    settings.citationNoteProperties.push({ name: 'reviewed', type: 'checkbox', template: 'true' });
    const path = 'Sources/Notes/lovelace2024/@lovelace2024.md';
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
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'tag']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'tag')!.createDestination = false;
    settings.tagNotes.bodySource = 'file'; settings.tagNotes.bodyTemplatePath = 'Missing tag template.md';
    const result = await operation().execute([root]);
    expect(result.errors).toEqual([]); expect(vault.markdownFiles()).toHaveLength(1);
    expect(properties(vault, result.notes[0]!.path)['reference-tag-notes']).toEqual(['[[Sources/Tags/theory]]']);
  });

  it('does not evaluate an existing Tag dependency body and rejects a disappeared destination without creating it', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'tag']]);
    settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'tag')!.createDestination = false;
    settings.tagNotes.bodySource = 'file'; settings.tagNotes.bodyTemplatePath = 'Missing tag template.md';
    vault.files.set('Sources/Tags/theory.md', '# Existing Tag');
    const coordinator = operation(), plan = await coordinator.plan([root]); expect(plan.errors).toEqual([]);
    vault.files.delete('Sources/Tags/theory.md');
    const result = await coordinator.executePlan(plan);
    expect(result.errors.join()).toContain('disappeared'); expect(vault.writes).toBe(0); expect(vault.files.size).toBe(0);
  });

  it('keeps a dependent body created concurrently after planning', async () => {
    const { settings, vault, operation, root } = setup(); configure(settings, [['annotation', 'citation']]);
    const create = vault.create.bind(vault), citationPath = 'Sources/Notes/lovelace2024/@lovelace2024.md';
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
