import { isObject, type NoteLinkContext } from './types';

export interface TemplateField { name: string; type: string; description: string; }

const descriptions: Record<string, string> = {
  sourceKey: 'Reference citation key, falling back to its Zotero item key. Available in all Reference, Annotation, and Comment templates.',
  annotation: 'The annotation, including native Zotero fields and computed text and descriptor tag views.',
  reference: 'The top-level Zotero item. A standalone attachment or note is itself a reference.',
  citationNote: 'The Obsidian metadata page for the reference, with its rendered title and configured destination.',
  aggregateNote: 'The aggregate Annotation or Comment note, with its rendered title and configured destination.',
  'aggregateNote.title': 'Rendered title of the aggregate note.',
  'aggregateNote.vaultNotePath': 'Configured vault-relative aggregate note destination, including .md.',
  'aggregateNote.zoteroKeys': 'Zotero item keys of the selected aggregate members.',
  'aggregateNote.zoteroLinks': 'Zotero links to the selected aggregate members.',
  'aggregateNote.zoteroDescriptorTagsCombined': 'Deduplicated Reference and selected annotation or child-note descriptor tags in aggregate note property templates.',
  'aggregateNote.zoteroDescriptorTagsCombined.raw': 'Native descriptor tag records for the selected aggregate members.',
  'aggregateNote.zoteroDescriptorTagsCombined.list': 'Deduplicated Reference and selected annotation or child-note descriptor tags in aggregate note property templates.',
  'aggregateNote.zoteroDescriptorTagsCombined.string': 'Deduplicated descriptor tag names joined with comma and space.',
  attachment: 'The attachment in an attachment table, or the attachment containing an annotation or child note.',
  comment: 'A separate Zotero child-note item. Annotation comments and attachment note fields are separate.',
  'comment.key': 'Zotero item key of the child note.',
  'comment.version': 'Zotero version number of the child note.',
  'comment.title': 'Rendered Comment title template. Used in generated notes and filenames.',
  'comment.vaultNotePath': 'Configured destination for the generated Comment note. Does not imply the file exists.',
  'commentsBase': 'Rendered base folder for Comment notes.',
  'comment.zoteroDescriptorTags': 'Retained descriptor tags belonging to the child note, with .raw, .list, and .string views.',
  'comment.zoteroDescriptorTagsCombined': 'Child-note and owning Reference descriptor tags, deduplicated by name.',
  'zt.itemURI': 'Zotero selection link for a child note or attachment.',
  'raw.comment': 'Zotero child-note record.',
  'comment.note': 'Child notes workbench columns: full Zotero note content, rendered with Markdown and HTML formatting when enabled.',
  'comment.dateAdded': 'Child notes workbench columns: local creation timestamp (YYYY-MM-DDTHH:mm:ss).',
  'comment.dateModified': 'Child notes workbench columns: local modification timestamp (YYYY-MM-DDTHH:mm:ss).',
  collections: 'Direct collection memberships of the reference. Loop over this list to read each collection.',
  'collections.name': 'Name of a direct reference collection. Available as collection.name in Collection note and relationship templates, or a collection loop.',
  'collections.fullPathName': 'Full collection hierarchy, including the collection itself, with parent names separated by /.',
  zt: 'Library and item identifiers and links computed for this annotation.',
  raw: 'Zotero records, after global filters, before template-friendly fields are added.',
  'raw.annotation': 'Annotation record, including its data, version, and library metadata.',
  'raw.attachment': 'Containing attachment record.',
  'raw.reference': 'Top-level Zotero record, including standalone attachments and notes.',
  'annotation.key': 'Zotero item key of this annotation.',
  'annotation.version': 'Zotero version number of this annotation.',
  'annotation.itemType': 'Zotero item type; annotation for these records.',
  'annotation.parentItem': 'Zotero key of the containing attachment.',
  'annotation.annotationType': 'Annotation kind, such as highlight, underline, image, ink, or text.',
  'annotation.hasImage': 'True for image and ink annotations, independently of cached PNG availability or image importing. Available in all annotation templates and field filters.',
  'annotation.image': 'Exportable image object in body/property templates; empty before asset loading, when importing is disabled, or when a missing image is skipped. Render with {{ annotation.image | image_embed }} or image_embed: 160 for a thumbnail display.',
  'annotation.image.path': 'Vault-relative image destination in body/property templates, after the asset location is resolved. Also available through the assets list.',
  'annotation.annotationText': 'Highlighted or underlined text; absent for other annotation types.',
  'annotation.annotationComment': 'Comment entered on the annotation in Zotero.',
  'annotation.annotationColor': 'Annotation color as a hexadecimal color string.',
  'annotation.annotationPageLabel': 'Page label displayed by Zotero, which can differ from the physical page number.',
  'annotation.annotationPosition': 'Zotero position data encoded as JSON text.',
  'annotation.dateAdded': 'Local timestamp when this annotation was added to Zotero (YYYY-MM-DDTHH:mm:ss).',
  'annotation.dateModified': 'Local timestamp of the latest Zotero annotation edit (YYYY-MM-DDTHH:mm:ss).',
  'annotation.highlight': 'Highlighted text (annotationText).',
  'annotation.comment': 'User comment (annotationComment).',
  'annotation.compiledText': 'Highlight and comment, trimmed and joined with a newline; empty components are omitted.',
  'annotation.combinedHighlightImageComment': 'Highlight, image, and comment sections for Text or image columns. Only comments have a display label; empty sections are omitted. Text templates, search, and tabular exports use the highlight and comment text.',
  'annotation.combinedHighlightImageComment.string': 'Highlight and comment text without images or display labels, joined with a newline.',
  'annotation.heading': 'Rendered Heading template from settings; available after heading rendering.',
  'annotation.annotationSortIndex': 'Native Zotero text sort key for reading order within the attachment, preserved unchanged.',
  'annotation.page': 'One-based page from annotationPosition.pageIndex, or null.',
  'annotation.zoteroDescriptorTagsCombined': 'Combined retained Reference and annotation descriptor tags, unique by name. Reference descriptor tags come first; first source record wins.',
  'reference.key': 'Zotero item key of the top-level reference.',
  'reference.version': 'Zotero version number of the top-level reference.',
  'reference.itemType': 'Zotero item type of the top-level reference, including journalArticle, book, attachment, or note.',
  'reference.title': 'Title of the top-level reference.',
  'reference.shortTitle': 'Abbreviated title entered in Zotero.',
  'reference.abstractNote': 'Abstract or summary entered in Zotero.',
  'reference.publicationTitle': 'Journal or other publication containing the reference.',
  'reference.journalAbbreviation': 'Abbreviated journal name.',
  'reference.volume': 'Publication volume.',
  'reference.issue': 'Publication issue.',
  'reference.pages': 'Page range of the reference.',
  'reference.publisher': 'Publisher of the reference.',
  'reference.place': 'Place of publication.',
  'reference.edition': 'Publication edition.',
  'reference.language': 'Language recorded for the reference.',
  'reference.DOI': 'Digital object identifier of the reference.',
  'reference.ISBN': 'International Standard Book Number.',
  'reference.ISSN': 'International Standard Serial Number.',
  'reference.url': 'Web address of the reference.',
  'reference.accessDate': 'Date the online reference was accessed.',
  'reference.extra': 'Free-form Extra field from Zotero.',
  'reference.dateAdded': 'Local timestamp when the reference was added to Zotero (YYYY-MM-DDTHH:mm:ss).',
  'reference.dateModified': 'Local timestamp of the latest Zotero reference edit (YYYY-MM-DDTHH:mm:ss).',
  'reference.authors': 'First populated role: item-type primary creator role, then editor, director, contributor (ZotLit convention).',
  'reference.creators': 'All reference creators in Zotero order.',
  'reference.authorCreators': 'Only reference creators with creatorType author.',
  'reference.collections': 'Native Zotero collection keys.',
  'reference.collectionNames': 'List of names of the reference’s collections.',
  'reference.compiledTitleAbstract': 'Title and abstractNote, trimmed and joined with a newline; empty components are omitted.',
  'reference.compiledTitleAbstractCreators': 'Title, abstractNote, and all creator names (comma-separated), joined with newlines; empty components are omitted.',
  'reference.compiledTitleAbstractZoteroDescriptorTags': 'Title, abstractNote, and native reference descriptor tag names (comma-separated), joined with newlines; empty components are omitted.',
  'reference.compiledTitleAbstractCollectionNames': 'Title, abstractNote, and direct collection names (comma-separated), joined with newlines; empty components are omitted.',
  'reference.citationKey': 'Native citation key, then Better BibTeX (when enabled), then Citation Key in Extra. Empty if unavailable.',
  'reference.citation': 'Citation forms computed from Zotero metadata. Select .apaLong, .apaShort, or .bibtex.',
  'reference.citation.apaLong': 'Full APA 7 reference as plain text, including publication details when available. Used in the default citation-note title when available.',
  'reference.citation.bibtex': 'BibTeX entry using the citation key, falling back to the Zotero item key.',
  'reference.citation.apaShort': 'APA 7 parenthetical citation as plain text, such as (Lovelace, 2024). Formatted independently of other references.',
  'citationNote.title': 'Rendered Note title template from Citation notes settings. Available wherever the parent reference is available, including annotation and citation-note templates.',
  'reference.date': 'Parsed Zotero date, preserving precision and original text; direct rendering gives ISO date or original text.',
  'reference.date.raw': 'Original Zotero date string.',
  'reference.date.kind': 'date, yearMonth, year, or text.',
  'reference.date.year': 'Numeric year, or null when absent. Text dates may supply an extracted year.',
  'reference.date.month': 'Month 1–12, or null when absent.',
  'reference.date.day': 'Day of month, or null when absent.',
  'reference.date.value': 'Temporal.PlainDate or Temporal.PlainYearMonth; null for year and text kinds. Use the date filter for formatting.',
  'reference.date.text': 'Text kind only: user date text without the database date prefix.',
  'attachment.key': 'Zotero item key of the containing attachment.',
  'attachment.version': 'Zotero version number of the containing attachment.',
  'attachment.itemType': 'Zotero item type; attachment for these records.',
  'attachment.parentItem': 'Zotero key of the immediate parent item; absent for standalone attachments.',
  'attachment.title': 'Title of the containing attachment.',
  'attachment.filename': 'Filename of the attachment when supplied by Zotero.',
  'attachment.contentType': 'Attachment MIME type, such as application/pdf.',
  'attachment.linkMode': 'Zotero storage or link mode of the attachment.',
  'attachment.path': 'Native linked-file path, when supplied by Zotero.',
  'attachment.url': 'Source web address of the attachment, when available.',
  'zt.library': 'Zotero library metadata: type, id, and name when available.',
  'zt.library.type': 'Library type: user or group.',
  'zt.library.id': 'User account or group identifier.',
  'zt.library.name': 'Display name of the Zotero library, when available.',
  'zt.libraryType': 'Library type: user or group.',
  'zt.libraryID': 'User account or group identifier; distinct from the local database library ID.',
  'zt.libraryIdentity': 'Library identity used to distinguish annotation identities across libraries.',
  'zt.itemKey': 'Zotero key of this annotation.',
  'zt.attachmentKey': 'Zotero key of the containing attachment.',
  'zt.referenceKey': 'Zotero key of the top-level reference.',
  'zt.itemID': 'Local database item ID of the annotation; database connections only.',
  'zt.attachmentID': 'Local database item ID of the attachment; database connections only.',
  'zt.referenceID': 'Local database item ID of the reference; database connections only.',
  'zt.localLibraryID': 'Local Zotero database library ID; database connections only.',
  'zt.referenceURI': 'Select the top-level reference in Zotero.',
  'zt.attachmentURI': 'Open the containing attachment in Zotero.',
  'zt.annotationURI': 'Open this annotation inside its attachment in Zotero.',
  'zt.stableID': 'Library identity and annotation key combined into an identifier.',
  'zt.blockID': 'Rendered Block ID template from settings; used by the default body for block links. Derived fields may depend on it unless that creates a circular dependency.',
};

