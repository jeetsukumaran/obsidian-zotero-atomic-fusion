import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectItemCatalog } from '../src/workbench/items';
import { projectAnnotationCatalog, projectReferenceCatalog, WorkbenchFlags } from '../src/workbench/model';
import type { ZoteroRecord } from '../src/types';
import { searchWorkbench } from '../src/workbench/query';
import { projectQueryGraph } from '../src/workbench/query-data';
import { searchQueryFilters } from '../src/workbench/query-filters';
import { projectReferences } from '../src/workbench/reference-search';
import { buildZoteroDescriptorTagIndex, clearSidebarFilters, itemZoteroDescriptorTagPredicate, matchingZoteroDescriptorTagIDs, matchingReferenceInclusions, sidebarState, zoteroDescriptorTagNames, ZOTERO_DESCRIPTOR_TAG_SOURCES, FILTER_SCOPES } from '../src/workbench/scope';
import { filterNames } from '../src/workbench/name-search';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

async function sample(prepare?: (records: ZoteroRecord[]) => void) {
  const { records, collections, settings } = itemFixture();
  records.find(item => item.key === 'SOLONOTE')!.data.tags = [{ tag: 'Standalone note tag' }];
  prepare?.(records);
  const group = records.map(record => ({ ...structuredClone(record), library: { type: 'group' as const, id: 9, name: 'Group' } }));
  group.find(item => item.key === 'PARENT01')!.data.tags = [{ tag: 'Group tag' }];
  const catalog = buildCatalog([...records, ...group], collections, settings), templates = new Templates(new MemoryVault());
  const references = projectReferences(catalog), index = buildZoteroDescriptorTagIndex(catalog);
  const rows = {
    references: await projectReferenceCatalog(catalog, settings, templates, references),
    annotations: await projectAnnotationCatalog(catalog, settings, templates, references),
    comments: await projectItemCatalog(catalog, 'comments', settings, templates, references),
    attachments: await projectItemCatalog(catalog, 'attachments', settings, templates, references),
  };
  return { catalog, references, index, rows, graph: projectQueryGraph(catalog, text => text) };
}

