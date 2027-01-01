import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { defaultSettings as allDefaults, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { fixture, MemoryVault, png } from './fixtures';

function defaultSettings() {
  const settings = allDefaults();
  settings.noteRelationships.forEach(row => { row.forwardLink = false; row.createDestination = false; row.backlink = false; });
  return settings;
}

function frontmatter(text: string) { return parse(text.split('---\n')[1]!); }

describe('annotation export', () => {
  it('renders clipboard Markdown without changing a note or importing assets', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), context = fixture().catalog.annotations[1]!;
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const destination = await exporter.destination(context);
    vault.files.set(destination.path, 'Keep my manual edits');
    const result = await exporter.renderMarkdown(context);
    const body = await exporter.renderClipboardBody(context);
    expect(body.text).toContain('Species richness across islands');
    expect(body.text).toContain('![[References/Sources/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png]]');
    expect(body.text).not.toContain('reference-citation-key:');
    expect(result.text).toContain(body.text.trim());
    expect(result.text).toContain('reference-citation-key: lovelace2024');
    expect(result.text).toContain('Species richness across islands');
    expect(result.text).toContain('![[References/Sources/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png]]');
    expect(vault.writes).toBe(0); expect([...vault.files.keys()]).toEqual([destination.path]);
    expect(await vault.read(destination.path)).toBe('Keep my manual edits');
    const generated = await exporter.export([context]);
    expect(generated.errors).toEqual([]); expect(await vault.read(destination.path)).toBe(result.text);
  });

  it('creates only missing notes when opening and never regenerates an existing destination', async () => {
    const settings = defaultSettings(), vault = new MemoryVault(), context = fixture().catalog.annotations[0]!;
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const result = await exporter.export([context], { createOnly: true });
    expect(result.created).toBe(1); expect(result.errors).toEqual([]);
    const path = result.notes[0]!.path;
    vault.files.set(path, 'Keep all manual content'); const writes = vault.writes;
    expect((await exporter.export([context], { createOnly: true })).skipped).toBe(1);
    expect(vault.writes).toBe(writes); expect(await vault.read(path)).toBe('Keep all manual content');
  });

  it('renders all four templates from vault files with relative includes and current annotation/asset scope', async () => {
    const settings = defaultSettings(); settings.assetLocation = 'vault';
    const vault = new MemoryVault();
    const content = {
      heading: '{{ reference.citationKey }} {{ annotation.annotationSortIndex }}',
      filename: '/notes/{{ annotation.heading }}-{{ zt.blockID }}',
      assetDirectory: '/images/{{ zt.library.id }}',
      body: '> [!annotation] {{ annotation.heading }}\n> ![[{{ assets.first.path }}]]\n\n^{{ zt.blockID }}',
    };
    for (const kind of ['heading', 'filename', 'assetDirectory', 'body'] as const) {
      settings[`${kind}Source`] = 'file';
      settings[`${kind}Template`] = '{{ ignored | invalid_filter }}';
      settings[`${kind}TemplatePath`] = `/templates/{{ "${kind}" }}.md`;
      vault.files.set(`templates/${kind}.md`, `{% include "./${kind}-content" %}`);
      vault.files.set(`templates/${kind}-content.md`, content[kind]);
    }
    const sourceFiles = new Map(vault.files);
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const context = fixture().catalog.annotations[1]!;
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]);
    const annotationNote = result.notes[0]!;
    expect(annotationNote.title).toBe('lovelace2024 00014|000001');
    expect(annotationNote.path).toBe('notes/lovelace2024 00014-000001-zotero-12345-ANNOT002.md');
    expect(await vault.read(annotationNote.path)).toContain('> ![[images/12345/lovelace2024-ANNOT002-image.png]]\n\n^zotero-12345-ANNOT002');
    expect(await vault.readBinary('images/12345/lovelace2024-ANNOT002-image.png')).toEqual(png);
    expect((await exporter.export([context])).unchanged).toBe(1);
    for (const [path, text] of sourceFiles) expect(vault.files.get(path)).toEqual(text);
    vault.files.set('templates/body-content.md', 'Changed {{ annotation.key }}');
    expect((await exporter.export([context])).updated).toBe(1);
    expect(await vault.read(annotationNote.path)).toContain('Changed ANNOT002');
  });

  it.each(['heading', 'filename', 'assetDirectory', 'body'] as const)('reports missing %s template files before writing notes or assets', async kind => {
    const settings = defaultSettings();
    if (kind === 'assetDirectory') settings.assetLocation = 'vault';
    settings[`${kind}Source`] = 'file'; settings[`${kind}TemplatePath`] = 'missing.md';
    const vault = new MemoryVault();
    const result = await new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]).export([fixture().catalog.annotations[0]!]);
    expect(result.errors).toHaveLength(1); expect(result.errors[0]).toContain('missing.md');
    expect(vault.writes).toBe(0);
  });

  it('uses the configured block ID in bodies and updates the current destination when the formula changes', async () => {
    const settings = defaultSettings(); settings.filenameTemplate = '{{ annotation.key }}';
    const context = fixture().catalog.annotations[0]!;
    const original = JSON.stringify(context);
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const first = (await exporter.export([context])).notes[0]!;
    expect(await vault.read(first.path)).toContain('^zotero-12345-ANNOT001');
    settings.blockIDTemplate = ' custom-{{ zt.library.type }}-{{ annotation.key | downcase }} ';
    settings.headingTemplate = '{{ zt.blockID }}';
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]); expect(result.updated).toBe(1);
    const annotationNote = result.notes[0]!;
    expect(annotationNote.path).toBe(first.path);
    expect(annotationNote.title).toBe('custom-user-annot001');
    expect(await vault.read(annotationNote.path)).toContain('^custom-user-annot001');
    expect(await vault.read(annotationNote.path)).not.toContain('^zotero-12345-ANNOT001');
    expect(JSON.stringify(context)).toBe(original);
  });

  it('reports invalid rendered block IDs before writing files', async () => {
    const settings = defaultSettings();
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    for (const formula of ['', '^prefix-{{ annotation.key }}', 'has spaces', 'has_underscores']) {
      settings.blockIDTemplate = formula;
      expect((await exporter.export([fixture().catalog.annotations[0]!])).errors[0]).toContain('Block ID template');
    }
    expect(vault.writes).toBe(0);
  });

  it('applies the optional final limit to note and asset filenames and uses the resulting paths for updates', async () => {
    const settings = defaultSettings();
    expect(settings.maxFilenameLength).toBeNull();
    expect(loadSettings({}).maxFilenameLength).toBeNull();
    settings.maxFilenameLength = 20;
    settings.filenameTemplate = 'unchanged-folder-name/{{ reference.title }}';
    settings.assetLocation = 'vault'; settings.assetDirectoryTemplate = '/assets';
    const context = fixture().catalog.annotations[1]!;
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe('References/Sources/unchanged-folder-name/The evolution of.md');
    expect(await vault.read(result.notes[0]!.path)).toContain('![[assets/lovelace2024-ANN.png]]');
    expect(await vault.readBinary('assets/lovelace2024-ANN.png')).toEqual(png);
    expect((await exporter.export([context])).unchanged).toBe(1);
  });

  it('reports note collisions caused by final trimming before any writes', async () => {
    const settings = defaultSettings(); settings.maxFilenameLength = 9;
    settings.filenameTemplate = 'shared-{{ annotation.key }}';
    const vault = new MemoryVault();
    const result = await new AnnotationExporter(vault, settings, async () => []).export(fixture().catalog.annotations);
    expect(result.errors).toHaveLength(1);
    expect(result.errors.every(error => error.includes('Multiple annotation notes'))).toBe(true);
    expect(vault.writes).toBe(0);
  });

  it('exports only the configured properties, the default links and callout, and images', async () => {
    const settings = defaultSettings();
    const { catalog } = fixture(settings);
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async context => context.annotation.annotationType === 'image' ? [{ key: 'image', kind: 'image', extension: 'png', bytes: png }] : []);
    const result = await exporter.export(catalog.annotations);
    expect(result.errors).toEqual([]); expect(result.created).toBe(2);
    const text = await vault.read(result.notes[0]!.path);
    expect(text).toContain('> [!annotation] @lovelace2024: 12\n');
    expect(text).toContain('> > Diversity depends on isolation.\n> > Colonization provides a second influence.');
    expect(text).toContain('^zotero-12345-ANNOT001');
    expect(text).not.toContain('<!-- zotero-atomic:');
    const properties = frontmatter(text);
    expect(properties.type).toBe('Reference--Annotation');
    expect(properties).not.toHaveProperty('_content-type');
    expect(Object.keys(properties)).toEqual(settings.properties.map(row => row.name).filter(name => !['date-added', 'date-modified'].includes(name)));
    expect(properties['annotation-key']).toBe('ANNOT001');
    expect(properties['reference-title']).toBe('The evolution of island diversity');
    expect(properties['reference-citation-text']).toBe('Lovelace, A. (2024). The evolution of island diversity.');
    expect(properties['reference-authors']).toEqual(['Ada Lovelace']);
    expect(properties['descriptor-tags']).toEqual(['islands', 'evolution', 'theory']);
    expect(properties).not.toHaveProperty('reference-citation-note');
    expect(properties['zotero-key']).toBe('ANNOT001');
    expect(properties['zotero-link']).toBe('zotero://open/library/items/ATTACH01?annotation=ANNOT001&page=12');
    expect(text).toContain('[Reference](zotero://select/library/items/PARENT01)');
    expect(text).toContain('[Attachment](zotero://open/library/items/ATTACH01)');
    expect(text).toContain('[Annotation](zotero://open/library/items/ATTACH01?annotation=ANNOT001&page=12)');
    const image = await vault.read(result.notes[1]!.path);
    expect(image).toContain('> [!annotation] @lovelace2024: 14\n');
    expect(image).toContain('![[References/Sources/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png]]');
    expect(await vault.readBinary('References/Sources/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png')).toEqual(png);
  });

  it('updates exactly the rendered path, even without markers, and never reads unrelated files', async () => {
    const settings = defaultSettings(); settings.filenameTemplate = 'target'; settings.preserveUnmanagedFields = false;
    const context = fixture().catalog.annotations[0]!;
    const vault = new MemoryVault();
    const target = 'References/Sources/target.md';
    vault.files.set(target, '---\nold-field: obsolete\n---\nUnmarked original body.');
    vault.files.set('unrelated.md', '<!-- zotero-atomic:begin malformed');
    const read = vault.read.bind(vault);
    vault.read = async path => { expect(path).toBe(target); return read(path); };
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]); expect(result.updated).toBe(1);
    const text = await vault.read(target);
    expect(text).not.toContain('old-field'); expect(text).not.toContain('Unmarked original body');
    expect(vault.files.get('unrelated.md')).toBe('<!-- zotero-atomic:begin malformed');
    expect((await exporter.export([context])).unchanged).toBe(1);
    expect([...vault.files.keys()]).toEqual([target, 'unrelated.md']);
  });

  it('creates the current destination after a move or template change and leaves previous paths alone', async () => {
    const settings = defaultSettings();
    const context = fixture().catalog.annotations[0]!;
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const original = (await exporter.export([context])).notes[0]!;
    const text = await vault.read(original.path);
    vault.files.set('moved.md', text); vault.files.delete(original.path);
    expect((await exporter.export([context])).created).toBe(1);
    settings.filenameTemplate = 'different';
    const result = await exporter.export([context], { baseOverride: 'custom' });
    expect(result.created).toBe(1); expect(result.notes[0]!.path).toBe('custom/different.md');
    expect(await vault.read(original.path)).toBe(text); expect(await vault.read('moved.md')).toBe(text);
  });

  it('reports collisions between annotations before overwriting either output', async () => {
    const settings = defaultSettings(); settings.filenameTemplate = 'same';
    const vault = new MemoryVault(); vault.files.set('References/Sources/same.md', 'Existing file');
    const result = await new AnnotationExporter(vault, settings, async () => []).export(fixture().catalog.annotations);
    expect(result.errors).toHaveLength(1); expect(result.created + result.updated).toBe(0);
    expect(vault.writes).toBe(0); expect(vault.files.size).toBe(1);
    expect(await vault.read('References/Sources/same.md')).toBe('Existing file');
  });

  it.each([false, true])('preserves only unmanaged frontmatter when requested, with no property history (preserve=%s)', async preserve => {
    const settings = defaultSettings(); settings.preserveUnmanagedFields = preserve;
    settings.properties = [{ name: 'reference-title', template: '{{ reference.title }}', type: 'text' }];
    const context = fixture().catalog.annotations[0]!;
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const path = (await exporter.export([context])).notes[0]!.path;
    vault.files.set(path, (await vault.read(path)).replace('---\n', '---\nuser-list: [one, two]\n') + '\nOld discussion outside the template.');
    settings.properties[0]!.name = 'custom-reference-title';
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]);
    const text = await vault.read(path); const properties = frontmatter(text);
    expect(properties['custom-reference-title']).toBe(context.reference.title);
    expect(Object.hasOwn(properties, 'reference-title')).toBe(preserve);
    expect(Object.hasOwn(properties, 'user-list')).toBe(preserve);
    expect(text).not.toContain('Old discussion');
    expect((await exporter.export([context])).unchanged).toBe(1);
  });

  it.each([false, true])('overrides field preservation for an operation without changing settings (default=%s)', async configured => {
    const settings = defaultSettings(); settings.preserveUnmanagedFields = configured;
    const context = fixture().catalog.annotations[0]!; const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const path = (await exporter.export([context])).notes[0]!.path;
    vault.files.set(path, (await vault.read(path)).replace('---\n', '---\nextra: keep if enabled\n'));
    const result = await exporter.export([context], { preserveUnmanagedFields: !configured });
    expect(result.errors).toEqual([]);
    expect((await vault.read(path)).includes('extra: keep if enabled')).toBe(!configured);
    expect(settings.preserveUnmanagedFields).toBe(configured);
  });

  it('resolves retained YAML aliases before replacing generated values', async () => {
    const settings = defaultSettings(); settings.filenameTemplate = 'note'; settings.preserveUnmanagedFields = true;
    settings.properties = [{ name: 'year', template: '{{ reference.date.year }}', type: 'text' }];
    const vault = new MemoryVault(); vault.files.set('References/Sources/note.md', '---\nyear: &old "1999"\nmy-year: *old\n---\nOld body');
    const result = await new AnnotationExporter(vault, settings, async () => []).export([fixture().catalog.annotations[0]!]);
    expect(result.errors).toEqual([]);
    const properties = frontmatter(await vault.read(result.notes[0]!.path));
    expect(properties.year).toBe('2024'); expect(properties['my-year']).toBe('1999');
  });

  it('leaves custom bodies unchanged and allows explicitly templated identifiers', async () => {
    const settings = defaultSettings(); settings.bodyTemplate = 'My custom body';
    settings.properties.push({ name: 'my-identifier', template: '{{ zt.stableID }}', type: 'text' });
    const vault = new MemoryVault(); const context = fixture().catalog.annotations[0]!;
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]);
    const text = await vault.read(result.notes[0]!.path); const properties = frontmatter(text);
    expect(text.split('---\n')[2]).toBe('\nMy custom body\n');
    expect(properties['my-identifier']).toBe(context.zt.stableID);
    expect(properties).not.toHaveProperty('zt.stableID'); expect(properties).not.toHaveProperty('annotation.creators');
  });

  it('uses defaults only for missing settings, without rewriting saved paths or additional properties', () => {
    expect(defaultSettings().annotationsBase).toBe('References/Sources');
    expect(defaultSettings().preserveUnmanagedFields).toBe(true);
    expect(defaultSettings().properties.map(row => row.name)).toContain('annotation-key');
    const saved = { annotationsBase: 'custom/annotations', properties: [{ name: 'reference-title', template: '{{ reference.title }}', type: 'text' as const }] };
    expect(loadSettings(saved).annotationsBase).toBe('custom/annotations');
    expect(loadSettings(saved).properties).toEqual(saved.properties);
  });

  it('validates templates and duplicate property names before writing assets', async () => {
    const settings = defaultSettings();
    settings.propertyErrorPolicy = 'stop'; settings.bodyTemplate = '{{ reference.title | unknown_filter }}';
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const context = fixture().catalog.annotations[0]!;
    expect((await exporter.export([context])).errors[0]).toContain('unknown_filter'); expect(vault.files.size).toBe(0);
    settings.bodyTemplate = 'Valid';
    settings.properties.push({ name: 'annotation-key', template: 'duplicate', type: 'text' });
    expect((await exporter.export([context])).errors[0]).toContain('more than once'); expect(vault.files.size).toBe(0);
  });

  it('replaces changed assets at their configured paths without generating alternate filenames', async () => {
    const settings = defaultSettings(); const vault = new MemoryVault();
    const context = fixture().catalog.annotations[1]!;
    const path = 'References/Sources/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png';
    vault.files.set(path, new Uint8Array([1, 2, 3]));
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const result = await exporter.export([context]);
    expect(result.errors).toEqual([]); expect(await vault.readBinary(path)).toEqual(png);
    expect([...vault.files.keys()].filter(path => path.endsWith('.png'))).toEqual([path]);
    const writes = vault.writes; await exporter.export([context]); expect(vault.writes).toBe(writes);
  });

  it('rejects conflicting asset outputs before writing either output', async () => {
    const settings = defaultSettings(); settings.assetLocation = 'vault'; settings.assetDirectoryTemplate = '/shared'; settings.maxFilenameLength = 8;
    settings.filenameTemplate = '{{ annotation.key | slice: -3, 3 }}';
    const vault = new MemoryVault();
    const result = await new AnnotationExporter(vault, settings, async context => [{ key: 'image', kind: 'image', extension: 'png', bytes: context.zt.itemKey === 'ANNOT001' ? png : new Uint8Array([1]) }]).export(fixture().catalog.annotations);
    expect(result.created).toBe(0); expect(result.errors[0]).toContain('Different assets');
    expect(vault.writes).toBe(0);
  });

  it('bulk-updates only current destinations, including overrides, and skips missing destinations', async () => {
    const settings = defaultSettings(); settings.filenameTemplate = '{{ annotation.key }}';
    const vault = new MemoryVault(); const contexts = fixture().catalog.annotations;
    vault.files.set('other/ANNOT001.md', 'Replace this'); vault.files.set('moved.md', '^zotero-user-12345-ANNOT002');
    const exporter = new AnnotationExporter(vault, settings, async context => { expect(context.zt.itemKey).toBe('ANNOT001'); return []; });
    const result = await exporter.export(contexts, { baseOverride: 'other', updateOnly: true });
    expect(result.errors).toEqual([]); expect(result.updated).toBe(1); expect(result.skipped).toBe(1); expect(result.created).toBe(0);
    expect(await vault.read('moved.md')).toBe('^zotero-user-12345-ANNOT002');
    expect(vault.exists('other/ANNOT002.md')).toBe(false);
  });

  it('respects cancellation and uses the current override in both note and asset paths', async () => {
    const settings = defaultSettings(); const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const abort = new AbortController();
    const result = await exporter.export(fixture().catalog.annotations, { baseOverride: 'custom/{{ reference.date.year }}' }, () => abort.abort(), abort.signal);
    expect(result.cancelled).toBe(true); expect(result.notes).toHaveLength(1);
    expect(result.notes[0]!.path).toMatch(/^custom\/2024\/L\/lovelace2024\//);
    expect(vault.files.has('custom/2024/L/lovelace2024/_assets/lovelace2024-ANNOT001-image.png')).toBe(true);
  });
});
