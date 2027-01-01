import { defaultMetadataNoteSettings, loadMetadataNoteSettings } from './metadata-note-settings';
import { migrateSettings } from './settings-migration';
import { defaultNoteRelationships, loadNoteRelationships } from './note-relationships';
import { defaultGlobalFilters } from './filters';
import { DEFAULT_WRITE_INTERVAL_SECONDS } from './workbench/write-client';
import { workbenchSearchTargets } from './workbench/configuration';
import type { ColumnHeaderDisplay, Settings, WorkbenchColumn } from './types';
import { COLUMN_CONTENT, REFERENCE_COLUMN_CONTENT, COLUMN_WIDTH_PREFERENCES, DEFAULT_IMAGE_SIZE, displaysImages } from './workbench/columns';
import { REFERENCE_MODES, SEARCH_ENGINES, SEARCH_SYNTAX, referenceSearchEngine } from './workbench/reference-search';
import { DEFAULT_WORKBENCH_SORT, normalizeWorkbenchSort } from './workbench/sorting';
import { zoteroDescriptorTagViewExpression } from './workbench/zotero-descriptor-tag-expression';

export const DEFAULT_HEADING = `{%- assign title = annotation.highlight | strip_html | single_line -%}
{%- if title == blank -%}{%- assign title = annotation.comment | strip_html | single_line -%}{%- endif -%}
{%- if title != blank -%}{{ title | clip: 120 }}{%- else -%}
{%- assign page = annotation.annotationPageLabel | default: annotation.page -%}
{%- if page != blank -%}Page {{ page }} · {% endif -%}Annotation {{ annotation.annotationSortIndex }}
{%- endif -%}`;

export const DEFAULT_BODY = `> [!annotation] @{{ reference.citationKey }}: {{ annotation.annotationPageLabel }}
> {% if zt.referenceURI != blank %}[Reference]({{ zt.referenceURI }}) · {% endif %}[Attachment]({{ zt.attachmentURI }}) · [Annotation]({{ zt.annotationURI }})
> {{ reference.title | single_line }}{% if annotation.annotationPageLabel != blank %}{% if reference.title != blank %} · {% endif %}p. {{ annotation.annotationPageLabel }}{% endif %}
>
{% if annotation.annotationText != blank %}{{ annotation.annotationText | blockquote: 2 }}
>
{% endif %}{% if annotation.image %}> {{ annotation.image | image_embed }}
>
{% endif %}{% for asset in assets %}{% if asset.kind == 'attachment' %}> [[{{ asset.path }}|Original attachment]]
>
{% endif %}{% endfor %}{% if annotation.annotationComment != blank %}{{ annotation.annotationComment | blockquote }}
{% endif %}
^{{ zt.blockID }}`;

function emojiHeader(value: string, headerDisplay: ColumnHeaderDisplay = 'text'): Pick<WorkbenchColumn, 'headerIcon' | 'headerDisplay'> {
  return { headerIcon: { kind: 'emoji', value }, headerDisplay };
}