it('persists independent library, collection, browser, filter, and disclosure choices including empty scopes', () => {
  const state = sidebarState({ libraries: [], collection: 'group-9:COLLECT2', collectionSearch: '/Ecology/i', descendants: false, zoteroDescriptorTagSources: ['notes'], filterScope: [],
    zoteroDescriptorTagConditions: { ['__proto__']: 'include', 'Concept >': 'exclude', required: 'require' }, zoteroDescriptorTagSearch: '/Concept/i', collapsed: ['libraries', 'filter-scope'], collectionExpansion: { 'group-9:': false } });
  expect(sidebarState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  expect(sidebarState().libraries).toBeUndefined();
  expect(sidebarState({ collapsed: [] }).expandedSections).toEqual([]);
  expect(sidebarState().collapsed).toEqual(['libraries', 'collections', 'zotero-descriptor-tag-sources', 'filter-scope']);
  expect(sidebarState({ collapsed: [] }).collapsed).toEqual([]);
  expect(sidebarState({ inclusions: ['notes', 'bad', 'notes'] }).inclusions).toEqual(['notes']);
  expect(sidebarState().filterScope).toEqual(['references', 'annotations', 'attachments', 'notes']);
  expect(sidebarState().zoteroDescriptorTagSources).toEqual(['references', 'annotations', 'attachments', 'notes']);
  expect(ZOTERO_DESCRIPTOR_TAG_SOURCES.references).toBe('References');
  expect(FILTER_SCOPES.references).toBe('References');
  expect(sidebarState({ libraries: ['user-1:', 7, 'user-1:'], zoteroDescriptorTagSources: ['unknown'], filterScope: ['annotations', 'bad'], zoteroDescriptorTagConditions: { tag: 'bad' } }))
    .toMatchObject({ libraries: ['user-1:'], zoteroDescriptorTagSources: [], filterScope: ['annotations'], zoteroDescriptorTagConditions: {} });
});

it('matches any native member of a conflated condition and preserves presentation when filters are cleared', async () => {
  const { rows, index } = await sample(records => {
    records.find(item => item.key === 'PARENT01')!.data.tags = [{ tag: 'beta' }];
    records.find(item => item.key === 'ANNOT001')!.data.tags = [{ tag: 'alpha' }];
    records.find(item => item.key === 'ANNOT002')!.data.tags = [{ tag: 'beta' }];
  });
  const state = sidebarState({ filterScope: ['references', 'annotations'], expandedSections: ['zotero-descriptor-tag-group'],
    zoteroDescriptorTagGrouping: { template: '{{ zoteroDescriptorTag.name }}' },
    zoteroDescriptorTagConditionGroups: [{ id: 'pair', label: 'Both', names: ['alpha', 'beta'], condition: 'require' }] });
  const annotations = rows.annotations.filter(row => row.library === 'user-12345:');
  expect(annotations.filter(itemZoteroDescriptorTagPredicate(index, state))).toHaveLength(2);
  expect(matchingZoteroDescriptorTagIDs(index, state, 'references')!.references).toContain('user-12345:PARENT01');
  state.zoteroDescriptorTagConditionGroups[0]!.condition = 'include';
  expect(annotations.filter(itemZoteroDescriptorTagPredicate(index, state))).toHaveLength(2);
  state.zoteroDescriptorTagConditionGroups[0]!.condition = 'require';
  state.zoteroDescriptorTagConditions.missing = 'require';
  expect(annotations.filter(itemZoteroDescriptorTagPredicate(index, state))).toHaveLength(0);
  delete state.zoteroDescriptorTagConditions.missing;
  state.zoteroDescriptorTagConditionGroups[0]!.condition = 'exclude';
  expect(annotations.filter(itemZoteroDescriptorTagPredicate(index, state))).toHaveLength(0);
  expect(matchingZoteroDescriptorTagIDs(index, state, 'references')!.references).not.toContain('user-12345:PARENT01');
  const restored = sidebarState(JSON.parse(JSON.stringify(state)));
  expect(restored).toEqual(state);
  const cleared = clearSidebarFilters(restored);
  expect(cleared.zoteroDescriptorTagConditionGroups).toEqual([]);
  expect(cleared.zoteroDescriptorTagGrouping.template).toBe('{{ zoteroDescriptorTag.name }}');
  expect(cleared.expandedSections).toEqual(['zotero-descriptor-tag-group']);
});

it('intersects checked Reference inclusions with each other and with both search modes', async () => {
  const { rows, references, index, graph } = await sample(records => {
    const library = records[0]!.library;
    records.push({ key: 'NOTEONLY', version: 1, library, data: { itemType: 'book', title: 'Note only' } },
      { key: 'CHILDNEW', version: 1, library, data: { itemType: 'note', parentItem: 'NOTEONLY', note: '<p>Child</p>' } },
      { key: 'SOLOANNO', version: 1, library, data: { itemType: 'annotation', parentItem: 'SOLOFILE', annotationType: 'highlight', annotationText: 'Standalone annotation' } });
  });
  const state = sidebarState();
  expect(matchingReferenceInclusions(index, state.inclusions)).toBeUndefined();
  state.inclusions = ['notes'];
  expect(matchingReferenceInclusions(index, state.inclusions)).toContain('user-12345:NOTEONLY');
  state.inclusions = ['notes', 'attachments', 'annotations'];
  const inclusionReferenceIDs = matchingReferenceInclusions(index, state.inclusions)!;
  expect(inclusionReferenceIDs.sort()).toEqual(['group-9:PARENT01', 'user-12345:PARENT01']);
  const query = { text: '', rules: [], join: 'all' as const, inclusionReferenceIDs, libraries: ['user-12345:'] };
  expect(searchWorkbench(rows.references, references, query).matches).toEqual(['user-12345:PARENT01']);
  expect(searchQueryFilters(rows.references, references, graph, query).matches).toEqual(['user-12345:PARENT01']);
  expect(searchWorkbench(rows.references, references, { ...query, text: 'evolution' }).matches).toEqual(['user-12345:PARENT01']);
  expect(searchQueryFilters(rows.references, references, graph, { ...query, text: 'title:evolution' }).matches).toEqual(['user-12345:PARENT01']);
  expect(searchWorkbench(rows.references, references, { ...query, referenceIDs: ['user-12345:NOTEONLY'], text: 'note', engine: 'zotero' }).matches).toEqual([]);
  state.inclusions = ['annotations'];
  expect(matchingReferenceInclusions(index, state.inclusions)).toContain('user-12345:SOLOFILE');
  state.inclusions = ['attachments'];
  expect(matchingReferenceInclusions(index, state.inclusions)).not.toContain('user-12345:SOLOFILE');
});

it('filters enabled child classes individually without inheriting Reference tags', async () => {
  const { rows, index } = await sample();
  const annotations = rows.annotations.filter(row => row.library === 'user-12345:');
  const comments = rows.comments.filter(row => row.library === 'user-12345:');
  const state = sidebarState({ zoteroDescriptorTagConditions: { theory: 'include' } });
  const shown = () => annotations.filter(itemZoteroDescriptorTagPredicate(index, state)).map(row => row.queryRecordID);
  expect(shown()).toEqual(['user-12345:ANNOT001']);
  expect(comments.filter(itemZoteroDescriptorTagPredicate(index, state))).toEqual([]);
  state.filterScope = ['references', 'notes'];
  expect(shown()).toEqual(annotations.map(row => row.queryRecordID));
  state.filterScope = ['references', 'annotations', 'notes'];
  state.zoteroDescriptorTagConditions = { islands: 'include' };
  expect(shown()).toEqual([]);
  expect(comments.filter(itemZoteroDescriptorTagPredicate(index, state))).toEqual([]);
  state.filterScope = ['annotations', 'notes'];
  expect(shown()).toEqual([]);
  state.zoteroDescriptorTagConditions = { question: 'include' };
  expect(comments.filter(itemZoteroDescriptorTagPredicate(index, state)).map(row => row.id)).toEqual(['user-12345:COMMENT1']);
  state.filterScope = ['annotations'];
  expect(comments.filter(itemZoteroDescriptorTagPredicate(index, state))).toEqual(comments);
  state.zoteroDescriptorTagConditions = {};
  expect(shown()).toEqual(annotations.map(row => row.queryRecordID));
});

it('combines include, require, and exclude on each child without borrowing tags', async () => {
  const { rows, index } = await sample(records => {
    records.find(item => item.key === 'ANNOT001')!.data.tags = [{ tag: 'theory' }, { tag: 'islands' }];
  });
  const state = sidebarState({ zoteroDescriptorTagConditions: { theory: 'include', missing: 'include', islands: 'require' } });
  const shown = () => rows.annotations.filter(itemZoteroDescriptorTagPredicate(index, state)).map(row => row.queryRecordID);
  expect(shown()).toEqual(['user-12345:ANNOT001', 'group-9:ANNOT001']);
  state.zoteroDescriptorTagConditions.theory = 'require'; delete state.zoteroDescriptorTagConditions.missing;
  expect(shown()).toEqual(['user-12345:ANNOT001', 'group-9:ANNOT001']);
  state.zoteroDescriptorTagConditions.question = 'require'; expect(shown()).toEqual([]);
  state.zoteroDescriptorTagConditions = { theory: 'exclude' };
  expect(shown()).toEqual(['user-12345:ANNOT002', 'group-9:ANNOT002']);
  state.zoteroDescriptorTagConditions.islands = 'exclude';
  expect(shown()).toEqual(['user-12345:ANNOT002', 'group-9:ANNOT002']);
});

it('discovers attachment tags and applies attachment scope without exposing embedded image tags', async () => {
  const { catalog, rows } = await sample();
  catalog.items.find(item => item.key === 'ATTACH01' && item.library?.type === 'user')!.data.tags = [{ tag: 'PDF tag' }];
  catalog.items.find(item => item.key === 'EMBED001')!.data.tags = [{ tag: 'Image asset tag' }];
  const index = buildZoteroDescriptorTagIndex(catalog), state = sidebarState({ zoteroDescriptorTagConditions: { 'PDF tag': 'include' } });
  expect(zoteroDescriptorTagNames(index, rows.references, {}, ['attachments'])).toEqual(['PDF tag']);
  expect(matchingZoteroDescriptorTagIDs(index, state, 'references')?.rows).toContain('user-12345:PARENT01');
  const attachments = rows.attachments.filter(row => row.group === 'user-12345:PARENT01');
  expect(attachments.filter(itemZoteroDescriptorTagPredicate(index, state)).map(row => row.id)).toEqual(['user-12345:ATTACH01']);
  state.filterScope = ['references'];
  expect(attachments.filter(itemZoteroDescriptorTagPredicate(index, state))).toEqual(attachments);
  state.filterScope.push('attachments'); state.zoteroDescriptorTagConditions = { islands: 'require' };
  expect(attachments.filter(itemZoteroDescriptorTagPredicate(index, state))).toEqual([]);
});

describe.each(['references', 'annotations', 'comments', 'attachments'] as const)('%s scope', kind => {
  it('intersects multiple libraries, collections, bounded pools, and tag conditions in both search modes', async () => {
    const { rows, references, index, graph } = await sample();
    const selected = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    const state = sidebarState({ filterScope: ['references'], zoteroDescriptorTagConditions: { islands: 'include' } });
    const query = { text: '', rules: [], join: 'all' as const, libraries: ['user-12345:', 'group-9:'], zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, kind) };
    for (const run of [searchWorkbench, (items: typeof rows[typeof kind], refs: typeof references, q: typeof query) => searchQueryFilters(items, refs, graph, q)]) {
      expect(run(rows[kind], references, query).matches).toEqual(selected);
      expect(run(rows[kind], references, { ...query, libraries: [] }).matches).toEqual([]);
      expect(run(rows[kind], references, { ...query, collections: [] }).matches).toEqual([]);
      expect(run(rows[kind], references, { ...query, collections: ['user-12345:COLLECT2'], pool: selected.slice(0, 1) }).matches).toEqual(selected.slice(0, 1));
    }
  });
  it('requires every = tag on one item, and applies + and exclusions in both search modes', async () => {
    const { rows, references, index, graph } = await sample(records => {
      records.find(item => item.key === 'ANNOT001')!.data.tags = [{ tag: 'theory' }, { tag: 'islands' }, { tag: 'extra' }];
    });
    const family = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    const state = sidebarState({ filterScope: ['annotations'], zoteroDescriptorTagConditions: { islands: 'require', theory: 'require', extra: 'include' } });
    const check = (expected: string[]) => {
      const query = { text: '', join: 'all' as const, rules: [], libraries: ['user-12345:'], zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, kind) };
      expect(searchWorkbench(rows[kind], references, query).matches).toEqual(expected);
      expect(searchQueryFilters(rows[kind], references, graph, query).matches).toEqual(expected);
    };
    check(kind === 'annotations' ? family.slice(0, 1) : family);
    state.zoteroDescriptorTagConditions.missing = 'require'; check([]);
    delete state.zoteroDescriptorTagConditions.missing;
    state.zoteroDescriptorTagConditions.extra = 'exclude'; check([]);
    state.filterScope = []; check([]);
  });
  it('matches any selected tag in the selected Reference-family record types, with exclusions taking precedence', async () => {
    const { rows, references, index, graph } = await sample();
    const state = sidebarState({ filterScope: ['annotations'], zoteroDescriptorTagConditions: { theory: 'include', missing: 'include' } });
    const run = () => searchQueryFilters(rows[kind], references, graph, { text: '', join: 'all', rules: [], libraries: ['user-12345:'], zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, kind) }).matches;
    const family = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    expect(run()).toEqual(kind === 'annotations' ? family.slice(0, 1) : family);
    state.filterScope = ['references']; expect(run()).toEqual([]);
    state.filterScope = ['notes']; state.zoteroDescriptorTagConditions = { question: 'include' }; expect(run().length).toBeGreaterThan(0);
    state.filterScope = ['annotations', 'notes']; state.zoteroDescriptorTagConditions.theory = 'exclude'; expect(run()).toEqual(kind === 'annotations' ? [] : kind === 'comments' ? family.slice(0, 1) : family);
    state.zoteroDescriptorTagConditions = { theory: 'include' }; state.filterScope = []; expect(run()).toEqual([]);
  });
});

