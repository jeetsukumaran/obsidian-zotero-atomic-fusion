import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { defaultSettings } from '../src/defaults';
import { buildMetadataNodes, MetadataNotes } from '../src/metadata-notes';
import { defaultMetadataNoteSettings } from '../src/metadata-note-settings';
import { parseNote } from '../src/note';
import { PropertyProcessing } from '../src/property-processing';
import { Templates } from '../src/templates';
import { MetadataNoteCreationCancelled, typedNoteWorkflowsClient, type TypedNoteIntegration, type TypedNoteWorkflowsClient } from '../src/typed-note-workflows';
import { TYPE_MAPPINGS_PROPERTY, parseTypeRules, resolveMappedNote } from '../src/type-mappings';
import { fixture, MemoryVault } from './fixtures';

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault(), data = fixture(settings);
  settings.tagNotes = { ...defaultMetadataNoteSettings('tag'), creationMode: 'typed-note-workflows', noteType: 'Concept' };
  const client: TypedNoteWorkflowsClient = {
    getNoteTypes: () => ['Concept', 'Topic'], getNoteTypePropertyName: () => 'fileClass',
    prepareNote: vi.fn(async ({ title }) => {
      const path = `Native/${title}.md`;
      return { path, create: vi.fn(async () => {
        await vault.create(path, '---\nfileClass: Concept\nnative-default: retained\n---\n\nNative body\n');
        return { path };
      }) };
    }),
  };
  const integration: TypedNoteIntegration = { client: () => client, chooseUnmatched: vi.fn(async () => ({ applyToAll: true, noteType: 'Topic' })) };
  const templates = new Templates(vault, settings), notes = new MetadataNotes(vault, templates, settings, integration);
  const nodes = buildMetadataNodes(data.catalog, settings).tags;
  return { ...data, settings, vault, templates, notes, client, integration, nodes };
}

