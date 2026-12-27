import type { LinkProfileExpression } from './types';

export interface LinkProfileMatch {
  groups: Record<string, string>;
  captures: string[];
  values: Record<string, string>;
}
export interface LinkProfileExpressionInput {
  values: { name: string; fullPathName?: string }[];
  inclusionPatterns: string[];
  exclusionPatterns: string[];
  expression: LinkProfileExpression;
}

/** Called in the cancellable worker; replacement results remain data for Liquid. */
export function evaluateLinkProfileExpression(input: LinkProfileExpressionInput): (LinkProfileMatch | null)[] {
  const inclusions = input.inclusionPatterns.filter(pattern => pattern.trim()).map(pattern => new RegExp(pattern));
  const exclusions = input.exclusionPatterns.filter(pattern => pattern.trim()).map(pattern => new RegExp(pattern));
  const expression = input.expression;
  const regex = expression.mode === 'regex' ? new RegExp(expression.pattern, expression.flags) : undefined;
  return input.values.map(value => {
    const filterText = value.fullPathName ?? value.name;
    if (inclusions.length && !inclusions.some(pattern => pattern.test(filterText)) || exclusions.some(pattern => pattern.test(filterText))) return null;
    if (!regex) return { groups: {}, captures: [], values: {} };
    const text = expression.input === 'fullPathName' ? value.fullPathName ?? value.name : value.name;
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (!match) return null;
    const values: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const replacement of expression.replacements) {
      regex.lastIndex = 0;
      values[replacement.name] = text.replace(regex, replacement.replacement);
    }
    return { groups: Object.fromEntries(Object.entries(match.groups ?? {}).map(([name, captured]) => [name, captured ?? ''])),
      captures: [...match].map(captured => captured ?? ''), values };
  });
}
