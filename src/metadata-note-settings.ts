import { compileFilterRule } from './filters';
import { validateProperty, validatePropertyUpdate } from './properties';
import { isObject, type NotePropertyRule, type TargetFilters, type TemplateSource } from './types';

export type MetadataNoteKind = 'tag' | 'collection';

export const METADATA_NOTE_FILTER_FIELDS: Record<MetadataNoteKind, Record<string, string>> = {
  tag: { tag: 'Tag name' },
  collection: { name: 'Collection name', fullPathName: 'Full collection path', key: 'Collection key' },
};

export interface NoteExpression {
  mode: 'template' | 'regex';
  input: 'name' | 'fullPathName';
  pattern: string;
  flags: string;
  replacements: { name: string; replacement: string }[];
}

export interface NoteTextExpression {
  mode: 'template' | 'regex';
  pattern: string;
  replacement: string;
  flags: string;
}

export type MetadataNoteExpressionField = 'baseDirectory' | 'filename' | 'title';
export const METADATA_NOTE_EXPRESSION_FIELDS = { baseDirectory: 'Base directory', filename: 'Filename', title: 'Title' } as const;

function defaultTextExpression(): NoteTextExpression {
  return { mode: 'template', pattern: '^([\\s\\S]*)$', replacement: '$1', flags: '' };
}

export interface MetadataNoteSettings {
  filters: TargetFilters;
  creationMode: 'template' | 'typed-note-workflows';
  baseDirectory: string;
  baseDirectoryExpression: NoteTextExpression;
  filenameExpression: NoteTextExpression;
  titleExpression: NoteTextExpression;
  filenameSource: TemplateSource;
  filenameTemplate: string;
  filenameTemplatePath: string;
  filenameAutoSanitize: boolean;
  titleSource: TemplateSource;
  titleTemplate: string;
  titleTemplatePath: string;
  bodySource: TemplateSource;
  bodyTemplate: string;
  bodyTemplatePath: string;
  properties: NotePropertyRule[];
  expression: NoteExpression;
  templateNoteType: string;
  noteType: string;
  typeSource: 'fixed' | 'inline' | 'file';
  typeMappings: string;
  typeMappingPath: string;
  preserveUnmanagedFields: boolean;
}

/** Tag and Collection notes have independent ordinary note settings. */
export function defaultMetadataNoteSettings(kind: MetadataNoteKind): MetadataNoteSettings {
  const note = kind === 'tag' ? 'tagNote' : 'collectionNote';
  return {
    filters: { inclusions: { enabled: true, rules: [] }, exclusions: { enabled: true, rules: [] } },
    creationMode: 'template', baseDirectory: kind === 'tag' ? 'Sources/Tags' : 'Sources/Collections',
    baseDirectoryExpression: defaultTextExpression(), filenameExpression: defaultTextExpression(), titleExpression: defaultTextExpression(),
    filenameSource: 'inline', filenameTemplate: kind === 'tag' ? '{{ tag.name | sanitizeFilepath }}' : '{{ collection.fullPathName }}',
    filenameTemplatePath: '', filenameAutoSanitize: true,
    titleSource: 'inline', titleTemplate: `{{ ${kind}.name }}`, titleTemplatePath: '',
    bodySource: 'inline', bodyTemplate: `# {{ ${note}.title }}\n`, bodyTemplatePath: '',
    properties: [
      { name: 'title', type: 'text', template: `{{ ${note}.title }}`, ifExists: 'overwrite' },
      { name: 'aliases', type: 'list', template: `{{ ${note}.title | compact }}`, ifExists: 'append' },
    ],
    expression: { mode: 'template', input: kind === 'collection' ? 'fullPathName' : 'name', pattern: '', flags: '', replacements: [] },
    templateNoteType: '', noteType: '', typeSource: 'fixed', typeMappings: '', typeMappingPath: '', preserveUnmanagedFields: true,
  };
}

export function validateMetadataNoteProperty(property: NotePropertyRule): void {
  validateProperty(property);
  validatePropertyUpdate(property);
}

/** Read the current shape only; obsolete profile configuration is not imported. */
export function loadMetadataNoteSettings(value: unknown, kind: MetadataNoteKind): MetadataNoteSettings {
  const defaults = defaultMetadataNoteSettings(kind);
  if (value == null) return defaults;
  if (!isObject(value)) throw new Error(`${kind} note settings must be a property map.`);
  const result = Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, value[key] ?? fallback])) as unknown as MetadataNoteSettings;
  const expression = isObject(value.expression) ? value.expression : {};
  result.expression = { ...defaults.expression, ...expression };
  validateMetadataNoteSettings(result, kind);
  return structuredClone(result);
}

