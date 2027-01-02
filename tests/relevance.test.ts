import { describe, expect, it } from 'vitest';
import { compileQuery, parseQuery, type QueryRecord } from '../packages/query-filters/src';
import { matchText, parseSearch, queryMatchEvidence } from '../src/workbench/text-search';
import { searchZoteroDescriptorTags } from '../src/workbench/zotero-descriptor-tag-search';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectReferenceCatalog } from '../src/workbench/model';
import { projectReferences } from '../src/workbench/reference-search';
import { projectQueryGraph } from '../src/workbench/query-data';
import { searchQueryFilters } from '../src/workbench/query-filters';
import { searchWorkbench } from '../src/workbench/query';
import { fixture, MemoryVault } from './fixtures';

const record = (id: string, fields: Record<string, string[]>): QueryRecord => ({ id, kind: 'record', fields, textFields: fields, text: Object.values(fields).flat(), relations: {} });
const score = (fields: Record<string, string>, text = 'ecology', similar = false) => matchText(fields, parseSearch(text), similar)!.relevance!;

describe('workbench relevance', () => {
  it('ranks identity and whole-word matches above incidental text and similar spellings', () => {
    expect(score({ title: 'Ecology' })).toBeGreaterThan(score({ title: 'Tropical ecology' }));
    expect(score({ title: 'Tropical ecology' })).toBeGreaterThan(score({ title: 'Paleoecology' }));
    expect(score({ title: 'Tropical ecology' })).toBeGreaterThan(score({ abstractNote: 'Ecology' }));
    expect(score({ abstractNote: 'Ecology' })).toBeGreaterThan(score({ title: 'Ecology' }, 'ecoloy', true));
    expect(score({ citationkey: 'cover2006elements' }, 'cover2006elements')).toBeGreaterThan(score({ title: 'cover2006elements' }, 'cover2006elements'));
  });

  it('uses the strongest field independently of field ordering and repeated metadata', () => {
    const first = score({ abstractNote: 'ecology', title: 'ecology' });
    expect(score({ title: 'ecology', abstractNote: 'ecology' })).toBe(first);
    expect(score({ title: 'ecology', 'reference.title': 'ecology', note: 'ecology ecology ecology' })).toBe(score({ title: 'ecology' }));
    expect(score({ title: 'island ecology' }, 'island ecology')).toBeGreaterThan(score({ title: 'island', abstractNote: 'ecology' }, 'island ecology'));
  });

  it('collects successful Boolean branches and related fields without ranking excluded branches', () => {
    const root = record('root', { title: ['Ecology'], abstractnote: ['ecology'] });
    const nodes = [root];
    const run = (text: string) => queryMatchEvidence(compileQuery(parseQuery(text), nodes, { allEvidence: true })(root).evidence);
    expect(run('abstractnote:ecology OR title:ecology').relevance).toBe(run('title:ecology OR abstractnote:ecology').relevance);
    expect(run('title:ecology').relevance).toBe(run('title:ecology -title:missing').relevance);
    expect(run('-title:missing').relevance).toBeUndefined();
    expect(run('title:ecology OR (title:ecology title:missing)').relevance).toBe(run('title:ecology').relevance);
    const children = [record('child1', { abstractnote: ['ecology'] }), record('child2', { title: ['ecology'] })];
    root.relations.child = children.map(child => child.id);
    const related = () => queryMatchEvidence(compileQuery(parseQuery('child:ecology'), [root, ...children], { allEvidence: true })(root).evidence).relevance;
    const forward = related(); root.relations.child.reverse(); expect(related()).toBe(forward);
  });

  it('preserves unknown and negation results while collecting more evidence', () => {
    const root = record('root', { title: ['Ecology'] }); root.unavailable = ['content'];
    for (const text of ['title:ecology OR content:ecology', 'title:ecology content:ecology', '-content:ecology', 'title:missing OR content:ecology']) {
      const ast = parseQuery(text);
      expect(compileQuery(ast, [root], { allEvidence: true })(root).matched).toBe(compileQuery(ast, [root])(root).matched);
    }
  });

  it('returns descriptor-tag evidence and no artificial score for count or exclusion filters', () => {
    const records = [record('exact', { name: ['ecology'], names: ['ecology'], references: ['2'] }), record('partial', { name: ['island ecology'], names: ['island ecology'], references: ['3'] })];
    for (const syntax of ['text', 'filters'] as const) {
      const result = searchZoteroDescriptorTags(records, 'ecology', syntax);
      expect(result.matches).toEqual(['exact', 'partial']);
      expect(result.evidence.exact!.relevance).toBeGreaterThan(result.evidence.partial!.relevance!);
    }
    for (const query of ['references:>=2', '-name:missing']) {
      const result = searchZoteroDescriptorTags(records, query, 'filters');
      expect(result.matches).toHaveLength(2);
      expect(Object.values(result.evidence).every(match => match.relevance === undefined)).toBe(true);
    }
  });

  it('ranks the Cover reference above incidental mentions in both search syntaxes and leaves Zotero-only results unranked', async () => {
    const settings = defaultSettings(), { records, collections } = fixture();
    const cover = records[0]!;
    cover.data.title = 'Elements of information theory'; cover.data.creators = [{ name: 'Thomas M. Cover', creatorType: 'author' }];
    cover.data.citationKey = 'cover2006elements';
    records.push({ ...structuredClone(cover), key: 'MENTION1', data: { itemType: 'book', title: 'Other research', abstractNote: 'We cover elements of this subject.', tags: [], collections: [] } });
    const catalog = buildCatalog(records, collections, settings), references = projectReferences(catalog);
    const rows = await projectReferenceCatalog(catalog, settings, new Templates(new MemoryVault()), references);
    const graph = projectQueryGraph(catalog, text => text);
    const query = { text: 'cover elements', rules: [], join: 'all' as const };
    for (const result of [searchWorkbench(rows, references, { ...query, referenceMode: 'fields' }), searchQueryFilters(rows, references, graph, { ...query, syntax: 'filters' })]) {
      expect(result.matches).toContain('user-12345:MENTION1');
      expect(result.evidence['user-12345:PARENT01']!.relevance).toBeGreaterThan(result.evidence['user-12345:MENTION1']!.relevance!);
    }
    const native = searchWorkbench(rows, references, { ...query, engine: 'zotero', referenceIDs: ['user-12345:PARENT01'] });
    expect(native.evidence['user-12345:PARENT01']!.relevance).toBeUndefined();
    references.find(reference => reference.id === 'user-12345:MENTION1')!.metadata = { 'Reference title': 'Cover elemnts' };
    const expanded = searchWorkbench(rows, references, { ...query, engine: 'zotero', referenceMode: 'fields', similar: true, referenceIDs: ['user-12345:PARENT01'] });
    expect(expanded.matches).toHaveLength(2);
    expect(expanded.evidence['user-12345:MENTION1']!.kind).toBe('similar');
    expect(Object.values(expanded.evidence).every(match => match.relevance === undefined)).toBe(true);
    expect(searchWorkbench(rows, references, { ...query, text: 'PARENT01' }).evidence['user-12345:PARENT01']!.relevance).toBeDefined();
  });
});
