import type AtomicFusionPlugin from '../main';
import { NoteOperations, type NoteRoot } from '../note-operations';
import { ObsidianStore } from '../obsidian-store';
import { type NoteKind, type Settings } from '../types';
import type { NotePreviewSession, PreviewNoteKind } from './settings/note-preview';

/** Use the shared Settings selection for the same roots accepted by generation. */
export function previewNoteRoot(kind: NoteKind, previews: NotePreviewSession): NoteRoot {
  const example = previews.templateExample();
  const required = <T>(value: T | undefined, label: string): T => {
    if (!value) throw new Error(`No ${label} is selected from the loaded library.`);
    return value;
  };
  if (kind === 'citation') return { kind, context: required(example.reference, 'Reference') };
  if (kind === 'annotation') return { kind, context: required(example.annotation, 'annotation') };
  if (kind === 'comment') return { kind, context: required(example.comment, 'child note') };
  return { kind, id: required(previews.metadataNode(kind), kind).id };
}

/** Plan destinations and related notes without writing files or loading assets. */
export async function noteOperationPreview(owner: AtomicFusionPlugin, settings: Settings, kind: PreviewNoteKind, previews: NotePreviewSession, signal?: AbortSignal) {
  previews.requireLibraryInput(kind);
  await previews.ensure();
  if (!previews.catalog) throw new Error('Load your Zotero library to check note destinations.');
  const plan = await new NoteOperations(new ObsidianStore(owner.app), { ...settings, propertyErrorPolicy: 'stop' }, previews.catalog).plan([previewNoteRoot(kind, previews)], {}, signal);
  if (plan.errors.length) throw new Error(plan.errors.join('\n'));
  if (plan.cancelled) throw new Error('Destination check cancelled.');
  return plan;
}
