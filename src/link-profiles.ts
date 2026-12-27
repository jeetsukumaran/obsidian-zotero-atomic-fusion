import { Document } from 'yaml';
import { parseNote } from './note';
import { templatePath } from './paths';
import { validateNoteLinkMapping } from './note-links';
import { errorMessage, isObject, type LinkProfileDefinition, type NoteLinkBinding, type NoteLinkMapping, type NoteLinkSource, type VaultStore } from './types';

export const LINK_PROFILE_NAMESPACE = 'zaf-link-profile';

export function defaultNoteLinkBinding(source: NoteLinkSource = 'annotation-tags'): NoteLinkBinding {
  return { id: crypto.randomUUID(), propertyName: '', source, includeManualTags: true, includeAutomaticTags: false, profileId: '', profilePath: '' };
}

/** Fresh profiles always use Template, irrespective of installed note types. */
export function defaultLinkProfile(input: LinkProfileDefinition['input'] = 'tag'): LinkProfileDefinition {
  return {
    id: crypto.randomUUID(), name: 'New link profile', input, inclusionPatterns: [], exclusionPatterns: [],
    expression: { mode: 'template', input: input === 'collection' ? 'fullPathName' : 'name', pattern: '', flags: '', replacements: [] },
    baseDirectory: '', pathTemplate: input === 'collection' ? '{{ collection.fullPathName }}' : '{{ tag.name }}', titleTemplate: '',
    linkedNote: { create: true, creationMode: 'template', noteType: '', typeSource: 'fixed', typeMappings: '', typeMappingPath: '', titleTemplate: '',
      source: 'inline', template: '# {{ targetTitle }}\n', templatePath: '', properties: [], backlinkEnabled: true,
      backlinkProperty: '{{ origin.backlinkProperty }}', backlinkDisplayTitle: '' },
  };
}

