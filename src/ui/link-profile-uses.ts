import type { Settings } from '../types';

/** Report the generating note kinds whose bindings select a shared definition. */
export function profileUses(settings: Settings, id: string): string[] {
  return ([
    ['Citation notes', settings.citationNoteLinks], ['Annotation notes', settings.annotationNoteLinks],
    ['Comment notes', settings.commentNoteLinks], ['Annotation compilations', settings.compilationAnnotationNoteLinks],
    ['Comment compilations', settings.compilationCommentNoteLinks],
  ] as const).flatMap(([label, bindings]) => bindings.some(binding => binding.profileId === id) ? [label] : []);
}
