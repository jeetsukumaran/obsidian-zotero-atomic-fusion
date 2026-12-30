import type { NoteKind } from './types';

export interface NoteRelationship {
  origin: NoteKind;
  destination: Exclude<NoteKind, 'compilation'>;
  forwardLink: boolean;
  createDestination: boolean;
  backlink: boolean;
  forwardProperty: string;
  forwardTitle: string;
  backlinkProperty: string;
  backlinkTitle: string;
}

export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  citation: 'Citation', annotation: 'Annotation', comment: 'Comment', descriptor: 'Descriptor', collection: 'Collection', compilation: 'Compilation',
};

const destinations: Record<NoteKind, Exclude<NoteKind, 'compilation'>[]> = {
  annotation: ['citation', 'descriptor', 'collection'], comment: ['citation', 'descriptor', 'collection'],
  citation: ['annotation', 'comment', 'descriptor', 'collection'], descriptor: ['citation', 'annotation', 'comment', 'collection'],
  collection: ['citation', 'annotation', 'comment', 'descriptor'], compilation: ['citation', 'annotation', 'comment', 'descriptor', 'collection'],
};

export function relationshipID(relationship: Pick<NoteRelationship, 'origin' | 'destination'>): string {
  return `${relationship.origin}:${relationship.destination}`;
}

export function relationshipProperty(kind: NoteKind, other: NoteKind): string {
  if (kind === 'citation') return other === 'annotation' || other === 'comment' ? 'reference-citation-note' : 'reference-citations';
  return { annotation: 'reference-annotations', comment: 'reference-comments', descriptor: 'reference-descriptor-notes',
    collection: 'reference-collection-notes', compilation: 'reference-compilations' }[kind];
}

export function defaultNoteRelationships(): NoteRelationship[] {
  return (['annotation', 'comment', 'citation', 'descriptor', 'collection', 'compilation'] as NoteKind[]).flatMap(origin =>
    destinations[origin].map(destination => ({ origin, destination, forwardLink: false, createDestination: false, backlink: false,
      forwardProperty: relationshipProperty(destination, origin), forwardTitle: '', backlinkProperty: relationshipProperty(origin, destination), backlinkTitle: '' })));
}

/** Normalize the complete directed table once for settings and operation overrides. */
export function loadNoteRelationships(rows: NoteRelationship[]): NoteRelationship[] {
  const byID = new Map<string, NoteRelationship>();
  for (const row of rows) {
    if (!destinations[row.origin]?.includes(row.destination)) throw new Error(`Unsupported note relationship: ${row.origin} → ${row.destination}.`);
    const id = relationshipID(row);
    if (byID.has(id)) throw new Error(`The note relationship ${id} is configured more than once.`);
    for (const name of ['forwardLink', 'createDestination', 'backlink'] as const) if (typeof row[name] !== 'boolean') throw new Error(`Relationship ${id}: ${name} must be a checkbox value.`);
    for (const name of ['forwardProperty', 'forwardTitle', 'backlinkProperty', 'backlinkTitle'] as const) if (typeof row[name] !== 'string') throw new Error(`Relationship ${id}: ${name} must be text.`);
    byID.set(id, { ...row });
  }
  return defaultNoteRelationships().map(row => byID.get(relationshipID(row)) ?? row);
}
