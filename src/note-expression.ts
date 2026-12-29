import type { NoteTextExpression } from './metadata-note-settings';

export interface NoteReplacementInput {
  text: string;
  expression: NoteTextExpression;
}

/** Run in a cancellable worker; a nonmatch retains the original text. */
export function replaceNoteText({ text, expression }: NoteReplacementInput): string {
  return text.replace(new RegExp(expression.pattern, expression.flags), expression.replacement);
}
