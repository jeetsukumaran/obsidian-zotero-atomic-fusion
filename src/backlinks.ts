import type { Templates } from './templates';
import { PropertyProcessing } from './property-processing';
import { stringValue, type NoteLinkContext, type NoteOrigin } from './types';
import type { Backlink } from './note';

export const BACKLINK_PROPERTIES: Record<NoteOrigin['kind'], string> = {
  annotation: 'reference-annotations', comment: 'reference-comments', citation: 'reference-citations', compilation: 'reference-compilations',
  descriptor: 'reference-descriptor-notes', collection: 'reference-collection-notes',
};

/** Describe the actual generated note, independently of the linked destination. */
export function noteOrigin(context: NoteLinkContext, path?: string, kind?: NoteOrigin['kind'], title?: string): NoteOrigin {
  kind ??= 'annotation' in context ? 'annotation' : 'comment' in context ? 'comment' : 'citation';
  const recordID = 'stableID' in context.zt ? context.zt.stableID : `${context.zt.libraryIdentity}:${context.zt.referenceKey}`;
  const fields = 'annotation' in context ? context.annotation : 'comment' in context ? context.comment : context.citationNote;
  const vaultNotePath = path ?? stringValue(fields?.vaultNotePath);
  return { kind, recordID, id: kind === 'compilation' ? `compilation:${vaultNotePath}:${recordID}` : `${kind}:${recordID}`,
    vaultNotePath, title: title ?? (stringValue(fields?.title) || ('annotation' in context ? context.annotation.heading : stringValue(context.reference.title))),
    backlinkProperty: BACKLINK_PROPERTIES[kind] };
}

export function backlinkLink(path: string, displayTitle = ''): string {
  const destination = path.replace(/\.md(?=#|$)/i, '');
  if (!destination || /[\r\n[\]|]/.test(destination)) throw new Error('Backlink destination must be a vault note path.');
  const label = displayTitle.trim();
  validateLinkTitle(label);
  return `[[${destination}${label ? `|${label}` : ''}]]`;
}

/** Render a relationship label and property against its concrete record context. */
export async function renderBacklink(templates: Templates, property: string, displayTitle: string, context: NoteLinkContext,
  path: string, occupied: string[] = [], processing = new PropertyProcessing()): Promise<Backlink | undefined> {
  const scope = { ...context, origin: context.origin ?? noteOrigin(context, path) };
  const name = await templates.renderBacklinkProperty(property, scope, occupied, processing);
  if (name === undefined) return undefined;
  try { return { property: name, link: backlinkLink(path, await templates.renderText(displayTitle, scope)) }; }
  catch (error) { await processing.failure(error, 'Backlink display title'); return undefined; }
}

export function validateLinkTitle(title: string): void {
  // eslint-disable-next-line no-control-regex -- Reject characters that cannot appear in a wikilink label.
  if (/[\x00-\x1f\x7f[\]|]/.test(title)) throw new Error('Link titles cannot contain line breaks, control characters, brackets, or |.');
}