describe('Typed Note Workflows metadata-note creation', () => {
  it('filters metadata mappings before native preparation or unmatched-type prompts', async () => {
    const state = setup(); state.settings.tagNotes.typeSource = 'inline';
    state.settings.tagNotes.filters.exclusions.rules = [{ field: 'tag', predicate: 'is-not-empty', value: '' }];
    expect(await state.notes.plan(state.nodes[0]!)).toBeUndefined();
    expect(state.client.prepareNote).not.toHaveBeenCalled();
    expect(state.integration.chooseUnmatched).not.toHaveBeenCalled();
    expect(state.vault.writes).toBe(0);
  });

  it('prepares the native destination without writes, then retains native content and adds configured properties', async () => {
    const state = setup(), plan = (await state.notes.plan(state.nodes[0]!))!;
    expect(plan.path).toBe('Native/islands.md');
    expect(state.client.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'Concept', title: 'islands' });
    expect(state.vault.writes).toBe(0);
    const [write] = await state.notes.prepare([plan], { primaryIDs: new Set([plan.id]) });
    await state.notes.write(write!);
    const result = parseNote(await state.vault.read(plan.path));
    expect(result.body).toBe('\nNative body\n');
    expect(result.document.toJS()).toEqual({ fileClass: 'Concept', 'native-default': 'retained', title: 'islands', aliases: ['islands'] });
    expect(plan.preparedNote!.create).toHaveBeenCalledOnce();
  });

  it.each(['tag', 'collection'] as const)('uses a regex title for native %s preparation and ignores inactive destination expressions', async kind => {
    const state = setup(), settings = state.settings[kind === 'tag' ? 'tagNotes' : 'collectionNotes'];
    settings.creationMode = 'typed-note-workflows'; settings.noteType = 'Concept';
    settings.titleExpression = { mode: 'regex', pattern: '^([\\s\\S]*)$', replacement: 'Topic $1', flags: '' };
    settings.baseDirectoryExpression = { mode: 'regex', pattern: '[', replacement: 'unused', flags: '' };
    settings.filenameExpression = { mode: 'regex', pattern: '[', replacement: 'unused', flags: '' };
    const index = buildMetadataNodes(state.catalog, state.settings);
    const node = kind === 'tag' ? index.tags[0]! : index.collections.find(node => node.key === 'COLLECT2')!;
    const title = kind === 'tag' ? `Topic ${node.name}` : 'Topic Ecology/Island biogeography';
    const plan = await state.notes.plan(node);
    expect(plan).toMatchObject({ title, path: `Native/${title}.md` });
    expect(state.client.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'Concept', title });
    expect(state.vault.writes).toBe(0);
    settings.creationMode = 'template';
    await expect(state.notes.plan(node)).rejects.toThrow('base directory: invalid regular expression');
  });

  it('updates existing native destinations without calling native creation or replacing their body', async () => {
    const state = setup(), plan = (await state.notes.plan(state.nodes[0]!))!;
    state.vault.files.set(plan.path, '---\nmanual: retained\n---\nExisting body');
    const [write] = await state.notes.prepare([plan], { primaryIDs: new Set([plan.id]) });
    await state.notes.write(write!);
    expect(plan.preparedNote!.create).not.toHaveBeenCalled();
    expect(parseNote(await state.vault.read(plan.path)).body).toBe('Existing body');
    expect(parseNote(await state.vault.read(plan.path)).document.toJS()).toMatchObject({ manual: 'retained', fileClass: 'Concept', title: 'islands' });
  });

  it('caches preparation for identical type/title requests and rejects different types at the same path', async () => {
    const state = setup();
    state.settings.tagNotes.titleTemplate = 'Shared';
    await state.notes.plan(state.nodes[0]!); await state.notes.plan(state.nodes[1]!);
    expect(state.client.prepareNote).toHaveBeenCalledTimes(1);
    state.settings.tagNotes.noteType = 'Topic';
    await expect(state.notes.plan(state.nodes[1]!)).rejects.toThrow('conflicting note types');
    expect(state.vault.writes).toBe(0);
  });

  it('uses Template mode without native preparation and can assign the configured native type property', async () => {
    const state = setup(); state.settings.tagNotes.creationMode = 'template';
    state.settings.tagNotes.templateNoteType = 'Topic';
    const plan = (await state.notes.plan(state.nodes[0]!))!;
    const [write] = await state.notes.prepare([plan]); await state.notes.write(write!);
    expect(plan.path).toBe('Sources/Tags/islands.md');
    expect(state.client.prepareNote).not.toHaveBeenCalled();
    expect(parseNote(await state.vault.read(plan.path)).document.get('fileClass')).toBe('Topic');
    expect(parseNote(await state.vault.read(plan.path)).body.trim()).toBe('# islands');
  });

  it('does not require the native plugin for untyped Template notes', async () => {
    const state = setup(); state.settings.tagNotes = defaultMetadataNoteSettings('tag');
    state.settings.tagNotes.noteType = 'Unavailable native type';
    const notes = new MetadataNotes(state.vault, state.templates, state.settings);
    expect((await notes.plan(state.nodes[0]!))!.path).toBe('Sources/Tags/islands.md');
    state.settings.tagNotes.templateNoteType = 'Concept';
    await expect(notes.plan(state.nodes[0]!)).rejects.toThrow('integration API version 1');
  });

  it.each(['tag', 'collection'] as const)('keeps Template assignment independent from native %s creation through method changes', async kind => {
    const state = setup(), settings = state.settings[kind === 'tag' ? 'tagNotes' : 'collectionNotes'];
    Object.assign(settings, { creationMode: 'template', templateNoteType: 'Topic', noteType: 'Concept' });
    const index = buildMetadataNodes(state.catalog, state.settings), node = (kind === 'tag' ? index.tags : index.collections)[0]!;
    const template = (await state.notes.plan(node))!;
    expect(template.typeAssignment).toEqual({ property: 'fileClass', value: 'Topic' });
    expect(template.preparedNote).toBeUndefined();
    settings.templateNoteType = '';
    expect((await state.notes.plan(node))!.typeAssignment).toBeUndefined();
    expect(settings.noteType).toBe('Concept');
    settings.creationMode = 'typed-note-workflows';
    const native = (await state.notes.plan(node))!;
    expect(native.typeAssignment).toEqual({ property: 'fileClass', value: 'Concept' });
    expect(state.client.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'Concept', title: native.title });
    expect(settings.templateNoteType).toBe('');
    settings.creationMode = 'template';
    expect((await state.notes.plan(node))!.typeAssignment).toBeUndefined();
    const [write] = await state.notes.prepare([template]);
    await state.notes.write(write!);
    expect(parseNote(await state.vault.read(template.path)).document.get('fileClass')).toBe('Topic');
  });

  it.each(['fixed', 'inline'] as const)('ignores an unavailable Template assignment during %s native creation', async source => {
    const state = setup();
    Object.assign(state.settings.tagNotes, { templateNoteType: 'Unavailable template type', typeSource: source,
      typeMappings: '- pattern: .\n  type: Topic\n' });
    const plan = (await state.notes.plan(state.nodes[0]!))!;
    expect(plan.typeAssignment!.value).toBe(source === 'fixed' ? 'Concept' : 'Topic');
  });

  it('validates the Template assignment while ignoring native type mappings', async () => {
    const state = setup();
    Object.assign(state.settings.tagNotes, { creationMode: 'template', templateNoteType: 'Unavailable template type', typeSource: 'file', typeMappingPath: 'Missing mapping.md' });
    await expect(state.notes.plan(state.nodes[0]!)).rejects.toThrow('available metadata note type');
    state.settings.tagNotes.templateNoteType = 'Topic';
    expect((await state.notes.plan(state.nodes[0]!))!.typeAssignment!.value).toBe('Topic');
    expect(state.integration.chooseUnmatched).not.toHaveBeenCalled();
    expect(state.client.prepareNote).not.toHaveBeenCalled();
  });

  it.each(['inline', 'file'] as const)('loads %s ordered type/title rules without evaluating their replacement as Liquid', async source => {
    const state = setup();
    state.settings.tagNotes.typeSource = source;
    const mappings = '- pattern: "^(islands)$"\n  type: Topic\n  title: "Mapped $1 {{ inert }}"\n';
    if (source === 'inline') state.settings.tagNotes.typeMappings = mappings;
    else {
      state.settings.tagNotes.typeMappingPath = 'Rules.md';
      state.vault.files.set('Rules.md', `---\n${TYPE_MAPPINGS_PROPERTY}:\n${mappings.split('\n').filter(Boolean).map(line => `  ${line}`).join('\n')}\n---\n`);
    }
    const plan = (await state.notes.plan(state.nodes[0]!))!;
    expect(plan.title).toBe('Mapped islands {{ inert }}');
    expect(state.client.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'Topic', title: 'Mapped islands {{ inert }}' });
    expect(state.integration.chooseUnmatched).not.toHaveBeenCalled();
  });

  it('revalidates mapped types against the current available type list', async () => {
    const state = setup();
    state.settings.tagNotes.typeSource = 'inline'; state.settings.tagNotes.typeMappings = '- pattern: .\n  type: Missing\n';
    await expect(state.notes.plan(state.nodes[0]!)).rejects.toThrow('unavailable note type');
    expect(state.client.prepareNote).not.toHaveBeenCalled();
  });

  it('applies unmatched choices for one operation and permits explicit skipping', async () => {
    const state = setup(); state.settings.tagNotes.typeSource = 'inline';
    const first = await state.notes.plan(state.nodes[0]!), second = await state.notes.plan(state.nodes[1]!);
    expect(first!.typeAssignment!.value).toBe('Topic'); expect(second!.typeAssignment!.value).toBe('Topic');
    expect(state.integration.chooseUnmatched).toHaveBeenCalledTimes(1);
    state.integration.chooseUnmatched = async () => ({ applyToAll: false });
    expect(await new MetadataNotes(state.vault, state.templates, state.settings, state.integration).plan(state.nodes[0]!)).toBeUndefined();
    expect(state.vault.writes).toBe(0);
  });

  it('cancels an unmatched decision before writes', async () => {
    const state = setup(); state.settings.tagNotes.typeSource = 'inline';
    state.integration.chooseUnmatched = async () => undefined;
    await expect(state.notes.plan(state.nodes[0]!)).rejects.toBeInstanceOf(MetadataNoteCreationCancelled);
    expect(state.vault.writes).toBe(0);
  });

  it('cancels after native preparation and before creation', async () => {
    const state = setup(), abort = new AbortController(), prepare = state.client.prepareNote;
    state.client.prepareNote = async request => { const plan = await prepare(request); abort.abort(); return plan; };
    await expect(state.notes.plan(state.nodes[0]!, undefined, abort.signal)).rejects.toBeInstanceOf(MetadataNoteCreationCancelled);
    expect(state.vault.writes).toBe(0);
  });

  it('preserves cancellation during native destination preparation when adding template diagnostics', async () => {
    const state = setup(), cancelled = new MetadataNoteCreationCancelled();
    state.client.prepareNote = async () => { throw cancelled; };
    await expect(state.notes.plan(state.nodes[0]!)).rejects.toBe(cancelled);
    expect(state.vault.writes).toBe(0);
  });

  it('protects the native type property from configured rows', async () => {
    const state = setup(); state.settings.tagNotes.properties = [{ name: 'fileClass', type: 'text', template: 'Wrong' }];
    await expect(state.notes.plan(state.nodes[0]!, new PropertyProcessing('stop'))).rejects.toThrow('assigned note type');
    expect(state.vault.writes).toBe(0);
  });

  it('uses extracted classifier title when native rules own the destination', async () => {
    const state = setup();
    state.settings.tagNotes.expression = { mode: 'regex', input: 'name',
      pattern: '^~(?<class>[^>]+) > (?<name>.+) : (?<predicate>.+)$', flags: '', replacements: [] };
    state.settings.tagNotes.titleTemplate = '{{ match.groups.name }}';
    const node = { ...state.nodes[0]!, name: '~Concept > islands : supports', scope: { tag: { name: '~Concept > islands : supports' } } };
    const plan = (await state.notes.plan(node))!;
    expect(plan.path).toBe('Native/islands.md');
    expect(plan.scope).toMatchObject({ tag: { name: '~Concept > islands : supports' }, match: { groups: { predicate: 'supports' } } });
    expect(plan.properties.aliases).toEqual(['islands']);
  });
});

