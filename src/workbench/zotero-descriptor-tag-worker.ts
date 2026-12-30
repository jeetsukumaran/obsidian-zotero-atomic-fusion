import type { QueryRecord } from '../../packages/query-filters/src';
import type { ZoteroDescriptorTagViewExpression } from '../types';
import type { SearchSyntax } from './reference-search';
import { zoteroDescriptorTagRegexLabels } from './zotero-descriptor-tag-expression';
import { searchZoteroDescriptorTags } from './zotero-descriptor-tag-search';

export type ZoteroDescriptorTagWorkerInput = { operation: 'labels'; names: string[]; expression: ZoteroDescriptorTagViewExpression }
  | { operation: 'search'; records: QueryRecord[]; text: string; syntax: SearchSyntax };
const worker = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (message: unknown) => void };
worker.onmessage = (event: MessageEvent<{ id: number; input: ZoteroDescriptorTagWorkerInput }>) => {
  const input = event.data.input;
  try { worker.postMessage({ id: event.data.id, result: input.operation === 'labels' ? zoteroDescriptorTagRegexLabels(input.names, input.expression) : searchZoteroDescriptorTags(input.records, input.text, input.syntax) }); }
  catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
