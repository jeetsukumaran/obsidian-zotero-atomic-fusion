import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { resolveVaultPath } from '../src/paths';
import { previewTemplate, previewNoteScope } from '../src/template-preview';
import { buildCatalog } from '../src/catalog';
import { projectItemContexts } from '../src/workbench/items';
import type { ZoteroRecord } from '../src/types';
import { Templates } from '../src/templates';
import { MemoryVault } from './fixtures';

function templateExample() {
  const settings = defaultSettings();
  const library = { type: 'user' as const, id: 12345, name: 'Example library' };
  const records: ZoteroRecord[] = [
    { key: 'PARENT01', version: 1, library, primaryCreatorType: 'author', data: {
      itemType: 'journalArticle', title: 'The evolution of island diversity', date: '2024-05-01',
      creators: [{ creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' }],
      extra: 'Citation Key: lovelace2024', tags: [{ tag: 'islands' }], collections: [],
    } },
    { key: 'ATTACH01', version: 1, library, data: {
      itemType: 'attachment', parentItem: 'PARENT01', title: 'Article PDF', filename: 'paper.pdf', contentType: 'application/pdf',
    } },
    { key: 'ANNOT001', version: 1, library, data: {
      itemType: 'annotation', parentItem: 'ATTACH01', annotationType: 'highlight',
      annotationText: 'Diversity: isolation matters?', annotationComment: 'Compare dispersal models.',
      annotationPageLabel: '12', annotationSortIndex: '00012|000001', annotationPosition: '{"pageIndex":11}',
      annotationColor: '#ffd400', dateAdded: '2024-05-01T10:00:00Z', tags: [{ tag: 'theory' }],
    } },
    { key: 'COMMENT1', version: 1, library, data: {
      itemType: 'note', parentItem: 'PARENT01', note: '<p>Questions: island diversity?</p>',
      dateAdded: '2024-05-01T10:00:00Z', tags: [{ tag: 'question' }],
    } },
  ];
  const catalog = buildCatalog(records, [], settings);
  return { annotation: catalog.annotations[0]!, reference: catalog.references[0]!,
    comment: projectItemContexts(catalog, settings).comments[0]!,
    asset: { key: 'IMAGE001', kind: 'image' as const, extension: 'png' } };
}

describe('library-context previews and path sanitization', () => {
  it('requires the selected library context for each note kind', async () => {
    const settings = defaultSettings(), vault = new MemoryVault();
    await expect(previewTemplate('body', settings, vault, {})).rejects.toThrow('Select an Annotation from your Zotero library');
    await expect(previewTemplate('citationNoteTitle', settings, vault, {})).rejects.toThrow('Select a Reference from your Zotero library');
    await expect(previewTemplate('commentTitle', settings, vault, {})).rejects.toThrow('Select a child note from your Zotero library');
    expect(vault.writes).toBe(0);
  });

  it('renders bodies and properties with the destination title, path, block ID, and origin used by generation', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    settings.citationNoteTitleTemplate = 'Reference {{ reference.key }}';
    settings.citationNoteFilenameTemplate = '{{ citationNote.title }}';
    settings.citationNoteBodyTemplate = '{{ citationNote.title }}|{{ citationNote.vaultNotePath }}|{{ origin.vaultNotePath }}';
    const citation = await new Templates(vault, settings).citationNoteDestination(example.reference, settings);
    expect((await previewTemplate('citationNoteBody', settings, vault, example)).result)
      .toBe(`${citation.title}|${citation.path}|${citation.path}`);
    settings.headingTemplate = 'Selected {{ annotation.key }}';
    settings.filenameTemplate = '{{ annotation.heading }}';
    settings.blockIDTemplate = 'selected-{{ annotation.key }}';
    settings.bodyTemplate = '{{ annotation.heading }}|{{ annotation.vaultNotePath }}|{{ zt.blockID }}|{{ origin.vaultNotePath }}';
    const annotation = await new Templates(vault, settings).annotationDestination(example.annotation, settings);
    expect((await previewTemplate('body', settings, vault, example)).result)
      .toBe(`${annotation.title}|${annotation.path}|selected-ANNOT001|${annotation.path}`);
    const scope = await previewNoteScope('annotation', settings, vault, example);
    expect(await new Templates(vault, settings).renderProperties([{ name: 'path', type: 'text', template: '{{ annotation.vaultNotePath }}' }], scope))
      .toEqual({ path: annotation.path });
    expect(vault.writes).toBe(0);
  });

  it('keeps raw Comment title input while bodies use the converted content and prepared destination', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    example.comment.comment.note = '<p>A <strong>bold</strong> question</p>';
    settings.commentTitleTemplate = '{{ comment.note | strip_html }}';
    settings.commentBodyTemplate = '{{ comment.title }}|{{ comment.vaultNotePath }}|{{ comment.note }}';
    expect((await previewTemplate('commentTitle', settings, vault, example)).result).toBe('A bold question');
    const destination = await new Templates(vault, settings).commentDestination(example.comment, settings);
    expect((await previewTemplate('commentBody', settings, vault, example)).result)
      .toBe(`${destination.title}|${destination.path}|A **bold** question`);
    expect(vault.writes).toBe(0);
  });

  it('previews the default annotation filename exactly as generation writes it, without writing a preview file', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    const before = JSON.stringify(example);
    const preview = await previewTemplate('filename', settings, vault, example);
    expect(preview.rendered).toBe('L/lovelace2024/lovelace2024__ATTACH01__00012|000001__Diversity- isolation matters-');
    expect(preview.result).toBe('References/Sources/L/lovelace2024/lovelace2024__ATTACH01__00012-000001__Diversity- isolation matters-.md');
    expect(vault.writes).toBe(0);
    const result = await new AnnotationExporter(vault, settings, async () => []).export([example.annotation]);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe(preview.result);
    expect(JSON.stringify(example)).toBe(before);
  });

  it('previews citation, comment, and asset paths using the configured folders and extensions', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    settings.citationNotesBase = 'Citations'; settings.commentsBase = 'Comments'; settings.annotationsBase = 'Notes/Nested';
    expect((await previewTemplate('citationNoteFilename', settings, vault, example)).result).toBe('Citations/L/lovelace2024/@lovelace2024.md');
    expect((await previewTemplate('commentFilename', settings, vault, example)).result).toMatch(/^Comments\/L\/lovelace2024\/lovelace2024--\d{14}__Questions- island diversity-\.md$/);
    expect((await previewTemplate('assetPath', settings, vault, example)).result).toBe('Notes/Nested/_assets/lovelace2024-ANNOT001-IMAGE001.png');
    settings.commentTitleTemplate = '';
    expect((await previewTemplate('commentFilename', settings, vault, example)).result).toMatch(/--\d{14}\.md$/);
    const entry = await new AnnotationExporter(vault, settings, async () => [{ ...example.asset, kind: 'image', bytes: new Uint8Array([1]) }]).renderEntry(example.annotation, 'Notes/Nested');
    expect([...entry.files.keys()]).toEqual([(await previewTemplate('assetPath', settings, vault, example)).result]);
    expect(vault.writes).toBe(0);
  });

  it.each(['filename', 'citationNoteFilename', 'commentFilename', 'assetPath'] as const)('persists and applies the %s sanitizer setting to inline and file templates', async kind => {
    const settings = loadSettings({ [`${kind}AutoSanitize`]: false }), vault = new MemoryVault();
    expect(settings[`${kind}AutoSanitize`]).toBe(false);
    expect(defaultSettings()[`${kind}AutoSanitize`]).toBe(true);
    for (const source of ['inline', 'file'] as const) {
      settings[`${kind}Source`] = source;
      settings[`${kind}Template`] = '/Nested/Name: test?';
      settings[`${kind}TemplatePath`] = 'Templates/name.md';
      vault.files.set('Templates/name.md', '{% include "./part" %}');
      vault.files.set('Templates/part.md', '/Nested/Name: test?');
      await expect(previewTemplate(kind, settings, vault, templateExample())).rejects.toThrow('Enable Auto-sanitize result');
      settings[`${kind}AutoSanitize`] = true;
      expect((await previewTemplate(kind, settings, vault, templateExample())).result).toBe(`Nested/Name- test-.${kind === 'assetPath' ? 'png' : 'md'}`);
      settings[`${kind}AutoSanitize`] = false;
    }
    expect(vault.writes).toBe(0);
  });

  it('preserves slashes from templates and values, Unicode, extensions, and vault-rooted paths', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    settings.filenameTemplate = '/Research/Écologie/{{ annotation.heading }}';
    settings.headingTemplate = 'Islands/Models: why?';
    expect((await previewTemplate('filename', settings, vault, example)).result).toBe('Research/Écologie/Islands/Models- why-.md');
    settings.maxFilenameLength = 12;
    settings.filenameTemplate = '/Research/{{ "éééééééé" }}.md';
    expect((await previewTemplate('filename', settings, vault, example)).result).toBe('Research/éééé.md');
    settings.filenameAutoSanitize = false;
    expect((await previewTemplate('filename', settings, vault, example)).result).toBe('Research/éééé.md');
    for (const sanitize of [true, false]) for (const path of ['../escape', 'C:\\outside']) {
      expect(() => resolveVaultPath(path, '', 'md', null, sanitize)).toThrow();
    }
  });

  it('uses the same component cleanup for explicit filters, previews, and generated notes', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    settings.annotationsBase = ' Base// Notes ';
    settings.headingTemplate = ' .Folder//~. - Name  with  spaces\\:Child ';
    for (const filename of ['{{ annotation.heading }}', '{{ annotation.heading | sanitizeFilepath }}']) {
      settings.filenameTemplate = filename;
      const preview = await previewTemplate('filename', settings, vault, example);
      expect(preview.result).toBe('Base/Notes/Folder/Name  with  spaces/Child.md');
      const result = await new AnnotationExporter(vault, settings, async () => []).export([example.annotation]);
      expect(result.errors).toEqual([]);
      expect(result.notes[0]!.path).toBe(preview.result);
    }
  });

  it('supplies sourceKey fallback to text, typed properties, and file templates without assignment boilerplate', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    example.annotation.reference.citationKey = '';
    const templates = new Templates(vault, settings);
    expect(await templates.renderText('{{ sourceKey }}', example.annotation)).toBe('PARENT01');
    expect(await templates.renderProperties([{ name: 'key', type: 'text', template: '{{ sourceKey }}' }], example.annotation)).toEqual({ key: 'PARENT01' });
    settings.filenameSource = 'file'; settings.filenameTemplatePath = 'Templates/{{ sourceKey }}.md';
    vault.files.set('Templates/PARENT01.md', '{{ sourceKey }}/{{ annotation.key }}');
    expect((await previewTemplate('filename', settings, vault, example)).result).toBe('References/Sources/PARENT01/ANNOT001.md');
  });

  it('previews text, empty results, syntax errors, missing files, and circular dependencies honestly', async () => {
    const settings = defaultSettings(), vault = new MemoryVault();
    expect((await previewTemplate('heading', settings, vault, templateExample())).result).toBe('Diversity: isolation matters?');
    expect((await previewTemplate('body', settings, vault, templateExample())).result).toContain('^zotero-12345-ANNOT001');
    expect((await previewTemplate('commentBody', settings, vault, templateExample())).result).toContain('# Questions: island diversity?');
    expect((await previewTemplate('citationNoteBody', settings, vault, templateExample())).result).toBe('');
    settings.filenameTemplate = '{% broken %}';
    await expect(previewTemplate('filename', settings, vault, templateExample())).rejects.toThrow();
    settings.filenameTemplate = '{{ annotation.heading }}'; settings.headingTemplate = '{{ annotation.vaultNotePath }}';
    await expect(previewTemplate('filename', settings, vault, templateExample())).rejects.toThrow('Circular note-template dependency');
    settings.bodySource = 'file'; settings.bodyTemplatePath = 'Missing.md';
    await expect(previewTemplate('body', settings, vault, templateExample())).rejects.toThrow();
    expect(vault.writes).toBe(0);
  });
});