describe('native integration API version 1', () => {
  const app = (plugin: unknown) => ({ plugins: { plugins: { 'typed-note-workflows': plugin } } }) as unknown as App;
  const api = () => ({ version: 1, getNoteTypes: () => ['Concept'], getNoteTypePropertyName: () => 'fileClass',
    prepareNote: vi.fn(async () => ({ path: 'Native/note.md', create: vi.fn(async () => ({ path: 'Native/note.md' })) })) });

  it('uses only the versioned public API and preserves exact destinations', async () => {
    const native = api(), client = typedNoteWorkflowsClient(app({ api: native }))!;
    expect(client.getNoteTypes()).toEqual(['Concept']); expect(client.getNoteTypePropertyName()).toBe('fileClass');
    const plan = await client.prepareNote({ noteType: 'Concept', title: 'Theory' });
    expect(plan.path).toBe('Native/note.md'); expect((await plan.create()).path).toBe(plan.path);
    expect(native.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'Concept', title: 'Theory' });
  });

  it('rejects missing, incompatible, and incomplete APIs', () => {
    for (const plugin of [undefined, {}, { api: { ...api(), version: 2 } }, { api: { ...api(), prepareNote: undefined } }]) {
      expect(typedNoteWorkflowsClient(app(plugin))).toBeUndefined();
    }
  });

  it.each(['../note.md', 'Native/#note.md', 'Native/note.txt', 'Native/note|alias.md', '/Native/note.md'])('rejects unusable destination %s without creating', async path => {
    const create = vi.fn(), client = typedNoteWorkflowsClient(app({ api: { ...api(), prepareNote: async () => ({ path, create }) } }))!;
    await expect(client.prepareNote({ noteType: 'Concept', title: 'Theory' })).rejects.toThrow('vault note link');
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects malformed preparations and changed creation destinations', async () => {
    const malformed = typedNoteWorkflowsClient(app({ api: { ...api(), prepareNote: async () => ({ path: 'Native/note.md' }) } }))!;
    await expect(malformed.prepareNote({ noteType: 'Concept', title: 'Theory' })).rejects.toThrow('invalid prepared note');
    const changed = typedNoteWorkflowsClient(app({ api: { ...api(), prepareNote: async () => ({ path: 'Native/note.md', create: async () => ({ path: 'Other.md' }) }) } }))!;
    await expect((await changed.prepareNote({ noteType: 'Concept', title: 'Theory' })).create()).rejects.toThrow('prepared destination');
  });

  it('retains ordered regular-expression replacement semantics', () => {
    const rules = parseTypeRules('- pattern: "^~(?<type>Concept) > (.*)$"\n  type: "$<type>"\n  title: "$2"\n');
    expect(resolveMappedNote(rules, '~Concept > islands', ['Concept'])).toEqual({ noteType: 'Concept', title: 'islands' });
  });
});
