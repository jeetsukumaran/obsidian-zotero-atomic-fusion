import { describe, expect, it } from 'vitest';
import { defaultMetadataNoteSettings, type NoteExpression } from '../src/metadata-note-settings';
import { evaluateNoteExpression } from '../src/note-expression';

describe('note matching expressions', () => {
  it('extracts classifier components and keeps later colons in the predicate', () => {
    const expression: NoteExpression = { mode: 'regex', input: 'name',
      pattern: '^\\s*~\\s*(?<class>[^>]*[^\\s>])\\s*>\\s*(?<name>\\S(?:.*?\\S)?)(?:\\s+:\\s+(?<predicate>.*))?\\s*$', flags: '', replacements: [] };
    const matches = evaluateNoteExpression({ expression, values: [
      { name: '~Concept > islands : supports : contextual evidence' },
      { name: '~Concept > islands' },
      { name: 'ordinary keyword' },
    ] });
    expect(matches[0]?.groups).toEqual({ class: 'Concept', name: 'islands', predicate: 'supports : contextual evidence' });
    expect(matches[1]?.groups).toEqual({ class: 'Concept', name: 'islands', predicate: '' });
    expect(matches[2]).toBeNull();
  });

  it('keeps capture and replacement results literal and resets global regex state', () => {
    const expression = { ...defaultMetadataNoteSettings('tag').expression, mode: 'regex' as const,
      pattern: '^prefix:(?<name>.*)$', flags: 'g', replacements: [{ name: 'label', replacement: '$<name> $$' }] };
    const result = evaluateNoteExpression({ expression,
      values: [{ name: 'prefix:{{ dangerous }}' }, { name: 'prefix:second' }] });
    expect(result[0]?.values.label).toBe('{{ dangerous }} $');
    expect(result[1]?.values.label).toBe('second $');
    expect(result[0]?.captures).toEqual(['prefix:{{ dangerous }}', '{{ dangerous }}']);
  });

  it('matches full collection paths independently of leaf names', () => {
    const expression = { ...defaultMetadataNoteSettings('collection').expression, mode: 'regex' as const,
      pattern: '^Ecology/(?<name>.*)$' };
    const result = evaluateNoteExpression({ expression,
      values: [{ name: 'Islands', fullPathName: 'Ecology/Islands' }, { name: 'Islands', fullPathName: 'Geography/Islands' }] });
    expect(result[0]?.groups.name).toBe('Islands');
    expect(result[1]).toBeNull();
  });
});
