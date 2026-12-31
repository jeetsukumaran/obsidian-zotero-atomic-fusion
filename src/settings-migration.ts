import { isObject } from './types';

/** Migrate saved paths once, preserving all unrelated and custom settings. */
export function migratePathSettings(saved: Record<string, unknown>): Record<string, unknown> {
  if (saved.notePathMigrationVersion === 1) return saved;
  const result = structuredClone(saved);
  const rename = (value: unknown): unknown => typeof value === 'string' && (value === 'Sources' || value.startsWith('Sources/'))
    ? value === 'Sources/Notes' || value.startsWith('Sources/Notes/')
      ? `References/Sources${value.slice('Sources/Notes'.length)}` : `References${value.slice('Sources'.length)}`
    : value;
  for (const key of ['annotationsBase', 'commentsBase', 'citationNotesBase']) if (key in result) result[key] = rename(result[key]);
  for (const key of ['descriptorNotes', 'collectionNotes']) if (isObject(result[key])) result[key].baseDirectory = rename(result[key].baseDirectory);
  for (const key of ['filenameTemplate', 'commentFilenameTemplate', 'citationNoteFilenameTemplate']) {
    const value = result[key];
    if (typeof value === 'string' && value.startsWith('{{ sourceKey }}/')) result[key] = `{{ sourceKey | first | upcase }}/${value}`;
  }
  if (Array.isArray(result.noteRelationships)) for (const row of result.noteRelationships) {
    if (isObject(row) && row.origin === 'compilation') Object.assign(row, { forwardLink: false, createDestination: false, backlink: false });
  }
  delete result.compilationsBase;
  result.notePathMigrationVersion = 1;
  return result;
}

/** Rename the former default property while retaining custom mappings and options. */
export function migrateSettings(saved: Record<string, unknown>): Record<string, unknown> {
  const paths = migratePathSettings(saved);
  if (paths.notePropertyMigrationVersion === 1) return paths;
  const result = structuredClone(paths);
  const rename = (properties: unknown): void => {
    if (!Array.isArray(properties)) return;
    if (properties.some(row => isObject(row) && row.name === 'descriptor-tags')) return;
    for (const row of properties) if (isObject(row) && row.name === 'keywords') row.name = 'descriptor-tags';
  };
  for (const key of ['properties', 'commentProperties', 'citationNoteProperties']) rename(result[key]);
  for (const key of ['descriptorNotes', 'collectionNotes']) if (isObject(result[key])) rename(result[key].properties);
  result.notePropertyMigrationVersion = 1;
  return result;
}
