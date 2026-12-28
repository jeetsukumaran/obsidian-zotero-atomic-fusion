import { validateProperty, validatePropertyUpdate } from './properties';
import { isObject, type NotePropertyRule, type TemplateSource } from './types';

export type MetadataNoteKind = 'tag' | 'collection';

export interface NoteExpression {
  mode: 'template' | 'regex';
  input: 'name' | 'fullPathName';
  pattern: string;
  flags: string;
  replacements: { name: string; replacement: string }[];
}

export interface MetadataNoteSettings {
  creationMode: 'template' | 'typed-note-workflows';
  baseDirectory: string;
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
    creationMode: 'template', baseDirectory: kind === 'tag' ? 'Sources/Tags' : 'Sources/Collections',
    filenameSource: 'inline', filenameTemplate: kind === 'tag' ? '{{ tag.name | sanitizeFilepath }}' : '{{ collection.fullPathName }}',
    filenameTemplatePath: '', filenameAutoSanitize: true,
    titleSource: 'inline', titleTemplate: `{{ ${kind}.name }}`, titleTemplatePath: '',
    bodySource: 'inline', bodyTemplate: `# {{ ${note}.title }}\n`, bodyTemplatePath: '',
    properties: [{ name: 'title', type: 'text', template: `{{ ${note}.title }}`, ifExists: 'overwrite' }],
    expression: { mode: 'template', input: kind === 'collection' ? 'fullPathName' : 'name', pattern: '', flags: '', replacements: [] },
    noteType: '', typeSource: 'fixed', typeMappings: '', typeMappingPath: '', preserveUnmanagedFields: true,
  };
}

export function metadataNotePreset(kind: 'classifier' | 'plain-tag' | 'hierarchical-tag' | 'collection'): MetadataNoteSettings {
  const settings = defaultMetadataNoteSettings(kind === 'collection' ? 'collection' : 'tag');
  if (kind === 'classifier') {
    settings.baseDirectory = 'Classifiers';
    settings.expression = { mode: 'regex', input: 'name',
      pattern: '^\\s*~\\s*(?<class>[^>]*[^\\s>])\\s*>\\s*(?<name>\\S(?:.*?\\S)?)(?:\\s+:\\s+(?<predicate>.*))?\\s*$', flags: '', replacements: [] };
    settings.filenameTemplate = '{{ match.groups.class | strip | sanitizeFilepath }}/{{ match.groups.name | strip | sanitizeFilepath }}';
    settings.titleTemplate = '{{ match.groups.name | strip }}';
    settings.properties.push({ name: 'aliases', type: 'list', template: '{{ tagNote.title }}', ifExists: 'append' });
  } else if (kind === 'hierarchical-tag') {
    settings.filenameTemplate = "{% assign parts = tag.name | split: '/' %}{% for part in parts %}{{ part | strip | sanitizeFilepath }}{% unless forloop.last %}/{% endunless %}{% endfor %}";
    settings.titleTemplate = "{{ tag.name | split: '/' | last | strip }}";
  }
  return settings;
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
  validateMetadataNoteSettings(result);
  return structuredClone(result);
}

export function validateMetadataNoteSettings(settings: MetadataNoteSettings): void {
  if (!['template', 'typed-note-workflows'].includes(settings.creationMode)) throw new Error('Choose a metadata note creation method.');
  if (!['fixed', 'inline', 'file'].includes(settings.typeSource)) throw new Error('Choose a note type source.');
  for (const field of ['baseDirectory', 'filenameTemplate', 'filenameTemplatePath', 'titleTemplate', 'titleTemplatePath', 'bodyTemplate', 'bodyTemplatePath', 'noteType', 'typeMappings', 'typeMappingPath'] as const) {
    if (typeof settings[field] !== 'string') throw new Error(`Metadata note ${field} must be text.`);
  }
  for (const field of ['filenameSource', 'titleSource', 'bodySource'] as const) {
    if (!['inline', 'file'].includes(settings[field])) throw new Error(`Choose inline text or a vault file for ${field}.`);
  }
  if (typeof settings.filenameAutoSanitize !== 'boolean' || typeof settings.preserveUnmanagedFields !== 'boolean') throw new Error('Metadata note switches must be true or false.');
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
