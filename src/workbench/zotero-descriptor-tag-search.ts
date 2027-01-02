import { compileQuery, parseQuery, validateQuery, type QueryRecord } from '../../packages/query-filters/src';
import { matchText, parseSearch, queryMatchEvidence, type SearchMatches } from './text-search';
import type { SearchSyntax } from './reference-search';
import type { ZoteroDescriptorTagRow } from './zotero-descriptor-tags';

export const ZOTERO_DESCRIPTOR_TAG_SEARCH_FIELDS = ['name', 'names', 'color', 'library', 'references', 'childNotes', 'attachments', 'annotations', 'group'];

/** Search the displayed virtual row and its original Zotero descriptor tag names, with deduplicated direct counts. */
export function zoteroDescriptorTagSearchRecords(rows: ZoteroDescriptorTagRow[]): QueryRecord[] {
  return rows.map(row => {
    const fields = { name: [row.name], names: row.names, color: [row.color], library: [row.library], group: [row.group],
      references: [String(row.counts.references)], childnotes: [String(row.counts.comments)],
      attachments: [String(row.counts.attachments)], annotations: [String(row.counts.annotations)] };
    return { id: row.id, kind: 'zoteroDescriptorTag', fields, relations: {}, text: Object.values(fields).flat(), textFields: fields };
  });
}

export function searchZoteroDescriptorTags(records: QueryRecord[], text: string, syntax: SearchSyntax): SearchMatches {
  const result: SearchMatches = { matches: [], evidence: {} };
  if (syntax === 'text') {
    const terms = parseSearch(text);
    for (const record of records) {
      const match = matchText(Object.fromEntries(Object.entries(record.fields).map(([key, values]) => [key, values.join('\n')])), terms);
      if (match) { result.matches.push(String(record.id)); result.evidence[String(record.id)] = match; }
    }
    return result;
  }
  const schema = { fields: ZOTERO_DESCRIPTOR_TAG_SEARCH_FIELDS, exact: ['references', 'childNotes', 'attachments', 'annotations'] };
  const ast = validateQuery(parseQuery(text), schema);
  const evaluate = compileQuery(ast, records, { allEvidence: true }, schema);
  for (const record of records) {
    const match = evaluate(record);
    if (match.matched) { result.matches.push(String(record.id)); result.evidence[String(record.id)] = queryMatchEvidence(match.evidence); }
  }
  return result;
}
