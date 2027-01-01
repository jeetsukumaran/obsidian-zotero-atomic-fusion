import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Setting, SettingDefinitionGroup, SettingDefinitionPage } from 'obsidian';
import { defaultSettings, loadSettings } from '../src/defaults';
import { defaultNoteRelationships, relationshipID, type NoteRelationship } from '../src/note-relationships';
import type { NoteKind, Settings } from '../src/types';
import type { SettingsContext } from '../src/ui/settings/context';
import { noteRelationshipDefaultsGroup, noteRelationshipsPage } from '../src/ui/settings/note-relationships';
import type { RelationshipSelection } from '../src/ui/note-relationship-controls';

type LinkText = Pick<NoteRelationship, 'forwardProperty' | 'forwardTitle' | 'backlinkProperty' | 'backlinkTitle'>;
type MatrixChange = (relation: NoteRelationship, key: 'forwardLink' | 'createDestination' | 'backlink', value: boolean) => void;
interface EditorOptions {
  defaults: () => LinkText;
  render: (container: HTMLElement, draft: LinkText) => (() => void);
  save: (draft: LinkText) => Promise<void>;
}

const mocks = vi.hoisted(() => ({
  matrix: vi.fn<(container: HTMLElement, relationships: readonly NoteRelationship[], changed: MatrixChange) => { refresh(): void }>(),
  selection: vi.fn<(container: HTMLElement, select: (selection: RelationshipSelection) => void) => void>(),
  refresh: vi.fn(),
  preview: vi.fn(async () => ({ forward: 'forward result', backward: 'backlink result' })),
  editors: [] as { value: LinkText; options: EditorOptions }[],
  bindings: [] as (() => Promise<string>)[],
}));

vi.mock('obsidian', () => ({ SettingGroup: class { addSetting() {} }, Notice: class {} }));
vi.mock('../src/ui/note-relationship-controls', () => ({
  noteRelationshipMatrix: mocks.matrix,
  noteRelationshipSelection: mocks.selection,
  setRelationshipChoices: (row: NoteRelationship, selection: RelationshipSelection) => {
    if (selection === 'clear') { row.forwardLink = false; row.createDestination = false; row.backlink = false; }
    else if (selection === 'generate') row.createDestination = true;
    else { row.forwardLink = true; row.backlink = true; }
  },
  NOTE_KIND_LABELS: { citation: 'Citation notes', annotation: 'Annotation notes', comment: 'Comment notes',
    descriptor: 'Descriptor notes', collection: 'Collection notes' },
}));
vi.mock('../src/ui/note-relationship-preview', () => ({ noteRelationshipPreview: mocks.preview }));
vi.mock('../src/ui/settings/editor', () => ({
  SettingsEditor: class {
    constructor(_app: unknown, _title: string, value: LinkText, options: EditorOptions) { mocks.editors.push({ value, options }); }
    open() {}
  },
  textField: () => ({ settingEl: {} }),
}));
vi.mock('../src/ui/settings/preview-fields', () => ({
  previewInput: () => ({ name: '', render: () => {} }),
  bindPreview: (_ctx: unknown, _container: unknown, render: () => Promise<string>) => {
    mocks.bindings.push(render); return { refresh: vi.fn(), dispose: vi.fn() };
  },
}));

beforeEach(() => { vi.clearAllMocks(); mocks.matrix.mockReturnValue({ refresh: mocks.refresh }); mocks.editors.length = 0; mocks.bindings.length = 0; });

function setup() {
  const settings = defaultSettings();
  const patch = vi.fn(async (values: Partial<Settings>) => { Object.assign(settings, values); });
  const ctx = { owner: { app: {}, settings }, previews: { selection: () => ({ id: 'selected' }), catalog: {} }, patch, update: vi.fn() } as unknown as SettingsContext;
  return { settings, patch, ctx };
}

function renderRow(group: SettingDefinitionGroup | SettingDefinitionPage, name?: string): void {
  const items = group.items ?? [];
  const row = name ? items.find(item => 'name' in item && item.name === name) : items[0];
  if (!row || !('render' in row) || !row.render) throw new Error('Missing relationship settings row.');
  const button = { setButtonText: () => button, onClick: (callback: () => void) => { callback(); return button; } };
  row.render({ settingEl: { addClass: vi.fn() }, controlEl: { createDiv: () => ({ createDiv: () => ({}) }) },
    addButton: (callback: (input: typeof button) => void) => callback(button) } as unknown as Setting, {} as import('obsidian').SettingGroup);
}

