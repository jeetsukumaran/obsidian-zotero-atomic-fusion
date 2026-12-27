import { evaluateLinkProfileExpression, type LinkProfileExpressionInput } from './link-profile-expression';

const worker = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (message: unknown) => void };
worker.onmessage = (event: MessageEvent<{ id: number; input: LinkProfileExpressionInput }>) => {
  try { worker.postMessage({ id: event.data.id, result: evaluateLinkProfileExpression(event.data.input) }); }
  catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
