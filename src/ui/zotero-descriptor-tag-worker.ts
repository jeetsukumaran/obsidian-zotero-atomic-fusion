import type { ZoteroDescriptorTagWorkerInput } from '../workbench/zotero-descriptor-tag-worker';
import workerSource from '../workbench/zotero-descriptor-tag-worker.ts?worker';
import { runWorkerTask } from '../workbench/worker-task';
import type { SearchMatches } from '../workbench/text-search';

export function runZoteroDescriptorTagWorker(input: Extract<ZoteroDescriptorTagWorkerInput, { operation: 'labels' }>, signal: AbortSignal): Promise<string[]>;
export function runZoteroDescriptorTagWorker(input: Extract<ZoteroDescriptorTagWorkerInput, { operation: 'search' }>, signal: AbortSignal): Promise<SearchMatches>;
export function runZoteroDescriptorTagWorker(input: ZoteroDescriptorTagWorkerInput, signal: AbortSignal): Promise<string[] | SearchMatches> {
  return runWorkerTask(workerSource, input, input.operation === 'labels' ? 'Descriptor tag expression' : 'Descriptor tag search', signal);
}
