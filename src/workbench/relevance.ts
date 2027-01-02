import { normalizeText, type MatchEvidence } from '../../packages/query-filters/src';

/** Field weights belong to the workbench, independently of the query language. */
function fieldWeight(field: string): number {
  const name = field.toLowerCase().replace(/^(?:note|attachment|annotation) [a-z0-9]+ /, '').replace(/^(?:reference|annotation|attachment|comment)[. ]/, '').replace(/\s+\d+$/, '');
  if (/^(?:key|citationkey|citation key)$/.test(name)) return 8;
  if (/^(?:title|name|names|shorttitle)$/.test(name)) return 6;
  if (/^(?:creator|creators|author|authors)(?:[. ]|$)/.test(name)) return 5;
  if (/^(?:tag|tags|zoterodescriptortag|descriptor tag)/.test(name)) return 4;
  if (/^(?:year|date|dateadded|datemodified|references|childnotes|attachments|annotations|itemtype|indexed|indexstate|annotationtype|contenttype|role|color|library|group)$/.test(name)) return 0;
  return /^(?:abstract|abstractnote|note|content)$/.test(name) ? 1 : 3;
}

/** Rank the best evidence per term, so repeated fields and child records do not inflate a match. */
export function matchRelevance(evidence: readonly MatchEvidence[]): number | undefined {
  const terms = new Map<string, number>();
  const values = new Map<string, Set<string>>();
  let similar = false;
  for (const item of evidence) {
    if (item.kind !== 'literal' && item.kind !== 'similar' || item.value === undefined) continue;
    const weight = fieldWeight(item.field), term = normalizeText(item.query), value = normalizeText(item.value);
    if (!weight || !term) continue;
    const words: string[] = value.match(/[\p{L}\p{N}]+/gu) ?? [];
    const whole = !/\s/u.test(term) ? words.includes(term) : value.includes(term);
    const quality = item.kind === 'similar' ? 0.5 : value === term ? 3 : whole ? 2 : 1;
    const score = weight * quality / (1 + item.path.length * 0.2);
    terms.set(term, Math.max(terms.get(term) ?? 0, score));
    similar ||= item.kind === 'similar';
    const key = JSON.stringify([item.recordID, item.path, item.field, value]);
    const matched = values.get(key) ?? new Set<string>(); matched.add(term); values.set(key, matched);
  }
  if (!terms.size) return undefined;
  // Literal matches always precede spelling expansions. Co-occurring terms break close ties.
  const together = Math.max(...[...values.values()].map(value => value.size)) / terms.size;
  return (similar ? 0 : 1000) + [...terms.values()].reduce((sum, score) => sum + score, 0) / terms.size + together;
}