describe('relationship creation defaults in note settings', () => {
  it.each<NoteKind>(['citation', 'annotation', 'comment', 'descriptor', 'collection'])('shows only the %s creation relationships', kind => {
    const { settings, ctx } = setup();
    const group = noteRelationshipDefaultsGroup(ctx, kind);
    expect(group.heading).toBe('Links and related notes');
    renderRow(group);
    expect(mocks.matrix).toHaveBeenCalledOnce();
    const rows = mocks.matrix.mock.calls[0]![1];
    expect(rows).toEqual(settings.noteRelationships.filter(row => row.origin === kind));
    expect(rows.length).toBeGreaterThan(0);
  });

  it('merges rapid toggles into current settings without losing other relationships or property edits', () => {
    const { settings, ctx, patch } = setup();
    renderRow(noteRelationshipDefaultsGroup(ctx, 'annotation'));
    const [, rows, changed] = mocks.matrix.mock.calls[0]!;
    const captured = rows[0]!, id = relationshipID(captured);
    settings.noteRelationships = settings.noteRelationships.map(row => relationshipID(row) === id
      ? { ...row, forwardProperty: 'new-property', forwardTitle: 'New title', createDestination: false } : { ...row, backlink: false });
    const unrelated = settings.noteRelationships.filter(row => relationshipID(row) !== id);
    changed(captured, 'forwardLink', true);
    changed(captured, 'backlink', true);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(settings.noteRelationships.find(row => relationshipID(row) === id)).toMatchObject({
      forwardLink: true, backlink: true, createDestination: false, forwardProperty: 'new-property', forwardTitle: 'New title',
    });
    expect(settings.noteRelationships.filter(row => relationshipID(row) !== id)).toEqual(unrelated);
    expect(loadSettings(JSON.parse(JSON.stringify(settings)) as Settings).noteRelationships).toEqual(settings.noteRelationships);
    expect(ctx.update).not.toHaveBeenCalled();
  });

  it.each<NoteKind>(['citation', 'annotation', 'comment', 'descriptor', 'collection'])('selects generation and links independently for %s and keeps current link text', kind => {
    const { settings, ctx, patch } = setup();
    renderRow(noteRelationshipDefaultsGroup(ctx, kind));
    const [, select] = mocks.selection.mock.calls[0]!;
    const [, rows] = mocks.matrix.mock.calls[0]!;
    const unrelated = structuredClone(settings.noteRelationships.filter(row => row.origin !== kind));
    settings.noteRelationships = settings.noteRelationships.map(row => row.origin === kind ? { ...row, forwardProperty: 'edited-property' } : row);
    select('clear');
    select('generate');
    expect(rows.every(row => !row.forwardLink && row.createDestination && !row.backlink)).toBe(true);
    expect(settings.noteRelationships.filter(row => row.origin === kind).every(row => !row.forwardLink && row.createDestination && !row.backlink)).toBe(true);
    select('link');
    expect(patch).toHaveBeenCalledTimes(3);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
    for (const row of settings.noteRelationships.filter(row => row.origin === kind)) expect(row).toMatchObject({ forwardLink: true, createDestination: true, backlink: true, forwardProperty: 'edited-property' });
    expect(rows.every(row => row.forwardLink && row.createDestination && row.backlink)).toBe(true);
    expect(settings.noteRelationships.filter(row => row.origin !== kind)).toEqual(unrelated);
    select('clear');
    expect(patch).toHaveBeenCalledTimes(4);
    expect(rows.every(row => !row.forwardLink && !row.createDestination && !row.backlink)).toBe(true);
    expect(settings.noteRelationships.filter(row => row.origin === kind).every(row => !row.forwardLink && !row.createDestination && !row.backlink && row.forwardProperty === 'edited-property')).toBe(true);
  });
});

