import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { buildZoteroDescriptorTagRecords, filterZoteroDescriptorTagAssignments, projectSidebarDescriptorTags, projectZoteroDescriptorTags, zoteroDescriptorTagExpressionLabels, zoteroDescriptorTagID, zoteroDescriptorTagMembers, zoteroDescriptorTagPreviewRow, zoteroDescriptorTagRecordIDs } from '../src/workbench/zotero-descriptor-tags';
import { buildZoteroDescriptorTagIndex, itemZoteroDescriptorTagPredicate, matchingZoteroDescriptorTagIDs, qualifyingZoteroDescriptorTagIDs, sidebarState } from '../src/workbench/scope';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { MemoryVault, fixture } from './fixtures';
import { zoteroDescriptorTagRegexLabels, zoteroDescriptorTagViewExpression } from '../src/workbench/zotero-descriptor-tag-expression';
import { searchZoteroDescriptorTags, zoteroDescriptorTagSearchRecords } from '../src/workbench/zotero-descriptor-tag-search';

const templates = new Templates(new MemoryVault());
const template = (text: string) => zoteroDescriptorTagViewExpression({ template: text });
const regex = async (names: string[], expression: ReturnType<typeof zoteroDescriptorTagViewExpression>) => zoteroDescriptorTagRegexLabels(names, expression);
function taggedFixture() {
  const settings = defaultSettings(), { records, collections } = fixture(settings), library = records[0]!.library!;
  for (const record of records) record.data.tags = [{ tag: 'Topic/A' }, { tag: 'topic/a', type: 1 }];
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', tags: [{ tag: 'Topic/A' }] } },
    { key: 'SOLOFILE', version: 1, library, data: { itemType: 'attachment', tags: [{ tag: 'Topic/A' }] } },
    { key: 'TRASH001', version: 1, library, data: { itemType: 'book', deleted: true, tags: [{ tag: 'trash' }] } },
    { key: 'ORPHAN01', version: 1, library, data: { itemType: 'note', parentItem: 'MISSING1', tags: [{ tag: 'orphan' }] } },
    { key: 'EMBED001', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', linkMode: 'embedded_image', tags: [{ tag: 'image' }] } },
    { key: 'GROUP001', version: 1, library: { type: 'group', id: 7 }, data: { itemType: 'book', tags: [{ tag: 'Topic/A' }] } },
  );
  const catalog = buildCatalog(records, collections, settings);
  catalog.zoteroDescriptorTagLibraries = [{ library, colors: [{ name: 'Topic/A', color: '#ff0000' }, { name: 'unused', color: '#0000ff' }] }, { library: { type: 'group', id: 7 }, colors: [] }];
  return { settings, catalog, library };
}

