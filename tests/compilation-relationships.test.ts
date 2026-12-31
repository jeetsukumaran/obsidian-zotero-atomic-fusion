import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { CommentExporter } from '../src/comment-exporter';
import { NoteOperations } from '../src/note-operations';
import { parseNote } from '../src/note';
import { exportCommentCompilation, exportDocument } from '../src/workbench/documents';
import { fixture, MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';
import type { Settings } from '../src/types';

const properties = (text: string) => parseNote(text).document.toJS() as Record<string, unknown>;
function compilationZoteroDescriptorTags(settings: Settings) {
  settings.noteRelationships.forEach(row => {
    const enabled = row.origin === 'compilation' && row.destination === 'descriptor';
    row.forwardLink = enabled; row.createDestination = enabled; row.backlink = enabled;
    if (enabled) row.backlinkTitle = '{{ zt.itemKey }}';
  });
  settings.descriptorNotes.baseDirectory = 'Topics';
}

describe('compilation relationships', () => {
  it('retains each included Annotation context and adds Compilation backlinks at the actual output path', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(); compilationZoteroDescriptorTags(settings);
    const { records, collections } = fixture(settings); records[3]!.data.tags = [{ tag: 'theory' }];
    const catalog = buildCatalog(records, collections, settings), contexts = catalog.annotations;
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const { path } = await exportDocument(vault, exporter, settings, contexts,
      { title: 'Collected annotations', base: 'Chosen', filename: 'Actual compilation', format: 'markdown' }, async () => new Uint8Array(), undefined, undefined, catalog);
    expect(properties(await vault.read(path))).toMatchObject({ type: 'Reference--Compilation', title: 'Collected annotations', aliases: ['Collected annotations'] });
    expect(properties(await vault.read(path))['reference-descriptor-notes']).toEqual(['[[Topics/theory]]']);
    expect(properties(await vault.read('Topics/theory.md'))['reference-compilations']).toEqual([
      '[[Chosen/Actual compilation|ANNOT001]]', '[[Chosen/Actual compilation|ANNOT002]]',
    ]);
    expect(vault.markdownFiles().sort()).toEqual(['Chosen/Actual compilation.md', 'Topics/theory.md']);
    expect(await vault.read(path)).toContain('Diversity depends on isolation.');
  });

  it('uses the same central relationship table for Comment compilations', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), data = itemFixture(settings); compilationZoteroDescriptorTags(settings);
    const exporter = new CommentExporter(vault, settings, data.catalog, data.source);
    const { path } = await exportCommentCompilation(vault, exporter, settings, data.comments, 'Selected/Comments.md', 'Collected comments', undefined, undefined, data.catalog);
    expect(properties(await vault.read(path))).toMatchObject({ type: 'Reference--Compilation', title: 'Collected comments', aliases: ['Collected comments'] });
    expect(properties(await vault.read(path))['reference-descriptor-notes']).toEqual(['[[Topics/question]]']);
    expect(properties(await vault.read('Topics/question.md'))['reference-compilations']).toEqual(['[[Selected/Comments|COMMENT1]]']);
    expect(await vault.read(path)).toContain('First **research** question');
    expect(vault.markdownFiles().sort()).toEqual(['Selected/Comments.md', 'Topics/question.md']);
  });

  it('preserves other compilations when updating a compilation backlink', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(); compilationZoteroDescriptorTags(settings);
    const { catalog } = fixture(settings), exporter = new AnnotationExporter(vault, settings, async () => []);
    const generate = async (name: string) => exportDocument(vault, exporter, settings, [catalog.annotations[0]!],
      { title: name, base: 'Chosen', filename: name, format: 'markdown' }, async () => new Uint8Array(), undefined, undefined, catalog);
    await generate('First'); await generate('Second');
    settings.noteRelationships.find(row => row.origin === 'compilation' && row.destination === 'descriptor')!.backlinkTitle = 'updated';
    const update = await new NoteOperations(vault, settings, catalog, { loadAssets: async () => [] }).execute([
      { kind: 'compilation', path: 'Chosen/First.md', title: 'First', contexts: [catalog.annotations[0]!], body: 'Updated' },
    ]);
    expect(update.errors).toEqual([]);
    expect(properties(await vault.read('Topics/theory.md'))['reference-compilations']).toEqual(expect.arrayContaining([
      '[[Chosen/First|updated]]', '[[Chosen/Second|ANNOT001]]',
    ]));
    expect(properties(await vault.read('Topics/theory.md'))['reference-compilations']).toHaveLength(2);
  });

  it('creates included atomic notes only when their Compilation creation directions are enabled', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), { catalog } = fixture(settings);
    settings.importImages = false;
    settings.noteRelationships.forEach(row => { row.forwardLink = row.origin === 'compilation'; row.createDestination = row.origin === 'compilation'; row.backlink = row.origin === 'compilation'; });
    const result = await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, [catalog.annotations[0]!],
      { title: 'Selected', base: 'Compilations', filename: 'Selected', format: 'markdown' }, async () => new Uint8Array(), undefined, undefined, catalog);
    const fields = properties(await vault.read(result.path));
    expect(fields['reference-annotations']).toHaveLength(1); expect(fields['reference-citations']).toHaveLength(1);
    const atomic = vault.markdownFiles().find(path => path.includes('Diversity depends'))!;
    expect(properties(await vault.read(atomic))['reference-compilations']).toEqual(['[[Compilations/Selected]]']);
    expect(vault.markdownFiles().filter(path => path.startsWith('Compilations/'))).toEqual([result.path]);
  });

  it('preflights a metadata note colliding with the compilation before writing anything', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), { catalog } = fixture(settings); compilationZoteroDescriptorTags(settings);
    settings.descriptorNotes.baseDirectory = 'Chosen'; settings.descriptorNotes.filenameTemplate = 'Compilation';
    await expect(exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, [catalog.annotations[0]!],
      { title: 'Compilation', base: 'Chosen', filename: 'Compilation', format: 'markdown' }, async () => new Uint8Array(), undefined, undefined, catalog)).rejects.toThrow('collides');
    expect(vault.writes).toBe(0);
  });

  it.each(['html', 'slides', 'pdf', 'pdf-slides', 'csv', 'json'] as const)('does not write related notes for %s documents', async format => {
    const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
    await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, contexts,
      { title: 'Export', base: 'Exports', filename: 'Export', format, fields: ['title'] }, async () => new Uint8Array([1]), undefined,
      contexts.map(context => ({ title: context.annotation.heading })));
    expect(vault.files.size).toBe(1);
  });
});
