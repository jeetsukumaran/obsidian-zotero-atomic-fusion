import { defaultLinkProfile, defaultNoteLinkBinding, resolveLinkProfileDefinition } from './link-profiles';
import { evaluateProfileMatches } from './link-profile-evaluator';
import { noteOrigin } from './backlinks';
import { isPropertyTemplate, validateBacklinkPropertyTemplate, validateProperty, validatePropertyUpdate } from './properties';
import { LinkedNoteCreationCancelled, type PreparedTypedNote } from './typed-note-workflows';
import { resolveVaultFolder, resolveVaultPath } from './paths';
import { metadataValues, validateMetadataSelection } from './metadata';
import { PropertyProcessing, PropertyProcessingStopped } from './property-processing';
import { propertyName, type NoteLinkContext, type LinkedNoteProperty, type LinkedNoteSettings, type NoteLinkMapping, type NoteLinkSource } from './types';

export const NOTE_LINK_SOURCES: Record<NoteLinkSource, string> = {
  'comment-tags': 'Comment tags',
  'comment-and-reference-tags': 'Comment and reference tags',
  'annotation-tags': 'Annotation tags',
  'annotation-and-reference-tags': 'Annotation and reference tags',
  'reference-tags': 'Reference tags',
  'reference-collections': 'Reference collections',
};

/** Construct an ephemeral mapping for direct evaluators and tests, never settings. */
export function defaultNoteLinkMapping(source: NoteLinkSource = 'annotation-tags'): NoteLinkMapping {
  const profile = defaultLinkProfile(source === 'reference-collections' ? 'collection' : 'tag');
  return resolveLinkProfileDefinition(profile, { ...defaultNoteLinkBinding(source), profileId: profile.id, profilePath: 'profile.md' });
}

export function validateLinkedNoteProperty(property: LinkedNoteProperty): void {
  validateProperty(property);
  validatePropertyUpdate(property);
}

/** Configuration checks shared by the profile editor and link rendering. */
export function validateNoteLinkMapping(mapping: NoteLinkMapping, propertyChecks = true): void {
  if (propertyChecks && mapping.propertyName.trim() && !isPropertyTemplate(mapping.propertyName) && propertyName(mapping.propertyName) === 'tags') throw new Error('The tags property requires Obsidian tags. Choose another property for note links.');
  if (!Object.hasOwn(NOTE_LINK_SOURCES, mapping.source)) throw new Error('Choose a supported source.');
  validateMetadataSelection(mapping);
  const linked = mapping.linkedNote;
  if (!['template', 'typed-note-workflows'].includes(linked.creationMode)) throw new Error('Choose a linked note creation method.');
  if (linked.creationMode === 'typed-note-workflows' && linked.typeSource === 'fixed' && !linked.noteType.trim()) throw new Error('Choose a linked note type.');
  if (!['fixed', 'inline', 'file'].includes(linked.typeSource)) throw new Error('Choose a note type source.');
  if (linked.creationMode === 'typed-note-workflows' && linked.typeSource !== 'fixed') {
    if (mapping.source === 'reference-collections') throw new Error('Tag-to-type rules require a tag source. Choose a fixed type for collections.');
    if (linked.typeSource === 'file' && !linked.typeMappingPath.trim()) throw new Error('Enter the path to a Markdown mapping note in this vault.');
  }
  if (linked.create && linked.creationMode === 'template' && linked.source === 'file' && !linked.templatePath.trim()) throw new Error('Enter a linked-note template path.');
  const names = new Set<string>();
  for (const property of propertyChecks ? linked.properties : []) {
    validateLinkedNoteProperty(property);
    if (!property.name.trim() || isPropertyTemplate(property.name)) continue;
    names.add(propertyName(property.name));
  }
  if (propertyChecks && linked.backlinkEnabled) {
    validateBacklinkPropertyTemplate(linked.backlinkProperty, [...names]);
  }
}

export interface LinkedNoteInput {
  bindingId: string;
  sourceName: string;
  scope: NoteLinkContext;
  settings: LinkedNoteSettings;
}
export interface LinkedNoteTarget extends LinkedNoteInput {
  path: string;
  scope: NoteLinkContext & { targetPath: string; targetTitle: string };
  preparedNote?: PreparedTypedNote;
}
export type ResolveTypedNoteTarget = (input: LinkedNoteInput) => Promise<LinkedNoteTarget | undefined>;
export interface NoteLinks {
  properties: Map<string, string[]>;
  targets: LinkedNoteTarget[];
  failedBindings: Set<string>;
}

export function validateLinkTitle(title: string): void {
  // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
  if (/[\x00-\x1f\x7f[\]|]/.test(title)) throw new Error('Link titles cannot contain line breaks, control characters, brackets, or |.');
}

