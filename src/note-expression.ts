import type { NoteTextExpression } from './metadata-note-settings';

export interface NoteReplacementInput {
  texts: string[];
  expression: NoteTextExpression;
}

export interface NoteReplacementResult { matched: boolean; value: string; }

/** Evaluate the whole batch in a cancellable worker, retaining match information. */
export function replaceNoteText({ texts, expression }: NoteReplacementInput): NoteReplacementResult[] {
  const regex = new RegExp(expression.pattern, expression.flags);
  return texts.map(text => {
    regex.lastIndex = 0;
    const matched = regex.test(text);
    regex.lastIndex = 0;
    return { matched, value: matched ? text.replace(regex, expression.replacement) : text };
  });
}
