import { canonical } from '../../packages/query-filters/src';

/** Names added to the query schema for a workbench row field. */
export function rowQueryFieldNames(field: string): string[] {
  const name = canonical(field);
  if (name.startsWith('search.')) return [name, `computed.${name.slice(7)}`];
  if (name.startsWith('column.')) return [name, `computed.${name}`];
  return [name];
}

/** Construct the field names shared by query validation, completion, and help. */
export function workbenchQueryFields(graphFields: readonly string[], rowFields: Iterable<string>, extraFields: readonly string[] = []): string[] {
  return [...new Set([...graphFields.map(canonical), ...extraFields.map(canonical), ...[...rowFields].flatMap(rowQueryFieldNames)])].sort();
}