const fieldTypes: Record<string, string> = {
  aggregateNote: 'Object', 'aggregateNote.zoteroKeys': 'List', 'aggregateNote.zoteroLinks': 'List', 'aggregateNote.zoteroDescriptorTagsCombined': 'Object',
  'aggregateNote.zoteroDescriptorTagsCombined.raw': 'List', 'aggregateNote.zoteroDescriptorTagsCombined.list': 'List',
  annotation: 'Object', reference: 'Object', attachment: 'Object', comment: 'Object', 'comment.version': 'Number', collections: 'List', zt: 'Object', raw: 'Object',
  'raw.annotation': 'Object', 'raw.attachment': 'Object', 'raw.reference': 'Object',
  'annotation.version': 'Number', 'annotation.page': 'Number or empty',
  'annotation.hasImage': 'Boolean', 'annotation.image': 'Object or empty',
  'reference.version': 'Number', 'attachment.version': 'Number', 'reference.collections': 'List', 'reference.collectionNames': 'List',
  'reference.citation': 'Object',
  citationNote: 'Object',
  'annotation.combinedHighlightImageComment': 'Object',
  'reference.date': 'Object or empty', 'zt.library': 'Object', 'zt.library.id': 'Number', 'zt.libraryID': 'Number',
  'zt.itemID': 'Number', 'zt.attachmentID': 'Number', 'zt.referenceID': 'Number', 'zt.localLibraryID': 'Number',
};

