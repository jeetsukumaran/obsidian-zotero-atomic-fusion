import { isObject, type ZoteroDescriptorTagViewExpression } from '../types';

export function zoteroDescriptorTagViewExpression(value?: unknown): ZoteroDescriptorTagViewExpression {
  const input = isObject(value) ? value : {};
  return { mode: input.mode === 'regex' ? 'regex' : 'template',
    template: typeof input.template === 'string' ? input.template : '',
    pattern: typeof input.pattern === 'string' ? input.pattern : '',
    replacement: typeof input.replacement === 'string' ? input.replacement : '$1',
    flags: typeof input.flags === 'string' ? input.flags : '' };
}

export function zoteroDescriptorTagExpressionActive(expression?: ZoteroDescriptorTagViewExpression): boolean {
  return !!expression && !!(expression.mode === 'regex' ? expression.pattern : expression.template).trim();
}

export function validateZoteroDescriptorTagExpression(expression: ZoteroDescriptorTagViewExpression): void {
  if (expression.mode === 'regex' && zoteroDescriptorTagExpressionActive(expression)) new RegExp(expression.pattern, expression.flags);
}

/** Run in a worker: matching may be expensive, and blank labels deliberately leave Zotero descriptor tags separate. */
export function zoteroDescriptorTagRegexLabels(names: string[], expression: ZoteroDescriptorTagViewExpression): string[] {
  const regex = new RegExp(expression.pattern, expression.flags);
  return names.map(name => {
    regex.lastIndex = 0;
    if (!regex.test(name)) return '';
    regex.lastIndex = 0;
    return name.replace(regex, expression.replacement).trim();
  });
}

export type ZoteroDescriptorTagRegexEvaluator = (names: string[], expression: ZoteroDescriptorTagViewExpression) => Promise<string[]>;
