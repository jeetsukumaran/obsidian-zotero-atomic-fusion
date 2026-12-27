import { describe, expect, it } from 'vitest';
import { ApplyLinkProfiles } from '../src/apply-link-profiles';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { defaultLinkProfile, defaultNoteLinkBinding, serializeLinkProfile } from '../src/link-profiles';
import { parseNote } from '../src/note';
import { Templates } from '../src/templates';
import { exportDocument } from '../src/workbench/documents';
import { fixture, MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

const properties = (text: string) => parseNote(text).document.toJS() as Record<string, unknown>;
function setup() {
  const settings = defaultSettings(), vault = new MemoryVault(), { catalog } = fixture(settings);
  const profile = defaultLinkProfile(); profile.baseDirectory = 'Topics';
  profile.linkedNote.backlinkDisplayTitle = 'Original {{ reference.citationKey }}';
  profile.linkedNote.properties = [{ name: 'title', type: 'text', template: '{{ tag.name }}' }];
  const binding = { ...defaultNoteLinkBinding(), propertyName: 'topics', profileId: profile.id, profilePath: 'Profiles/topic.md' };
  vault.files.set(binding.profilePath, serializeLinkProfile(profile)); settings.annotationNoteLinks = [binding];
  return { settings, vault, catalog, profile, binding };
}

describe('Apply profiles to existing notes', () => {
  it('keeps the recorded override path and originating body while refreshing outgoing and target relationships', async () => {
    const { settings, vault, catalog, profile, binding } = setup();
    const exported = await new AnnotationExporter(vault, settings, async () => []).export([catalog.annotations[0]!], { baseOverride: 'Actual' });
    expect(exported.errors).toEqual([]);
    const path = exported.notes[0]!.path;
    vault.files.set(path, `${await vault.read(path)}\nKeep my manual discussion exactly.\n`);
    await vault.processFrontMatter(path, current => { current.topics = [...current.topics as string[], '[[Manual]]']; current.personal = true; });
    const originalBody = parseNote(await vault.read(path)).body;
    profile.baseDirectory = 'Revised'; profile.linkedNote.backlinkDisplayTitle = 'Updated {{ reference.citationKey }}';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const result = await new ApplyLinkProfiles(vault, settings).apply(catalog);
    expect(result.errors).toEqual([]); expect(result.updated).toBe(1);
    expect(parseNote(await vault.read(path)).body).toBe(originalBody);
    expect(properties(await vault.read(path))).toMatchObject({ personal: true, topics: ['[[Manual]]', '[[Revised/theory]]'] });
    expect(properties(await vault.read('Topics/theory.md'))['reference-annotations']).toEqual([]);
    expect(properties(await vault.read('Revised/theory.md'))['reference-annotations']).toEqual([`[[${path.slice(0, -3)}|Updated lovelace2024]]`]);
    expect(vault.exists((await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings)).path)).toBe(false);
    const writes = vault.writes;
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(vault.writes).toBe(writes);
  });

  it('preserves an identical preexisting manual outgoing value after removing the binding', async () => {
    const { settings, vault, catalog } = setup();
    const path = (await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings)).path;
    vault.files.set(path, '---\ntopics: ["[[Topics/theory]]"]\nmy-field: kept\n---\n\nManual body.\n');
    const body = parseNote(await vault.read(path)).body;
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    settings.annotationNoteLinks = [];
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(properties(await vault.read(path)).topics).toEqual(['[[Topics/theory]]']);
    expect(parseNote(await vault.read(path)).body).toBe(body);
    expect(properties(await vault.read('Topics/theory.md'))['reference-annotations']).toEqual([]);
  });

  it('does not claim an identical manual outgoing link inserted between preflight and commit', async () => {
    const { settings, vault, catalog } = setup();
    const path = (await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings)).path;
    vault.files.set(path, 'Manual discussion.\n');
    const process = vault.processFrontMatter.bind(vault);
    let pendingManualEdit = true;
    vault.processFrontMatter = async (target, update) => {
      if (target === path && pendingManualEdit) {
        pendingManualEdit = false;
        await process(path, current => { current.topics = ['[[Topics/theory]]']; });
      }
      await process(target, update);
    };
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    settings.annotationNoteLinks = [];
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(properties(await vault.read(path)).topics).toEqual(['[[Topics/theory]]']);
  });

  it.each(['constructor', '__proto__'])('handles outgoing property %s as an own field', async name => {
    const { settings, vault, catalog, binding } = setup(); binding.propertyName = name;
    const path = (await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings)).path;
    vault.files.set(path, 'Manual discussion.\n');
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(Object.getOwnPropertyDescriptor(properties(await vault.read(path)), name)?.value).toEqual(['[[Topics/theory]]']);
    settings.annotationNoteLinks = [];
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(Object.hasOwn(properties(await vault.read(path)), name)).toBe(false);
  });

  it('preserves a matching manual scalar and installs a new configured empty list', async () => {
    const { settings, vault, catalog, profile, binding } = setup();
    const path = (await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings)).path;
    vault.files.set(path, '---\ntopics: "[[Topics/theory]]"\n---\nManual discussion.\n');
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(properties(await vault.read(path)).topics).toBe('[[Topics/theory]]');
    binding.propertyName = 'empty-links'; profile.exclusionPatterns = ['.*'];
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(properties(await vault.read(path))).toMatchObject({ topics: '[[Topics/theory]]', 'empty-links': [] });
  });

  it('applies one shared definition to existing Citation and Comment notes without replacing their bodies', async () => {
    const { settings, vault, profile, binding } = setup(), data = itemFixture(settings);
    settings.annotationNoteLinks = [];
    settings.citationNoteLinks = [{ ...binding, source: 'reference-tags' }];
    settings.commentNoteLinks = [{ ...binding, id: 'comment-binding', source: 'reference-tags' }];
    const templates = new Templates(vault, settings);
    const citation = await templates.citationNoteDestination(data.catalog.references[0]!, settings);
    const comment = await templates.commentDestination(data.comments[0]!, settings);
    vault.files.set(citation.path, 'Citation discussion.\n'); vault.files.set(comment.path, 'Comment discussion.\n');
    profile.linkedNote.backlinkDisplayTitle = '{{ origin.kind }}'; vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const result = await new ApplyLinkProfiles(vault, settings).apply(data.catalog);
    expect(result.errors).toEqual([]); expect(result.updated).toBe(2);
    expect(parseNote(await vault.read(citation.path)).body).toBe('\nCitation discussion.\n');
    expect(parseNote(await vault.read(comment.path)).body).toBe('\nComment discussion.\n');
    const target = properties(await vault.read('Topics/islands.md'));
    expect(target['reference-citations']).toEqual([`[[${citation.path.slice(0, -3)}|citation]]`]);
    expect(target['reference-comments']).toEqual([`[[${comment.path.slice(0, -3)}|comment]]`]);
  });

  it('records outgoing changes before a target failure so retry and subsequent target changes remove only generated links', async () => {
    const { settings, vault, catalog, profile, binding } = setup();
    const path = (await new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings)).path;
    vault.files.set(path, 'Original discussion.\n');
    const create = vault.create.bind(vault);
    let fail = true;
    vault.create = async (target, text) => {
      if (fail && target === 'Topics/theory.md') { fail = false; throw new Error('Target write failed'); }
      await create(target, text);
    };
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors[0]).toContain('Target write failed');
    expect(properties(await vault.read(path)).topics).toEqual(['[[Topics/theory]]']);
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    profile.baseDirectory = 'Changed'; vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    expect(properties(await vault.read(path)).topics).toEqual(['[[Changed/theory]]']);
    expect(parseNote(await vault.read(path)).body).toBe('\nOriginal discussion.\n');
  });

  it('removes generated outgoing values and backlinks when a binding is removed', async () => {
    const { settings, vault, catalog } = setup();
    const exported = await new AnnotationExporter(vault, settings, async () => []).export([catalog.annotations[0]!]);
    settings.annotationNoteLinks = [];
    const result = await new ApplyLinkProfiles(vault, settings).apply(catalog);
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(exported.notes[0]!.path))).not.toHaveProperty('topics');
    expect(properties(await vault.read('Topics/theory.md'))['reference-annotations']).toEqual([]);
    expect(await vault.read('Topics/theory.md')).toContain('# theory');
  });

  it('retains existing note properties and relationships when a selected profile cannot be loaded', async () => {
    const { settings, vault, catalog, binding } = setup(); settings.propertyErrorPolicy = 'skip-warn';
    const exported = await new AnnotationExporter(vault, settings, async () => []).export([catalog.annotations[0]!]);
    const path = exported.notes[0]!.path, text = await vault.read(path), target = await vault.read('Topics/theory.md');
    vault.files.delete(binding.profilePath);
    const result = await new ApplyLinkProfiles(vault, settings).apply(catalog);
    expect(result.errors.some(error => error.includes('could not be loaded'))).toBe(true);
    expect(await vault.read(path)).toBe(text); expect(await vault.read('Topics/theory.md')).toBe(target);
  });

  it('keeps previous outgoing values and target backlinks if a new backlink display is invalid', async () => {
    const { settings, vault, catalog, profile, binding } = setup(); settings.propertyErrorPolicy = 'skip-warn';
    const exported = await new AnnotationExporter(vault, settings, async () => []).export([catalog.annotations[0]!]);
    const path = exported.notes[0]!.path, text = await vault.read(path), target = await vault.read('Topics/theory.md');
    profile.baseDirectory = 'Changed'; profile.linkedNote.backlinkDisplayTitle = 'Invalid | display';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const result = await new ApplyLinkProfiles(vault, settings).apply(catalog);
    expect(result.errors.some(error => error.includes('backlink could not be rendered'))).toBe(true);
    expect(await vault.read(path)).toBe(text); expect(await vault.read('Topics/theory.md')).toBe(target);
    expect(vault.exists('Changed/theory.md')).toBe(false);
  });

  it('refreshes compilation member labels and shared outgoing links without replacing compilation prose', async () => {
    const { settings, vault, catalog, profile, binding } = setup();
    settings.annotationNoteLinks = []; settings.compilationAnnotationNoteLinks = [{ ...binding, source: 'reference-tags' }];
    profile.pathTemplate = 'Shared'; vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const { path } = await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, catalog.annotations,
      { title: 'Collected', base: 'Actual', filename: 'Collected', format: 'markdown' }, async () => new Uint8Array());
    vault.files.set(path, `${await vault.read(path)}\nHandwritten synthesis.\n`);
    const body = parseNote(await vault.read(path)).body;
    profile.baseDirectory = 'New'; profile.linkedNote.backlinkDisplayTitle = '{{ zt.itemKey }}';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const result = await new ApplyLinkProfiles(vault, settings).apply(catalog);
    expect(result.errors).toEqual([]);
    expect(parseNote(await vault.read(path)).body).toBe(body);
    expect(properties(await vault.read(path)).topics).toEqual(['[[New/Shared]]']);
    expect(properties(await vault.read('New/Shared.md'))['reference-compilations']).toEqual(['[[Actual/Collected|ANNOT001]]', '[[Actual/Collected|ANNOT002]]']);
    expect(properties(await vault.read('Topics/Shared.md'))['reference-compilations']).toEqual([]);
  });
});
