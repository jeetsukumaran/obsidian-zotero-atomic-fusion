import { evaluateNoteExpression, type NoteExpressionInput } from './note-expression';

const worker = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (message: unknown) => void };
worker.onmessage = (event: MessageEvent<{ id: number; input: NoteExpressionInput }>) => {
  try { worker.postMessage({ id: event.data.id, result: evaluateNoteExpression(event.data.input) }); }
  catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