describe.each([
  ['annotations', 'annotations', 'ANNOT001'],
  ['comments', 'notes', 'COMMENT1'],
  ['attachments', 'attachments', 'ATTACH01'],
] as const)('%s individual tag matching', (kind, filterScope, matchingKey) => {
  it('rejects untagged siblings in both search modes and every action target, including after state restoration', async () => {
    const { rows, references, index, graph } = await sample(records => {
      records.find(item => item.key === matchingKey)!.data.tags = [{ tag: 'formalization' }, { tag: 'islands' }];
    });
    const state = sidebarState(JSON.parse(JSON.stringify(sidebarState({ zoteroDescriptorTagConditions: { formalization: 'include', islands: 'require' } }))));
    const matchingRow = rows[kind].find(row => (row.queryRecordID ?? row.id) === `user-12345:${matchingKey}`)!;
    const query = { text: '', rules: [], join: 'all' as const, libraries: ['user-12345:'], zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, kind) };
    const flags = new WorkbenchFlags(), contexts = new Map(rows[kind].map(row => [row.id, row]));
    const selected = new Set(contexts.keys()); flags.flag(selected, true);
    for (const result of [searchWorkbench(rows[kind], references, query), searchQueryFilters(rows[kind], references, graph, query)]) {
      expect(result.matches).toEqual([matchingRow.id]);
      expect(result.referenceMatches).toEqual(['user-12345:PARENT01']);
      for (const target of ['all-filtered', 'mouse-selected', 'flagged'] as const) {
        expect(flags.targets(result.matches, contexts, target, selected)).toEqual([matchingRow]);
      }
      expect(flags.targets(result.matches, contexts, 'unflagged', selected)).toEqual([]);
      const subset = new WorkbenchFlags(result.matches);
      expect(subset.visible(rows[kind].map(row => row.id), 'all')).toEqual([matchingRow.id]);
    }
    expect(searchWorkbench(rows[kind], references, { ...query, text: 'island' }).matches).toEqual([matchingRow.id]);
    expect(searchWorkbench(rows[kind], references, { ...query, text: 'island', engine: 'zotero', referenceIDs: ['user-12345:PARENT01'] }).matches).toEqual([matchingRow.id]);
    expect(searchQueryFilters(rows[kind], references, graph, { ...query, text: 'reference.title:island' }).matches).toEqual([matchingRow.id]);
    flags.flag(selected, false);
    expect(flags.targets([matchingRow.id], contexts, 'unflagged', selected)).toEqual([matchingRow]);
    expect(rows[kind].filter(row => row.library === 'user-12345:').filter(itemZoteroDescriptorTagPredicate(index, state))).toEqual([matchingRow]);
    state.filterScope = state.filterScope.filter(scope => scope !== filterScope);
    // Keep the family qualified through its Reference tag while disabling the individual check.
    state.zoteroDescriptorTagConditions = { islands: 'include' };
    const all = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    expect(searchWorkbench(rows[kind], references, { ...query, zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, kind) }).matches).toEqual(all);
  });
});

