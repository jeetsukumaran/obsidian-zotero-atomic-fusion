import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { validateMetadataLibrary } from '../src/metadata-library-validation';
import { buildMetadataNodes } from '../src/metadata-notes';
import * as evaluator from '../src/note-expression-evaluator';
import type { MetadataNoteExpressionField, MetadataNoteKind } from '../src/metadata-note-settings';
import { fixture, MemoryVault } from './fixtures';

function setup(kind: MetadataNoteKind) {
  const settings = defaultSettings(), data = fixture(settings), vault = new MemoryVault();
  const index = buildMetadataNodes(data.catalog, settings);
  const nodes = kind === 'descriptor' ? index.descriptors : index.collections;
  const options = settings[kind === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
  const input = kind === 'descriptor' ? 'islands' : 'Ecology/Island biogeography';
  return { settings, nodes, options, input, catalog: data.catalog, vault };
}

async function validate(state: ReturnType<typeof setup>, kind: MetadataNoteKind) {
  return validateMetadataLibrary(state.vault, state.settings, state.catalog, state.nodes, kind, new AbortController().signal);
}

describe.each(['descriptor', 'collection'] as const)('%s library validation', kind => {
  it.each(['baseDirectory', 'filename', 'title'] as MetadataNoteExpressionField[])('plans %s outcomes, including hypothetical destinations', async field => {
    const state = setup(kind);
    state.options[`${field}Expression`] = { mode: 'regex', pattern: `^${state.input}$`, replacement: 'Matched', flags: '', nonMatch: 'error' };
    const original = structuredClone(state.settings);
    let rows = await validate(state, kind);
    const matched = rows.find(row => row.name === state.input)!;
    const failed = rows.find(row => row.name !== state.input)!;
    expect(matched).toMatchObject({ status: 'valid', hypothetical: false });
    expect(matched[field === 'filename' ? 'path' : field]).toContain('Matched');
    expect(failed).toMatchObject({ status: 'error', hypothetical: true });
    expect(failed.detail).toContain('regular expression did not match');
    expect(failed.path).toBeTruthy(); expect(failed.title).toBeTruthy();
    state.options[`${field}Expression`].nonMatch = 'skip';
    rows = await validate(state, kind);
    expect(rows.find(row => row.name === failed.name)).toMatchObject({ status: 'skipped', hypothetical: true, path: failed.path, title: failed.title });
    state.options[`${field}Expression`].nonMatch = 'unchanged';
    rows = await validate(state, kind);
    expect(rows.find(row => row.name === failed.name)).toMatchObject({ status: 'valid', hypothetical: false, path: failed.path, title: failed.title });
    state.options[`${field}Expression`].nonMatch = 'error';
    expect(state.settings).toEqual(original);
    expect(state.vault.writes).toBe(0);
  });

  it('reports note-filter skips and retains a destination preview', async () => {
    const state = setup(kind);
    state.options.filters.exclusions.rules = [{ field: kind === 'descriptor' ? 'zoteroDescriptorTag' : 'name', predicate: 'is-not-empty', value: '' }];
    const rows = await validate(state, kind);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(row => row.status === 'skipped' && row.detail.includes('Excluded by note filters.') && row.path && row.title)).toBe(true);
    expect(state.vault.writes).toBe(0);
  });

  it('validates every record independently when destinations coincide', async () => {
    const state = setup(kind);
    state.options.filenameTemplate = 'Shared';
    const rows = await validate(state, kind);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every(row => row.status === 'valid' && row.path?.endsWith('/Shared.md'))).toBe(true);
    expect(state.vault.writes).toBe(0);
  });

  it('includes failures from configured related notes', async () => {
    const state = setup(kind);
    state.settings.noteRelationships = state.settings.noteRelationships.map(row => ({ ...row,
      createDestination: row.origin === kind && row.destination === 'citation' }));
    state.settings.citationNoteFilenameTemplate = 'invalid/';
    const rows = await validate(state, kind);
    expect(rows.some(row => row.status === 'error' && row.path && row.title)).toBe(true);
    expect(state.vault.writes).toBe(0);
  });

  it('batches related note regex evaluation for the whole operation', async () => {
    const state = setup(kind), other = kind === 'descriptor' ? 'collection' : 'descriptor';
    const options = state.settings[other === 'descriptor' ? 'descriptorNotes' : 'collectionNotes'];
    options.filenameExpression = { mode: 'regex', pattern: '.+', replacement: '$&', flags: '', nonMatch: 'error' };
    state.settings.noteRelationships = state.settings.noteRelationships.map(row => ({ ...row,
      createDestination: row.origin === kind && row.destination === other }));
    const evaluate = vi.spyOn(evaluator, 'evaluateNoteReplacements');
    try {
      const rows = await validate(state, kind);
      expect(rows.length).toBeGreaterThan(1);
      expect(rows.every(row => row.status === 'valid')).toBe(true);
      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(evaluate.mock.calls[0]![0].length).toBeGreaterThan(0);
      expect(state.vault.writes).toBe(0);
    } finally { evaluate.mockRestore(); }
  });

  it('reports invalid settings for every record without writing', async () => {
    const state = setup(kind);
    state.options.titleExpression = { mode: 'regex', pattern: '[', replacement: '', flags: '', nonMatch: 'error' };
    const rows = await validate(state, kind);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(row => row.status === 'error' && row.detail)).toBe(true);
    expect(state.vault.writes).toBe(0);
  });
});
