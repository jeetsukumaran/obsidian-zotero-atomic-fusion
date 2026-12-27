import workerSource from './link-profile-worker.ts?worker';
import { evaluateLinkProfileExpression, type LinkProfileExpressionInput, type LinkProfileMatch } from './link-profile-expression';
import { WorkerTask } from './workbench/worker-task';

/** Browser callers never evaluate user expressions on the UI thread. */
export async function evaluateProfileMatches(input: LinkProfileExpressionInput, signal?: AbortSignal): Promise<(LinkProfileMatch | null)[]> {
  if (signal?.aborted) throw new Error('Link profile evaluation cancelled.');
  // Node unit tests have no DOM. Production Obsidian must provide Worker.
  if (typeof window === 'undefined') return evaluateLinkProfileExpression(input);
  const task = new WorkerTask<LinkProfileExpressionInput, (LinkProfileMatch | null)[]>(workerSource, 'Link profile');
  try { return await task.run(input, signal); }
  finally { task.dispose(); }
}
