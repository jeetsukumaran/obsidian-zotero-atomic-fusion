import { previewZoteroDescriptorTagReplacement, type ZoteroDescriptorTagReplacementInput } from './zotero-descriptor-tag-replacement';
const worker = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (message: unknown) => void };
worker.onmessage = (event: MessageEvent<{ id: number; input: { names: string[]; input: ZoteroDescriptorTagReplacementInput } }>) => {
  try { worker.postMessage({ id: event.data.id, result: previewZoteroDescriptorTagReplacement(event.data.input.names, event.data.input.input) }); }
  catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