describe('relationship property-name editor', () => {
  it('uses the specified forward and backlink names for all 18 directed relationships', () => {
    const expected = [
      ['annotation', 'citation', 'reference-citation', 'reference-annotations'],
      ['annotation', 'descriptor', 'semantic-descriptors', 'reference-annotations'],
      ['annotation', 'collection', 'reference-collections', 'reference-annotations'],
      ['comment', 'citation', 'reference-citation', 'reference-comments'],
      ['comment', 'descriptor', 'semantic-descriptors', 'reference-comments'],
      ['comment', 'collection', 'reference-collections', 'reference-comments'],
      ['citation', 'annotation', 'reference-annotations', 'reference-citation'],
      ['citation', 'comment', 'reference-comments', 'reference-citation'],
      ['citation', 'descriptor', 'semantic-descriptors', 'reference-citations'],
      ['citation', 'collection', 'reference-collections', 'reference-citations'],
      ['descriptor', 'citation', 'reference-citations', 'semantic-descriptors'],
      ['descriptor', 'annotation', 'reference-annotations', 'semantic-descriptors'],
      ['descriptor', 'comment', 'reference-comments', 'semantic-descriptors'],
      ['descriptor', 'collection', 'reference-collections', 'semantic-descriptors'],
      ['collection', 'citation', 'reference-citations', 'reference-collections'],
      ['collection', 'annotation', 'reference-annotations', 'reference-collections'],
      ['collection', 'comment', 'reference-comments', 'reference-collections'],
      ['collection', 'descriptor', 'semantic-descriptors', 'reference-collections'],
    ];
    expect(defaultNoteRelationships().map(row => [row.origin, row.destination, row.forwardProperty, row.backlinkProperty])).toEqual(expected);
  });

  it('restores all property names and display text without changing any creation choices', async () => {
    const { settings, ctx, patch } = setup();
    settings.noteRelationships = settings.noteRelationships.map((row, index) => ({ ...row, forwardProperty: `custom-forward-${index}`,
      backlinkProperty: `custom-backlink-${index}`, forwardTitle: `forward-${index}`, backlinkTitle: `backlink-${index}`,
      forwardLink: index % 2 === 0, createDestination: index % 3 === 0, backlink: index % 4 === 0 }));
    const choices = settings.noteRelationships.map(row => [row.forwardLink, row.createDestination, row.backlink]);
    renderRow(noteRelationshipsPage(ctx), 'Restore defaults');
    await vi.waitFor(() => expect(ctx.update).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledOnce();
    expect(settings.noteRelationships.map(row => [row.forwardLink, row.createDestination, row.backlink])).toEqual(choices);
    expect(settings.noteRelationships.map(({ forwardProperty, backlinkProperty, forwardTitle, backlinkTitle }) =>
      ({ forwardProperty, backlinkProperty, forwardTitle, backlinkTitle }))).toEqual(defaultNoteRelationships().map(({ forwardProperty, backlinkProperty, forwardTitle, backlinkTitle }) =>
      ({ forwardProperty, backlinkProperty, forwardTitle, backlinkTitle })));
  });

  it.each(['save', 'restore'] as const)('%s changes only text properties and preserves current creation defaults', async action => {
    const { settings, ctx } = setup();
    const original = settings.noteRelationships[0]!;
    original.forwardProperty = 'custom-forward'; original.backlinkTitle = 'Custom backlink title';
    renderRow(noteRelationshipsPage(ctx), 'Annotation notes → Citation notes');
    const editor = mocks.editors[0]!;
    expect(Object.keys(editor.value).sort()).toEqual(['backlinkProperty', 'backlinkTitle', 'forwardProperty', 'forwardTitle']);
    settings.noteRelationships = settings.noteRelationships.map(row => relationshipID(row) === relationshipID(original)
      ? { ...row, forwardLink: false, createDestination: true, backlink: false } : row);
    const draft = action === 'restore' ? editor.options.defaults() : { ...editor.value, forwardTitle: 'Edited display text' };
    await editor.options.save(draft);
    const saved = settings.noteRelationships.find(row => relationshipID(row) === relationshipID(original))!;
    expect(saved).toMatchObject({ ...draft, forwardLink: false, createDestination: true, backlink: false });
    if (action === 'restore') expect(saved.forwardProperty).toBe('reference-citation');
    expect(ctx.update).toHaveBeenCalledOnce();
  });

  it('previews property results with all creation defaults disabled without changing those defaults', async () => {
    const { settings, ctx } = setup();
    const relation = settings.noteRelationships[0]!;
    relation.forwardLink = false; relation.createDestination = false; relation.backlink = false;
    renderRow(noteRelationshipsPage(ctx), 'Annotation notes → Citation notes');
    const editor = mocks.editors[0]!, close = editor.options.render({} as HTMLElement, editor.value);
    expect(await mocks.bindings[0]!()).toBe('forward result');
    expect(mocks.preview).toHaveBeenCalledWith(ctx.owner, settings,
      expect.objectContaining({ forwardLink: true, createDestination: true, backlink: true }), ctx.previews, expect.any(AbortSignal));
    expect(settings.noteRelationships[0]).toMatchObject({ forwardLink: false, createDestination: false, backlink: false });
    close();
  });
});
