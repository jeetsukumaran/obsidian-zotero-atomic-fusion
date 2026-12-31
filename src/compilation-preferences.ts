import { resolveVaultFolder } from './paths';
import { localDateTime } from './date-time';
import { defaultNoteRelationships, relationshipID, type NoteRelationship } from './note-relationships';
import { isObject } from './types';

type Choices = Pick<NoteRelationship, 'forwardLink' | 'createDestination' | 'backlink'>;
export interface CompilationPreferences { directory: string; choices: Record<string, Choices>; }

export function compilationFilenameTemplate(kind: 'annotation' | 'comment'): string {
  return `Reference ${kind === 'annotation' ? 'Annotations' : 'Comments'} {{ "now" | date: "%Y%m%d" }}`;
}

export function compilationDefaultTitle(kind: 'annotation' | 'comment', date = new Date()): string {
  return `Reference ${kind === 'annotation' ? 'annotations' : 'comments'} ${localDateTime(date).slice(0, 10)}`;
}

export function loadCompilationPreferences(value: unknown): CompilationPreferences {
  const result: CompilationPreferences = { directory: '', choices: {} };
  if (!isObject(value)) return result;
  if (typeof value.directory === 'string') {
    try {
      const directory = value.directory.trim();
      const normalized = resolveVaultFolder(directory);
      if (directory === normalized || directory === '/') result.directory = normalized;
    } catch { /* Invalid remembered folders fall back to the vault root. */ }
  }
  if (isObject(value.choices)) for (const [id, choice] of Object.entries(value.choices)) {
    if (!/^compilation:(citation|annotation|comment|descriptor|collection)$/.test(id)) continue;
    if (!isObject(choice) || typeof choice.forwardLink !== 'boolean' || typeof choice.createDestination !== 'boolean' || typeof choice.backlink !== 'boolean') continue;
    result.choices[id] = { forwardLink: choice.forwardLink, createDestination: choice.createDestination, backlink: choice.backlink };
  }
  return result;
}

export function compilationDirectory(preferences: CompilationPreferences, folderExists: (path: string) => boolean): string {
  const directory = loadCompilationPreferences(preferences).directory;
  return directory && folderExists(directory) ? directory : '';
}

export function compilationRelationships(relationships: readonly NoteRelationship[], preferences: CompilationPreferences): NoteRelationship[] {
  const choices = loadCompilationPreferences(preferences).choices;
  const defaults = new Map(defaultNoteRelationships().filter(row => row.origin === 'compilation').map(row => [relationshipID(row), row]));
  return relationships.map(row => {
    if (row.origin !== 'compilation') return { ...row };
    const choice = choices[relationshipID(row)] ?? defaults.get(relationshipID(row))!;
    return { ...row, forwardLink: choice.forwardLink, createDestination: choice.createDestination, backlink: choice.backlink };
  });
}

export function rememberCompilation(path: string, relationships: readonly NoteRelationship[]): CompilationPreferences {
  const choices: Record<string, Choices> = {};
  for (const row of relationships) if (row.origin === 'compilation') choices[relationshipID(row)] = {
    forwardLink: row.forwardLink, createDestination: row.createDestination, backlink: row.backlink,
  };
  return loadCompilationPreferences({ directory: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', choices });
}
