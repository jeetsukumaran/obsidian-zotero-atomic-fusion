import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog, projectReferenceCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { restoreSearchRows, serializeSearchRows } from '../src/workbench/search-data';
import { renderTabular } from '../src/workbench/tabular';
import { fixture, MemoryVault } from './fixtures';

describe.each(['annotations', 'references'] as const)('%s workbench list columns', kind => {
  const project = kind === 'annotations' ? projectAnnotationCatalog : projectReferenceCatalog;
  const columnsKey = kind === 'annotations' ? 'annotationWorkbenchColumns' : 'referenceWorkbenchColumns';
  const searchKey = kind === 'annotations' ? 'annotationWorkbenchSearchReference' : 'referenceWorkbenchSearchReference';
  const scope = kind === 'annotations' ? 'annotation' : 'reference';

  it('preserves item boundaries, duplicates, empty items, and markup through projection and the search worker', async () => {
    const settings = defaultSettings();
    settings[columnsKey] = [{ name: 'Items', content: 'list', template: `{{ ${scope}.zoteroDescriptorTags.list }}` }];
    settings[searchKey] = false;
    const { records, collections } = fixture();
    const items = ['one, two', 'two words', 'two words', '', '<b>literal</b>', 'line\nbreak'];
    records[kind === 'annotations' ? 2 : 0]!.data.tags = items.map(zoteroDescriptorTag => ({ tag: zoteroDescriptorTag }));
    const rows = await project(buildCatalog(records, collections, settings), settings, new Templates(new MemoryVault()));
    expect(rows[0]!.columns).toEqual([items]);
    expect(rows[0]!.fields['column.Items']).toBe(items.join('\n'));
    const restored = restoreSearchRows(structuredClone(serializeSearchRows(rows)));
    expect(restored[0]!.columns).toEqual([]);
    expect(rows[0]!.columns).toEqual([items]);
    const query = { target: 'custom' as const, text: 'two words', rules: [], join: 'all' as const };
    expect(queryRows(restored, query)).toEqual([rows[0]!.id]);
    expect(queryRows(restored, { ...query, text: '', rules: [{ field: 'column.Items', mode: 'contains', value: 'literal', negate: false }] })).toEqual([rows[0]!.id]);
    expect(JSON.parse(renderTabular([rows[0]!.fields], ['column.Items'], 'json'))).toEqual([{ 'column.Items': items.join('\n') }]);
    expect(renderTabular([rows[0]!.fields], ['column.Items'], 'csv')).toContain('one, two\ntwo words\ntwo words\n\n<b>literal</b>\nline\nbreak');
  });

  it('supports conditions and defaults, empty lists, scalar values and one literal item per line', async () => {
    const settings = defaultSettings();
    settings[columnsKey] = [
      { name: 'Assigned', content: 'list', template: `{% assign items = ${scope}.zoteroDescriptorTags.list %}{% if items %} {{ items }} {% endif %}` },
      { name: 'Fallback', content: 'list', template: `{{ absent | default: ${scope}.zoteroDescriptorTags.list }}` },
      { name: 'Empty', content: 'list', template: '{{ absent }}' },
      { name: 'Literal', content: 'list', template: '00123\n\ntrue\none, two' },
      { name: 'Scalar', content: 'list', template: '{{ false }}' },
      { name: 'Empty array', content: 'list', template: '{{ reference.collectionNames | where: "absent" }}' },
      { name: 'Text', template: `{{ ${scope}.zoteroDescriptorTags.list }}` },
    ];
    const { catalog } = fixture(settings);
    const rows = await project(catalog, settings, new Templates(new MemoryVault()));
    const zoteroDescriptorTags = kind === 'annotations' ? ['theory'] : ['islands', 'evolution'];
    expect(rows[0]!.columns).toEqual([zoteroDescriptorTags, zoteroDescriptorTags, [], ['00123', 'true', 'one, two'], ['false'], [], zoteroDescriptorTags.join('')]);
  });

  it('rejects nested records with a column-specific error', async () => {
    const settings = defaultSettings();
    settings[columnsKey] = [{ name: 'Raw tags', content: 'list', template: `{{ ${scope}.zoteroDescriptorTags.raw }}` }];
    await expect(project(fixture(settings).catalog, settings, new Templates(new MemoryVault())))
      .rejects.toThrow('Column “Raw tags”: List items must be');
  });

  it('uses separate lists for the built-in tag columns', async () => {
    const settings = defaultSettings();
    const rows = await project(fixture(settings).catalog, settings, new Templates(new MemoryVault()));
    const referenceIndex = settings[columnsKey].findIndex(field => field.name === (kind === 'annotations' ? 'Reference Zotero descriptor tags' : 'Zotero descriptor tags'));
    expect(settings[columnsKey][referenceIndex]).toMatchObject({ content: 'list', template: '{{ reference.zoteroDescriptorTags.list }}' });
    expect(rows[0]!.columns[referenceIndex]).toEqual(['islands', 'evolution']);
    if (kind === 'annotations') {
      const annotationIndex = settings.annotationWorkbenchColumns.findIndex(field => field.name === 'Annotation Zotero descriptor tags');
      expect(settings.annotationWorkbenchColumns[annotationIndex]).toMatchObject({ content: 'list', template: '{{ annotation.zoteroDescriptorTags.list }}' });
      expect(rows[0]!.columns[annotationIndex]).toEqual(['theory']);
      expect(rows[1]!.columns[annotationIndex]).toEqual([]);
    }
  });
});

describe('list column settings', () => {
  it('retains saved list columns independently of their names and templates, including reordered and empty layouts', () => {
    const columns = [{ name: 'Authors', content: 'list' as const, template: '{{ reference.authors.list }}', widthPreference: 'long' as const, wrap: true },
      { name: 'Text', content: 'text' as const, template: 'literal', widthPreference: 'short' as const, wrap: false }];
    const loaded = loadSettings({ annotationWorkbenchColumns: columns, referenceWorkbenchColumns: [...columns].reverse() });
    expect(loaded.annotationWorkbenchColumns).toEqual(columns);
    expect(loaded.referenceWorkbenchColumns).toEqual([...columns].reverse());
    expect(loadSettings({ annotationWorkbenchColumns: [], referenceWorkbenchColumns: [] })).toMatchObject({ annotationWorkbenchColumns: [], referenceWorkbenchColumns: [] });
  });

});
