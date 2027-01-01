import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { buildMetadataNodes, MetadataNotes } from '../src/metadata-notes';
import { defaultMetadataNoteSettings, validateMetadataNoteSettings } from '../src/metadata-note-settings';
import { parseNote } from '../src/note';
import { NoteOperations } from '../src/note-operations';
import { defaultNoteRelationships } from '../src/note-relationships';
import { PropertyProcessing } from '../src/property-processing';
import { Templates } from '../src/templates';
import { libraryKey, type Settings } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

function setup(settings = defaultSettings()) {
  const data = fixture(settings), vault = new MemoryVault(), templates = new Templates(vault, settings);
  return { ...data, settings, vault, templates, notes: new MetadataNotes(vault, templates, settings) };
}

function classifier(settings: Settings) {
  const data = fixture(settings);
  data.records[0]!.data.tags = [{ tag: '~Concept > islands : supports' }, { tag: '~Concept > islands : contradicts' }];
  const catalog = buildCatalog(data.records, data.collections, settings);
  return buildMetadataNodes(catalog, settings).descriptors.filter(node => node.name.startsWith('~'));
}

function classifierSettings() {
  const settings = defaultMetadataNoteSettings('descriptor');
  settings.baseDirectory = 'Classifiers';
  settings.filenameTemplate = "{{ zoteroDescriptorTag.name | split: ' > ' | first | remove: '~' }}/{{ zoteroDescriptorTag.name | split: ' > ' | last | split: ' : ' | first }}";
  settings.titleTemplate = "{{ zoteroDescriptorTag.name | split: ' > ' | last | split: ' : ' | first }}";
  return settings;
}

