import { TextComponent } from 'obsidian';
import { aliases, canonical } from '../../packages/query-filters/src';
import type { WorkbenchViewKind } from '../workbench/configuration';
import type { SearchEngine, SearchSyntax, SearchTarget } from '../workbench/reference-search';

interface SearchHelpOptions {
  kind: WorkbenchViewKind;
  syntax: SearchSyntax;
  target: SearchTarget;
  engine: SearchEngine;
  fields: string[];
}

const fieldDescriptions: Record<string, string> = {
  title: 'Item title', author: 'Author name', creator: 'Creator name', year: 'Publication year', date: 'Item date',
  citationkey: 'Citation key', key: 'Zotero item key', itemtype: 'Zotero item type', doi: 'Digital object identifier',
  abstractnote: 'Abstract', publicationtitle: 'Publication title', journal: 'Journal title', library: 'Library name',
  collection: 'Collection name or related collection', collectionpath: 'Collection path',
  zoterodescriptortag: 'Directly assigned Zotero descriptor tag', annotation: 'Related annotation',
  attachment: 'Related attachment', comment: 'Related child note; annotation comment text on an annotation',
  note: 'Related child note or attachment-stored note text', reference: 'Related Reference', parent: 'Parent item',
  related: 'Related Zotero item', text: 'Annotation or child-note text', color: 'Annotation color', page: 'Annotation page',
  content: 'Indexed attachment text', contenttype: 'Attachment content type', filename: 'Attachment file name',
  dateadded: 'Date added', datemodified: 'Date modified', accessdate: 'Date accessed',
};
const descriptorDescriptions: Record<string, string> = {
  name: 'Displayed descriptor tag name', names: 'Original descriptor tag names', color: 'Assigned color',
  library: 'Library name', group: 'Group name', references: 'Number of References', childnotes: 'Number of child notes',
  attachments: 'Number of attachments', annotations: 'Number of annotations',
};

type Example = readonly [query: string, meaning: string];
function examples(container: HTMLElement, title: string, entries: readonly Example[]): void {
  container.createEl('h3', { text: title });
  const table = container.createEl('table', { cls: 'zaf-search-reference' });
  const body = table.createEl('tbody');
  for (const [query, meaning] of entries) {
    const row = body.createEl('tr');
    row.createEl('td').createEl('code', { text: query });
    row.createEl('td', { text: meaning });
  }
}

