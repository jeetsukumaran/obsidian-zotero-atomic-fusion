import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { resolveVaultPath } from '../src/paths';
import { previewTemplate, templateExample } from '../src/template-preview';
import { Templates } from '../src/templates';
import { MemoryVault } from './fixtures';

describe('template examples and path sanitization', () => {
  it('previews the default annotation filename exactly as generation writes it, without writing a preview file', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    const before = JSON.stringify(example);
    const preview = await previewTemplate('filename', settings, vault, example);
    expect(preview.rendered).toBe('lovelace2024/lovelace2024__ATTACH01__00012|000001__Diversity: isolation matters?');
    expect(preview.result).toBe('Sources/Notes/lovelace2024/lovelace2024__ATTACH01__00012-000001__Diversity- isolation matters-.md');
    expect(vault.writes).toBe(0);
    const result = await new AnnotationExporter(vault, settings, async () => []).export([example.annotation]);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe(preview.result);
    expect(JSON.stringify(example)).toBe(before);
  });

  it('previews citation, comment, and asset paths using the configured folders and extensions', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), example = templateExample();
    settings.citationNotesBase = 'Citations'; settings.commentsBase = 'Comments'; settings.annotationsBase = 'Notes/Nested';
    expect((await previewTemplate('citationNoteFilename', settings, vault, example)).result).toBe('Citations/lovelace2024/@lovelace2024.md');
    expect((await previewTemplate('commentFilename', settings, vault, example)).result).toMatch(/^Comments\/lovelace2024\/lovelace2024--\d{14}__Questions- island diversity-\.md$/);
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
      await expect(previewTemplate(kind, settings, vault)).rejects.toThrow('Enable Auto-sanitize result');
      settings[`${kind}AutoSanitize`] = true;
      expect((await previewTemplate(kind, settings, vault)).result).toBe(`Nested/Name- test-.${kind === 'assetPath' ? 'png' : 'md'}`);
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
    for (const sanitize of [true, false]) for (const path of ['../escape', '.obsidian/config', 'a//b', 'C:\\outside']) {
      expect(() => resolveVaultPath(path, '', 'md', null, sanitize)).toThrow();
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
    expect((await previewTemplate('filename', settings, vault, example)).result).toBe('Sources/Notes/PARENT01/ANNOT001.md');
  });

  it('previews text, empty results, syntax errors, missing files, and circular dependencies honestly', async () => {
    const settings = defaultSettings(), vault = new MemoryVault();
    expect((await previewTemplate('heading', settings, vault)).result).toBe('Diversity: isolation matters?');
    expect((await previewTemplate('body', settings, vault)).result).toContain('^zotero-12345-ANNOT001');
    expect((await previewTemplate('commentBody', settings, vault)).result).toContain('# Questions: island diversity?');
    expect((await previewTemplate('citationNoteBody', settings, vault)).result).toBe('');
    settings.filenameTemplate = '{% broken %}';
    await expect(previewTemplate('filename', settings, vault)).rejects.toThrow();
    settings.filenameTemplate = '{{ annotation.heading }}'; settings.headingTemplate = '{{ annotation.vaultNotePath }}';
    await expect(previewTemplate('filename', settings, vault)).rejects.toThrow('Circular note-template dependency');
    settings.bodySource = 'file'; settings.bodyTemplatePath = 'Missing.md';
    await expect(previewTemplate('body', settings, vault)).rejects.toThrow();
    expect(vault.writes).toBe(0);
  });
});