describe('first-class metadata notes', () => {
  it.each([['descriptor', 'Descriptor'], ['collection', 'Reference--Collection']] as const)(
    'writes the default type for a %s note', async (kind, expected) => {
      const state = setup(), nodes = buildMetadataNodes(state.catalog, state.settings);
      const node = kind === 'descriptor' ? nodes.descriptors[0]! : nodes.collections[0]!;
      const plan = (await state.notes.plan(node))!;
      const [write] = await state.notes.prepare([plan], { primaryIDs: new Set([node.id]) });
      await state.notes.write(write!);
      expect(parseNote(await state.vault.read(plan.path)).document.toJS()).toMatchObject({ type: expected });
    },
  );
  it.each(['descriptor', 'collection'] as const)('identifies a failing related %s filename expression during citation generation', async kind => {
    const state = setup();
    const options = state.settings[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
    options.filenameExpression = { mode: 'regex', pattern: '.*', replacement: 'invalid/', flags: '', nonMatch: 'error' };
    state.settings.noteRelationships = defaultNoteRelationships().map(row => ({ ...row,
      forwardLink: false, backlink: false, createDestination: row.origin === 'citation' && row.destination === kind }));
    const result = await new NoteOperations(state.vault, state.settings, state.catalog)
      .execute([{ kind: 'citation', context: state.catalog.references[0]! }]);
    const error = result.errors.join('\n');
    expect(error).toContain(kind === 'descriptor' ? 'Descriptor note "islands"' : 'Collection note "Island biogeography"');
    expect(error).toContain('path:');
    expect(error).toContain('Rendered path: "invalid/"');
    expect(error).toContain(`base directory: "${options.baseDirectory}"`);
    expect(state.vault.writes).toBe(0);
  });

  it('loads independent note defaults and only current settings fields', () => {
    const defaults = defaultSettings();
    expect(defaults.descriptorNotes).not.toBe(defaults.collectionNotes);
    expect(defaults.descriptorNotes.baseDirectory).toBe('References/Descriptors');
    expect(defaults.descriptorNotes.filenameTemplate).toContain('zoteroDescriptorTag.name');
    expect(defaults).not.toHaveProperty('tagNotes');
    expect(defaults.globalFilters).not.toHaveProperty('tags');
    for (const row of defaults.noteRelationships) {
      if (row.destination === 'descriptor') expect(row.forwardProperty).toBe('semantic-descriptors');
      if (row.origin === 'descriptor') expect(row.backlinkProperty).toBe('semantic-descriptors');
    }
    expect(defaults.descriptorNotes.filters).toEqual({ inclusions: { enabled: true, rules: [] }, exclusions: { enabled: true, rules: [] } });
    expect(defaults.descriptorNotes.filters).not.toBe(defaults.collectionNotes.filters);
    const loaded = loadSettings({ descriptorNotes: { ...defaultMetadataNoteSettings('descriptor'), baseDirectory: 'Topics' } });
    expect(loaded.descriptorNotes.baseDirectory).toBe('Topics');
    expect(loaded.collectionNotes.baseDirectory).toBe('References/Collections');
  });

  it('applies Tag mapping inclusion OR, exclusion priority, regex flags, and disabled sets to raw names', async () => {
    const state = setup(), nodes = buildMetadataNodes(state.catalog, state.settings).descriptors;
    const islands = nodes.find(node => node.name === 'islands')!, theory = nodes.find(node => node.name === 'theory')!;
    state.settings.descriptorNotes.titleTemplate = 'Rendered title';
    const filters = state.settings.descriptorNotes.filters;
    filters.inclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'equals', value: '/ISLANDS/gi' }, { field: 'zoteroDescriptorTag', predicate: 'equals', value: 'theory' }];
    filters.exclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'contains', value: '/THEORY/i' }];
    expect(await state.notes.plan(islands)).toMatchObject({ title: 'Rendered title' });
    expect(await state.notes.plan(islands)).toBeDefined();
    expect(await state.notes.plan(theory)).toBeUndefined();
    filters.exclusions.enabled = false;
    expect(await state.notes.plan(theory)).toBeDefined();
    filters.inclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'equals', value: 'unmatched' }];
    expect(await state.notes.plan(islands)).toBeUndefined();
    filters.inclusions.rules = [];
    expect(await state.notes.plan(islands)).toBeDefined();
    filters.inclusions.enabled = false;
    filters.inclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'contains', value: '/[/' }];
    expect(await state.notes.plan(theory)).toBeDefined();
    expect(state.vault.writes).toBe(0);
  });

  it('filters Collection mappings by leaf name, full path, and stable key', async () => {
    const state = setup(), nodes = buildMetadataNodes(state.catalog, state.settings).collections;
    const parent = nodes.find(node => node.key === 'COLLECT1')!, child = nodes.find(node => node.key === 'COLLECT2')!;
    const filters = state.settings.collectionNotes.filters;
    filters.inclusions.rules = [{ field: 'fullPathName', predicate: 'starts-with', value: '/ecology\\//i' }];
    expect(await state.notes.plan(parent)).toBeUndefined();
    expect(await state.notes.plan(child)).toBeDefined();
    filters.inclusions.rules.push({ field: 'name', predicate: 'equals', value: 'Ecology' });
    filters.exclusions.rules = [{ field: 'key', predicate: 'equals', value: 'COLLECT2' }];
    expect(await state.notes.plan(parent)).toBeDefined();
    expect(await state.notes.plan(child)).toBeUndefined();
    filters.exclusions.enabled = false;
    expect(await state.notes.plan(child)).toBeDefined();
  });

  it.each(['descriptor', 'collection'] as const)('filters explicit %s roots and relationship destinations without removing catalog records', async kind => {
    const state = setup(), index = buildMetadataNodes(state.catalog, state.settings);
    const node = kind === 'descriptor' ? index.descriptors.find(node => node.name === 'islands')! : index.collections.find(node => node.key === 'COLLECT2')!;
    const settings = state.settings[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
    settings.filters.exclusions.rules = [{ field: kind === 'descriptor' ? 'zoteroDescriptorTag' : 'name', predicate: 'is-not-empty', value: '' }];
    settings.bodySource = 'file'; settings.bodyTemplatePath = 'Missing excluded template.md';
    state.settings.noteRelationships = defaultNoteRelationships().map(row => {
      const enabled = row.origin === 'citation' && row.destination === kind;
      return { ...row, forwardLink: enabled, createDestination: enabled, backlink: enabled };
    });
    const operation = new NoteOperations(state.vault, state.settings, state.catalog);
    const excluded = await operation.execute([{ kind, id: node.id }]);
    expect(excluded).toMatchObject({ skipped: 1, notes: [], errors: [] });
    const dependent = await operation.execute([{ kind: 'citation', context: state.catalog.references[0]! }]);
    expect(dependent.errors).toEqual([]);
    expect(dependent.notes.map(note => note.kind)).toEqual(['citation']);
    expect(parseNote(await state.vault.read(dependent.notes[0]!.path)).document.toJS())
      .not.toHaveProperty(kind === 'descriptor' ? 'semantic-descriptors' : 'reference-collections');
    expect(buildMetadataNodes(state.catalog, state.settings)).toEqual(index);
  });

  it('validates active mapping rules with the global matcher and rejects unsupported fields', () => {
    const settings = defaultMetadataNoteSettings('descriptor');
    settings.filters.inclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'contains', value: '/[/' }];
    expect(() => validateMetadataNoteSettings(settings, 'descriptor')).toThrow('Invalid filter regex');
    settings.filters.inclusions.rules = [{ field: 'type', predicate: 'equals', value: '1' }];
    expect(() => validateMetadataNoteSettings(settings, 'descriptor')).toThrow('Descriptor note filters use zoteroDescriptorTag');
    expect(() => loadSettings({ collectionNotes: { ...defaultMetadataNoteSettings('collection'), filters: settings.filters } }))
      .toThrow('Collection note filters use name, fullPathName, key');
    settings.filters.inclusions.enabled = false;
    expect(() => validateMetadataNoteSettings(settings, 'descriptor')).not.toThrow();
  });

  it('uses exact tag strings and stable local library identities', () => {
    const state = setup();
    state.records[0]!.data.tags = [{ tag: ' islands ' }, { tag: 'islands' }];
    state.records.forEach((record, index) => { record.local = { itemID: index, libraryID: 7, libraryIdentity: 'local-library-stable' }; });
    const before = buildMetadataNodes(buildCatalog(state.records, state.collections, state.settings), state.settings);
    expect(before.descriptors.filter(zoteroDescriptorTag => zoteroDescriptorTag.name.includes('islands')).map(zoteroDescriptorTag => zoteroDescriptorTag.id)).toEqual([
      'descriptor:["local-library-stable"," islands "]', 'descriptor:["local-library-stable","islands"]',
    ]);
    const changed = structuredClone(state.records);
    changed.forEach(record => { record.library!.id = 999; });
    const after = buildMetadataNodes(buildCatalog(changed, [], state.settings), state.settings);
    expect(after.descriptors.map(zoteroDescriptorTag => zoteroDescriptorTag.id)).toEqual(before.descriptors.map(zoteroDescriptorTag => zoteroDescriptorTag.id));
    expect(before.collections[0]!.libraryIdentity).toBe('local-library-stable');
  });

  it('exposes direct assignments and explicit lists without an arbitrary Reference scalar', () => {
    const state = setup(), index = buildMetadataNodes(state.catalog, state.settings);
    const theory = index.descriptors.find(zoteroDescriptorTag => zoteroDescriptorTag.name === 'theory')!;
    expect(theory.memberIDs.references).toEqual([]);
    expect(theory.memberIDs.annotations).toEqual([libraryKey(state.records[2]!.library, 'ANNOT001')]);
    expect(theory.ownerIDs).toEqual([libraryKey(state.records[0]!.library, 'PARENT01')]);
    expect(theory.scope).not.toHaveProperty('reference');
    expect(theory.scope).not.toHaveProperty('annotation');
    expect(theory.scope.members).toMatchObject({ references: [], annotations: [{ annotation: { key: 'ANNOT001' } }] });
  });

  it('maps classifier tags to one path while preserving each raw tag', async () => {
    const state = setup(); state.settings.descriptorNotes = classifierSettings();
    state.settings.descriptorNotes.properties.push({ name: 'predicates', type: 'list', template: "{{ zoteroDescriptorTag.name | split: ' : ' | last }}", ifExists: 'append' });
    const nodes = classifier(state.settings), plans = await Promise.all(nodes.map(node => state.notes.plan(node)));
    expect(plans.map(plan => plan!.path)).toEqual(['Classifiers/Concept/islands.md', 'Classifiers/Concept/islands.md']);
    expect(plans[0]!.scope).toMatchObject({ zoteroDescriptorTag: { name: '~Concept > islands : supports' }, descriptorNote: { title: 'islands' } });
    const writes = await state.notes.prepare(plans.map(plan => plan!), { primaryIDs: new Set(nodes.map(node => node.id)) });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.properties).toMatchObject({ title: 'islands', aliases: ['islands'], predicates: ['supports', 'contradicts'] });
    await state.notes.write(writes[0]!);
    expect(parseNote(await state.vault.read(writes[0]!.path)).body.trim()).toBe('# islands');
    expect(state.vault.writes).toBe(1);
  });

  it('resolves destinations without content and materializes properties without loading an existing dependency body', async () => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    state.settings.descriptorNotes.bodySource = 'file'; state.settings.descriptorNotes.bodyTemplatePath = 'Missing body.md';
    state.settings.descriptorNotes.properties = [{ name: 'tag-name', type: 'text', template: '{{ zoteroDescriptorTag.name }}' }];
    const plan = (await state.notes.plan(node, undefined, undefined, { content: false }))!;
    expect(plan).toMatchObject({ path: 'References/Descriptors/islands.md', body: '', properties: {} });
    const materialized = await state.notes.content(plan, undefined, undefined, { body: false });
    expect(materialized.properties).toEqual({ 'tag-name': 'islands' });
    expect(materialized.settings).toBe(plan.settings);
    state.vault.files.set(plan.path, 'Existing personal body');
    const [write] = await state.notes.prepare([materialized]);
    await state.notes.write(write!);
    expect(parseNote(await state.vault.read(plan.path)).body.trim()).toBe('Existing personal body');
    await expect(state.notes.content(plan)).rejects.toThrow('Missing');
  });

  it.each(['prepare', 'write'] as const)('rejects an existing dependency that disappears before %s instead of creating an empty body', async phase => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    const destination = (await state.notes.plan(node, undefined, undefined, { content: false }))!;
    const plan = await state.notes.content(destination, undefined, undefined, { body: false });
    expect(plan.bodyPrepared).toBe(false);
    state.vault.files.set(plan.path, 'Existing personal body');
    if (phase === 'prepare') {
      state.vault.files.delete(plan.path);
      await expect(state.notes.prepare([plan])).rejects.toThrow('body was not prepared');
    } else {
      const [write] = await state.notes.prepare([plan]);
      state.vault.files.delete(plan.path);
      await expect(state.notes.write(write!)).rejects.toThrow('body was not prepared');
    }
    expect(state.vault.exists(plan.path)).toBe(false);
    expect(state.vault.writes).toBe(0);
  });

  it.each(['title', 'body', 'property'] as const)('writes the last %s when records share a destination', async field => {
    const state = setup(); state.settings.descriptorNotes = classifierSettings();
    if (field === 'title') state.settings.descriptorNotes.titleTemplate = "{{ zoteroDescriptorTag.name | split: ' : ' | last }}";
    if (field === 'body') state.settings.descriptorNotes.bodyTemplate = "{{ zoteroDescriptorTag.name | split: ' : ' | last }}";
    if (field === 'property') state.settings.descriptorNotes.properties.push({ name: 'predicate', type: 'text', template: "{{ zoteroDescriptorTag.name | split: ' : ' | last }}" });
    const nodes = classifier(state.settings), plans = await Promise.all(nodes.map(node => state.notes.plan(node)));
    const [write] = await state.notes.prepare(plans.map(plan => plan!), { primaryIDs: new Set(nodes.map(node => node.id)) });
    await state.notes.write(write!);
    const note = parseNote(await state.vault.read(write!.path));
    if (field === 'title') expect(note.document.get('title')).toBe('contradicts');
    if (field === 'body') expect(note.body.trim()).toBe('contradicts');
    if (field === 'property') expect(note.document.get('predicate')).toBe('contradicts');
    expect(state.vault.writes).toBe(1);
  });

  it('generates one note for descriptor tags with different titles in the same operation', async () => {
    const state = setup(); state.settings.descriptorNotes = classifierSettings();
    state.settings.descriptorNotes.titleTemplate = "{{ zoteroDescriptorTag.name | split: ' : ' | last }}";
    const data = fixture(state.settings);
    data.records[0]!.data.tags = [{ tag: '~Concept > islands : supports' }, { tag: '~Concept > islands : contradicts' }];
    const catalog = buildCatalog(data.records, data.collections, state.settings);
    const nodes = buildMetadataNodes(catalog, state.settings).descriptors.filter(node => node.name.startsWith('~Concept'));
    const result = await new NoteOperations(state.vault, state.settings, catalog).execute(nodes.map(node => ({ kind: 'descriptor', id: node.id })));
    expect(result.errors).toEqual([]);
    expect(state.vault.markdownFiles()).toEqual(['Classifiers/Concept/islands.md']);
    const note = parseNote(await state.vault.read('Classifiers/Concept/islands.md'));
    expect(note.document.get('title')).toBe('contradicts');
    expect(note.body.trim()).toBe('# contradicts');
  });

  it('resolves Collection hierarchy and retains stable identity through a name change', async () => {
    const state = setup(), index = buildMetadataNodes(state.catalog, state.settings);
    const node = index.collections.find(node => node.key === 'COLLECT2')!;
    const plan = await state.notes.plan(node);
    expect(plan).toMatchObject({ title: 'Island biogeography', path: 'References/Collections/Ecology/Island biogeography.md' });
    expect(node.scope).not.toHaveProperty('reference');
    expect(node.memberIDs.references).toEqual([libraryKey(state.records[0]!.library, 'PARENT01')]);
    expect(node.memberIDs.annotations).toHaveLength(2);
    state.collections[1]!.data.name = 'Renamed';
    expect(buildMetadataNodes(buildCatalog(state.records, state.collections, state.settings), state.settings).collections[1]!.id).toBe(node.id);
  });

  it('uses resolved Collection paths when a context-only catalog omits ancestors', async () => {
    const state = setup(), reference = state.catalog.references[0]!, collection = reference.collections[0]!;
    const catalog = { ...state.catalog, collections: [{ key: String(collection.key), version: 0,
      library: reference.raw.reference.library, data: collection }] };
    const node = buildMetadataNodes(catalog, state.settings).collections[0]!;
    expect((await state.notes.plan(node))!.path).toBe('References/Collections/Ecology/Island biogeography.md');
    expect(node.ownerIDs).toEqual([libraryKey(reference.raw.reference.library, reference.raw.reference.key)]);
  });

  it('renders filename, title, and body files with note dependencies', async () => {
    const state = setup();
    Object.assign(state.settings.descriptorNotes, { filenameSource: 'file', filenameTemplatePath: 'Templates/path.md',
      titleSource: 'file', titleTemplatePath: 'Templates/title.md', bodySource: 'file', bodyTemplatePath: 'Templates/body.md' });
    state.vault.files.set('Templates/path.md', '{{ descriptorNote.title }}');
    state.vault.files.set('Templates/title.md', 'A-{{ zoteroDescriptorTag.name }}');
    state.vault.files.set('Templates/body.md', '{{ zoteroDescriptorTag.name }} → {{ descriptorNote.vaultNotePath }}');
    const plan = await state.notes.plan(buildMetadataNodes(state.catalog, state.settings).descriptors[0]!);
    expect(plan).toMatchObject({ path: 'References/Descriptors/A-islands.md', title: 'A-islands', body: 'islands → References/Descriptors/A-islands.md' });
    state.settings.descriptorNotes.titleTemplatePath = 'Templates/path.md';
    await expect(state.notes.plan(buildMetadataNodes(state.catalog, state.settings).descriptors[0]!)).rejects.toThrow('Circular note-template dependency');
  });

  it('updates configured properties of existing dependencies while retaining their body', async () => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    state.settings.descriptorNotes.properties.push({ name: 'aliases', type: 'list', template: '{{ zoteroDescriptorTag.name }}', ifExists: 'append' });
    const plan = (await state.notes.plan(node))!;
    state.vault.files.set(plan.path, '---\naliases: [Old]\ncustom: kept\n---\n\nUser body\n');
    const [write] = await state.notes.prepare([plan]);
    await state.notes.write(write!);
    const result = parseNote(await state.vault.read(plan.path));
    expect(result.body).toBe('\nUser body\n');
    expect(result.document.toJS()).toEqual({ aliases: ['Old', 'islands'], custom: 'kept', title: 'islands', type: 'Descriptor', 'zotero-key': 'islands', 'zotero-link': 'islands' });
  });

  it('updates primary bodies and applies append/skip policies before dropping unmanaged fields', async () => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    state.settings.descriptorNotes.preserveUnmanagedFields = false;
    state.settings.descriptorNotes.properties = [
      { name: 'aliases', type: 'list', template: '{{ zoteroDescriptorTag.name }}', ifExists: 'append' },
      { name: 'title', type: 'text', template: '{{ zoteroDescriptorTag.name }}', ifExists: 'skip' },
    ];
    const plan = (await state.notes.plan(node))!;
    state.vault.files.set(plan.path, '---\naliases: [Old]\ntitle: User title\ncustom: dropped\n---\n\nUser body\n');
    const [write] = await state.notes.prepare([plan], { primaryIDs: new Set([node.id]) });
    await state.notes.write(write!);
    const result = parseNote(await state.vault.read(plan.path));
    expect(result.body.trim()).toBe('# islands');
    expect(result.document.toJS()).toEqual({ aliases: ['Old', 'islands'], title: 'User title' });
  });

  it('retains centrally managed relationship fields when primary notes drop unmanaged fields', async () => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    state.settings.descriptorNotes.preserveUnmanagedFields = false;
    const plan = (await state.notes.plan(node))!;
    state.vault.files.set(plan.path, '---\nreference-citations: ["[[Manual]]"]\ncustom: dropped\n---\nUser body');
    const [write] = await state.notes.prepare([plan], { primaryIDs: new Set([node.id]) });
    write!.preservedProperties = new Set(['reference-citations']);
    await state.notes.write(write!);
    expect(parseNote(await state.vault.read(plan.path)).document.toJS()).toEqual({ title: 'islands', aliases: ['islands'], type: 'Descriptor', 'zotero-key': 'islands', 'zotero-link': 'islands', 'reference-citations': ['[[Manual]]'] });
  });

  it('writes the captured metadata settings when live settings change after planning', async () => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    const plan = (await state.notes.plan(node))!;
    state.settings.descriptorNotes.bodyTemplate = 'Changed body';
    state.settings.descriptorNotes.properties[0]!.template = 'Changed title';
    const [write] = await state.notes.prepare([plan], { primaryIDs: new Set([node.id]) });
    await state.notes.write(write!);
    const result = parseNote(await state.vault.read(plan.path));
    expect(result.body.trim()).toBe('# islands');
    expect(result.document.get('title')).toBe('islands');
  });

  it('preflights reserved paths and property errors without writing', async () => {
    const state = setup(), node = buildMetadataNodes(state.catalog, state.settings).descriptors[0]!;
    const plan = (await state.notes.plan(node))!;
    await expect(state.notes.prepare([plan], { reservedPaths: new Set([plan.path]) })).rejects.toThrow('collides');
    state.settings.descriptorNotes.properties = [{ name: 'count', type: 'number', template: 'invalid' }];
    await expect(state.notes.plan(node, new PropertyProcessing('stop'))).rejects.toThrow('finite number');
    expect(state.vault.writes).toBe(0);
  });
});
