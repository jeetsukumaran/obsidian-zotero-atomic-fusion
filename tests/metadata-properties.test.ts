import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { parseNote } from '../src/note';
import { PropertyProcessing } from '../src/property-processing';
import { Templates } from '../src/templates';
import type { NoteProperty, PropertyErrorPolicy } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

afterEach(() => vi.restoreAllMocks());
const read = async (vault: MemoryVault, path: string) => parseNote(await vault.read(path)).document.toJS();
const row = (name: string, template: string, type: NoteProperty['type'] = 'text'): NoteProperty => ({ name, template, type });

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault();
  settings.properties = []; settings.citationNoteProperties = [];
  settings.annotationsBase = 'Annotations'; settings.filenameTemplate = '{{ annotation.key }}';
  const { records, collections } = fixture(settings);
  records[2]!.data.tags = [{ tag: 'topic/first' }, { tag: 'topic/second' }];
  const contexts = () => buildCatalog(records, collections, settings).annotations;
  return { settings, vault, records, collections, contexts, templates: new Templates(vault, settings) };
}

describe('property resolution', () => {
  it('renders names, skips null and blank names silently, and distinguishes blank values from nil', async () => {
    const { templates } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await templates.renderProperties([
      row('key-{{ suffix }}', '{{ false }}', 'checkbox'), row('{{ 0 }}', '{{ 0 }}', 'number'),
      row('{{ nil }}', '{{ bad | unknown_filter }}'), row('   ', '{{ bad | unknown_filter }}'),
      row('missing', '{{ missing }}'), row('nil', '\n {{ nil }} \n'), row('null', '{{ null }}'),
      row('kept', '  '), { ...row('skipped', '\n '), emptyValue: 'skip' },
      row('blank', '{{ blank }}'), { ...row('blank-skipped', '{{ blank }}'), emptyValue: 'skip' },
      row('empty-list', '{{ list }}', 'list'), row('literal', 'null'),
    ], { suffix: 'zero', list: [] })).toEqual({ 'key-zero': false, '0': 0, kept: '  ', blank: '', 'empty-list': [], literal: 'null' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('retains nil through assignments, conditions, includes, and render tags', async () => {
    const { templates, vault } = setup();
    vault.files.set('nil.md', '{{ nil }}');
    for (const template of ['{% assign value = nil %}{{ value }}', '{% if true %}{{ nil }}{% endif %}',
      '{% include "nil" %}', '{% render "nil" %}']) {
      expect(await templates.renderProperties([row('absent', template)], {})).toEqual({});
    }
  });

  it('uses one evaluation per field and resolves reserved names before type validation', async () => {
    const { templates, settings } = setup(); settings.propertyErrorPolicy = 'skip-warn';
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await templates.renderProperties([
      row('{{ field }}', 'Alpha\nalpha\nTwo words', 'tags'), row('{{ field }}', 'not a tags type'),
      row('{{ names }}', 'invalid name'), row('after', 'works'),
    ], { field: 'tags', names: ['bad', 'name'] }, settings, new PropertyProcessing('skip-warn', warnings)))
      .toEqual({ tags: ['Alpha', 'Two-words'], after: 'works' });
    expect(warnings).toHaveLength(2);
  });

  it('merges unique lists across rows while preserving the first scalar on collision', async () => {
    const { templates } = setup(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await templates.renderProperties([
      row('same', 'first'), row('{{ key }}', 'second'),
      row('list', 'A\nB', 'list'), row('list', 'B\nC', 'list'),
      row('tags', 'Alpha', 'tags'), row('tags', 'alpha\nBeta', 'tags'),
      row('__proto__', 'literal'), row('constructor', 'also literal'),
    ], { key: 'same' })).toEqual({ same: 'first', list: ['A', 'B', 'C'], tags: ['Alpha', 'Beta'], ['__proto__']: 'literal', constructor: 'also literal' });
  });

  it.each<PropertyErrorPolicy>(['stop', 'ask', 'skip-log', 'skip-warn', 'skip-silent'])('applies %s to rendering, conversion, and collisions', async policy => {
    const { settings, templates } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), warnings: string[] = [];
    const decide = vi.fn(async () => 'skip' as const);
    const processing = new PropertyProcessing(policy, warnings, decide);
    const render = () => templates.renderProperties([
      row('broken', '{{ thing | unknown_filter }}'), row('bad-number', 'NaN', 'number'),
      row('good', 'first'), row('good', 'second'), row('last', 'done'),
    ], {}, settings, processing);
    if (policy === 'stop') await expect(render()).rejects.toThrow('undefined filter');
    else expect(await render()).toEqual({ good: 'first', last: 'done' });
    expect(warnings).toHaveLength(policy === 'skip-warn' ? 3 : 0);
    expect(warn).toHaveBeenCalledTimes(policy === 'skip-silent' ? 0 : policy === 'stop' ? 1 : 3);
    expect(decide).toHaveBeenCalledTimes(policy === 'ask' ? 1 : 0);
  });
});