export function defaultSettings(): Settings {
  return {
    annotationNoteModality: 'atomic', commentNoteModality: 'atomic',
    aggregateAnnotationFilenameSource: 'inline',
    aggregateAnnotationFilenameTemplate: '{{ sourceKey | first | upcase }}/{{ sourceKey }}/{{ sourceKey }}--Annotations--{{ zt.attachmentKey }}',
    aggregateAnnotationFilenameTemplatePath: '', aggregateAnnotationFilenameAutoSanitize: true,
    aggregateAnnotationTitleSource: 'inline', aggregateAnnotationTitleTemplate: '[{{ sourceKey }}]{% if attachment.title != blank %} {{ attachment.title | single_line }}{% endif %}', aggregateAnnotationTitleTemplatePath: '',
    aggregateCommentFilenameSource: 'inline',
    aggregateCommentFilenameTemplate: '{{ sourceKey | first | upcase }}/{{ sourceKey }}/{{ sourceKey }}--Comments',
    aggregateCommentFilenameTemplatePath: '', aggregateCommentFilenameAutoSanitize: true,
    aggregateCommentTitleSource: 'inline', aggregateCommentTitleTemplate: '{{ sourceKey }}--Comments', aggregateCommentTitleTemplatePath: '',
    aggregateAnnotationProperties: aggregateProperties('Annotation'),
    aggregateCommentProperties: aggregateProperties('Comment'),
    descriptorNotes: defaultMetadataNoteSettings('descriptor'),
    collectionNotes: defaultMetadataNoteSettings('collection'),
    noteRelationships: defaultNoteRelationships(),
    zoteroDescriptorTagWorkbenchGrouping: zoteroDescriptorTagViewExpression(), zoteroDescriptorTagWorkbenchConflation: zoteroDescriptorTagViewExpression(),
    zoteroDescriptorTagWorkbenchSavedGroups: [], zoteroDescriptorTagWorkbenchSavedConflations: [],
    zoteroDescriptorTagWorkbenchColumns: [
      { ...emojiHeader('🏷️'), name: 'Name', template: '{{ zoteroDescriptorTag.name }}', content: 'text', widthPreference: 'extra-long', wrap: false },
      ...(['References', 'Child notes', 'Attachments', 'Annotations'] as const).map((name, index) => ({ ...emojiHeader(['📚', '📝', '📎', '🖍️'][index]!), name,
        template: `{{ zoteroDescriptorTag.counts.${['references', 'comments', 'attachments', 'annotations'][index]} }}`, content: 'number' as const, widthPreference: 'short' as const, wrap: false })),
    ],
    propertyErrorPolicy: 'skip-warn',
    commentsBase: 'References/Sources',
    commentFilenameSource: 'inline',
    commentFilenameTemplate: '{{ sourceKey | first | upcase }}/{{ sourceKey }}/{{ sourceKey }}--{{ comment.dateAdded | date: "%Y%m%d%H%M%S" }}{% if comment.title != blank %}__{{ comment.title | sanitizeFilename: null }}{% endif %}',
    commentFilenameTemplatePath: '',
    commentFilenameAutoSanitize: true,
    commentTitleSource: 'inline',
    commentTitleTemplate: '{{ comment.note | strip_html | single_line | clip: 120 }}',
    commentTitleTemplatePath: '',
    commentBodySource: 'inline',
    commentBodyTemplate: '# {{ comment.title }}\n\n[Comment in Zotero]({{ zt.itemURI }}) · [Reference]({{ zt.referenceURI }})\n\n{{ comment.note }}',
    commentBodyTemplatePath: '',
    commentProperties: [
      { name: 'type', template: 'Reference--Comment', type: 'text' },
      { name: 'title', template: '{{ comment.title }}', type: 'text' },
      { name: 'aliases', template: '{{ comment.title | compact }}', type: 'list' },
      { name: 'zotero-key', template: '{{ zt.itemKey }}', type: 'text' },
      { name: 'zotero-link', template: '{{ zt.itemURI }}', type: 'text' },
      { name: 'comment-key', template: '{{ comment.key }}', type: 'text' },
      { name: 'date-added', template: '{{ comment.dateAdded }}', type: 'datetime' },
      { name: 'date-modified', template: '{{ comment.dateModified }}', type: 'datetime' },
      { name: 'descriptor-tags', template: '{{ comment.zoteroDescriptorTagsCombined.list }}', type: 'list' },
    ],
    commentPreserveUnmanagedFields: true,
    autoCreateCommentNote: false,
    zoteroDescriptorTagEditorHideAssigned: false, attachmentRenameFile: true,
    renderMarkdown: true,
    maximumDefaultSidebarWidth: 320,
    autoCreateAnnotationNote: false,
    autoCreateCitationNote: false,
    referenceWorkbenchDefaultSortField: DEFAULT_WORKBENCH_SORT.field,
    referenceWorkbenchDefaultSortDirection: DEFAULT_WORKBENCH_SORT.direction,
    referenceWorkbenchColumns: [
      { ...emojiHeader('🔑'), name: 'Key', template: '{{ reference.citationKey | default: reference.key }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('👥'), name: 'Authors', template: '{{ reference.authors.string | default: reference.creators.string }}', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📅'), name: 'Year', template: '{{ reference.date.year }}', widthPreference: 'compact', wrap: false },
      { ...emojiHeader('📄'), name: 'Title', template: '{{ reference.title }}', widthPreference: 'extra-long', wrap: false },
      { ...emojiHeader('🏷️'), name: 'Descriptor tags', template: '{{ reference.zoteroDescriptorTags.list }}', content: 'list', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📥'), name: 'Date added', template: '{{ reference.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Date modified', template: '{{ reference.dateModified }}', widthPreference: 'short', wrap: false },
    ],
    referenceWorkbenchSearchFields: [],
    referenceWorkbenchSearchColumns: true,
    referenceWorkbenchSearchReference: true,
    referenceWorkbenchSearchSyntax: 'filters',
    referenceWorkbenchSearchTarget: 'references',
    referenceWorkbenchReferenceMode: 'titleCreatorYear',
    referenceWorkbenchSearchEngine: 'snapshot',
    attachmentWorkbenchSearchFields: [],
    attachmentWorkbenchSearchColumns: true,
    attachmentWorkbenchSearchReference: false,
    attachmentWorkbenchSearchSyntax: 'filters',
    attachmentWorkbenchSearchTarget: 'items',
    attachmentWorkbenchReferenceMode: 'titleCreatorYear',
    attachmentWorkbenchSearchEngine: 'snapshot',
    attachmentWorkbenchColumns: [
      { ...emojiHeader('📄'), name: 'Title', template: '{{ attachment.title | default: attachment.filename | default: attachment.key }}', widthPreference: 'long', wrap: false },
      { ...emojiHeader('🗂️'), name: 'Type', template: '{{ attachment.contentType }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('📎'), name: 'Filename', template: '{{ attachment.filename }}', widthPreference: 'long', wrap: false },
      { ...emojiHeader('📥'), name: 'Date added', template: '{{ attachment.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Date modified', template: '{{ attachment.dateModified }}', widthPreference: 'short', wrap: false },
    ],
    attachmentWorkbenchDefaultGroup: 'none',
    attachmentWorkbenchDefaultSortField: DEFAULT_WORKBENCH_SORT.field,
    attachmentWorkbenchDefaultSortDirection: DEFAULT_WORKBENCH_SORT.direction,
    commentWorkbenchSearchFields: [],
    commentWorkbenchSearchColumns: true,
    commentWorkbenchSearchReference: false,
    commentWorkbenchSearchSyntax: 'filters',
    commentWorkbenchSearchTarget: 'items',
    commentWorkbenchReferenceMode: 'titleCreatorYear',
    commentWorkbenchSearchEngine: 'snapshot',
    commentWorkbenchColumns: [
      { ...emojiHeader('📝'), name: 'Note', template: '{{ comment.note }}', textFormat: 'markdown', widthPreference: 'extra-long', wrap: true },
      { ...emojiHeader('📚'), name: 'Reference', template: '{{ reference.title }}', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📥'), name: 'Date added', template: '{{ comment.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Date modified', template: '{{ comment.dateModified }}', widthPreference: 'short', wrap: false },
    ],
    commentWorkbenchDefaultGroup: 'none',
    commentWorkbenchDefaultSortField: DEFAULT_WORKBENCH_SORT.field,
    commentWorkbenchDefaultSortDirection: DEFAULT_WORKBENCH_SORT.direction,
    bulkOpenWarningThreshold: 50,
    annotationWorkbenchDefaultGroup: 'none',
    annotationWorkbenchDefaultSortField: 'column.Order',
    annotationWorkbenchDefaultSortDirection: 'asc',
    annotationWorkbenchColumns: [
      { ...emojiHeader('📚'), name: 'Reference', template: '{{ reference.citationKey | default: reference.title | default: attachment.title }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🖍️'), name: 'Annotation', template: '{{ annotation.combinedHighlightImageComment }}', content: 'text-or-image', imageSize: DEFAULT_IMAGE_SIZE, widthPreference: 'extra-long', wrap: false },
      { ...emojiHeader('🏷️'), name: 'Annotation descriptor tags', template: '{{ annotation.zoteroDescriptorTags.list }}', content: 'list', widthPreference: 'default', wrap: false },
      { ...emojiHeader('🏷️'), name: 'Reference descriptor tags', template: '{{ reference.zoteroDescriptorTags.list }}', content: 'list', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📥'), name: 'Created', template: '{{ annotation.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Modified', template: '{{ annotation.dateModified }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🔢'), name: 'Order', template: '{{ annotation.annotationSortIndex }}', widthPreference: 'compact', wrap: false },
    ],
    annotationWorkbenchSearchFields: [],
    annotationWorkbenchSearchColumns: true,
    annotationWorkbenchSearchReference: true,
    annotationWorkbenchSearchSyntax: 'filters',
    annotationWorkbenchSearchTarget: 'references',
    annotationWorkbenchReferenceMode: 'titleCreatorYear',
    annotationWorkbenchSearchEngine: 'snapshot',
    connectionMethod: 'auto',
    showSnapshotProgress: true,
    databaseLibrary: 'all',
    endpoint: 'http://127.0.0.1:23119',
    zoteroWriteIntervalSeconds: DEFAULT_WRITE_INTERVAL_SECONDS,
    libraryType: 'user',
    libraryID: '0',
    betterBibtex: false,
    betterBibtexLibraryID: '',
    zoteroDataDirectory: '',
    annotationsBase: 'References/Sources',
    notePathMigrationVersion: 1,
    notePropertyMigrationVersion: 1,
    citationNotesBase: 'References/Sources',
    citationNoteFilenameSource: 'inline',
    citationNoteFilenameTemplate: '{{ sourceKey | first | upcase }}/{{ sourceKey }}/@{{ sourceKey }}',
    citationNoteFilenameTemplatePath: '',
    citationNoteFilenameAutoSanitize: true,
    citationNoteTitleSource: 'inline',
    citationNoteTitleTemplate: '{{ reference.citation.apaLong | default: reference.title | default: reference.key }}',
    citationNoteTitleTemplatePath: '',
    citationNoteBodySource: 'inline',
    citationNoteBodyTemplate: '',
    citationNoteBodyTemplatePath: '',
    citationNoteProperties: [
      { name: 'type', template: 'Reference--Citation', type: 'text' },
      { name: 'citation-key', template: '{{ reference.citationKey }}', type: 'text' },
      { name: 'zotero-key', template: '{{ zt.referenceKey }}', type: 'text' },
      { name: 'zotero-link', template: '{{ zt.referenceURI }}', type: 'text' },
      { name: 'authors', template: '{{ reference.authors.list | default: reference.creators.list }}', type: 'list' },
      { name: 'title', template: '{{ reference.title }}', type: 'text' },
      { name: 'aliases', template: '{{ reference.title | compact }}', type: 'list' },
      { name: 'year', template: '{{ reference.date.year }}', type: 'number' },
      { name: 'abstract', template: '{{ reference.abstractNote }}', type: 'text' },
      { name: 'citation', template: '{{ reference.citation.apaLong }}', type: 'text' },
      { name: 'descriptor-tags', template: '{{ reference.zoteroDescriptorTags.list }}', type: 'list', emptyValue: 'keep' },
    ],
    citationNotePreserveUnmanagedFields: true,
    blockIDTemplate: 'zotero-{{ zt.library.id }}-{{ annotation.key }}',
    filenameSource: 'inline',
    filenameTemplate: '{{ sourceKey | first | upcase }}/{{ sourceKey }}/{{ sourceKey }}__{{ zt.attachmentKey }}__{{ annotation.annotationSortIndex }}__{{ annotation.heading | sanitizeFilename: null }}',
    filenameTemplatePath: '',
    filenameAutoSanitize: true,
    maxFilenameLength: null,
    headingSource: 'inline',
    headingTemplate: DEFAULT_HEADING,
    headingTemplatePath: '',
    importImages: true,
    missingImagePolicy: 'abort',
    importAttachment: false,
    assetLocation: 'parent',
    assetSubdirectory: '_assets',
    assetDirectorySource: 'inline',
    assetDirectoryTemplate: 'Assets/{{ sourceKey }}',
    assetDirectoryTemplatePath: '',
    assetDirectoryAutoSanitize: true,
    properties: [
      { name: 'type', template: 'Reference--Annotation', type: 'text' },
      { name: 'date-added', template: '{{ annotation.dateAdded }}', type: 'datetime' },
      { name: 'date-modified', template: '{{ annotation.dateModified }}', type: 'datetime' },
      { name: 'reference-citation-key', template: '{{ reference.citationKey }}', type: 'text' },
      { name: 'reference-citation-text', template: '{{ reference.citation.apaLong }}', type: 'text' },
      { name: 'reference-authors', template: '{{ reference.authors.list | default: reference.creators.list }}', type: 'list' },
      { name: 'reference-year', template: '{{ reference.date.year }}', type: 'number' },
      { name: 'reference-title', template: '{{ reference.title }}', type: 'text' },
      { name: 'reference-attachment-key', template: '{{ zt.attachmentKey }}', type: 'text' },
      { name: 'reference-attachment-title', template: '{{ attachment.title | default: "" }}', type: 'text' },
      { name: 'title', template: '{{ annotation.heading }}', type: 'text' },
      { name: 'aliases', template: '{{ annotation.heading | compact }}', type: 'list' },
      { name: 'annotation-key', template: '{{ annotation.key }}', type: 'text' },
      { name: 'zotero-key', template: '{{ zt.itemKey }}', type: 'text' },
      { name: 'zotero-link', template: '{{ zt.annotationURI }}', type: 'text' },
      { name: 'annotation-color', template: '{{ annotation.annotationColor }}', type: 'text' },
      { name: 'annotation-page-label', template: '{{ annotation.annotationPageLabel }}', type: 'text' },
      { name: 'descriptor-tags', template: '{{ annotation.zoteroDescriptorTagsCombined.list }}', type: 'list', emptyValue: 'keep' },
    ],
    globalFilters: defaultGlobalFilters(),
    preserveUnmanagedFields: true,
    bodySource: 'inline',
    bodyTemplate: DEFAULT_BODY,
    bodyTemplatePath: '',
  };
}

function aggregateProperties(kind: 'Annotation' | 'Comment'): Settings['properties'] {
  return [
    { name: 'type', template: `Reference--${kind}`, type: 'text' },
    { name: 'title', template: '{{ aggregateNote.title }}', type: 'text' },
    { name: 'aliases', template: '{{ aggregateNote.title | compact }}', type: 'list' },
    { name: 'zotero-key', template: '{{ aggregateNote.zoteroKeys }}', type: 'list' },
    { name: 'zotero-link', template: '{{ aggregateNote.zoteroLinks }}', type: 'list' },
    { name: 'reference-citation-key', template: '{{ reference.citationKey }}', type: 'text' },
    { name: 'reference-citation-text', template: '{{ reference.citation.apaLong }}', type: 'text' },
    { name: 'reference-authors', template: '{{ reference.authors.list | default: reference.creators.list }}', type: 'list' },
    { name: 'reference-year', template: '{{ reference.date.year }}', type: 'number' },
    { name: 'reference-title', template: '{{ reference.title }}', type: 'text' },
    ...(kind === 'Annotation' ? [
      { name: 'reference-attachment-key', template: '{{ zt.attachmentKey }}', type: 'text' as const },
      { name: 'reference-attachment-title', template: '{{ attachment.title | default: "" }}', type: 'text' as const },
    ] : []),
    { name: 'descriptor-tags', template: '{{ aggregateNote.zoteroDescriptorTagsCombined.list }}', type: 'list' },
  ];
}

export function migrateCitationName(value: string): string {
  return value.replace(/\breference\.citation\.(apa_long|apa_short|apa)\b/g,
    (_, name: string) => `reference.citation.${name === 'apa_long' ? 'apaLong' : 'apaShort'}`);
}

function migrateCitationSettings(value: unknown): unknown {
  if (typeof value === 'string') return migrateCitationName(value);
  if (Array.isArray(value)) return value.map(migrateCitationSettings);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, migrateCitationSettings(field)]));
  return value;
}

export function loadSettings(saved: Partial<Settings> | null): Settings {
  if (saved) saved = migrateSettings(saved);
  saved = migrateCitationSettings(saved) as typeof saved;
  const defaults = defaultSettings();
  const settings = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, saved?.[key as keyof Settings] ?? value])) as unknown as Settings;
  if (!['atomic', 'aggregate'].includes(settings.annotationNoteModality)) settings.annotationNoteModality = 'atomic';
  if (!['atomic', 'aggregate'].includes(settings.commentNoteModality)) settings.commentNoteModality = 'atomic';
  if (!['parent', 'vault'].includes(settings.assetLocation)) settings.assetLocation = defaults.assetLocation;
  if (!['auto', 'http'].includes(settings.connectionMethod)) settings.connectionMethod = defaults.connectionMethod;
  if (typeof settings.showSnapshotProgress !== 'boolean') settings.showSnapshotProgress = defaults.showSnapshotProgress;
  if (!['stop', 'ask', 'skip-log', 'skip-warn', 'skip-silent'].includes(settings.propertyErrorPolicy)) settings.propertyErrorPolicy = defaults.propertyErrorPolicy;
  if (!Number.isFinite(settings.zoteroWriteIntervalSeconds) || settings.zoteroWriteIntervalSeconds < 0) settings.zoteroWriteIntervalSeconds = defaults.zoteroWriteIntervalSeconds;
  settings.descriptorNotes = loadMetadataNoteSettings(settings.descriptorNotes, 'descriptor');
  settings.collectionNotes = loadMetadataNoteSettings(settings.collectionNotes, 'collection');
  const validRelationships = new Set(defaultNoteRelationships().map(row => `${row.origin}:${row.destination}`));
  settings.noteRelationships = loadNoteRelationships(settings.noteRelationships.filter(row => validRelationships.has(`${row.origin}:${row.destination}`)));
  const filters = defaultGlobalFilters();
  settings.globalFilters = structuredClone(Object.fromEntries(Object.entries(filters).map(([key, value]) => [key, settings.globalFilters[key as keyof typeof filters] ?? value])) as typeof filters);
  settings.commentProperties = structuredClone(settings.commentProperties);
  settings.aggregateCommentProperties = structuredClone(settings.aggregateCommentProperties);
  settings.aggregateAnnotationProperties = structuredClone(settings.aggregateAnnotationProperties);
  settings.renderMarkdown = settings.renderMarkdown !== false;
  if (!Number.isInteger(settings.maximumDefaultSidebarWidth) || settings.maximumDefaultSidebarWidth < 180 || settings.maximumDefaultSidebarWidth > 600) settings.maximumDefaultSidebarWidth = defaults.maximumDefaultSidebarWidth;
  if (!Object.hasOwn(workbenchSearchTargets('annotations'), settings.annotationWorkbenchSearchTarget)) settings.annotationWorkbenchSearchTarget = defaults.annotationWorkbenchSearchTarget;
  if (!Object.hasOwn(REFERENCE_MODES, settings.annotationWorkbenchReferenceMode)) settings.annotationWorkbenchReferenceMode = defaults.annotationWorkbenchReferenceMode;
  if (!Object.hasOwn(SEARCH_ENGINES, settings.annotationWorkbenchSearchEngine)) settings.annotationWorkbenchSearchEngine = defaults.annotationWorkbenchSearchEngine;
  settings.annotationWorkbenchSearchEngine = referenceSearchEngine(settings.annotationWorkbenchReferenceMode, settings.annotationWorkbenchSearchEngine);
  if (!Number.isSafeInteger(settings.bulkOpenWarningThreshold) || settings.bulkOpenWarningThreshold < 0) settings.bulkOpenWarningThreshold = defaults.bulkOpenWarningThreshold;
  settings.properties = structuredClone(settings.properties);
  settings.citationNoteProperties = structuredClone(settings.citationNoteProperties);
  settings.annotationWorkbenchColumns = settings.annotationWorkbenchColumns.map(field => ({ ...field,
    ...(field.content !== undefined ? { content: Object.hasOwn(COLUMN_CONTENT, field.content) ? field.content : 'text' } : {}),
    ...(displaysImages(field.content) ? { imageSize: Number.isSafeInteger(field.imageSize) && field.imageSize! >= 24 && field.imageSize! <= 512 ? field.imageSize : DEFAULT_IMAGE_SIZE } : {}),
    widthPreference: field.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, field.widthPreference) ? field.widthPreference : 'default',
    wrap: field.wrap === true,
  }));
  if (!Object.hasOwn(workbenchSearchTargets('references'), settings.referenceWorkbenchSearchTarget)) settings.referenceWorkbenchSearchTarget = defaults.referenceWorkbenchSearchTarget;
  if (!Object.hasOwn(REFERENCE_MODES, settings.referenceWorkbenchReferenceMode)) settings.referenceWorkbenchReferenceMode = defaults.referenceWorkbenchReferenceMode;
  if (!Object.hasOwn(SEARCH_ENGINES, settings.referenceWorkbenchSearchEngine)) settings.referenceWorkbenchSearchEngine = defaults.referenceWorkbenchSearchEngine;
  settings.referenceWorkbenchSearchEngine = referenceSearchEngine(settings.referenceWorkbenchReferenceMode, settings.referenceWorkbenchSearchEngine);
  settings.referenceWorkbenchColumns = settings.referenceWorkbenchColumns.map(field => ({ ...field,
    ...(field.content !== undefined ? { content: Object.hasOwn(REFERENCE_COLUMN_CONTENT, field.content) ? field.content : 'text' } : {}),
    widthPreference: field.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, field.widthPreference) ? field.widthPreference : 'default', wrap: field.wrap === true }));
  for (const prefix of ['attachmentWorkbench', 'commentWorkbench'] as const) {
    settings[`${prefix}Columns`] = settings[`${prefix}Columns`].map(field => ({ ...field,
      ...(field.content !== undefined ? { content: Object.hasOwn(REFERENCE_COLUMN_CONTENT, field.content) ? field.content : 'text' } : {}),
      widthPreference: field.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, field.widthPreference) ? field.widthPreference : 'default', wrap: field.wrap === true }));
    if (!Object.hasOwn(workbenchSearchTargets(prefix === 'attachmentWorkbench' ? 'attachments' : 'comments'), settings[`${prefix}SearchTarget`])) settings[`${prefix}SearchTarget`] = defaults[`${prefix}SearchTarget`];
    if (!Object.hasOwn(SEARCH_SYNTAX, settings[`${prefix}SearchSyntax`])) settings[`${prefix}SearchSyntax`] = defaults[`${prefix}SearchSyntax`];
    if (!Object.hasOwn(REFERENCE_MODES, settings[`${prefix}ReferenceMode`])) settings[`${prefix}ReferenceMode`] = defaults[`${prefix}ReferenceMode`];
    if (!Object.hasOwn(SEARCH_ENGINES, settings[`${prefix}SearchEngine`])) settings[`${prefix}SearchEngine`] = defaults[`${prefix}SearchEngine`];
    settings[`${prefix}SearchEngine`] = referenceSearchEngine(settings[`${prefix}ReferenceMode`], settings[`${prefix}SearchEngine`]);
    settings[`${prefix}SearchFields`] = structuredClone(settings[`${prefix}SearchFields`]);
    const sort = normalizeWorkbenchSort(settings[`${prefix}DefaultSortField`], settings[`${prefix}DefaultSortDirection`], settings[`${prefix}Columns`]);
    settings[`${prefix}DefaultSortField`] = sort.field; settings[`${prefix}DefaultSortDirection`] = sort.direction;
  }
  for (const columns of [settings.annotationWorkbenchColumns, settings.referenceWorkbenchColumns, settings.attachmentWorkbenchColumns, settings.commentWorkbenchColumns, settings.zoteroDescriptorTagWorkbenchColumns]) {
    for (const column of columns) {
      if (column.textFormat !== undefined && !['auto', 'markdown', 'plain'].includes(column.textFormat)) column.textFormat = 'auto';
      if (column.headerDisplay !== undefined && !['text', 'icon', 'both'].includes(column.headerDisplay)) column.headerDisplay = 'text';
      if (column.headerIcon && (!['emoji', 'lucide'].includes(column.headerIcon.kind) || typeof column.headerIcon.value !== 'string')) delete column.headerIcon;
    }
  }
  settings.zoteroDescriptorTagWorkbenchColumns = settings.zoteroDescriptorTagWorkbenchColumns.map(column => ({ ...column,
    content: column.content && Object.hasOwn(REFERENCE_COLUMN_CONTENT, column.content) ? column.content : 'text',
    widthPreference: column.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, column.widthPreference) ? column.widthPreference : 'default', wrap: column.wrap === true }));
  settings.zoteroDescriptorTagWorkbenchGrouping = zoteroDescriptorTagViewExpression(settings.zoteroDescriptorTagWorkbenchGrouping);
  settings.zoteroDescriptorTagWorkbenchConflation = zoteroDescriptorTagViewExpression(settings.zoteroDescriptorTagWorkbenchConflation);
  for (const key of ['zoteroDescriptorTagWorkbenchSavedGroups', 'zoteroDescriptorTagWorkbenchSavedConflations'] as const) {
    settings[key] = Array.isArray(settings[key]) ? settings[key].filter(profile => profile && typeof profile.name === 'string' && profile.name.trim()).map(profile => ({ name: profile.name, expression: zoteroDescriptorTagViewExpression(profile.expression) })) : [];
  }
  const annotationSort = normalizeWorkbenchSort(settings.annotationWorkbenchDefaultSortField, settings.annotationWorkbenchDefaultSortDirection, settings.annotationWorkbenchColumns);
  settings.annotationWorkbenchDefaultSortField = annotationSort.field;
  settings.annotationWorkbenchDefaultSortDirection = annotationSort.direction;
  const referenceSort = normalizeWorkbenchSort(settings.referenceWorkbenchDefaultSortField, settings.referenceWorkbenchDefaultSortDirection, settings.referenceWorkbenchColumns);
  settings.referenceWorkbenchDefaultSortField = referenceSort.field;
  settings.referenceWorkbenchDefaultSortDirection = referenceSort.direction;
  return settings;
}
