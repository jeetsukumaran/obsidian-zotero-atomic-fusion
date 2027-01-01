import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { buildMetadataNodes, MetadataNotes } from '../src/metadata-notes';
import { loadMetadataNoteSettings, type MetadataNoteKind, type MetadataNoteExpressionField, type NoteTextExpression } from '../src/metadata-note-settings';
import { evaluateNoteReplacement as evaluateReplacement, evaluateNoteReplacements } from '../src/note-expression-evaluator';
import { NoteOperations } from '../src/note-operations';
import { parseNote } from '../src/note';
import { Templates } from '../src/templates';
import { fixture, MemoryVault } from './fixtures';

const fields: MetadataNoteExpressionField[] = ['baseDirectory', 'filename', 'title'];
const regex = (pattern: string, replacement: string, flags = ''): NoteTextExpression => ({ mode: 'regex', pattern, replacement, flags, nonMatch: 'unchanged' });
const evaluateNoteReplacement = async (text: string, expression: NoteTextExpression, signal?: AbortSignal): Promise<string> => (await evaluateReplacement(text, expression, signal)).value;
function setup(kind: MetadataNoteKind) {
  const settings = defaultSettings(), data = fixture(settings), vault = new MemoryVault();
  settings.noteRelationships = settings.noteRelationships.map(row => ({ ...row, forwardLink: false, createDestination: false, backlink: false }));
  data.records[0]!.data.tags = [{ tag: '~Subject > Network science :textbook' }];
  const catalog = buildCatalog(data.records, data.collections, settings), nodes = buildMetadataNodes(catalog, settings);
  const node = kind === 'descriptor' ? nodes.descriptors.find(node => node.name.startsWith('~Subject'))! : nodes.collections.find(node => node.key === 'COLLECT2')!;
  const options = settings[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
  Object.assign(options, { baseDirectory: 'Templates', filenameTemplate: 'Template filename', titleTemplate: 'Template title' });
  const pattern = kind === 'descriptor' ? '^~(?<category>[^ ]+) > (?<name>.+?) :.*$' : '^(?<category>[^/]+)/(?<name>.*)$';
  options.baseDirectoryExpression = regex(pattern, 'Regex/$<category>');
  options.filenameExpression = regex(pattern, '$<name>');
  options.titleExpression = regex(pattern, '$<category>: $<name>');
  return { settings, options, catalog, node, vault, notes: new MetadataNotes(vault, new Templates(vault, settings), settings),
    category: kind === 'descriptor' ? 'Subject' : 'Ecology', name: kind === 'descriptor' ? 'Network science' : 'Island biogeography' };
}

describe.each(['descriptor', 'collection'] as const)('%s note field expressions', kind => {
  it.each(Array.from({ length: 8 }, (_, mask) => mask))('plans and writes independent directory, filename, and title modes (%i)', async mask => {
    const state = setup(kind);
    fields.forEach((field, index) => { state.options[`${field}Expression`].mode = mask & (1 << index) ? 'regex' : 'template'; });
    const baseDirectory = mask & 1 ? `Regex/${state.category}` : 'Templates';
    const path = `${baseDirectory}/${mask & 2 ? state.name : 'Template filename'}.md`;
    const title = mask & 4 ? `${state.category}: ${state.name}` : 'Template title';
    expect(await state.notes.plan(state.node)).toMatchObject({ baseDirectory, path, title, body: `# ${title}\n` });
    expect(state.vault.writes).toBe(0);
    const result = await new NoteOperations(state.vault, state.settings, state.catalog).execute([{ kind, id: state.node.id }]);
    expect(result.errors).toEqual([]);
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]).toMatchObject({ path, title });
    expect(parseNote(await state.vault.read(path)).document.get('title')).toBe(title);
    expect(parseNote(await state.vault.read(path)).body.trim()).toBe(`# ${title}`);
  });

  it('retains regex output as literal data and reads the resolved title in filename templates', async () => {
    const state = setup(kind);
    state.options.titleExpression.replacement = '{{ zoteroDescriptorTag.name }} $$ $<name>';
    state.options.filenameExpression.mode = 'template';
    state.options.filenameTemplate = `{{ ${kind === 'descriptor' ? 'descriptorNote' : 'collectionNote'}.title }}`;
    const plan = await state.notes.plan(state.node);
    expect(plan!.title).toBe(`{{ zoteroDescriptorTag.name }} $ ${state.name}`);
    expect(plan!.path).toBe(`Regex/${state.category}/{{ zoteroDescriptorTag.name }} $ ${state.name}.md`);
    expect(plan!.scope[kind === 'descriptor' ? 'zoteroDescriptorTag' : kind]).toMatchObject({ name: state.node.name });
  });

  it('uses regex paths and titles for linked notes through the same planner', async () => {
    const state = setup(kind);
    state.options.filters.inclusions.rules = [{ field: kind === 'descriptor' ? 'zoteroDescriptorTag' : 'key', predicate: 'equals', value: kind === 'descriptor' ? state.node.name : state.node.key! }];
    const relationships = state.settings.noteRelationships.map(row => ({ ...row,
      forwardLink: row.origin === 'citation' && row.destination === kind,
      createDestination: row.origin === 'citation' && row.destination === kind,
      backlink: row.origin === 'citation' && row.destination === kind,
    }));
    const result = await new NoteOperations(state.vault, state.settings, state.catalog)
      .execute([{ kind: 'citation', context: state.catalog.references[0]! }], { relationships });
    expect(result.errors).toEqual([]);
    const path = `Regex/${state.category}/${state.name}.md`;
    expect(result.notes.find(note => note.kind === kind)).toMatchObject({ path, title: `${state.category}: ${state.name}` });
    const citation = result.notes.find(note => note.kind === 'citation')!;
    expect(parseNote(await state.vault.read(citation.path)).document.get(kind === 'descriptor' ? 'descriptor-notes' : 'reference-collection-notes')).toBeDefined();
    expect(await state.vault.read(citation.path)).toContain(`[[${path.slice(0, -3)}]]`);
  });

  it.each(fields)('rejects invalid active %s regex settings before writes and retains inactive drafts', async field => {
    const state = setup(kind), expression = state.options[`${field}Expression`];
    for (const [pattern, flags] of [['[', ''], ['x', 'ii'], ['x', 'q'], ['', '']]) {
      Object.assign(expression, { pattern, flags });
      await expect(state.notes.plan(state.node)).rejects.toThrow(`note ${field === 'baseDirectory' ? 'base directory' : field}`);
    }
    expect(state.vault.writes).toBe(0);
    expression.mode = 'template';
    const loaded = loadSettings(state.settings);
    expect(loaded[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'][`${field}Expression`]).toEqual(expression);
    await expect(state.notes.plan(state.node)).resolves.toBeDefined();
  });

  it('keeps empty base directories, but rejects empty filenames and titles', async () => {
    const state = setup(kind);
    state.options.baseDirectoryExpression.replacement = '';
    expect(await state.notes.plan(state.node)).toMatchObject({ baseDirectory: '', path: `${state.name}.md` });
    state.options.filenameExpression.replacement = '';
    await expect(state.notes.plan(state.node)).rejects.toThrow('empty filename');
    state.options.filenameExpression.replacement = '$<name>';
    state.options.titleExpression.replacement = '';
    await expect(state.notes.plan(state.node)).rejects.toThrow('Note titles must contain text');
  });

  it.each(fields)('applies %s non-match policies before writing', async field => {
    const state = setup(kind), expression = state.options[`${field}Expression`];
    if (kind === 'descriptor') state.node.name = 'Plain name';
    for (const other of fields) if (other !== field) state.options[`${other}Expression`].mode = 'template';
    expression.pattern = '^never matches$';
    expression.nonMatch = 'error';
    const failed = await new NoteOperations(state.vault, state.settings, state.catalog).execute([{ kind, id: state.node.id }]);
    expect(failed.errors.join('\n')).toContain('regular expression did not match');
    expect(state.vault.writes).toBe(0);
    expression.nonMatch = 'skip';
    const skipped = await new NoteOperations(state.vault, state.settings, state.catalog).execute([{ kind, id: state.node.id }]);
    expect(skipped).toMatchObject({ skipped: 1, notes: [], errors: [] });
    expect(state.vault.writes).toBe(0);
    expression.nonMatch = 'unchanged';
    const plan = await state.notes.plan(state.node);
    const input = kind === 'descriptor' ? state.node.name : 'Ecology/Island biogeography';
    expect(field === 'title' ? plan!.title : field === 'baseDirectory' ? plan!.baseDirectory : plan!.path).toContain(input);
  });

  it('skips unrelated destinations and their links without blocking the owning citation', async () => {
    const state = setup(kind);
    state.options.filenameExpression = { ...regex('^never matches$', '$&'), nonMatch: 'skip' };
    state.settings.noteRelationships = state.settings.noteRelationships.map(row => ({ ...row,
      forwardLink: row.origin === 'citation' && row.destination === kind,
      createDestination: row.origin === 'citation' && row.destination === kind,
      backlink: row.origin === 'citation' && row.destination === kind }));
    const result = await new NoteOperations(state.vault, state.settings, state.catalog)
      .execute([{ kind: 'citation', context: state.catalog.references[0]! }]);
    expect(result.errors).toEqual([]);
    expect(result.notes.map(note => note.kind)).toEqual(['citation']);
    expect(parseNote(await state.vault.read(result.notes[0]!.path)).document.toJS()).not.toHaveProperty(`reference-${kind}-notes`);
  });

  it.each(['baseDirectory', 'filename'] as const)('rejects traversal from %s replacements before any operation writes', async field => {
    const state = setup(kind);
    state.options[`${field}Expression`].replacement = '../outside';
    const result = await new NoteOperations(state.vault, state.settings, state.catalog).execute([{ kind, id: state.node.id }]);
    expect(result.errors.join('\n')).toContain('cannot traverse');
    expect(state.vault.writes).toBe(0);
  });

  it('applies existing filename sanitization and vault-rooted path rules to replacements', async () => {
    const state = setup(kind);
    state.options.filenameExpression.replacement = '/Root/$<name>:book';
    expect(await state.notes.plan(state.node)).toMatchObject({ baseDirectory: `Regex/${state.category}`, path: `Root/${state.name}-book.md` });
    state.options.filenameAutoSanitize = false;
    await expect(state.notes.plan(state.node)).rejects.toThrow('Invalid filename or folder');
  });
});

describe('shared note replacement evaluation', () => {
  it.each([
    '~Foo bar > Foo bar foo :predicate',
    '~Foo bar > Foo bar foo:mention',
    '~Foo bar >   Foo bar foo   :predicate',
    '~Foo bar > Foo bar foo',
    '~Foo bar > Foo bar foo   ',
  ])('consumes an optional predicate when extracting a Zotero descriptor tag name from %s', async input => {
    expect(await evaluateNoteReplacement(input, regex('^.*>\\s*([^:]+?)\\s*(?::.*)?$', '$1'))).toBe('Foo bar foo');
    const named = '^\\s*~\\s*(?<category>[^>]+?)\\s*>\\s*(?<name>[^:]+?)\\s*(?::.*)?$';
    expect(await evaluateNoteReplacement(input, regex(named, '$<category>/$<name>'))).toBe('Foo bar/Foo bar foo');
  });

  it('preserves a predicate outside the matched portion of a Zotero descriptor tag name', async () => {
    const input = '~Foo bar > Foo bar foo :predicate';
    expect(await evaluateNoteReplacement(input, regex('^.*> ([^:]+)', '$1'))).toBe('Foo bar foo :predicate');
    expect(await evaluateNoteReplacement(input, regex('^.*> ([^:])\\s*', '$1'))).toBe('Foo bar foo :predicate');
  });

  it('preserves native replacement semantics and resets global and sticky state', async () => {
    for (const flags of ['', 'g', 'y', 'gy']) {
      const expression = regex('(?<letter>a)', '$<letter>-$1-$$-$&', flags);
      const expected = flags.includes('g') ? 'a-a-$-a a-a-$-a' : 'a-a-$-a a';
      // Sticky patterns stop at the intervening space, even with the global flag.
      const result = flags.includes('y') ? 'a-a-$-a a' : expected;
      expect(await evaluateNoteReplacement('a a', expression)).toBe(result);
      expect(await evaluateNoteReplacement('a a', expression)).toBe(result);
      expect(await evaluateNoteReplacement('b', expression)).toBe('b');
    }
    expect(await evaluateNoteReplacement('ISLANDS', regex('islands', 'Topics', 'i'))).toBe('Topics');
  });

  it('distinguishes a match with unchanged output from a non-match', async () => {
    const expression = regex('a', '$&', 'g');
    await expect(evaluateReplacement('a a', expression)).resolves.toEqual({ matched: true, value: 'a a' });
    await expect(evaluateReplacement('bbb', expression)).resolves.toEqual({ matched: false, value: 'bbb' });
    await expect(evaluateNoteReplacements(['a', 'b', 'a'], expression)).resolves.toEqual([
      { matched: true, value: 'a' }, { matched: false, value: 'b' }, { matched: true, value: 'a' },
    ]);
  });

  it('preserves cancellation and independent defaults', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(evaluateNoteReplacement('islands', regex('.*', '$&'), controller.signal)).rejects.toThrow('cancelled');
    const defaults = defaultSettings();
    expect(defaults.descriptorNotes.baseDirectoryExpression).not.toBe(defaults.descriptorNotes.filenameExpression);
    expect(defaults.descriptorNotes.titleExpression).not.toBe(defaults.collectionNotes.titleExpression);
    const loaded = loadSettings({});
    for (const field of fields) expect(loaded.descriptorNotes[`${field}Expression`]).toMatchObject({ mode: 'template', nonMatch: 'error' });
    expect(() => loadMetadataNoteSettings({ titleExpression: { mode: 'regex', pattern: 'x', flags: '', replacement: 4 } }, 'descriptor')).toThrow('replacement');
  });
});