describe('Zotero descriptor tags workbench projection', () => {
  it('groups and conflates sidebar names across libraries while retaining their native identities', async () => {
    const { catalog, settings } = taggedFixture(), before = JSON.stringify(catalog);
    const records = buildZoteroDescriptorTagRecords(catalog, settings);
    const rows = await projectSidebarDescriptorTags(['Topic/A', 'topic/a', 'unused'], records, templates, settings, {
      conflate: template('{{ zoteroDescriptorTag.name | downcase }}'), group: template('{{ zoteroDescriptorTag.name | split: "/" | first }}'), regex,
    });
    expect(rows).toContainEqual({ id: JSON.stringify(['Topic/A', 'topic/a']), name: 'topic/a', names: ['Topic/A', 'topic/a'], group: 'topic' });
    expect(rows).toContainEqual({ id: JSON.stringify(['unused']), name: 'unused', names: ['unused'], group: 'unused' });
    const unmatched = await projectSidebarDescriptorTags(['Topic/A', 'topic/a'], records, templates, settings, {
      conflate: zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '^missing$', replacement: 'same' }), regex,
    });
    expect(unmatched).toHaveLength(2);
    expect(JSON.stringify(catalog)).toBe(before);
  });
  it('persists independent saved profiles and uses the projection label evaluator for previews', async () => {
    const { catalog, settings } = taggedFixture();
    const group = zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '^([^/]+)/.*$', replacement: '$1' });
    const conflate = template('{{ zoteroDescriptorTag.name | downcase }}');
    settings.zoteroDescriptorTagWorkbenchSavedGroups = [{ name: 'Category', expression: group }];
    settings.zoteroDescriptorTagWorkbenchSavedConflations = [{ name: 'Lowercase', expression: conflate }];
    const loaded = loadSettings(JSON.parse(JSON.stringify(settings)));
    expect(loaded.zoteroDescriptorTagWorkbenchSavedGroups).toEqual(settings.zoteroDescriptorTagWorkbenchSavedGroups);
    expect(loaded.zoteroDescriptorTagWorkbenchSavedConflations).toEqual(settings.zoteroDescriptorTagWorkbenchSavedConflations);
    const record = buildZoteroDescriptorTagRecords(catalog, settings).find(entry => entry.name === 'Topic/A')!;
    const row = zoteroDescriptorTagPreviewRow(record);
    expect(await zoteroDescriptorTagExpressionLabels([row], group, templates, settings, { regex })).toEqual(['Topic']);
    expect(await zoteroDescriptorTagExpressionLabels([row], conflate, templates, settings, { regex })).toEqual(['topic/a']);
    const projected = await projectZoteroDescriptorTags([record], templates, settings, { group, conflate, regex });
    expect(projected[0]).toMatchObject({ name: 'topic/a', group: 'topic' });
    expect(loadSettings({ zoteroDescriptorTagWorkbenchSavedGroups: null as never }).zoteroDescriptorTagWorkbenchSavedGroups).toEqual([]);
  });
  it('filters individual assigned records while retaining out-of-scope assignments in qualifying families', async () => {
    const { catalog, settings, library } = taggedFixture();
    catalog.items.find(item => item.key === 'ANNOT001')!.data.tags = [{ tag: 'Topic/A' }, { tag: 'required' }];
    catalog.items.find(item => item.key === 'ANNOT002')!.data.tags = [{ tag: 'Topic/A' }];
    const index = buildZoteroDescriptorTagIndex(catalog);
    const state = sidebarState({ filterScope: ['annotations'], zoteroDescriptorTagConditions: { required: 'require' } });
    const families = new Set(matchingZoteroDescriptorTagIDs(index, state, 'references')!.references);
    const scoped = buildZoteroDescriptorTagRecords(catalog, settings, families);
    const filtered = filterZoteroDescriptorTagAssignments(scoped, qualifyingZoteroDescriptorTagIDs(index, state), itemZoteroDescriptorTagPredicate(index, state), index.owners);
    const rows = await projectZoteroDescriptorTags(filtered, templates, settings);
    const row = rows.find(row => row.id === zoteroDescriptorTagID({ name: 'Topic/A', library }))!;
    expect(row.records).toEqual({ references: ['user-12345:PARENT01'], comments: ['user-12345:COMMENT1'], attachments: ['user-12345:ATTACH01'], annotations: ['user-12345:ANNOT001'] });
    expect(row.availableRecords.annotations).toEqual(['user-12345:ANNOT001', 'user-12345:ANNOT002']);
    expect(rows.some(tag => tag.name === 'topic/a')).toBe(false);
  });
  it('counts direct membership by kind, keeps libraries distinct, and includes colored unused tags', async () => {
    const { catalog, settings, library } = taggedFixture();
    const rows = await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(catalog, settings), templates, settings);
    const row = rows.find(row => row.id === zoteroDescriptorTagID({ name: 'Topic/A', library }))!;
    expect(row.counts).toEqual({ references: 2, comments: 1, attachments: 2, annotations: 2 });
    expect(row.color).toBe('#ff0000');
    expect(row.columns).toEqual(['Topic/A', '2', '1', '2', '2']);
    expect(rows.filter(row => row.name === 'Topic/A')).toHaveLength(2);
    expect(rows.find(row => row.name === 'unused')!.counts).toEqual({ references: 0, comments: 0, attachments: 0, annotations: 0 });
    expect(rows.some(row => ['trash', 'orphan', 'image'].includes(row.name))).toBe(false);
  });

  it('unions distinct record identities within a library and groups the resulting virtual rows without mutation', async () => {
    const { catalog, settings } = taggedFixture(), before = JSON.stringify(catalog);
    const rows = await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(catalog, settings), templates, settings, { conflate: template('{{ zoteroDescriptorTag.name | downcase }}'), group: template('{{ zoteroDescriptorTag.name | split: "/" | first }}') });
    const row = rows.find(row => row.members.length === 2)!;
    expect(row.names).toEqual(['Topic/A', 'topic/a']); expect(row.color).toBe('Mixed'); expect(row.group).toBe('topic');
    expect(row.counts).toEqual({ references: 2, comments: 1, attachments: 2, annotations: 2 });
    expect(rows.filter(row => row.name === 'topic/a')).toHaveLength(2);
    expect(zoteroDescriptorTagMembers([row, row])).toHaveLength(2);
    expect(zoteroDescriptorTagRecordIDs([row, row], 'attachments')).toHaveLength(2);
    expect(JSON.stringify(catalog)).toBe(before);
  });

  it('keeps blank conflation results separate and retains native names in the template context', async () => {
    const { catalog, settings } = taggedFixture();
    settings.zoteroDescriptorTagWorkbenchColumns = [{ name: 'Members', template: '{{ zoteroDescriptorTag.names }}', content: 'list' }];
    const zoteroDescriptorTags = buildZoteroDescriptorTagRecords(catalog, settings);
    expect(await projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { conflate: template('{{ missing }}'), group: template('{{ missing }}') })).toMatchObject(zoteroDescriptorTags.map(() => ({ group: 'Ungrouped' })));
    const rows = await projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { conflate: template('{{ zoteroDescriptorTag.name | downcase }}') });
    expect(rows.find(row => row.members.length === 2)!.columns[0]).toEqual(['Topic/A', 'topic/a']);
  });

  it('conflates regex matches only within each library and groups their virtual labels with captures', async () => {
    const { catalog, settings } = taggedFixture(), before = JSON.stringify(catalog);
    const rows = await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(catalog, settings), templates, settings, {
      conflate: zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '^topic/a$', replacement: 'topic/a', flags: 'i' }),
      group: zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '^(?<prefix>[^/]+)/.*$', replacement: '$<prefix>' }), regex,
    });
    const row = rows.find(row => row.members.length === 2)!;
    expect(row).toMatchObject({ name: 'topic/a', group: 'topic', counts: { references: 2, comments: 1, attachments: 2, annotations: 2 } });
    expect(rows.filter(row => row.name === 'topic/a')).toHaveLength(2);
    expect(rows.find(row => row.name === 'unused')).toMatchObject({ group: 'Ungrouped', names: ['unused'] });
    expect(JSON.stringify(catalog)).toBe(before);
  });

  it('mixes expression modes and clears either operation without changing the other', async () => {
    const { catalog, settings } = taggedFixture(), zoteroDescriptorTags = buildZoteroDescriptorTagRecords(catalog, settings);
    const conflate = template('{{ zoteroDescriptorTag.name | downcase }}');
    const group = zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '^([^/]+).*$', replacement: '$1', flags: 'g' });
    const combined = await projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { conflate, group, regex });
    expect(combined.find(row => row.members.length === 2)!.group).toBe('topic');
    const grouped = await projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { conflate: zoteroDescriptorTagViewExpression(), group, regex });
    expect(grouped).toHaveLength(zoteroDescriptorTags.length); expect(grouped.every(row => row.members.length === 1)).toBe(true);
    const conflated = await projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { conflate, group: zoteroDescriptorTagViewExpression(), regex });
    expect(conflated).toHaveLength(combined.length); expect(conflated.every(row => row.group === '')).toBe(true);
  });

  it('keeps empty regex labels separate and handles global replacements without state leaking between names', async () => {
    expect(zoteroDescriptorTagRegexLabels(['a-a', 'a-a', 'b'], zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: 'a', replacement: 'x', flags: 'g' }))).toEqual(['x-x', 'x-x', '']);
    const { catalog, settings } = taggedFixture(), zoteroDescriptorTags = buildZoteroDescriptorTagRecords(catalog, settings);
    const rows = await projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { conflate: zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '^.*$', replacement: '' }), regex });
    expect(rows).toHaveLength(zoteroDescriptorTags.length); expect(rows.every(row => row.members.length === 1)).toBe(true);
    await expect(projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { group: zoteroDescriptorTagViewExpression({ mode: 'regex', pattern: '[' }), regex })).rejects.toThrow();
    await expect(projectZoteroDescriptorTags(zoteroDescriptorTags, templates, settings, { signal: AbortSignal.abort() })).rejects.toThrow();
  });

  it('filters scope and assignment types without inherited membership', () => {
    const { catalog, settings } = taggedFixture();
    const scoped = buildZoteroDescriptorTagRecords(catalog, settings, new Set(['user-12345:SOLOFILE']));
    expect(scoped).toHaveLength(1); expect(scoped[0]!.records.references).toEqual(['user-12345:SOLOFILE']);
    expect(scoped[0]!.records.annotations).toEqual([]);
    expect(buildZoteroDescriptorTagRecords(catalog, settings, undefined, 'automatic').map(zoteroDescriptorTag => zoteroDescriptorTag.name)).toEqual(['topic/a']);
    expect(buildZoteroDescriptorTagRecords(catalog, settings, undefined, 'manual').some(zoteroDescriptorTag => zoteroDescriptorTag.name === 'topic/a')).toBe(false);
  });

  it('retains available assignment identities before scope filtering, including empty types and conflated duplicates', async () => {
    const { catalog, settings } = taggedFixture();
    const scoped = buildZoteroDescriptorTagRecords(catalog, settings, new Set(['user-12345:SOLOFILE']));
    const rows = await projectZoteroDescriptorTags(scoped, templates, settings);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.records).toEqual({ references: ['user-12345:SOLOFILE'], attachments: ['user-12345:SOLOFILE'], comments: [], annotations: [] });
    expect(rows[0]!.availableRecords.comments).toEqual(['user-12345:COMMENT1']);
    expect(rows[0]!.availableRecords.annotations).toEqual(['user-12345:ANNOT001', 'user-12345:ANNOT002']);
    expect(rows[0]!.availableRecords.references).not.toContain('group-7:GROUP001');
    const unions = await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(catalog, settings, new Set(['user-12345:PARENT01'])), templates, settings,
      { conflate: template('{{ zoteroDescriptorTag.name | downcase }}') });
    expect(unions[0]!.availableRecords.attachments).toHaveLength(2);
    expect(unions[0]!.records.attachments).toEqual(['user-12345:ATTACH01']);
    const automatic = buildZoteroDescriptorTagRecords(catalog, settings, new Set(['user-12345:PARENT01']), 'automatic');
    expect(automatic[0]!.availableRecords.references).toEqual(['user-12345:PARENT01']);
    expect(automatic[0]!.availableRecords.comments).toEqual([]);
  });

  it('does not restore globally excluded Zotero descriptor tag names through color settings', () => {
    const { catalog, settings } = taggedFixture();
    settings.globalFilters.zoteroDescriptorTags.exclusions.rules = [{ field: 'zoteroDescriptorTag', predicate: 'equals', value: 'Topic/A' }];
    const filtered = buildCatalog(catalog.items, catalog.collections, settings); filtered.zoteroDescriptorTagLibraries = catalog.zoteroDescriptorTagLibraries;
    expect(buildZoteroDescriptorTagRecords(filtered, settings).some(zoteroDescriptorTag => zoteroDescriptorTag.name === 'Topic/A')).toBe(false);
  });

  it('resolves HTTP personal library aliases and distinguishes unavailable colors', () => {
    const { catalog, settings } = taggedFixture();
    catalog.zoteroDescriptorTagLibraries = [{ library: { type: 'user', id: 0 }, colors: [{ name: 'Topic/A', color: '#ff0000' }] }];
    const zoteroDescriptorTags = buildZoteroDescriptorTagRecords(catalog, settings);
    expect(zoteroDescriptorTags.filter(zoteroDescriptorTag => zoteroDescriptorTag.name === 'Topic/A')).toHaveLength(2);
    expect(zoteroDescriptorTags.find(zoteroDescriptorTag => zoteroDescriptorTag.library.type === 'user' && zoteroDescriptorTag.name === 'Topic/A')!.color).toBe('#ff0000');
    expect(zoteroDescriptorTags.find(zoteroDescriptorTag => zoteroDescriptorTag.library.type === 'group')!.color).toBe('Unavailable');
  });

  it('searches tag fields, numeric counts, Boolean expressions and original union members through the shared query grammar', async () => {
    const { catalog, settings } = taggedFixture();
    const rows = await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(catalog, settings), templates, settings, { conflate: template('{{ zoteroDescriptorTag.name | downcase }}') });
    const records = zoteroDescriptorTagSearchRecords(rows), union = rows.find(row => row.members.length === 2)!;
    expect(searchZoteroDescriptorTags(records, 'names:/^Topic\\/A$/ references:>=2 childNotes:>0 attachments:=2 annotations:=2', 'filters').matches).toEqual([union.id]);
    expect(searchZoteroDescriptorTags(records, 'name:topic/a -references:>=2', 'filters').matches).toEqual(rows.filter(row => row.name === 'topic/a' && row.counts.references < 2).map(row => row.id));
    expect(searchZoteroDescriptorTags(records, 'color:Mixed OR name:unused', 'filters').matches).toEqual(rows.filter(row => row.color === 'Mixed' || row.name === 'unused').map(row => row.id));
    expect(searchZoteroDescriptorTags(records, 'library:group-7 name:topic/a', 'filters').matches).toHaveLength(1);
    expect(searchZoteroDescriptorTags(records, 'references:2', 'filters').matches).toEqual([union.id]);
    expect(searchZoteroDescriptorTags(records, '-[color]', 'filters').matches).toHaveLength(1);
    expect(() => searchZoteroDescriptorTags(records, 'unknown:foo', 'filters')).toThrow('Unknown or unavailable field');
    expect(() => searchZoteroDescriptorTags(records, 'references:>=many', 'filters')).toThrow('Comparison requires');
    expect(() => searchZoteroDescriptorTags(records, 'name:/[/', 'filters')).toThrow();
  });

  it('uses shared word and phrase text search semantics and preserves query validation on empty tables', async () => {
    const { catalog, settings } = taggedFixture();
    const rows = await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(catalog, settings), templates, settings);
    const records = zoteroDescriptorTagSearchRecords(rows);
    expect(searchZoteroDescriptorTags(records, 'topic "group-7"', 'text').matches).toHaveLength(1);
    expect(searchZoteroDescriptorTags(records, 'unused "topic"', 'text').matches).toEqual([]);
    expect(searchZoteroDescriptorTags(records, 'name:unused', 'text').matches).toEqual([]);
    expect(searchZoteroDescriptorTags([], 'references:>=2', 'filters').matches).toEqual([]);
    expect(() => searchZoteroDescriptorTags([], 'wrong:field', 'filters')).toThrow();
  });

  it('loads tag settings lazily and refreshes them together with the shared catalog', async () => {
    let loads = 0, colors = 0;
    const session = new WorkbenchSession(async () => { loads++; return { catalog: {}, source: { loadZoteroDescriptorTagLibraries: async () => { colors++; return []; } } } as unknown as WorkbenchSnapshot; }, async () => []);
    await session.ensure('references'); expect(colors).toBe(0);
    await session.ensure('zoteroDescriptorTags'); await session.ensure('zoteroDescriptorTags'); expect(loads).toBe(1); expect(colors).toBe(1);
    await session.refresh(); expect(loads).toBe(2); expect(colors).toBe(2); expect(session.snapshot!.referenceRows).toEqual([]);
  });
});
