import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { parseNote } from '../src/note';
import { CitationNoteExporter, citationNoteTargets } from '../src/citation-notes';
import { enableRelationships, fixture, MemoryVault } from './fixtures';
import { Templates } from '../src/templates';

const properties = (text: string): Record<string, unknown> => parse(text.split('---\n')[1]!);

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault();
  settings.propertyErrorPolicy = 'stop';
  settings.noteRelationships.forEach(row => { row.forwardLink = false; row.createDestination = false; row.backlink = false; });
  const { records, collections } = fixture(settings);
  records[0]!.data.abstractNote = 'An abstract: with YAML punctuation.';
  const contexts = () => buildCatalog(records, collections, settings).annotations;
  return { settings, vault, records, collections, contexts, exporter: () => new CitationNoteExporter(vault, settings) };
}

describe('citation notes', () => {
  it.each([false, true])('creates related annotations when a math heading is clipped at a backslash (createOnly=%s)', async createOnly => {
    const settings = defaultSettings(), vault = new MemoryVault();
    enableRelationships(settings, [['citation', 'annotation']]);
    settings.importImages = false;
    const { records, collections } = fixture(settings);
    // The 120-character heading ends at the first character of a LaTeX command.
    const prefix = 'a'.repeat(119);
    records[2]!.data.annotationText = `${prefix}\\lambda = 1`;
    const catalog = buildCatalog(records, collections, settings);
    const result = await new CitationNoteExporter(vault, settings).export(catalog.references, { catalog, createOnly });
    expect(result.errors).toEqual([]);
    const citation = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    const annotation = `References/Sources/L/lovelace2024/lovelace2024__ATTACH01__00012-000001__${prefix}-.md`;
    expect(vault.exists(citation)).toBe(true);
    expect(vault.exists(annotation)).toBe(true);
    expect(properties(await vault.read(citation))['reference-annotations']).toContain(`[[${annotation.slice(0, -3)}]]`);
    expect(properties(await vault.read(annotation))['reference-citation-note']).toContain(`[[${citation.slice(0, -3)}]]`);
  });

  it('identifies the related annotation, mapping, and rendered path when a custom filename is invalid', async () => {
    const settings = defaultSettings(), vault = new MemoryVault();
    enableRelationships(settings, [['citation', 'annotation']]);
    settings.filenameTemplate = '{{ sourceKey }}/{{ annotation.key }}/';
    const { catalog } = fixture(settings);
    const result = await new CitationNoteExporter(vault, settings).export(catalog.references, { catalog });
    const error = result.errors.join('\n');
    expect(error).toContain('Annotation note ANNOT001');
    expect(error).toContain('PARENT01');
    expect(error).toContain('annotation.vaultNotePath');
    expect(error).toContain('"lovelace2024/ANNOT001/"');
    expect(error).toContain('"References/Sources"');
    expect(error).toContain('empty filename');
    expect(vault.writes).toBe(0);
  });

  it('retains the failing nested field when a filename depends on an invalid citation destination', async () => {
    const settings = defaultSettings(), vault = new MemoryVault();
    settings.citationNotesBase = '../outside';
    settings.filenameTemplate = '{{ citationNote.vaultNotePath }}';
    const { catalog } = fixture(settings);
    await expect(new Templates(vault, settings).annotationDestination(catalog.annotations[0]!, settings))
      .rejects.toThrow(/Annotation note ANNOT001[\s\S]*citationNotesBase[\s\S]*cannot traverse/);
  });

  it('creates one note per parent reference with the requested defaults and no annotation assets', async () => {
    const { exporter, contexts, vault } = setup();
    const result = await exporter().export(contexts());
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 0, errors: [], warnings: [] });
    expect([...vault.files.keys()]).toEqual(['References/Sources/L/lovelace2024/@lovelace2024.md']);
    const text = await vault.read(result.notes[0]!.path);
    expect(properties(text)).toEqual({
      type: 'Reference--Citation', 'citation-key': 'lovelace2024', 'zotero-key': 'PARENT01', 'zotero-link': 'zotero://select/library/items/PARENT01', authors: ['Ada Lovelace'], title: 'The evolution of island diversity',
      aliases: ['The evolution of island diversity'],
      year: 2024, abstract: 'An abstract: with YAML punctuation.', citation: 'Lovelace, A. (2024). The evolution of island diversity.',
      'descriptor-tags': ['islands', 'evolution'],
    });
    expect(parseNote(text).body.trim()).toBe('');
    expect((await exporter().export(contexts())).unchanged).toBe(1);
    expect(vault.writes).toBe(1);
  });

  it('uses the parent Zotero key for both folder and filename when no citation key exists', async () => {
    const { records, exporter, contexts } = setup();
    records[0]!.data.extra = '';
    expect((await exporter().export(contexts())).notes[0]!.path).toBe('References/Sources/P/PARENT01/@PARENT01.md');
    records[0]!.data.creators = [];
    expect((await exporter().export(contexts())).notes[0]!.path).toBe('References/Sources/P/PARENT01/@PARENT01.md');
  });

  it('formats metadata as APA regardless of a source citation and handles missing bibliographic fields', async () => {
    const { records, contexts, exporter, vault } = setup();
    records[0]!.data.citation = 'A supplied citation';
    let result = await exporter().export(contexts());
    expect(properties(await vault.read(result.notes[0]!.path)).citation).toBe('Lovelace, A. (2024). The evolution of island diversity.');
    records[0]!.data = { itemType: 'book' };
    result = await exporter().export(contexts());
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(result.notes[0]!.path))).toEqual({ type: 'Reference--Citation', 'citation-key': '', 'zotero-key': 'PARENT01', 'zotero-link': 'zotero://select/library/items/PARENT01', authors: [], aliases: [], citation: '(N.d.).', 'descriptor-tags': [] });
  });

  it('renders independent file templates, catalog tags, and resolved paths without annotation values', async () => {
    const { settings, vault, exporter, contexts } = setup();
    settings.citationNoteTitleSource = 'file'; settings.citationNoteTitleTemplatePath = 'Templates/title.md';
    settings.citationNoteFilenameSource = 'file'; settings.citationNoteFilenameTemplatePath = 'Templates/filename.md';
    settings.citationNoteBodySource = 'file'; settings.citationNoteBodyTemplatePath = 'Templates/body.md';
    vault.files.set('Templates/title.md', '{{ reference.citationKey | upcase }}');
    vault.files.set('Templates/filename.md', '/References/{{ citationNote.title }}');
    vault.files.set('Templates/body.md', '{{ citationNote.title }}\n{{ citationNote.vaultNotePath }}\n{{ reference.zoteroDescriptorTags.string }}\n{{ annotation.key }}');
    const captured = contexts();
    settings.headingTemplate = '{{ missing | nonexistent_filter }}'; settings.blockIDTemplate = 'invalid ^';
    const before = JSON.stringify(captured);
    const result = await exporter().export(captured);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe('References/LOVELACE2024.md');
    expect(parseNote(await vault.read(result.notes[0]!.path)).body.trim()).toBe('LOVELACE2024\nReferences/LOVELACE2024.md\nislands, evolution');
    expect(JSON.stringify(captured)).toBe(before);
  });

  it('keeps citation-note generation independent of annotation mappings and preserves optional unmanaged fields', async () => {
    const { settings, exporter, contexts, vault } = setup();
    settings.properties = [{ name: 'unrelated', type: 'text', template: 'annotation' }];
    const path = 'References/Sources/L/lovelace2024/@lovelace2024.md';
    vault.files.set(path, '---\ncustom: keep\ntitle: old\n---\nOld body');
    settings.citationNotePreserveUnmanagedFields = true;
    settings.citationNoteBodyTemplate = 'New body';
    expect((await exporter().export(contexts())).updated).toBe(1);
    expect(properties(await vault.read(path))).toMatchObject({ custom: 'keep', title: 'The evolution of island diversity' });
    expect(properties(await vault.read(path))).not.toHaveProperty('unrelated');
    await exporter().export(contexts(), { preserveUnmanagedFields: false });
    expect(properties(await vault.read(path))).not.toHaveProperty('custom');
    expect(parseNote(await vault.read(path)).body.trim()).toBe('New body');
  });

  it('distinguishes libraries and refuses colliding reference destinations before writing either', async () => {
    const { contexts, exporter, settings, vault } = setup();
    const original = contexts()[0]!, other = structuredClone(original);
    other.zt.libraryIdentity = 'group-2'; other.zt.libraryID = 2; other.zt.libraryType = 'group';
    other.zt.stableID = 'zotero-group-2-ANNOT001';
    expect(citationNoteTargets([original, original, other]).references).toHaveLength(2);
    expect((await exporter().export([original, other])).errors).toHaveLength(1);
    expect(vault.writes).toBe(0);
    settings.citationNoteFilenameTemplate = '{{ zt.libraryIdentity }}/{{ reference.key }}';
    expect((await exporter().export([original, other])).created).toBe(2);
  });

  it('reports standalone attachment annotations as skipped and honors cancellation', async () => {
    const { contexts, exporter, vault } = setup();
    const orphan = contexts()[0]!;
    delete orphan.raw.reference; orphan.reference = {}; orphan.zt.referenceKey = '';
    const result = await exporter().export([orphan, orphan]);
    expect(result).toMatchObject({ created: 0, skipped: 1, errors: [] });
    const controller = new AbortController(); controller.abort();
    expect((await exporter().export(contexts(), {}, undefined, controller.signal)).cancelled).toBe(true);
    expect(vault.writes).toBe(0);
  });

  it('loads independent citation-note defaults and retains configured annotation settings', () => {
    const saved = { annotationsBase: 'Custom', properties: [{ name: 'custom', type: 'text' as const, template: 'keep' }] };
    const loaded = loadSettings(saved);
    expect(loaded.annotationsBase).toBe('Custom');
    expect(loaded.properties).toEqual(saved.properties);
    expect(loaded.citationNotesBase).toBe('References/Sources');
    expect(loaded.citationNoteProperties.map(property => property.name)).toEqual(['type', 'citation-key', 'zotero-key', 'zotero-link', 'authors', 'title', 'aliases', 'year', 'abstract', 'citation', 'descriptor-tags']);
    expect(loaded.citationNoteBodyTemplate).toBe('');
    expect(loaded.citationNoteTitleTemplate).toBe('{{ reference.citation.apaLong | default: reference.title | default: reference.key }}');
    expect(loadSettings({ citationNoteTitleTemplate: '{{ reference.citation.apaShort }}' }).citationNoteTitleTemplate).toBe('{{ reference.citation.apaShort }}');
    const restored = loadSettings({ ...loaded, citationNoteBodyTemplate: '', citationNoteProperties: [] });
    expect(restored.citationNoteProperties).toEqual([]);
    expect(restored.citationNoteBodyTemplate).toBe('');
  });
});