/** Reading fields never adds export properties or writes settings. */
export function templateFields(contexts: NoteLinkContext[]): TemplateField[] {
  const fields = new Map<string, TemplateField>();
  const add = (name: string, type: string, description = '') => {
    const previous = fields.get(name);
    fields.set(name, { name, type: previous && previous.type !== type ? 'Varies' : type,
      description: descriptions[name] ?? description });
  };
  const visit = (value: unknown, name: string): void => {
    const type = Array.isArray(value) ? 'List' : isObject(value) ? 'Object' : value === null ? 'Empty' : typeof value === 'number' ? 'Number' : typeof value === 'boolean' ? 'Boolean' : 'Text';
    add(name, type, name.startsWith('raw.') ? `Zotero record field (${name.slice(4)}).`
      : name.startsWith('zt.') ? 'Zotero library or item identification.' : `Native Zotero field (${name}). Availability depends on item type and data.`);
    if (isObject(value)) for (const [key, child] of Object.entries(value)) visit(child, `${name}.${key}`);
    if (Array.isArray(value)) for (const entry of value) {
      if (isObject(entry)) for (const [key, child] of Object.entries(entry)) visit(child, `${name}.${key}`);
    }
  };
  for (const context of contexts) {
    for (const scope of ['annotation', 'comment', 'reference', 'attachment', 'zt', 'collections', 'raw'] as const) {
      if (scope in context) visit((context as unknown as Record<string, unknown>)[scope], scope);
    }
  }
  for (const name of ['annotation.compiledText', 'reference.compiledTitleAbstract', 'reference.compiledTitleAbstractCreators',
    'reference.compiledTitleAbstractZoteroDescriptorTags', 'reference.compiledTitleAbstractCollectionNames']) add(name, 'Text');
  for (const prefix of ['comment.zoteroDescriptorTags', 'comment.zoteroDescriptorTagsCombined', 'attachment.zoteroDescriptorTags', 'attachment.zoteroDescriptorTagsCombined', 'reference.authors', 'reference.creators', 'reference.authorCreators', 'reference.zoteroDescriptorTags', 'annotation.zoteroDescriptorTags', 'annotation.zoteroDescriptorTagsCombined']) {
    const creators = ['reference.authors', 'reference.creators', 'reference.authorCreators'].includes(prefix);
    add(prefix, 'Object', creators ? 'Creator names and source records.' : 'Descriptor tag names and source records.');
    add(prefix + '.raw', 'List', creators ? 'Native creator records, including creatorType and firstName/lastName or name.'
      : 'Native descriptor tag records with Zotero’s tag and type fields when present.');
    add(prefix + '.string', 'Text', 'Names joined with comma and space.');
    add(prefix + '.list', 'List', 'Names as separate strings. Choose the List property type and use a direct expression such as {{ annotation.zoteroDescriptorTagsCombined.list }} to preserve the items.');
  }
  for (const field of ['raw', 'kind', 'text', 'year', 'month', 'day', 'value']) {
    const name = 'reference.date.' + field;
    if (!fields.has(name)) add(name, ['year', 'month', 'day'].includes(field) ? 'Number or empty' : field === 'value' ? 'Temporal or empty' : 'Text');
  }
  for (const name of Object.keys(descriptions)) if (!fields.has(name)) add(name, fieldTypes[name] ?? 'Text');
  fields.set('annotation.image', { name: 'annotation.image', type: 'Object or empty', description: descriptions['annotation.image']! });
  add('annotation.vaultNotePath', 'Text', 'Configured vault-relative annotation note destination, including .md, whether or not the note exists. Available in annotation templates, workbench fields, and Liquid-enabled settings. Circular destination dependencies report an error.');
  add('annotationsBase', 'Text', 'Resolved annotation base folder; available after rendering the base-folder template.');
  add('citationNotesBase', 'Text', 'Resolved citation-note base directory. Available in annotation and citation-note templates when a parent reference exists.');
  add('citationNote.vaultNotePath', 'Text', 'Configured vault-relative citation note destination, including .md, whether or not the note exists. Available in annotation and citation-note templates, workbench fields, and Liquid-enabled settings. Circular destination dependencies report an error.');
  add('zoteroDescriptorTag', 'Object', 'Descriptor tags workbench: current descriptor tag or virtual union row. Descriptor note and relationship templates: the original descriptor tag with its library identity.');
  add('zoteroDescriptorTag.name', 'Text', 'Descriptor tags workbench: displayed descriptor tag name or conflation label. Descriptor note and relationship templates: the exact original descriptor tag name after global filtering, including any classifier predicate.');
  add('zoteroDescriptorTag.names', 'List', 'Descriptor tags workbench: distinct original descriptor tag names represented by the row.');
  add('zoteroDescriptorTag.color', 'Text', 'Descriptor tags workbench: hex color, empty when uncolored, Mixed for different union member colors, or Unavailable when the reader cannot supply colors.');
  add('zoteroDescriptorTag.library', 'Text or object', 'Descriptor tags workbench: library display name, or qualified identity when unnamed. Descriptor notes and relationships: library object with type, id, and optional name.');
  add('zoteroDescriptorTag.libraries', 'List', 'Descriptor tags workbench: stable library identities for the row. Conflation stays within each library.');
  add('zoteroDescriptorTag.members', 'List', 'Descriptor tags workbench: original descriptor tags, each with name, color, and a library object containing type, id, and optional name.');
  add('zoteroDescriptorTag.counts', 'Object', 'Descriptor tags workbench: distinct direct assignments in the current scope. No inherited assignments.');
  for (const kind of ['references', 'comments', 'attachments', 'annotations']) add(`zoteroDescriptorTag.counts.${kind}`, 'Number', `Descriptor tags workbench: directly assigned ${kind === 'comments' ? 'Child notes' : kind}. Standalone attachments count in both References and Attachments.`);
  add('collection', 'Object', 'Collection note and relationship templates: the collection with its native fields and fullPathName.');
  add('collection.name', 'Text', 'Current Collection note or relationship collection name, or a collection loop value.');
  add('collection.fullPathName', 'Text', 'Current collection name preceded by all parent collection names, separated by /.');
  for (const kind of ['descriptor', 'collection']) {
    const entity = kind === 'descriptor' ? 'zoteroDescriptorTag' : kind;
    add(`${kind}Note.title`, 'Text', `Rendered ${kind === 'descriptor' ? 'Descriptor' : 'Collection'} note title.`);
    add(`${kind}Note.vaultNotePath`, 'Text', `Resolved ${kind === 'descriptor' ? 'Descriptor' : 'Collection'} note path, including .md. Does not imply the note exists.`);
    add(`${entity}.id`, 'Text', `Stable ${kind === 'descriptor' ? 'Descriptor' : 'Collection'} identity qualified by library; independent of the generated note path.`);
    add(`${entity}.libraryIdentity`, 'Text', 'Stable local library identity when available, otherwise the library type and identifier.');
  }
  add('collection.key', 'Text', 'Native Zotero collection key.');
  add('collection.library', 'Object', 'Library object for this collection, with type, id, and optional name.');
  add('members', 'Object or list', 'Descriptor and Collection note templates: explicit member context lists. Metadata note templates do not select an arbitrary scalar Reference.');
  add('members.references', 'List', 'Descriptor notes: Reference contexts with directly assigned descriptor tags. Collection notes: directly contained Reference contexts. Each entry exposes reference.*, citationNote.*, zt.*, and raw.* when available.');
  add('members.annotations', 'List', 'Descriptor notes: Annotation contexts with directly assigned descriptor tags. Collection notes: Annotation contexts owned by contained References. Each entry exposes annotation.*, reference.*, and zt.*.');
  add('members.comments', 'List', 'Descriptor notes: child-note contexts with directly assigned descriptor tags. Collection notes: child-note contexts owned by contained References. Each entry exposes comment.*, reference.*, and zt.*.');
  add('members.attachments', 'List', 'Descriptor notes: Attachment contexts with directly assigned descriptor tags. Collection notes: Attachment contexts owned by contained References. Each entry exposes attachment.*, reference.*, and zt.*. Standalone attachments also appear in members.references.');
  for (const endpoint of ['origin', 'destination']) {
    add(`${endpoint}.kind`, 'Text', 'Note kind for this relationship endpoint.');
    add(`${endpoint}.title`, 'Text', 'Rendered title of this relationship endpoint.');
    add(`${endpoint}.vaultNotePath`, 'Text', 'Resolved path of this relationship endpoint, including operation overrides.');
  }
  add('assets', 'List', 'Imported assets in body/property templates. Each entry has key, kind, extension, and path; loop with {% for asset in assets %}.');
  for (const field of ['key', 'kind', 'extension']) add(`asset.${field}`, 'Text', 'Available when looping over imported assets in body/property templates.');
  add('asset.path', 'Text', 'Available when looping over imported assets in body/property templates.');
  return [...fields.values()].sort((a, b) => a.name.localeCompare(b.name));
}