it('does not combine required tags across items and restricts exclusions to the affected level', async () => {
  const { rows, references, index, graph } = await sample();
  const state = sidebarState({ zoteroDescriptorTagConditions: { theory: 'require', question: 'require' } });
  for (const kind of ['references', 'annotations', 'comments', 'attachments'] as const) {
    const run = () => {
      const query = { text: '', rules: [], join: 'all' as const, libraries: ['user-12345:'], zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, kind) };
      return [searchWorkbench(rows[kind], references, query), searchQueryFilters(rows[kind], references, graph, query)];
    };
    for (const result of run()) expect(result.matches).toEqual([]);
    state.zoteroDescriptorTagConditions = { islands: 'include', theory: 'exclude' };
    for (const result of run()) {
      expect(result.referenceMatches).toEqual(['user-12345:PARENT01']);
      expect(result.matches).toEqual(kind === 'references' ? ['user-12345:PARENT01'] : []);
    }
    state.zoteroDescriptorTagConditions = { theory: 'include', islands: 'exclude' };
    for (const result of run()) { expect(result.matches).toEqual([]); expect(result.referenceMatches).toEqual([]); }
    state.zoteroDescriptorTagConditions = { theory: 'require', question: 'require' };
  }
});

it('checks standalone attachments as items while retaining their Reference matches and disabled-class behavior', async () => {
  const { rows, references, index, graph } = await sample(records => {
    records.find(item => item.key === 'SOLOFILE')!.data.tags = [{ tag: 'standalone-tag' }];
    const annotation = structuredClone(records.find(item => item.key === 'ANNOT001')!);
    annotation.key = 'SOLOANN1'; annotation.data.key = annotation.key; annotation.data.parentItem = 'SOLOFILE'; records.push(annotation);
  });
  const state = sidebarState({ zoteroDescriptorTagConditions: { theory: 'include' } });
  const query = () => ({ text: '', rules: [], join: 'all' as const, libraries: ['user-12345:'], zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(index, state, 'attachments') });
  for (const result of [searchWorkbench(rows.attachments, references, query()), searchQueryFilters(rows.attachments, references, graph, query())]) {
    expect(result.matches).toEqual([]);
    expect(result.referenceMatches).toContain('user-12345:SOLOFILE');
  }
  expect(matchingZoteroDescriptorTagIDs(index, state, 'references')?.rows).toContain('user-12345:SOLOFILE');
  state.zoteroDescriptorTagConditions = { 'standalone-tag': 'include' };
  for (const result of [searchWorkbench(rows.attachments, references, query()), searchQueryFilters(rows.attachments, references, graph, query())]) {
    expect(result.matches).toEqual(['user-12345:SOLOFILE']);
  }
  state.zoteroDescriptorTagConditions = { theory: 'include' };
  state.filterScope = ['annotations'];
  expect(searchWorkbench(rows.attachments, references, { ...query(), text: 'Standalone file' }).matches).toEqual(['user-12345:SOLOFILE']);
  expect(searchQueryFilters(rows.attachments, references, graph, { ...query(), text: 'reference.title:"Standalone file"' }).matches).toEqual(['user-12345:SOLOFILE']);
  state.filterScope = []; state.zoteroDescriptorTagConditions = { theory: 'exclude' };
  expect(searchWorkbench(rows.attachments, references, query()).matches).toEqual([]);
  state.zoteroDescriptorTagConditions = {};
  expect(matchingZoteroDescriptorTagIDs(index, state, 'attachments')).toBeUndefined();
});

