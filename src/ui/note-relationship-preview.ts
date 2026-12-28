import type { App } from 'obsidian';
import { stringify } from 'yaml';
import { buildCatalog } from '../catalog';
import { buildMetadataNodes } from '../metadata-notes';
import { NoteOperations, type NoteRoot } from '../note-operations';
import { relationshipID, type NoteRelationship } from '../note-relationships';
import { ObsidianStore } from '../obsidian-store';
import { templateExample } from '../template-preview';
import type { NoteKind, Settings } from '../types';
import { projectItemContexts } from '../workbench/items';
import { typedNotePreviewIntegration } from './typed-note-integration';

/** Render example edges through the production planner without creating any notes. */
export async function noteRelationshipPreview(app: App, settings: Settings, relation: NoteRelationship, tagName: string, signal?: AbortSignal): Promise<{ forward: string; backward: string }> {
  const example = templateExample();
  const records = structuredClone([example.reference.raw.reference, example.annotation.raw.attachment, example.annotation.raw.annotation, example.comment.raw.comment]);
  for (const record of records) record.data.tags = [{ tag: tagName }];
  records[0]!.data.collections = ['COLLECT2'];
  const library = records[0]!.library;
  const catalog = buildCatalog(records, [
    { key: 'COLLECT1', version: 1, library, data: { name: 'Ecology' } },
    { key: 'COLLECT2', version: 1, library, data: { name: 'Island biogeography', parentCollection: 'COLLECT1' } },
  ], settings);
  const nodes = buildMetadataNodes(catalog, settings);
  const required = <T>(value: T | undefined, label: string): T => {
    if (!value) throw new Error(`Global filters removed the example ${label}. Choose another example or adjust the filters.`);
    return value;
  };
  const annotation = () => required(catalog.annotations[0], 'annotation');
  const comment = () => required(projectItemContexts(catalog, settings).comments[0], 'child note');
  const roots: Record<NoteKind, () => NoteRoot> = {
    citation: () => ({ kind: 'citation', context: required(catalog.references[0], 'Reference') }),
    annotation: () => ({ kind: 'annotation', context: annotation() }), comment: () => ({ kind: 'comment', context: comment() }),
    tag: () => ({ kind: 'tag', id: required(nodes.tags.find(node => node.name === tagName), 'tag').id }),
    collection: () => ({ kind: 'collection', id: required(nodes.collections.find(node => node.key === 'COLLECT2'), 'collection').id }),
    compilation: () => ({ kind: 'compilation', path: 'Sources/Compilations/Example.md', title: 'Example compilation',
      contexts: [relation.destination === 'comment' ? comment() : annotation()], body: '' }),
  };
  const relationships = settings.noteRelationships.map(row => relationshipID(row) === relationshipID(relation) ? relation
    : { ...row, forwardLink: false, createDestination: false, backlink: false });
  const plan = await new NoteOperations(new ObsidianStore(app), settings, catalog, { typedNotes: typedNotePreviewIntegration(app) })
    .plan([roots[relation.origin]()], { relationships }, signal);
  if (plan.errors.length) throw new Error(plan.errors.join('\n'));
  const edges = plan.relationships.find(row => relationshipID(row.row) === relationshipID(relation))?.targets ?? [];
  const missing = plan.roots.length ? 'The example has no matching destination.' : 'The example does not match the note settings.';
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
