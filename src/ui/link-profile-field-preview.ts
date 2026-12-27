import { stringify } from 'yaml';
import { parseNote } from '../note';
import { isObject } from '../types';
import type { LinkProfilePreviewTarget } from '../link-profile-preview';
import type { LinkProfilePreviewState } from './link-profile-preview-pane';

export type ProfilePreviewField = 'creation' | 'folder' | 'path' | 'title' | 'body' | 'forward'
  | 'backlinkEnabled' | 'backlinkProperty' | 'backlinkDisplay' | 'properties' | 'matching' | 'input' | 'noteType';

/** Format one production preview result; never render templates or evaluate matching rules here. */
export function formatProfileFieldPreview(key: ProfilePreviewField, state: LinkProfilePreviewState): string {
  if (state.status === 'loading') return 'Updating example…';
  if (state.status === 'error') return `Preview unavailable: ${state.message}`;
  const { profile, result } = state;
  if (!result.targets.length) return 'No target for this example. Check the input, matching rules, and destination.';
  if (key === 'creation') return profile.linkedNote.create
    ? profile.linkedNote.creationMode === 'template' ? 'Missing notes are created from the rendered body and properties.'
      : 'Missing notes are created by Typed Note Workflows. The profile supplies properties and backlinks.'
    : 'Create missing notes is disabled. Outgoing links remain; existing targets can still receive property updates.';
  if (key === 'backlinkEnabled') return profile.linkedNote.backlinkEnabled
    ? result.targets.some(target => target.backlink) ? 'Enabled. The originating note is linked below.'
      : 'Enabled, but this example writes no backlink. The property may be blank or the target may be missing with creation disabled.'
    : 'Disabled. No backlink is written.';
  if (key === 'matching' || key === 'input' || key === 'noteType') {
    return result.links.targets.map(target => {
      const scope = target.scope as unknown as Record<string, unknown>;
      if (key === 'noteType') return target.settings.noteType || '(No note type is assigned.)';
      const collection = isObject(scope.collection) ? scope.collection : undefined;
      const tag = isObject(scope.tag) ? scope.tag : undefined;
      const input = typeof collection?.fullPathName === 'string' ? collection.fullPathName : target.sourceName;
      const kind = collection ? 'Collection' : tag?.type === 1 ? 'Automatic tag' : 'Manual tag';
      if (key === 'input') return `${kind}: ${input}`;
      const match = isObject(scope.match) ? scope.match : {};
      return stringify({ input, kind, mode: profile.expression.mode, status: 'Matched',
        ...(profile.expression.mode === 'regex' ? { captures: match.captures ?? [], groups: match.groups ?? {}, replacements: match.values ?? {} } : {}) }).trim();
    }).join('\n\n');
  }
  const value = (target: LinkProfilePreviewTarget): string => {
    switch (key) {
      case 'folder': return target.path.includes('/') ? target.path.slice(0, target.path.lastIndexOf('/')) : '(Vault root)';
      case 'path': return target.path;
      case 'title': return target.title || '(Empty title)';
      case 'body': return !profile.linkedNote.create ? 'Create missing notes is disabled. Existing note bodies are preserved.'
        : profile.linkedNote.creationMode === 'typed-note-workflows' ? 'Typed Note Workflows supplies the initial body when the note is created.'
          : parseNote(target.newTarget).body.trim() || '(Empty body)';
      case 'forward': return target.forwardLinks.join('\n') || '(No outgoing link)';
      case 'backlinkProperty': return !profile.linkedNote.backlinkEnabled ? 'Backlinks are disabled.' : target.backlinkProperty ?? '(Omitted)';
      case 'backlinkDisplay': return !profile.linkedNote.backlinkEnabled ? 'Backlinks are disabled.'
        : target.backlink ? target.backlinkDisplayTitle || '(Path only; no display title)' : '(No backlink)';
      case 'properties': return Object.keys(target.properties).length ? stringify(target.properties).trim() : '(No target properties)';
    }
  };
  return result.targets.map(target => result.targets.length > 1 ? `${target.path}\n${value(target)}` : value(target)).join('\n\n');
}
