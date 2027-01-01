import { resolveVaultFolder, resolveVaultPath } from './paths';
import type { Templates } from './templates';
import { errorMessage, stringValue, type CommentContext, type AnnotationContext, type NoteLinkContext, type ReferenceContext, type Settings } from './types';
import { parseReferenceDate } from './reference-date';
import { NoteOperationCancelled } from './note-errors';
import { referenceIdentity } from './reference-records';

type Renderer = Pick<Templates, 'renderText' | 'renderTextTemplate'>;
type ReadField = (name: string) => Promise<string>;

/** A shared aggregate path must not merge records from different References. */
export function validateAggregateDestinations(destinations: Array<{ path: string; context: NoteLinkContext }>): void {
  const owners = new Map<string, string>();
  for (const destination of destinations) {
    const owner = referenceIdentity(destination.context), previous = owners.get(destination.path);
    if (previous && previous !== owner) throw new Error(`Multiple References render to ${destination.path}. Choose distinct filenames.`);
    owners.set(destination.path, owner);
  }
}

/** Resolve actual template dependencies, including file templates, without retaining promises in contexts. */
export function derivedFields(definitions: Record<string, (read: ReadField) => Promise<string>>, description: string) {
  const values = new Map<string, string>();
  const read = async (name: string, chain: string[]): Promise<string> => {
    if (chain.includes(name)) throw new Error(`Circular note-template dependency: ${[...chain, name].join(' → ')}`);
    const cached = values.get(name);
    if (cached !== undefined) return cached;
    const definition = definitions[name];
    if (!definition) throw new Error(`Unknown note-template field: ${name}`);
    try {
      const value = await definition(next => read(next, [...chain, name]));
      values.set(name, value);
      return value;
    } catch (error) {
      if (error instanceof NoteOperationCancelled || error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error(`${description}, ${name}: ${errorMessage(error)}`, { cause: error });
    }
  };
  return { read: (name: string) => read(name, []), values };
}

/** Isolate reference metadata from the annotation that supplied the context. */
export function referenceContext(context: NoteLinkContext): ReferenceContext | undefined {
  if (!context.raw.reference || !context.zt.referenceKey) return undefined;
  const { library, libraryType, libraryID, libraryIdentity, referenceKey, referenceURI, referenceID, localLibraryID } = context.zt;
  // Dialog captures use structuredClone, which drops date methods and Temporal internals.
  const date = context.reference.date;
  const reference = date && !Object.hasOwn(date, 'toString')
    ? { ...context.reference, date: parseReferenceDate(date.raw, stringValue(context.raw.reference.meta?.parsedDate)) } : context.reference;
  return {
    reference, collections: context.collections,
    zt: { library, libraryType, libraryID, libraryIdentity, referenceKey, referenceURI, referenceID, localLibraryID },
    raw: { reference: context.raw.reference },
  };
}

/** Aggregate note metadata excludes the individual annotation or child note. */
export function aggregateNoteScope(context: AnnotationContext | CommentContext, members?: readonly (AnnotationContext | CommentContext)[]): object {
  const reference = referenceContext(context);
  if (!reference) throw new Error('An aggregate note requires a parent Reference.');
  const tags = new Map<string, Record<string, unknown>>();
  for (const member of members ?? []) {
    const combined = 'annotation' in member ? member.annotation.zoteroDescriptorTagsCombined : member.comment.zoteroDescriptorTagsCombined;
    for (const tag of combined.raw) {
      const name = stringValue(tag.tag);
      if (name && !tags.has(name)) tags.set(name, tag);
    }
  }
  const list = [...tags.keys()];
  const aggregateNote = { ...context.aggregateNote, ...(members ? {
    zoteroDescriptorTagsCombined: { raw: [...tags.values()], list, string: list.join(', ') },
    zoteroKeys: members.map(member => member.zt.itemKey),
    zoteroLinks: members.map(member => 'annotation' in member ? member.zt.annotationURI : member.zt.itemURI),
  } : {}) };
  const common = { ...reference, citationNote: context.citationNote, citationNotesBase: context.citationNotesBase, aggregateNote };
  if (!('annotation' in context)) return common;
  return { ...common, attachment: context.attachment, raw: { ...reference.raw, attachment: context.raw.attachment },
    zt: { ...reference.zt, attachmentKey: context.zt.attachmentKey, attachmentURI: context.zt.attachmentURI, attachmentID: context.zt.attachmentID } };
}

function citationNoteResolution(renderer: Renderer, settings: Settings, input: NoteLinkContext, baseOverride?: string) {
  const context = referenceContext(input);
  if (!context) throw new Error('A citation-note destination requires a parent reference.');
  // LiquidJS awaits own-property functions (Context.readProperty/_getFromScope).
  // Keep them inside destination rendering; exported contexts contain only resolved values.
  const scope = (read: ReadField) => ({ ...context, citationNotesBase: () => read('citationNotesBase'), citationNote: {
    title: () => read('citationNote.title'), vaultNotePath: () => read('citationNote.vaultNotePath'),
  } });
  const { read, values } = derivedFields({
    'citationNote.title': read => renderer.renderTextTemplate('citationNoteTitle', settings, scope(read)),
    citationNotesBase: async read => resolveVaultFolder(await renderer.renderText(baseOverride?.trim() || settings.citationNotesBase, scope(read))),
    'citationNote.vaultNotePath': async read => resolveVaultPath(
      await renderer.renderTextTemplate('citationNoteFilename', settings, scope(read)),
      await read('citationNotesBase'), 'md', settings.maxFilenameLength, settings.citationNoteFilenameAutoSanitize),
  }, `Citation note for Reference ${context.zt.referenceKey}`);
  return {
    scope: () => scope(read),
    context: (): ReferenceContext => ({ ...context, citationNotesBase: values.get('citationNotesBase'), citationNote: {
      title: values.get('citationNote.title'), vaultNotePath: values.get('citationNote.vaultNotePath') } }),
    destination: async () => {
      const title = await read('citationNote.title');
      const base = await read('citationNotesBase');
      const path = await read('citationNote.vaultNotePath');
      return { path, title, context: { ...context, citationNotesBase: base, citationNote: { title, vaultNotePath: path } } };
    },
  };
}

function annotationResolution(renderer: Renderer, settings: Settings, context: AnnotationContext, baseOverride?: string) {
  const citationNote = context.raw.reference && context.zt.referenceKey ? citationNoteResolution(renderer, settings, context) : undefined;
  const aggregate = settings.annotationNoteModality === 'aggregate';
  const scope = (read: ReadField) => ({ ...context, annotationsBase: () => read('annotationsBase'),
    ...(citationNote ? { reference: citationNote.scope().reference, citationNote: citationNote.scope().citationNote, citationNotesBase: citationNote.scope().citationNotesBase } : {}),
    annotation: { ...context.annotation, heading: () => read('annotation.heading'), vaultNotePath: () => read('annotation.vaultNotePath') },
    zt: { ...context.zt, blockID: () => read('zt.blockID') },
  });
  const aggregateScope = (read: ReadField) => ({ ...aggregateNoteScope(context),
    ...(citationNote ? { reference: citationNote.scope().reference, citationNote: citationNote.scope().citationNote, citationNotesBase: citationNote.scope().citationNotesBase } : {}),
    annotationsBase: () => read('annotationsBase'), aggregateNote: { title: () => read('aggregateNote.title'), vaultNotePath: () => read('annotation.vaultNotePath') } });
  const { read, values } = derivedFields({
    'zt.blockID': async read => {
      const blockID = (await renderer.renderText(settings.blockIDTemplate, scope(read))).trim();
      if (!/^[A-Za-z0-9-]+$/.test(blockID)) throw new Error('Block ID template must produce a nonempty identifier containing only letters A–Z/a–z, digits, and hyphens (without ^).');
      return blockID;
    },
    'annotation.heading': read => renderer.renderTextTemplate('heading', settings, scope(read)),
    'aggregateNote.title': read => renderer.renderTextTemplate('aggregateAnnotationTitle', settings, aggregateScope(read)),
    annotationsBase: async read => resolveVaultFolder(await renderer.renderText(baseOverride?.trim() || settings.annotationsBase, aggregate ? aggregateScope(read) : scope(read))),
    'annotation.vaultNotePath': async read => resolveVaultPath(
      await renderer.renderTextTemplate(aggregate ? 'aggregateAnnotationFilename' : 'filename', settings, aggregate ? aggregateScope(read) : scope(read)),
      await read('annotationsBase'), 'md', settings.maxFilenameLength, aggregate ? settings.aggregateAnnotationFilenameAutoSanitize : settings.filenameAutoSanitize),
  }, `Annotation note ${stringValue(context.annotation.key)} (Reference ${context.zt.referenceKey || 'unavailable'})`);
  const prepare = async (): Promise<AnnotationContext> => {
    const blockID = await read('zt.blockID');
    const heading = await read('annotation.heading');
    const resolved = citationNote?.context();
    return { ...context, annotationsBase: values.get('annotationsBase'),
      ...(resolved ? { reference: resolved.reference, citationNote: resolved.citationNote, citationNotesBase: resolved.citationNotesBase } : {}),
      annotation: { ...context.annotation, heading, vaultNotePath: values.get('annotation.vaultNotePath') },
      ...(aggregate ? { aggregateNote: { title: values.get('aggregateNote.title'), vaultNotePath: values.get('annotation.vaultNotePath') } } : {}), zt: { ...context.zt, blockID } };
  };
  return {
    scope: () => scope(read), prepare,
    destination: async () => {
      const path = await read('annotation.vaultNotePath');
      const base = await read('annotationsBase');
      if (aggregate) await read('aggregateNote.title');
      const prepared = await prepare();
      return { path, title: aggregate ? prepared.aggregateNote!.title! : prepared.annotation.heading, annotationsBase: base, context: prepared };
    },
  };
}

function commentResolution(renderer: Renderer, settings: Settings, input: CommentContext, baseOverride?: string) {
  const citationNote = citationNoteResolution(renderer, settings, input);
  const aggregate = settings.commentNoteModality === 'aggregate';
  const scope = (read: ReadField) => ({ ...input, ...citationNote.scope(), zt: input.zt, raw: input.raw,
    commentsBase: () => read('commentsBase'),
    comment: { ...input.comment, title: () => read('comment.title'), vaultNotePath: () => read('comment.vaultNotePath') } });
  const aggregateScope = (read: ReadField) => ({ ...aggregateNoteScope(input), ...citationNote.scope(), commentsBase: () => read('commentsBase'),
    aggregateNote: { title: () => read('aggregateNote.title'), vaultNotePath: () => read('comment.vaultNotePath') } });
  const { read } = derivedFields({
    'comment.title': read => renderer.renderTextTemplate('commentTitle', settings, scope(read)),
    'aggregateNote.title': read => renderer.renderTextTemplate('aggregateCommentTitle', settings, aggregateScope(read)),
    commentsBase: async read => resolveVaultFolder(await renderer.renderText(baseOverride?.trim() || settings.commentsBase, aggregate ? aggregateScope(read) : scope(read))),
    'comment.vaultNotePath': async read => resolveVaultPath(await renderer.renderTextTemplate(aggregate ? 'aggregateCommentFilename' : 'commentFilename', settings, aggregate ? aggregateScope(read) : scope(read)),
      await read('commentsBase'), 'md', settings.maxFilenameLength, aggregate ? settings.aggregateCommentFilenameAutoSanitize : settings.commentFilenameAutoSanitize),
  }, `Comment note ${input.comment.key} (Reference ${input.zt.referenceKey})`);
  return { scope: () => scope(read), destination: async () => {
    const title = await read('comment.title'), path = await read('comment.vaultNotePath'), commentsBase = await read('commentsBase');
    const aggregateTitle = aggregate ? await read('aggregateNote.title') : undefined;
    const citationNoteDestination = await citationNote.destination();
    return { path, title: aggregateTitle ?? title, context: { ...input, ...citationNoteDestination.context, commentsBase,
      ...(aggregate ? { aggregateNote: { title: aggregateTitle, vaultNotePath: path } } : {}),
      zt: input.zt, raw: input.raw, comment: { ...input.comment, title, vaultNotePath: path } } };
  } };
}

export function commentDestination(renderer: Renderer, settings: Settings, context: CommentContext, baseOverride?: string) {
  return commentResolution(renderer, settings, context, baseOverride).destination();
}

export function citationNoteDestination(renderer: Renderer, settings: Settings, input: NoteLinkContext, baseOverride?: string) {
  return citationNoteResolution(renderer, settings, input, baseOverride).destination();
}

export function annotationDestination(renderer: Renderer, settings: Settings, input: AnnotationContext, baseOverride?: string) {
  return annotationResolution(renderer, settings, input, baseOverride).destination();
}

export function prepareAnnotation(renderer: Renderer, settings: Settings, input: AnnotationContext) {
  return annotationResolution(renderer, settings, input).prepare();
}

/** Add lazy values only for rendering. Keep actual operation destinations, including overrides. */
export function noteTemplateScope(renderer: Renderer, settings: Settings, input: NoteLinkContext): object {
  if ('comment' in input) {
    if (input.comment.vaultNotePath !== undefined) return input;
    return commentResolution(renderer, settings, input).scope();
  }
  if ('annotation' in input) {
    const scope = annotationResolution(renderer, settings, input).scope();
    if (input.annotation.vaultNotePath !== undefined) {
      Object.assign(scope, { annotation: input.annotation, annotationsBase: input.annotationsBase, zt: input.zt });
    }
    if (input.annotationsBase !== undefined) Object.assign(scope, { annotationsBase: input.annotationsBase });
    if (input.citationNote?.vaultNotePath !== undefined) {
      Object.assign(scope, { citationNote: { ...input.citationNote, title: input.citationNote.title ?? scope.citationNote?.title }, citationNotesBase: input.citationNotesBase });
    }
    if (input.citationNotesBase !== undefined) Object.assign(scope, { citationNotesBase: input.citationNotesBase });
    return scope;
  }
  if (input.citationNote?.vaultNotePath !== undefined) return input;
  const scope = citationNoteResolution(renderer, settings, input).scope();
  return { ...input, reference: scope.reference, citationNote: scope.citationNote, citationNotesBase: scope.citationNotesBase };
}
