import type { App } from 'obsidian';
import { stringify } from 'yaml';
import { NoteOperations, type NoteRoot } from '../note-operations';
import { relationshipID, type NoteRelationship } from '../note-relationships';
import { ObsidianStore } from '../obsidian-store';
import { stringValue, type NoteKind, type Settings } from '../types';
import { resolveVaultPath } from '../paths';
import type { NotePreviewSession } from './settings/note-preview';
import { typedNotePreviewIntegration } from './typed-note-integration';

/** Render example edges through the production planner without creating any notes. */
export async function noteRelationshipPreview(app: App, settings: Settings, relation: NoteRelationship, previews: NotePreviewSession, signal?: AbortSignal): Promise<{ forward: string; backward: string }> {
  await previews.ensure();
  const catalog = previews.catalog;
  if (!catalog) throw new Error('Load your Zotero library to preview relationship links.');
  const example = previews.templateExample();
  const required = <T>(value: T | undefined, label: string): T => {
    if (!value) throw new Error(`No ${label} is selected from the loaded library.`);
    return value;
  };
  const annotation = () => required(example.annotation, 'annotation');
  const comment = () => required(example.comment, 'child note');
  const roots: Record<NoteKind, () => NoteRoot> = {
    citation: () => ({ kind: 'citation', context: required(example.reference, 'Reference') }),
    annotation: () => ({ kind: 'annotation', context: annotation() }), comment: () => ({ kind: 'comment', context: comment() }),
    tag: () => ({ kind: 'tag', id: required(previews.metadataNode('tag'), 'tag').id }),
    collection: () => ({ kind: 'collection', id: required(previews.metadataNode('collection'), 'collection').id }),
    compilation: () => {
      const context = relation.destination === 'comment' ? comment() : annotation();
      const title = `Compilation — ${stringValue(context.reference.title) || context.zt.referenceKey}`;
      return { kind: 'compilation', path: resolveVaultPath(title, settings.compilationsBase, 'md', settings.maxFilenameLength, true),
        title, contexts: [context], body: '' };
    },
  };
  const relationships = settings.noteRelationships.map(row => relationshipID(row) === relationshipID(relation) ? relation
    : { ...row, forwardLink: false, createDestination: false, backlink: false });
  const plan = await new NoteOperations(new ObsidianStore(app), { ...settings, propertyErrorPolicy: 'stop' }, catalog, { typedNotes: typedNotePreviewIntegration(app) })
    .plan([roots[relation.origin]()], { relationships }, signal);
  if (plan.errors.length) throw new Error(plan.errors.join('\n'));
  const edges = plan.relationships.find(row => relationshipID(row.row) === relationshipID(relation))?.targets ?? [];
  const missing = plan.roots.length ? 'The selected library record has no matching destination.' : 'The selected library record does not match the note settings.';
  const render = (direction: 'forward' | 'backward'): string => {
    if (!edges.length) return missing;
    const properties: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
    for (const edge of edges) {
      const value = edge[direction];
      if (!value) continue;
      const links = properties[value.property] ??= [];
      if (!links.includes(value.link)) links.push(value.link);
    }
    return Object.keys(properties).length ? stringify(properties, { lineWidth: 0 }).trimEnd() : 'The property template is blank.';
  };
  return {
    forward: !relation.forwardLink ? 'Forward link disabled.' : render('forward'),
    backward: !relation.backlink ? 'Backlink disabled.' : render('backward'),
  };
}
