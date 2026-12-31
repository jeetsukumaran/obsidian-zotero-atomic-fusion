import { describe, expect, it, vi } from 'vitest';
import type AtomicFusionPlugin from '../src/main';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { MetadataNotes } from '../src/metadata-notes';
import { Templates } from '../src/templates';
import { noteOperationPreview } from '../src/ui/note-operation-preview';
import { noteRelationshipPreview } from '../src/ui/note-relationship-preview';
import { NotePreviewSession } from '../src/ui/settings/note-preview';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { enableRelationships, MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

vi.mock('obsidian', () => ({ Modal: class {}, ButtonComponent: class {}, Setting: class {} }));

let vault: MemoryVault;
vi.mock('../src/obsidian-store', () => ({ ObsidianStore: class { constructor() { return vault; } } }));

function setup(loaded = true) {
  const settings = defaultSettings(), data = itemFixture(settings);
  vault = new MemoryVault();
  let snapshot: WorkbenchSnapshot = { catalog: data.catalog, source: data.source, settings, references: [] };
  const load = vi.fn(async () => snapshot);
  const session = new WorkbenchSession(load, async () => []);
  if (loaded) session.snapshot = snapshot;
  const owner = { settings, session, app: { plugins: { plugins: {} } } } as unknown as AtomicFusionPlugin;
  const previews = new NotePreviewSession(owner);
  return { settings, data, load, session, owner, previews, setSnapshot: (value: WorkbenchSnapshot) => { snapshot = value; } };
}

describe('live library note preview session', () => {
  it('renders custom Zotero descriptor tag text through the metadata planner without loading a library or changing settings', async () => {
    const state = setup(false), before = structuredClone(state.settings);
    state.load.mockRejectedValue(new Error('Offline'));
    const text = '~Concept > custom islands : supports';
    state.previews.setCustomText('descriptor', text);
    const node = state.previews.metadataNode('descriptor')!;
    expect(node.name).toBe(text);
    expect(node.ownerIDs).toEqual([]);
    expect(node.scope).toEqual({ zoteroDescriptorTag: { name: text }, members: { references: [], annotations: [], comments: [], attachments: [] }, zt: {} });
    const scope = await state.previews.scope('descriptor');
    expect(scope).toMatchObject({ zoteroDescriptorTag: { name: text }, descriptorNote: { title: text } });
    const templates = new Templates(vault, state.settings);
    expect(await templates.renderText('{{ zoteroDescriptorTag.name }}|{{ members.references.size }}|{{ zt.libraryID }}', scope)).toBe(`${text}|0|`);
    expect(state.load).not.toHaveBeenCalled(); expect(state.settings).toEqual(before);
    expect(vault.writes).toBe(0); state.previews.dispose();
  });

  it('uses the full custom collection path and its last component as the collection name', async () => {
    const state = setup(false);
    state.settings.collectionNotes.titleTemplate = '{{ collection.name }}';
    state.settings.collectionNotes.filenameTemplate = '{{ collection.fullPathName }}';
    state.previews.setCustomText('collection', 'Research/Projects/Islands');
    expect(await state.previews.scope('collection')).toMatchObject({ collection: { name: 'Islands', fullPathName: 'Research/Projects/Islands' },
      collectionNote: { title: 'Islands', vaultNotePath: 'References/Collections/Research/Projects/Islands.md' } });
    expect(state.load).not.toHaveBeenCalled(); expect(vault.writes).toBe(0); state.previews.dispose();
  });

  it('keeps custom inputs independent, invalidates edited text, and restores real records with their members', async () => {
    const state = setup(), { previews } = state;
    const libraryZoteroDescriptorTag = previews.options('descriptor').find(option => option.label === 'theory')!;
    const reference = previews.selection('citation');
    previews.setCustomText('descriptor', 'First');
    const first = previews.scope('descriptor');
    // Let the first request capture its input before changing it.
    await Promise.resolve();
    previews.setCustomText('descriptor', 'Second');
    const second = previews.scope('descriptor');
    await expect(first).resolves.toMatchObject({ zoteroDescriptorTag: { name: 'First' } });
    await expect(second).resolves.toMatchObject({ zoteroDescriptorTag: { name: 'Second' } });
    previews.setCustomText('collection', 'Research/Projects');
    await previews.refresh();
    expect(previews.customText('descriptor')).toBe('Second'); expect(previews.isCustom('descriptor')).toBe(true);
    expect(previews.isCustom('collection')).toBe(true); expect(previews.selection('citation')).toEqual(reference);
    previews.select('descriptor', libraryZoteroDescriptorTag.id);
    expect(previews.isCustom('descriptor')).toBe(false);
    expect(previews.metadataNode('descriptor')!.memberIDs.annotations).toHaveLength(1);
    expect(await previews.scope('descriptor')).toMatchObject({ zoteroDescriptorTag: { name: 'theory' } });
    expect(previews.customText('descriptor')).toBe('Second');
    expect(vault.writes).toBe(0); previews.dispose();
  });

  it('reports blank custom text and requires real records for related-note checks without loading', async () => {
    const state = setup(false), { previews } = state;
    state.load.mockRejectedValue(new Error('Offline'));
    previews.setCustomText('descriptor', ' ');
    await expect(previews.scope('descriptor')).rejects.toThrow('Enter a custom descriptor tag name');
    previews.setCustomText('descriptor', 'example');
    await expect(noteOperationPreview(state.owner, state.settings, 'descriptor', previews)).rejects.toThrow('Choose a library record');
    const relation = state.settings.noteRelationships.find(row => row.origin === 'descriptor')!;
    await expect(noteRelationshipPreview(state.owner, state.settings, relation, previews)).rejects.toThrow('Choose a library record');
    expect(state.load).not.toHaveBeenCalled();
    await expect(previews.scope('citation')).rejects.toThrow('Offline');
    expect(await previews.scope('descriptor')).toMatchObject({ zoteroDescriptorTag: { name: 'example' } });
    expect(state.load).toHaveBeenCalledOnce(); expect(vault.writes).toBe(0); previews.dispose();
  });

  it('checks related destinations through the generation planner and rereads corrected settings without writes', async () => {
    const state = setup();
    enableRelationships(state.settings, [['citation', 'annotation']]);
    state.settings.filenameTemplate = '{{ sourceKey }}/{{ annotation.key }}/';
    await expect(noteOperationPreview(state.owner, state.settings, 'citation', state.previews)).rejects.toThrow('Annotation note ANNOT001');
    await expect(noteOperationPreview(state.owner, state.settings, 'citation', state.previews)).rejects.toThrow('Rendered path: "lovelace2024/ANNOT001/"');
    expect(vault.writes).toBe(0);
    state.settings.filenameTemplate = defaultSettings().filenameTemplate;
    const plan = await noteOperationPreview(state.owner, state.settings, 'citation', state.previews);
    expect(plan.errors).toEqual([]);
    expect(plan.preview.annotation).toBeGreaterThan(0);
    expect(plan.preview.destinations).toBeGreaterThan(0);
    expect(vault.writes).toBe(0);
    state.previews.dispose();
  });

  it('reuses the loaded catalog and preserves actual metadata members across field previews', async () => {
    const state = setup(), { previews } = state;
    await previews.ensure(); await previews.ensure();
    expect(state.load).not.toHaveBeenCalled();
    expect(previews.catalog).toBe(state.data.catalog);
    const theory = previews.options('descriptor').find(option => option.label === 'theory')!;
    previews.select('descriptor', theory.id);
    const node = previews.metadataNode('descriptor')!;
    expect(node.memberIDs.annotations).toHaveLength(1);
    expect(node.ownerIDs).toHaveLength(1);
    expect((node.scope.members as Record<string, unknown[]>).annotations).toHaveLength(1);
    expect(await previews.scope('descriptor')).toMatchObject({ zoteroDescriptorTag: { name: 'theory' }, descriptorNote: { title: 'theory' }, members: node.scope.members });
    expect(previews.metadataNode('descriptor')).toBe(node);
    expect(previews.templateExample().annotation).toBe(state.data.catalog.annotations[0]);
    expect(previews.templateExample().asset).toMatchObject({ key: 'ATTACH01', kind: 'attachment', extension: 'pdf' });
    expect(vault.writes).toBe(0);
    previews.dispose();
  });

  it('omits personal-library suffixes from metadata previews while distinguishing group libraries', async () => {
    const state = setup();
    expect(state.previews.options('descriptor').map(option => option.label)).toContain('islands');
    expect(state.previews.options('collection').map(option => option.label)).toContain('Ecology/Island biogeography');
    expect(state.previews.options('descriptor').some(option => option.label.includes('My library'))).toBe(false);
    const groupLibrary = { type: 'group' as const, id: 42, name: 'Shared research' };
    const records = structuredClone(state.data.records); records.forEach(record => { record.library = groupLibrary; });
    const collections = structuredClone(state.data.collections); collections.forEach(collection => { collection.library = groupLibrary; });
    state.setSnapshot({ ...state.session.snapshot!, catalog: buildCatalog([...state.data.records, ...records], [...state.data.collections, ...collections], state.settings) });
    await state.previews.refresh();
    for (const [kind, name] of [['descriptor', 'islands'], ['collection', 'Ecology/Island biogeography']] as const) {
      const options = state.previews.options(kind);
      const personal = options.find(option => option.label === name)!, group = options.find(option => option.label === `${name} · Shared research`)!;
      expect(personal.id).not.toBe(group.id);
      state.previews.select(kind, personal.id); expect(state.previews.metadataNode(kind)!.library.type).toBe('user');
      state.previews.select(kind, group.id); expect(state.previews.metadataNode(kind)!.library.type).toBe('group');
    }
    state.previews.dispose();
  });

  it('loads once for concurrent callers, notifies selections, and retains IDs across refreshes', async () => {
    const state = setup(false), { previews } = state;
    const listener = vi.fn(), unsubscribe = previews.subscribe(listener);
    await Promise.all([previews.ensure(), previews.ensure()]);
    expect(state.load).toHaveBeenCalledTimes(1); expect(previews.status).toBe('ready');
    const selected = previews.options('annotation')[1]!;
    previews.select('annotation', selected.id);
    expect(previews.selection('annotation')).toEqual(selected);
    const next = { ...state.session.snapshot!, catalog: buildCatalog(state.data.records, state.data.collections, state.settings) };
    state.setSnapshot(next); await previews.refresh();
    expect(previews.selection('annotation')?.id).toBe(selected.id);
    expect(previews.catalog).toBe(next.catalog);
    expect(listener).toHaveBeenCalled();
    unsubscribe(); const count = listener.mock.calls.length;
    previews.select('annotation', selected.id); expect(listener).toHaveBeenCalledTimes(count);
    previews.dispose();
  });

  it('allows subscribers to request fields while loading without starting a recursive refresh', async () => {
    const state = setup(false), { previews } = state;
    const pending: Promise<void>[] = [];
    previews.subscribe(() => { if (previews.status === 'loading') pending.push(previews.ensure()); });
    await previews.ensure(); await Promise.all(pending);
    expect(state.load).toHaveBeenCalledTimes(1);
    expect(previews.status).toBe('ready'); previews.dispose();
  });

  it('reports load errors and empty real libraries without substituting synthetic examples', async () => {
    const state = setup(false), { previews } = state;
    state.load.mockRejectedValueOnce(new Error('Zotero is unavailable'));
    await expect(previews.ensure()).rejects.toThrow('Zotero is unavailable');
    expect(previews.status).toBe('error'); expect(previews.error).toBe('Zotero is unavailable');
    await expect(previews.ensure()).rejects.toThrow('Zotero is unavailable');
    expect(state.load).toHaveBeenCalledTimes(1);
    expect(previews.options('citation')).toEqual([]);
    expect(previews.templateExample().reference).toBeUndefined();
    state.setSnapshot({ settings: state.settings, source: state.data.source, references: [],
      catalog: { items: [], references: [], annotations: [], collections: [], warnings: [] } });
    await previews.refresh();
    expect(previews.status).toBe('ready'); expect(previews.error).toBe('');
    await expect(previews.scope('citation')).rejects.toThrow('No References are available');
    expect(vault.writes).toBe(0); previews.dispose();
  });

  it('publishes settings changes without reloading the catalog or replacing selections', async () => {
    const state = setup(), listener = vi.fn();
    const node = state.previews.metadataNode('descriptor');
    state.previews.subscribe(listener);
    state.settings.descriptorNotes.baseDirectory = 'Changed'; state.previews.invalidate();
    expect(listener).toHaveBeenCalledOnce(); expect(state.load).not.toHaveBeenCalled();
    expect(state.previews.metadataNode('descriptor')).toBe(node);
    expect(await state.previews.scope('descriptor')).toMatchObject({ descriptorNote: { vaultNotePath: 'Changed/islands.md' } });
    state.previews.dispose();
  });

  it('shares concurrent destination preparation but rereads edited vault templates on later renders', async () => {
    const state = setup(), destination = vi.spyOn(Templates.prototype, 'citationNoteDestination');
    state.settings.citationNoteTitleSource = 'file'; state.settings.citationNoteTitleTemplatePath = 'Title.md';
    vault.files.set('Title.md', 'Initial title');
    try {
      const results = await Promise.all(Array.from({ length: 8 }, () => state.previews.scope('citation')));
      expect(destination).toHaveBeenCalledOnce();
      for (const result of results) expect(result).toMatchObject({ citationNote: { title: 'Initial title' } });
      vault.files.set('Title.md', 'Edited title');
      expect(await state.previews.scope('citation')).toMatchObject({ citationNote: { title: 'Edited title' } });
      expect(destination).toHaveBeenCalledTimes(2);
      expect(state.load).not.toHaveBeenCalled(); expect(vault.writes).toBe(0);
    } finally { destination.mockRestore(); state.previews.dispose(); }
  });

  it('does not reuse in-flight destination planning after selection or settings change', async () => {
    const state = setup(), pending: Array<() => void> = [], plan = MetadataNotes.prototype.plan;
    const planning = vi.spyOn(MetadataNotes.prototype, 'plan').mockImplementation(function (this: MetadataNotes, ...args) {
      return new Promise<void>(resolve => pending.push(resolve)).then(() => plan.apply(this, args));
    });
    try {
      state.settings.descriptorNotes.baseDirectory = 'Topics';
      state.settings.descriptorNotes.filenameTemplate = '{{ descriptorNote.title }}';
      const first = state.previews.scope('descriptor');
      await vi.waitFor(() => expect(planning).toHaveBeenCalledTimes(1));
      state.previews.select('descriptor', state.previews.options('descriptor').find(option => option.label === 'theory')!.id);
      const second = state.previews.scope('descriptor');
      await vi.waitFor(() => expect(planning).toHaveBeenCalledTimes(2));
      state.settings.descriptorNotes.titleTemplate = 'Changed {{ zoteroDescriptorTag.name }}';
      const third = state.previews.scope('descriptor');
      await vi.waitFor(() => expect(planning).toHaveBeenCalledTimes(3));
      pending.forEach(resolve => resolve());
      await expect(first).resolves.toMatchObject({ descriptorNote: { title: 'islands', vaultNotePath: 'Topics/islands.md' } });
      await expect(second).resolves.toMatchObject({ descriptorNote: { title: 'theory', vaultNotePath: 'Topics/theory.md' } });
      await expect(third).resolves.toMatchObject({ descriptorNote: { title: 'Changed theory', vaultNotePath: 'Topics/Changed theory.md' } });
      expect(vault.writes).toBe(0);
    } finally { planning.mockRestore(); state.previews.dispose(); }
  });

  it('retries preview loading when the connection is invalidated after an error', async () => {
    const state = setup(false);
    state.load.mockRejectedValueOnce(new Error('Old connection failed'));
    await expect(state.previews.ensure()).rejects.toThrow('Old connection failed');
    state.session.invalidate();
    expect(state.previews.status).toBe('idle'); expect(state.previews.error).toBe('');
    await state.previews.ensure();
    expect(state.load).toHaveBeenCalledTimes(2);
    expect(state.previews.status).toBe('ready'); expect(state.previews.catalog).toBe(state.data.catalog);
    state.previews.dispose();
  });

  it('keeps filtered-out mapping inputs selectable and exposes the selected real record', async () => {
    const state = setup(), { previews } = state;
    state.settings.descriptorNotes.filters.exclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'equals', value: 'islands' }];
    const option = previews.options('descriptor').find(option => option.label === 'islands')!;
    previews.select('descriptor', option.id);
    await expect(previews.scope('descriptor')).rejects.toThrow('excluded by the filters');
    expect(previews.options('descriptor')).toContainEqual(option);
    state.settings.descriptorNotes.filters.exclusions.enabled = false;
    expect(await previews.scope('descriptor')).toMatchObject({ zoteroDescriptorTag: { name: 'islands' } });
    expect(vault.writes).toBe(0); previews.dispose();
  });
});
