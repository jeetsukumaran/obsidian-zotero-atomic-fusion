import type AtomicFusionPlugin from '../main';
import { stringify } from 'yaml';
import { NoteOperations } from '../note-operations';
import { relationshipID, type NoteRelationship } from '../note-relationships';
import { ObsidianStore } from '../obsidian-store';
import type { Settings } from '../types';
import { previewNoteRoot } from './note-operation-preview';
import type { NotePreviewSession } from './settings/note-preview';

/** Render example edges through the production planner without creating any notes. */
export async function noteRelationshipPreview(owner: AtomicFusionPlugin, settings: Settings, relation: NoteRelationship, previews: NotePreviewSession, signal?: AbortSignal): Promise<{ forward: string; backward: string }> {
  if (relation.origin !== 'compilation') previews.requireLibraryInput(relation.origin);
  await previews.ensure();
  const catalog = previews.catalog;
  if (!catalog) throw new Error('Load your Zotero library to preview relationship links.');
  const relationships = settings.noteRelationships.map(row => relationshipID(row) === relationshipID(relation) ? relation
    : { ...row, forwardLink: false, createDestination: false, backlink: false });
  const plan = await new NoteOperations(new ObsidianStore(owner.app, owner.manifest), { ...settings, propertyErrorPolicy: 'stop' }, catalog)
    .plan([previewNoteRoot(settings, relation.origin, previews, relation.destination)], { relationships }, signal);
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