/** Resolve each profile once so outgoing links and linked-note writes share the same destinations. */
export async function resolveNoteLinks(mappings: NoteLinkMapping[], context: NoteLinkContext,
  render: (template: string, scope: object) => Promise<string>, resolveTypedTarget?: ResolveTypedNoteTarget, processing = new PropertyProcessing(), signal?: AbortSignal): Promise<NoteLinks> {
  if (signal?.aborted) throw new LinkedNoteCreationCancelled();
  const properties = new Map<string, Set<string>>();
  const targets: LinkedNoteTarget[] = [];
  const failedBindings = new Set<string>();
  context = { ...context, origin: context.origin ?? noteOrigin(context) };
  for (const [index, mapping] of mappings.entries()) {
    try {
      validateNoteLinkMapping(mapping, false);
      // Preserve empty link lists for literal names, as in existing profiles.
      if (mapping.propertyName.trim() && !isPropertyTemplate(mapping.propertyName)) {
        const property = propertyName(mapping.propertyName);
        if (property === 'tags') throw new Error('The tags property requires Obsidian tags. Choose another property for note links.');
        if (!properties.has(property)) properties.set(property, new Set());
      }
      const values = metadataValues({ ...mapping, inclusionPatterns: [], exclusionPatterns: [] }, context);
      const matches = await evaluateProfileMatches({ values: values.map(value => ({ name: value.name,
        fullPathName: typeof value.collection?.fullPathName === 'string' ? value.collection.fullPathName : undefined })),
        expression: mapping.expression, inclusionPatterns: mapping.inclusionPatterns ?? [], exclusionPatterns: mapping.exclusionPatterns }, signal);
      for (const [valueIndex, value] of values.entries()) {
        if (signal?.aborted) throw new LinkedNoteCreationCancelled();
        const match = matches[valueIndex];
        if (!match) continue;
        try {
          const scope = { ...context, ...value, match };
          const renderedName = await render(mapping.propertyName, scope);
          if (!renderedName.trim()) continue;
          const property = propertyName(renderedName);
          if (property === 'tags') throw new Error('The tags property requires Obsidian tags. Choose another property for note links.');
          const typed = mapping.linkedNote.creationMode === 'typed-note-workflows';
          let resolved: LinkedNoteTarget | undefined;
          let title = '';
          if (typed) {
            if (!resolveTypedTarget) throw new Error('Typed note links require the Typed Note Workflows destination resolver.');
            resolved = await resolveTypedTarget({ bindingId: mapping.id, sourceName: value.name, settings: mapping.linkedNote, scope });
          } else {
            const renderedPath = (await render(mapping.pathTemplate, scope)).trim();
            if (!renderedPath) continue;
            const base = resolveVaultFolder(await render(mapping.baseDirectory, scope));
            const path = resolveVaultPath(renderedPath, base, 'md');
            title = (await render(mapping.titleTemplate, scope)).trim();
            validateLinkTitle(title);
            const targetTitle = mapping.linkedNote.titleTemplate.trim() ? (await render(mapping.linkedNote.titleTemplate, scope)).trim()
              : title || path.split('/').at(-1)!.replace(/\.md$/i, '');
            validateLinkTitle(targetTitle);
            resolved = { bindingId: mapping.id, sourceName: value.name, path, settings: mapping.linkedNote,
              scope: { ...scope, targetPath: path, targetTitle } };
          }
          if (!resolved) continue;
          const resolvedTitle = typed ? (await render(mapping.titleTemplate, resolved.scope)).trim() : title;
          validateLinkTitle(resolvedTitle);
          const alias = resolvedTitle && (!typed || resolvedTitle !== resolved.path.split('/').at(-1)!.replace(/\.md$/i, '')) ? resolvedTitle : '';
          const links = properties.get(property) ?? new Set<string>();
          properties.set(property, links);
          links.add(`[[${resolved.path.replace(/\.md$/i, '')}${alias ? `|${alias}` : ''}]]`);
          targets.push(resolved);
        } catch (error) {
          if (signal?.aborted) throw new LinkedNoteCreationCancelled();
          if (error instanceof LinkedNoteCreationCancelled || error instanceof PropertyProcessingStopped) throw error;
          failedBindings.add(mapping.id);
          await processing.failure(error, `Note links mapping ${index + 1} (${mapping.propertyName || 'unnamed'}), ${value.name}`);
        }
      }
    } catch (error) {
      if (signal?.aborted) throw new LinkedNoteCreationCancelled();
      if (error instanceof LinkedNoteCreationCancelled || error instanceof PropertyProcessingStopped) throw error;
      failedBindings.add(mapping.id);
      await processing.failure(error, `Note links mapping ${index + 1} (${mapping.propertyName || 'unnamed'})`);
    }
  }
  return { properties: new Map([...properties].map(([name, links]) => [name, [...links]])), targets, failedBindings };
}
