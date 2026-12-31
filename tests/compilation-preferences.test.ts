import { describe, expect, it } from 'vitest';
import { compilationDirectory, compilationRelationships, loadCompilationPreferences, rememberCompilation } from '../src/compilation-preferences';
import { defaultNoteRelationships } from '../src/note-relationships';
import { loadSettings } from '../src/defaults';

describe('aggregate note preferences', () => {
  it('defaults to the vault root and no links even when older relationship defaults were enabled', () => {
    const rows = defaultNoteRelationships().map(row => ({ ...row, forwardLink: true, createDestination: true, backlink: true }));
    const preferences = loadCompilationPreferences(undefined);
    expect(compilationDirectory(preferences, () => true)).toBe('');
    expect(compilationRelationships(rows, preferences).filter(row => row.origin === 'compilation')
      .every(row => !row.forwardLink && !row.createDestination && !row.backlink)).toBe(true);
    expect(compilationRelationships(rows, preferences).find(row => row.origin === 'annotation')?.forwardLink).toBe(true);
  });

  it('remembers folder and individual choices, using current link property names', () => {
    const rows = defaultNoteRelationships();
    const citation = rows.find(row => row.origin === 'compilation' && row.destination === 'citation')!;
    citation.forwardLink = true; citation.backlink = true;
    const preferences = rememberCompilation('Research/Aggregate.md', rows);
    expect(compilationDirectory(preferences, path => path === 'Research')).toBe('Research');
    expect(compilationDirectory(preferences, () => false)).toBe('');
    citation.forwardProperty = 'new-name';
    expect(compilationRelationships(rows, preferences).find(row => row === citation)).toBeUndefined();
    expect(compilationRelationships(rows, preferences).find(row => row.origin === 'compilation' && row.destination === 'citation'))
      .toMatchObject({ forwardLink: true, createDestination: false, backlink: true, forwardProperty: 'new-name' });
  });

  it.each([null, 42, [], { directory: '../outside', choices: 'invalid' }, { directory: 7, choices: { 'compilation:citation': { forwardLink: 'yes' } } }])
  ('resets malformed remembered settings without failing startup: %j', value => {
    const preferences = loadSettings({ compilationPreferences: value } as never).compilationPreferences;
    expect(compilationDirectory(preferences, () => true)).toBe('');
    expect(compilationRelationships(defaultNoteRelationships(), preferences).filter(row => row.origin === 'compilation')
      .every(row => !row.forwardLink && !row.createDestination && !row.backlink)).toBe(true);
  });
});
