import type { ZoteroDescriptorTagWorkerInput } from '../workbench/zotero-descriptor-tag-worker';
import workerSource from '../workbench/zotero-descriptor-tag-worker.ts?worker';
import { runWorkerTask } from '../workbench/worker-task';

export function runZoteroDescriptorTagWorker(input: ZoteroDescriptorTagWorkerInput, signal: AbortSignal): Promise<string[]> {
  return runWorkerTask(workerSource, input, input.operation === 'labels' ? 'Zotero descriptor tag expression' : 'Zotero descriptor tag search', signal);
}