it('keeps tag discovery independent of filter scope and tag conditions, while respecting the library, collection, and pool', async () => {
  const { rows, index } = await sample();
  const names = zoteroDescriptorTagNames(index, rows.annotations.slice(0, 1), { libraries: ['user-12345:'] }, ['references', 'notes']);
  expect(names).toEqual(['evolution', 'islands', 'question']);
  expect(zoteroDescriptorTagNames(index, rows.references, { libraries: [] }, ['references'])).toEqual([]);
  expect(zoteroDescriptorTagNames(index, rows.references, { collections: [] }, ['references'])).toEqual([]);
  expect(zoteroDescriptorTagNames(index, rows.annotations, { libraries: ['group-9:'] }, ['references'])).toEqual(['Group tag']);
  const state = sidebarState({ zoteroDescriptorTagSources: [], filterScope: ['annotations'], zoteroDescriptorTagConditions: { theory: 'include' } });
  expect(matchingZoteroDescriptorTagIDs(index, state, 'comments')?.rows).toContain('user-12345:COMMENT2');
});

it('includes standalone note tags as Reference tags, and excludes them from Child notes filter scope', async () => {
  const { index, rows } = await sample();
  expect(zoteroDescriptorTagNames(index, rows.references.filter(row => row.id === 'user-12345:SOLONOTE'), {}, ['notes'])).toContain('Standalone note tag');
  const state = sidebarState({ filterScope: ['notes'], zoteroDescriptorTagConditions: { 'Standalone note tag': 'include' } });
  expect(matchingZoteroDescriptorTagIDs(index, state, 'references')?.rows).not.toContain('user-12345:SOLONOTE');
  state.filterScope = ['references']; expect(matchingZoteroDescriptorTagIDs(index, state, 'references')?.rows).toContain('user-12345:SOLONOTE');
});