/** Show the syntax and fields for the current workbench and search mode. */
export function renderSearchHelp(container: HTMLElement, options: SearchHelpOptions): void {
  const descriptor = options.kind === 'zoteroDescriptorTags';
  const child = ['annotations', 'comments', 'attachments'].includes(options.kind);
  const known = new Set(options.fields.map(canonical));
  container.addClass('zaf-search-guide');
  container.createEl('p', { text: 'Click the Match column header to sort by relevance, strongest first. Click again to reverse it. Clearing the search restores the ordinary order; equal scores also use that order. Pure filters and Running Zotero results without match evidence use ordinary sorting. Select Group: None for one ranked list.' });
  if (options.syntax === 'text') {
    container.createEl('p', { text: descriptor ? 'Search the displayed descriptor tag name, original names, library, color, group, and counts. All words must match the same descriptor tag row.' : options.target === 'custom'
      ? 'Search uses custom search fields and enabled display columns.'
      : options.target === 'items' ? 'All words must match the same displayed item.'
      : options.target === 'annotations' ? 'All words must match the same annotation.'
      : `Search includes Reference details${options.target === 'both' ? ' and the displayed child items' : ''}. ${options.engine === 'zotero' ? 'Zotero must be open; full-text searches use its attachment index.' : 'Search uses the loaded library snapshot.'}${child ? ' A matching Reference includes its rows in this view.' : ''}` });
    examples(container, 'Text search', [['island ecology', 'Both words'], ['"natural selection"', 'Exact phrase']]);
    container.createEl('p', { text: 'Select Query filters to search fields or combine conditions.' });
    return;
  }
  const referenceTest = (query: string): string => child ? `reference:(${query})` : query;
  const referenceMeaning = (meaning: string): string => child ? `Reference ${meaning}` : meaning[0]!.toUpperCase() + meaning.slice(1);
  const textField = known.has('title') ? 'title' : 'author';
  examples(container, 'Syntax', [
    ['ecology', 'Search text'], ['"natural selection"', 'Search a phrase'],
    [descriptor ? 'name:ecology' : referenceTest(`${textField}:ecology`), descriptor ? 'Search the name field' : `Search the Reference ${textField}`],
    ['ecology evolution', 'Both conditions must match'], ['ecology OR evolution', 'Either condition must match'],
    ['ecology -marine', 'Exclude a match'], [descriptor ? 'name:(ecology OR evolution)' : referenceTest(`${textField}:(ecology OR evolution)`), 'Group conditions within a field'],
    [descriptor ? 'references:>=3' : referenceTest('year:(>=2010 <=2020)'), descriptor ? 'Compare a count' : 'Compare a Reference year range'],
    [descriptor ? 'name:/ecolog/i' : referenceTest(`${textField}:/ecolog/i`), 'Match a regular expression'],
  ]);
  container.createEl('p', { text: 'Spaces mean AND; OR must be uppercase. Parentheses group conditions. Text matching ignores case and accents by default. Regular expressions use their own flags.' });
  if (descriptor) {
    examples(container, 'Presence and absence', [
      ['[color]', 'Has a color'], ['-[color]', 'Has no color'],
      ['annotations:>0', 'Used on at least one annotation'], ['annotations:0', 'Used on no annotations'],
      ['childNotes:>0 attachments:>0', 'Used on child notes and attachments'],
    ]);
    container.createEl('p', { text: 'Counts use the current scope and virtual unions.' });
  } else {
    examples(container, 'Presence and absence', [
      [referenceTest('[annotation]'), referenceMeaning('has an annotation')], [referenceTest('-[annotation]'), referenceMeaning('has no annotations')],
      [referenceTest('[comment]'), referenceMeaning('has a child note')], [referenceTest('-[comment]'), referenceMeaning('has no child notes')],
      [referenceTest('[attachment]'), referenceMeaning('has an attachment')], [referenceTest('-[attachment]'), referenceMeaning('has no attachments')],
      [referenceTest('[zoteroDescriptorTag]'), referenceMeaning('has a directly assigned Zotero descriptor tag')],
      [referenceTest('-[zoteroDescriptorTag]'), referenceMeaning('has no directly assigned Zotero descriptor tags')],
      ...(known.has('doi') ? [[referenceTest('[DOI]'), referenceMeaning('has a DOI')], [referenceTest('-[DOI]'), referenceMeaning('has no DOI')]] as Example[] : []),
    ]);
    container.createEl('p', { text: 'Unscoped tests apply to the displayed item; reference:(...) tests its Reference. On an annotation, comment refers to annotation-comment text. On a Reference, comment refers to child notes. Note also includes attachment-stored note text. A standalone attachment or note matches its own attachment or comment relation.' });
    examples(container, 'Related items', [
      ['annotation:(text:selection comment:definition)', 'Both conditions match the same annotation'],
      ['reference:(author:Darwin year:>=2020)', 'Search the associated Reference'],
      ['reference:([attachment])', 'The associated Reference has an attachment'],
    ]);
    if (child) container.createEl('p', { text: 'Queries on the displayed child item remain bound to that item inside reference:(...). Sibling items cannot satisfy those conditions.' });
    container.createEl('p', { text: 'content searches cached attachment text. Unavailable text is reported and is not treated as absent.' });
  }
  examples(container, 'Search controls', [['match-case:DNA', 'Match capitalization'], ['match-accent:café', 'Match accents']]);
  container.createEl('h3', { text: 'Searchable fields' });
  container.createEl('p', { text: descriptor ? 'Fields available in this workbench.' : 'Fields available in this workbench and library. Field names are case-insensitive. computed. fields are custom search fields or display columns.' });
  const search = new TextComponent(container).setPlaceholder('Filter fields…');
  search.inputEl.setAttribute('aria-label', 'Filter searchable fields');
  const table = container.createEl('table', { cls: 'zaf-search-reference zaf-search-field-list' });
  const header = table.createEl('thead').createEl('tr'); header.createEl('th', { text: 'Field' }); header.createEl('th', { text: 'Meaning' });
  const body = table.createEl('tbody');
  const render = (value = ''): void => {
    body.empty();
    const matches = options.fields.filter(field => field.toLowerCase().includes(value.toLowerCase())).sort((a, b) => a.localeCompare(b));
    for (const field of matches) {
      const row = body.createEl('tr'); row.createEl('td').createEl('code', { text: field });
      row.createEl('td', { text: (descriptor ? descriptorDescriptions : fieldDescriptions)[field.toLowerCase()] ?? (field.startsWith('computed.') ? 'Computed field' : '') });
    }
    if (!matches.length) { const row = body.createEl('tr'); row.createEl('td', { text: 'No matching fields.', attr: { colspan: '2' } }); }
  };
  search.onChange(render); render();
  const availableAliases = Object.entries(aliases).filter(([, target]) => known.has(canonical(target)));
  if (availableAliases.length) examples(container, 'Aliases', availableAliases.map(([name, target]) => [name, target]));
  container.createEl('p', { cls: 'zaf-search-shortcuts', text: 'Enter applies the search; Escape clears it. Tab completes a field name.' });
}
