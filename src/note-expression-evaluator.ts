import workerSource from './note-expression-worker.ts?worker';
import { evaluateNoteExpression, type NoteExpressionInput, type NoteMatch } from './note-expression';
import { WorkerTask } from './workbench/worker-task';
import type { NoteTextExpression } from './metadata-note-settings';

/** Browser callers never evaluate user expressions on the UI thread. */
export async function evaluateNoteMatches(input: NoteExpressionInput, signal?: AbortSignal): Promise<(NoteMatch | null)[]> {
  if (signal?.aborted) throw new Error('Note rule evaluation cancelled.');
  // Node unit tests have no DOM. Production Obsidian must provide Worker.
  if (typeof window === 'undefined') return evaluateNoteExpression(input);
  const task = new WorkerTask<NoteExpressionInput, (NoteMatch | null)[]>(workerSource, 'Note rule');
  try { return await task.run(input, signal); }
  finally { task.dispose(); }
}

/** Field replacements share the matching worker, but a nonmatch retains the original text. */
export async function evaluateNoteReplacement(text: string, expression: NoteTextExpression, signal?: AbortSignal): Promise<string> {
  const [match] = await evaluateNoteMatches({ values: [{ name: text }], expression: {
    mode: 'regex', input: 'name', pattern: expression.pattern, flags: expression.flags,
    replacements: [{ name: 'result', replacement: expression.replacement }],
  } }, signal);
  return match ? match.values.result! : text;
}