it('omits deleted families, orphaned records, and embedded images from tag discovery and matching', () => {
  const { catalog } = itemFixture();
  catalog.items.find(item => item.key === 'PARENT01')!.data.deleted = true;
  const index = buildZoteroDescriptorTagIndex(catalog);
  expect(index.owners.has('user-12345:ANNOT001')).toBe(false);
  expect(index.owners.has('user-12345:COMMENT1')).toBe(false);
  expect(index.owners.has('user-12345:EMBED001')).toBe(false);
});

it('searches Zotero descriptor tag names fuzzily or by regex without changing literal tag identities', () => {
  const names = ['Concept > Population biology', 'Concept > Ecology', 'Café methods', '<b>literal</b>', '__proto__'];
  expect(filterNames(names, 'cncpt > ecl')).toEqual(['Concept > Ecology']);
  expect(filterNames(names, 'cafe')).toEqual(['Café methods']);
  expect(filterNames(names, '/^Concept >.*biology$/')).toEqual([names[0]]);
  expect(filterNames(names, '/CONCEPT/i')).toEqual(names.slice(0, 2));
  expect(filterNames(names, '__proto__')).toEqual(['__proto__']);
  expect(() => filterNames(names, '/[/')).toThrow();
  expect(() => filterNames(names, '/Concept/ OR /Café/')).toThrow('one regular expression');
});


it('searches collection names by literal text or regex, without fuzzy subsequences', () => {
  const names = ['Ecology', 'Island biogeography', 'Nested collection', 'Café methods'];
  expect(filterNames(names, 'ISLAND', 'text')).toEqual(['Island biogeography']);
  expect(filterNames(names, 'islnd', 'text')).toEqual([]);
  expect(filterNames(names, 'cafe', 'text')).toEqual(['Café methods']);
  expect(filterNames(names, '/^(Island|Nested)/', 'text')).toEqual(names.slice(1, 3));
  expect(() => filterNames(names, '/[/', 'text')).toThrow();
});

it('loads and validates the shared maximum default sidebar width', () => {
  expect(defaultSettings().maximumDefaultSidebarWidth).toBe(320);
  for (const width of [180, 260, 600]) expect(loadSettings({ maximumDefaultSidebarWidth: width }).maximumDefaultSidebarWidth).toBe(width);
  for (const width of [0, 179, 601, NaN, Infinity, 250.5]) expect(loadSettings({ maximumDefaultSidebarWidth: width }).maximumDefaultSidebarWidth).toBe(320);
});