export function linkProfilePreset(kind: 'classifier' | 'plain-tag' | 'hierarchical-tag' | 'collection'): LinkProfileDefinition {
  const profile = defaultLinkProfile(kind === 'collection' ? 'collection' : 'tag');
  profile.name = { classifier: 'Classifier', 'plain-tag': 'Plain tag', 'hierarchical-tag': 'Hierarchical tag', collection: 'Collection hierarchy' }[kind];
  profile.baseDirectory = kind === 'classifier' ? 'Classifiers' : kind === 'collection' ? 'Collections' : 'Topics';
  if (kind === 'plain-tag') profile.pathTemplate = '{{ tag.name | sanitizeFilepath }}';
  let title = kind === 'collection' ? '{{ collection.name }}' : '{{ tag.name }}';
  if (kind === 'classifier') {
    profile.expression = { mode: 'regex', input: 'name',
      pattern: '^\\s*~\\s*(?<class>[^>]*[^\\s>])\\s*>\\s*(?<name>\\S(?:.*?\\S)?)(?:\\s+:\\s+(?<predicate>.*))?\\s*$', flags: '', replacements: [] };
    profile.pathTemplate = '{{ match.groups.class | strip | sanitizeFilepath }}/{{ match.groups.name | strip | sanitizeFilepath }}';
    title = '{{ match.groups.name | strip }}';
    profile.linkedNote.backlinkDisplayTitle = '{% assign predicate = match.groups.predicate | strip %}{% if predicate != blank %}{{ predicate }} {% endif %}({{ reference.citationKey | default: reference.key }})';
  } else if (kind === 'hierarchical-tag') {
    profile.pathTemplate = "{% assign parts = tag.name | split: '/' %}{% for part in parts %}{{ part | strip | sanitizeFilepath }}{% unless forloop.last %}/{% endunless %}{% endfor %}";
    title = "{{ tag.name | split: '/' | last | strip }}";
  } else if (kind === 'collection') {
    profile.pathTemplate = "{% assign parts = collection.fullPathName | split: '/' %}{% for part in parts %}{{ part | strip | sanitizeFilepath }}{% unless forloop.last %}/{% endunless %}{% endfor %}";
  }
  profile.titleTemplate = title;
  profile.linkedNote.titleTemplate = title;
  profile.linkedNote.properties = [{ name: 'title', type: 'text', template: '{{ targetTitle }}', ifExists: 'overwrite' },
    { name: 'aliases', type: 'list', template: '{{ targetTitle }}', ifExists: 'append' }];
  return profile;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${label} must be a property map.`);
  return value;
}
function fields(value: Record<string, unknown>, strings: string[], booleans: string[], label: string): void {
  for (const name of strings) if (typeof value[name] !== 'string') throw new Error(`${label}.${name} must be text.`);
  for (const name of booleans) if (typeof value[name] !== 'boolean') throw new Error(`${label}.${name} must be true or false.`);
}
function stringArray(value: unknown, label: string): asserts value is string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error(`${label} must be a list of text values.`);
}

export function validateNoteLinkBinding(value: unknown): asserts value is NoteLinkBinding {
  const binding = object(value, 'Link binding');
  fields(binding, ['id', 'propertyName', 'source', 'profileId', 'profilePath'], ['includeManualTags', 'includeAutomaticTags'], 'Link binding');
  if (!(binding.id as string).trim()) throw new Error('A link binding needs a stable identifier.');
  if (!(binding.profileId as string).trim() || !(binding.profilePath as string).trim()) throw new Error('Select a shared link profile.');
  const allowed = new Set(['id', 'propertyName', 'source', 'profileId', 'profilePath', 'includeManualTags', 'includeAutomaticTags']);
  for (const key of Object.keys(binding)) if (!allowed.has(key)) throw new Error(`Unsupported link binding field: ${key}.`);
  profilePath(binding.profilePath as string);
}

export function loadNoteLinkBinding(value: unknown): NoteLinkBinding {
  validateNoteLinkBinding(value);
  return structuredClone(value);
}

export function validateLinkProfile(value: unknown): asserts value is LinkProfileDefinition {
  const profile = object(value, 'Link profile');
  fields(profile, ['id', 'name', 'input', 'baseDirectory', 'pathTemplate', 'titleTemplate'], [], 'Link profile');
  if (!(profile.id as string).trim() || !(profile.name as string).trim()) throw new Error('A link profile needs an identifier and display name.');
  if (!['tag', 'collection', 'any'].includes(profile.input as string)) throw new Error('Choose a supported link profile input kind.');
  stringArray(profile.inclusionPatterns, 'Profile inclusions'); stringArray(profile.exclusionPatterns, 'Profile exclusions');
  const expression = object(profile.expression, 'Profile expression');
  fields(expression, ['mode', 'input', 'pattern', 'flags'], [], 'Profile expression');
  if (!['template', 'regex'].includes(expression.mode as string) || !['name', 'fullPathName'].includes(expression.input as string)) throw new Error('Choose a supported profile expression and input.');
  if (!Array.isArray(expression.replacements)) throw new Error('Profile replacements must be a list.');
  const names = new Set<string>();
  for (const replacement of expression.replacements) {
    const row = object(replacement, 'Profile replacement'); fields(row, ['name', 'replacement'], [], 'Profile replacement');
    const name = row.name as string;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || names.has(name)) throw new Error('Replacement names must be unique variable names.');
    names.add(name);
  }
  if (expression.mode === 'regex') {
    if (!(expression.pattern as string).trim()) throw new Error('Enter a matching regular expression.');
    new RegExp(expression.pattern as string, expression.flags as string);
  }
  const linked = object(profile.linkedNote, 'Linked note');
  fields(linked, ['creationMode', 'noteType', 'typeSource', 'typeMappings', 'typeMappingPath', 'titleTemplate', 'source', 'template', 'templatePath', 'backlinkProperty', 'backlinkDisplayTitle'], ['create', 'backlinkEnabled'], 'Linked note');
  if (Object.hasOwn(linked, 'update')) throw new Error('Linked note profiles no longer have an update setting. Configured properties apply to existing notes.');
  if (!['inline', 'file'].includes(linked.source as string)) throw new Error('Choose inline profile content or a body template file.');
  if (!Array.isArray(linked.properties)) throw new Error('Linked note properties must be a list.');
  for (const property of linked.properties) fields(object(property, 'Linked note property'), ['name', 'type', 'template'], [], 'Linked note property');
  const definition = value as LinkProfileDefinition;
  validateNoteLinkMapping(mappingFromDefinition(definition, { ...defaultNoteLinkBinding(definition.input === 'collection' ? 'reference-collections' : 'reference-tags'), profileId: definition.id, profilePath: 'profile.md' }));
}

function mappingFromDefinition(profile: LinkProfileDefinition, binding: NoteLinkBinding): NoteLinkMapping {
  return { id: binding.id, profileId: profile.id, source: binding.source, propertyName: binding.propertyName,
    includeManualTags: binding.includeManualTags, includeAutomaticTags: binding.includeAutomaticTags,
    inclusionPatterns: structuredClone(profile.inclusionPatterns), exclusionPatterns: structuredClone(profile.exclusionPatterns), expression: structuredClone(profile.expression),
    baseDirectory: profile.baseDirectory, pathTemplate: profile.pathTemplate, titleTemplate: profile.titleTemplate, linkedNote: structuredClone(profile.linkedNote) };
}

export function resolveLinkProfileDefinition(profile: LinkProfileDefinition, binding: NoteLinkBinding): NoteLinkMapping {
  validateLinkProfile(profile);
  const input = binding.source === 'reference-collections' ? 'collection' : 'tag';
  if (profile.input !== 'any' && profile.input !== input) throw new Error(`Profile “${profile.name}” accepts ${profile.input} inputs, but this binding selects ${input} inputs.`);
  const mapping = mappingFromDefinition(profile, binding);
  validateNoteLinkMapping(mapping);
  return mapping;
}

/** Inspect reserved configuration before offering conversion of a plain body template. */
export function hasLinkProfileConfiguration(text: string): boolean {
  const note = parseNote(text);
  return note.document.has(LINK_PROFILE_NAMESPACE);
}

export function parseLinkProfile(text: string, path = 'Link profile'): LinkProfileDefinition {
  try {
    const { document, body } = parseNote(text);
    if (!document.has(LINK_PROFILE_NAMESPACE)) throw new Error(`The Markdown file does not contain ${LINK_PROFILE_NAMESPACE} configuration.`);
    const config = object(document.toJS({ maxAliasCount: 50 }), 'Profile frontmatter')[LINK_PROFILE_NAMESPACE];
    const value = object(config, LINK_PROFILE_NAMESPACE);
    const linkedNote = { ...object(value.linkedNote, 'Linked note'), template: body };
    const profile = { ...value, linkedNote };
    validateLinkProfile(profile);
    return profile;
  } catch (error) { throw new Error(`${path}: ${errorMessage(error)}`); }
}

export function serializeLinkProfile(profile: LinkProfileDefinition): string {
  validateLinkProfile(profile);
  const { template: body, ...linkedNote } = profile.linkedNote;
  const document = new Document({ [LINK_PROFILE_NAMESPACE]: { ...profile, linkedNote } });
  return `---\n${document.toString({ lineWidth: 0 })}---\n${body}`;
}

function profilePath(path: string): string {
  const normalized = templatePath(path);
  if (!/\.md$/i.test(normalized)) throw new Error('A shared link profile must be a Markdown file.');
  return normalized;
}

export interface LinkProfileEntry { path: string; profile: LinkProfileDefinition; }
interface ProfileSnapshot { entries: LinkProfileEntry[]; text: Map<string, string>; errors: Map<string, string>; }

/** Read one consistent vault snapshot until reset begins the next operation. */
export class LinkProfileStore {
  readonly diagnostics: { path: string; message: string }[] = [];
  private snapshot?: Promise<ProfileSnapshot>;
  constructor(private readonly vault: VaultStore) {}

  reset(): void { this.snapshot = undefined; this.diagnostics.length = 0; }

  private readSnapshot(): Promise<ProfileSnapshot> {
    return this.snapshot ??= (async () => {
      const entries: LinkProfileEntry[] = [], text = new Map<string, string>(), errors = new Map<string, string>();
      for (const path of this.vault.markdownFiles()) {
        let content: string | undefined;
        try {
          content = await this.vault.read(path); text.set(path, content);
          if (hasLinkProfileConfiguration(content)) entries.push({ path, profile: parseLinkProfile(content, path) });
        } catch (error) {
          if (content !== undefined && !content.includes(LINK_PROFILE_NAMESPACE)) continue;
          const message = errorMessage(error); errors.set(path, message); this.diagnostics.push({ path, message });
        }
      }
      return { entries, text, errors };
    })();
  }

  async list(): Promise<LinkProfileEntry[]> { return structuredClone((await this.readSnapshot()).entries); }

  async load(ref: Pick<NoteLinkBinding, 'profileId' | 'profilePath'>): Promise<LinkProfileEntry> {
    const path = profilePath(ref.profilePath), snapshot = await this.readSnapshot();
    const matches = snapshot.entries.filter(entry => entry.profile.id === ref.profileId);
    if (matches.length > 1) throw new Error(`Duplicate link profile identifier ${ref.profileId}: ${matches.map(entry => entry.path).join(', ')}.`);
    if (matches[0]) return structuredClone(matches[0]);
    const invalid = snapshot.errors.get(path);
    if (invalid) throw new Error(invalid);
    if (snapshot.text.has(path)) throw new Error(`Shared link profile ${path} does not have the selected identifier ${ref.profileId}. Select the intended profile again.`);
    throw new Error(`Shared link profile ${path} (${ref.profileId}) is missing.`);
  }

  async save(path: string, profile: LinkProfileDefinition, expectedText?: string): Promise<void> {
    path = profilePath(path);
    const text = serializeLinkProfile(profile);
    const snapshot = await this.readSnapshot();
    const duplicates = snapshot.entries.filter(entry => entry.profile.id === profile.id && entry.path !== path);
    if (duplicates.length) throw new Error(`Duplicate link profile identifier ${profile.id}: ${duplicates.map(entry => entry.path).join(', ')}.`);
    const original = expectedText ?? snapshot.text.get(path);
    if (original !== undefined) {
      const existing = parseLinkProfile(original, path);
      if (existing.id !== profile.id) throw new Error(`Link profile ${path} has a different identifier. Save the duplicate to a new file.`);
    }
    if (original === undefined) {
      if (this.vault.exists(path)) throw new Error(`Link profile ${path} changed while editing. Reload it before saving.`);
      await this.vault.create(path, text);
    } else {
      await this.vault.process(path, current => {
        if (current !== original) throw new Error(`Link profile ${path} changed while editing. Reload it before saving.`);
        return text;
      });
    }
    this.reset();
  }

  async resolve(binding: NoteLinkBinding): Promise<NoteLinkMapping> {
    validateNoteLinkBinding(binding);
    return resolveLinkProfileDefinition((await this.load(binding)).profile, binding);
  }
}
