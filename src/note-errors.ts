import { PropertyProcessingStopped } from './property-processing';
import { NOTE_KIND_LABELS } from './note-relationships';
import { errorMessage, type NoteKind } from './types';

export class NoteOperationCancelled extends Error {
  constructor() { super('Note operation cancelled.'); }
}

export function noteDefinitionLocation(kind: NoteKind): string {
  if (kind === 'compilation') return 'aggregate note generation dialog';
  const page = kind === 'descriptor' ? 'Descriptor tag notes' : `${NOTE_KIND_LABELS[kind]} notes`;
  return `Settings → Notes → ${page}`;
}

/** Add the responsible definition or record without changing operation control signals. */
export async function withNoteContext<T>(description: string, action: () => Promise<T>): Promise<T> {
  try { return await action(); }
  catch (error) {
    if (error instanceof NoteOperationCancelled || error instanceof PropertyProcessingStopped
      || error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(`${description}: ${errorMessage(error)}`, { cause: error });
  }
}
