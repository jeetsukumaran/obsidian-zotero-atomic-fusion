import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { ApplyLinkProfiles } from '../src/apply-link-profiles';
import { AnnotationExporter } from '../src/exporter';
import { CommentExporter } from '../src/comment-exporter';
import { defaultLinkProfile, defaultNoteLinkBinding, serializeLinkProfile } from '../src/link-profiles';
import { parseNote } from '../src/note';
import { exportCommentCompilation, exportDocument } from '../src/workbench/documents';
import { fixture, MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

const properties = (text: string) => parseNote(text).document.toJS() as Record<string, unknown>;
function sharedProfile(vault: MemoryVault) {
  const profile = defaultLinkProfile();
  profile.baseDirectory = 'Topics'; profile.pathTemplate = 'shared';
  profile.linkedNote.backlinkDisplayTitle = '{{ reference.citationKey }}';
  profile.linkedNote.properties = [{ name: 'title', type: 'text', template: 'Shared topic' }];
  vault.files.set('Profiles/shared.md', serializeLinkProfile(profile));
  const binding = { ...defaultNoteLinkBinding('reference-tags'), propertyName: 'topics', profileId: profile.id, profilePath: 'Profiles/shared.md' };
  return { profile, binding };
}

describe('compilation shared link profiles', () => {
  it('unions Annotation links and evaluates backlink labels against each record at the actual compilation path', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
    settings.compilationAnnotationNoteLinks = [sharedProfile(vault).binding];
    contexts[1]!.reference = { ...contexts[1]!.reference, citationKey: 'other2025' };
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const { path } = await exportDocument(vault, exporter, settings, contexts,
      { title: 'Collected annotations', base: 'Chosen', filename: 'Actual compilation', format: 'markdown' }, async () => new Uint8Array());
    expect(properties(await vault.read(path)).topics).toEqual(['[[Topics/shared]]']);
    expect(properties(await vault.read('Topics/shared.md'))['reference-compilations']).toEqual([
      '[[Chosen/Actual compilation|lovelace2024]]', '[[Chosen/Actual compilation|other2025]]',
    ]);
    expect([...vault.files.keys()].sort()).toEqual(['Chosen/Actual compilation.md', 'Profiles/shared.md', 'Topics/shared.md']);
    expect(await vault.read(path)).toContain('Diversity depends on isolation.');
  });

  it('routes Comment compilation creation through the same profile rules without intermediary notes', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), data = itemFixture(settings);
    settings.compilationCommentNoteLinks = [sharedProfile(vault).binding];
    data.comments[1]!.reference = { ...data.comments[1]!.reference, citationKey: 'second2026' };
    const exporter = new CommentExporter(vault, settings, data.catalog, data.source);
    const { path } = await exportCommentCompilation(vault, exporter, settings, data.comments, 'Selected/Comments.md', 'Collected comments');
    expect(properties(await vault.read(path)).topics).toEqual(['[[Topics/shared]]']);
    expect(properties(await vault.read('Topics/shared.md'))['reference-compilations']).toEqual([
      '[[Selected/Comments|lovelace2024]]', '[[Selected/Comments|second2026]]',
    ]);
    expect(await vault.read(path)).toContain('First **research** question');
    expect([...vault.files.keys()].sort()).toEqual(['Profiles/shared.md', 'Selected/Comments.md', 'Topics/shared.md']);
  });

  it.each(['annotation', 'comment'] as const)('reloads shared profiles when the same %s exporter creates another compilation', async kind => {
    const settings = defaultSettings(), vault = new MemoryVault();
    const { profile, binding } = sharedProfile(vault), data = itemFixture(settings);
    settings.compilationAnnotationNoteLinks = [binding]; settings.compilationCommentNoteLinks = [binding];
    const annotations = fixture(settings).catalog.annotations;
    const annotationExporter = new AnnotationExporter(vault, settings, async () => []);
    const commentExporter = new CommentExporter(vault, settings, data.catalog, data.source);
    const generate = (name: string) => kind === 'annotation'
      ? exportDocument(vault, annotationExporter, settings, annotations,
        { title: name, base: 'Compilations', filename: name, format: 'markdown' }, async () => new Uint8Array())
      : exportCommentCompilation(vault, commentExporter, settings, data.comments, `Compilations/${name}.md`, name);
    await generate('First');
    profile.baseDirectory = 'Changed'; vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const second = await generate('Second');
    expect(properties(await vault.read(second.path)).topics).toEqual(['[[Changed/shared]]']);
    expect(properties(await vault.read('Changed/shared.md'))['reference-compilations']).toEqual(['[[Compilations/Second|lovelace2024]]']);
  });

  it('rejects a linked destination that collides with the compilation before writing the document', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
    const { profile, binding } = sharedProfile(vault);
    profile.baseDirectory = 'Chosen'; profile.pathTemplate = 'Compilation';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    settings.compilationAnnotationNoteLinks = [binding];
    await expect(exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, contexts,
      { title: 'Compilation', base: 'Chosen', filename: 'Compilation', format: 'markdown' }, async () => new Uint8Array())).rejects.toThrow('collides');
    expect([...vault.files.keys()]).toEqual([binding.profilePath]);
  });

  it('records every included record before target writes and lets Apply profiles finish a failed target', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), { catalog } = fixture(settings);
    const { profile, binding } = sharedProfile(vault); profile.pathTemplate = '{{ zt.itemKey }}';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile)); settings.compilationAnnotationNoteLinks = [binding];
    const create = vault.create.bind(vault); let fail = true;
    vault.create = async (path, text) => {
      if (fail && path === 'Topics/ANNOT001.md') { fail = false; throw new Error('Target temporarily unavailable'); }
      await create(path, text);
    };
    const result = await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, catalog.annotations,
      { title: 'Compilation', base: 'Chosen', filename: 'Compilation', format: 'markdown' }, async () => new Uint8Array());
    expect(result.warnings[0]).toContain('Target temporarily unavailable');
    expect(vault.exists(result.path)).toBe(true); expect(vault.exists('Topics/ANNOT002.md')).toBe(true);
    expect((await new ApplyLinkProfiles(vault, settings).apply(catalog)).errors).toEqual([]);
    for (const key of ['ANNOT001', 'ANNOT002']) expect(properties(await vault.read(`Topics/${key}.md`))['reference-compilations']).toEqual(['[[Chosen/Compilation|lovelace2024]]']);
  });

  it('preflights conflicting creation methods across different included records before creating any target', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
    contexts[0]!.reference = { ...contexts[0]!.reference, tags: { raw: [{ tag: 'first' }], list: ['first'], string: 'first' } };
    contexts[1]!.reference = { ...contexts[1]!.reference, tags: { raw: [{ tag: 'second' }], list: ['second'], string: 'second' } };
    const { profile, binding } = sharedProfile(vault); profile.inclusionPatterns = ['^first$'];
    const typed = structuredClone(profile); typed.id = crypto.randomUUID(); typed.inclusionPatterns = ['^second$'];
    typed.linkedNote.creationMode = 'typed-note-workflows'; typed.linkedNote.noteType = 'Topic'; typed.linkedNote.titleTemplate = 'shared';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile)); vault.files.set('Profiles/typed.md', serializeLinkProfile(typed));
    settings.compilationAnnotationNoteLinks = [binding, { ...binding, id: 'typed', profileId: typed.id, profilePath: 'Profiles/typed.md' }];
    let created = false;
    const integration = { client: () => ({ getNoteTypes: () => ['Topic'], getNoteTypePropertyName: () => 'type',
      prepareNote: async () => ({ path: 'Topics/shared.md', create: async () => { created = true; return { path: 'Topics/shared.md' }; } }) }),
    chooseUnmatched: async () => undefined };
    await expect(exportDocument(vault, new AnnotationExporter(vault, settings, async () => [], integration), settings, contexts,
      { title: 'Compilation', base: 'Chosen', filename: 'Compilation', format: 'markdown' }, async () => new Uint8Array(), undefined, undefined, integration)).rejects.toThrow('same creation method');
    expect(created).toBe(false); expect(vault.writes).toBe(0); expect(vault.exists('Chosen/Compilation.md')).toBe(false);
  });

  it.each(['html', 'slides', 'pdf', 'pdf-slides', 'csv', 'json'] as const)('never writes profile targets for %s export', async format => {
    const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
    settings.compilationAnnotationNoteLinks = [sharedProfile(vault).binding];
    await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, contexts,
      { title: 'Export', base: 'Exports', filename: 'Export', format, fields: ['title'] }, async () => new Uint8Array([1]), undefined,
      contexts.map(context => ({ title: context.annotation.heading })));
    expect(vault.exists('Topics/shared.md')).toBe(false);
    expect(vault.linkState).toBeUndefined();
    expect(vault.files.size).toBe(2);
  });
});