/** Mapping filters retain the global predicate and inclusion/exclusion semantics. */
export function compileMetadataNoteFilters(filters: TargetFilters, kind: MetadataNoteKind): (fields: Record<string, string>) => boolean {
  if (!isObject(filters)) throw new Error('Metadata note filters must contain inclusion and exclusion sets.');
  const compile = (mode: 'inclusions' | 'exclusions') => {
    const set = filters[mode];
    if (!isObject(set) || typeof set.enabled !== 'boolean' || !Array.isArray(set.rules)) throw new Error('Metadata note filter sets require an enabled switch and a list of rules.');
    return set.enabled ? set.rules.map(rule => {
      if (!isObject(rule) || typeof rule.field !== 'string' || !Object.hasOwn(METADATA_NOTE_FILTER_FIELDS[kind], rule.field)) {
        throw new Error(`${kind === 'tag' ? 'Tag' : 'Collection'} note filters use ${Object.keys(METADATA_NOTE_FILTER_FIELDS[kind]).join(', ')} fields.`);
      }
      return { field: rule.field, match: compileFilterRule(rule, kind === 'tag' ? 'tags' : 'collections') };
    }) : [];
  };
  const inclusions = compile('inclusions'), exclusions = compile('exclusions');
  const matches = (rule: (typeof inclusions)[number], fields: Record<string, string>) => rule.match(Object.hasOwn(fields, rule.field) ? [fields[rule.field]!] : []);
  return fields => (!inclusions.length || inclusions.some(rule => matches(rule, fields))) && !exclusions.some(rule => matches(rule, fields));
}

export function validateMetadataNoteSettings(settings: MetadataNoteSettings, kind: MetadataNoteKind): void {
  compileMetadataNoteFilters(settings.filters, kind);
  if (!['template', 'typed-note-workflows'].includes(settings.creationMode)) throw new Error('Choose a metadata note creation method.');
  if (!['fixed', 'inline', 'file'].includes(settings.typeSource)) throw new Error('Choose a note type source.');
  for (const field of ['baseDirectory', 'filenameTemplate', 'filenameTemplatePath', 'titleTemplate', 'titleTemplatePath', 'bodyTemplate', 'bodyTemplatePath', 'templateNoteType', 'noteType', 'typeMappings', 'typeMappingPath'] as const) {
    if (typeof settings[field] !== 'string') throw new Error(`Metadata note ${field} must be text.`);
  }
  for (const field of ['filenameSource', 'titleSource', 'bodySource'] as const) {
    if (!['inline', 'file'].includes(settings[field])) throw new Error(`Choose inline text or a vault file for ${field}.`);
  }
  if (typeof settings.filenameAutoSanitize !== 'boolean' || typeof settings.preserveUnmanagedFields !== 'boolean') throw new Error('Metadata note switches must be true or false.');
  for (const field of Object.keys(METADATA_NOTE_EXPRESSION_FIELDS) as MetadataNoteExpressionField[]) {
    const expression = settings[`${field}Expression`];
    const label = `${kind === 'tag' ? 'Tag' : 'Collection'} note ${METADATA_NOTE_EXPRESSION_FIELDS[field].toLowerCase()}`;
    if (!isObject(expression) || !['template', 'regex'].includes(expression.mode)
      || typeof expression.pattern !== 'string' || typeof expression.replacement !== 'string' || typeof expression.flags !== 'string') {
      throw new Error(`${label}: choose a template or regular expression with text pattern, replacement, and flags.`);
    }
    if (expression.mode === 'regex' && (field === 'title' || settings.creationMode === 'template')) {
      if (!expression.pattern.trim()) throw new Error(`${label}: enter a regular expression.`);
      try { new RegExp(expression.pattern, expression.flags); }
      catch (error) { throw new Error(`${label}: invalid regular expression or flags (${String(error)}).`); }
    }
  }
  const expression = settings.expression;
  if (!isObject(expression) || !['template', 'regex'].includes(expression.mode) || !['name', 'fullPathName'].includes(expression.input)
    || typeof expression.pattern !== 'string' || typeof expression.flags !== 'string' || !Array.isArray(expression.replacements)) throw new Error('Choose a supported note expression.');
  const names = new Set<string>();
  for (const row of expression.replacements) {
    if (!isObject(row) || typeof row.name !== 'string' || typeof row.replacement !== 'string'
      || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(row.name) || names.has(row.name)) throw new Error('Replacement names must be unique variable names.');
    names.add(row.name);
  }
  if (expression.mode === 'regex') {
    if (!expression.pattern.trim()) throw new Error('Enter a matching regular expression.');
    new RegExp(expression.pattern, expression.flags);
  }
  if (!Array.isArray(settings.properties)) throw new Error('Metadata note properties must be a list.');
  for (const property of settings.properties) {
    if (!isObject(property) || typeof property.name !== 'string' || typeof property.template !== 'string') throw new Error('Metadata note properties require a name and template.');
    validateMetadataNoteProperty(property);
  }
}
