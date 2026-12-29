import workerSource from './note-expression-worker.ts?worker';
import { replaceNoteText, type NoteReplacementInput } from './note-expression';
import { WorkerTask } from './workbench/worker-task';
import type { NoteTextExpression } from './metadata-note-settings';

/** Browser callers evaluate user expressions in a cancellable worker. */
export async function evaluateNoteReplacement(text: string, expression: NoteTextExpression, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw new Error('Note rule evaluation cancelled.');
  const input = { text, expression };
  if (typeof window === 'undefined') return replaceNoteText(input);
  const task = new WorkerTask<NoteReplacementInput, string>(workerSource, 'Note rule');
  try { return await task.run(input, signal); }
  finally { task.dispose(); }
}
