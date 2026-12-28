import { noteOrigin } from './backlinks';
import { commentMarkdown } from './comment-content';
import { resolveVaultPath } from './paths';
import { Templates } from './templates';
import { libraryKey, stringValue, type AnnotationContext, type Catalog, type CommentContext, type NoteLinkContext, type ReferenceContext, type Settings, type TemplateKind, type VaultStore } from './types';

export type OrdinaryPreviewKind = 'annotation' | 'citation' | 'comment';
export interface PreviewAsset { key: string; kind: 'image' | 'attachment'; extension: string; }
export interface TemplatePreviewExample {
  annotation?: AnnotationContext;
  reference?: ReferenceContext;
  comment?: CommentContext;
  asset?: PreviewAsset;
  catalog?: Catalog;
}

export function templatePreviewKind(kind: TemplateKind): OrdinaryPreviewKind {
  return kind.startsWith('comment') ? 'comment' : kind.startsWith('citationNote') ? 'citation' : 'annotation';
}

/** Asset descriptors come from the selected record; previews do not read or copy binary files. */
export function annotationPreviewAssets(context: AnnotationContext): PreviewAsset[] {
  const assets: PreviewAsset[] = [];
  if (context.annotation.hasImage) assets.push({ key: 'image', kind: 'image', extension: 'png' });
  const filename = stringValue(context.raw.attachment.data.filename) || stringValue(context.raw.attachment.data.path);
  const extension = /\.([a-z0-9]{1,12})$/i.exec(filename)?.[1]?.toLowerCase();
  if (extension) assets.push({ key: context.zt.attachmentKey, kind: 'attachment', extension });
  return assets;
}

function required<T>(value: T | undefined, name: string): T {
  if (!value) throw new Error(`Select ${name} from your Zotero library to preview this field.`);
  return value;
}

/** Resolve generation destinations and content variables without creating notes or loading assets. */
export async function previewNoteScope(kind: OrdinaryPreviewKind, settings: Settings, vault: VaultStore, example: TemplatePreviewExample,
  options: { content?: boolean } = {}): Promise<NoteLinkContext> {
  const templates = new Templates(vault, settings);
  if (kind === 'citation') {
    const destination = await templates.citationNoteDestination(required(example.reference, 'a Reference'), settings);
    return { ...destination.context, origin: noteOrigin(destination.context, destination.path, 'citation', destination.title) };
  }
  if (kind === 'comment') {
    const context = required(example.comment, 'a child note'), destination = await templates.commentDestination(context, settings);
    const scope = destination.context;
    if (options.content === false) return { ...scope, origin: noteOrigin(scope, destination.path, 'comment', destination.title) };
    const note = commentMarkdown(context.comment.note, ({ key }) => {
      if (!settings.importImages) return '';
      const item = example.catalog?.items.find(record => libraryKey(record.library, record.key) === libraryKey(context.raw.comment.library, key)
        && record.data.itemType === 'attachment' && record.data.linkMode === 'embedded_image' && record.data.parentItem === context.zt.itemKey && !record.data.deleted);
      const extension = /\.(png|jpg|jpeg|gif|webp|avif)$/i.exec(stringValue(item?.data.filename))?.[1]?.toLowerCase();
      if (!extension) {
        if (settings.missingImagePolicy === 'abort') throw new Error(`Embedded image ${key} is unavailable in this Comment note preview.`);
        return `[Image ${key} unavailable]`;
      }
      const path = resolveVaultPath(`${context.zt.libraryIdentity}/${context.zt.itemKey}/${key}`, `${scope.commentsBase || settings.commentsBase}/_assets`, extension, settings.maxFilenameLength);
      return `![[${path}]]`;
    });
    return { ...scope, comment: { ...scope.comment, note }, origin: noteOrigin(scope, destination.path, 'comment', destination.title) };
  }
  const context = required(example.annotation, 'an Annotation'), destination = await templates.annotationDestination(context, settings);
  const scope = { ...destination.context, annotation: { ...destination.context.annotation, image: null as AnnotationContext['annotation']['image'] },
    origin: noteOrigin(destination.context, destination.path, 'annotation', destination.title), assets: [] as Array<PreviewAsset & { path: string }> };
  if (options.content === false) return scope;
  for (const asset of annotationPreviewAssets(context)) {
    if (asset.kind === 'image' ? !settings.importImages : !settings.importAttachment) continue;
    const path = await templates.assetDestination(scope, settings, asset, destination.annotationsBase);
    scope.assets.push({ ...asset, path });
    if (asset.kind === 'image') scope.annotation.image = { path };
  }
  return scope;
}

/** Every example is supplied by the caller's library selection. No files are written. */
export async function previewTemplate(kind: TemplateKind, settings: Settings, vault: VaultStore, example: TemplatePreviewExample): Promise<{ rendered: string; result: string }> {
  const templates = new Templates(vault, settings);
  const context = await previewNoteScope(templatePreviewKind(kind), settings, vault, example, { content: ['body', 'commentBody', 'citationNoteBody'].includes(kind) });
  const rendered = await templates.renderTextTemplate(kind, settings, { ...context, asset: example.asset });
  switch (kind) {
    case 'filename': return { rendered, result: (context as AnnotationContext).annotation.vaultNotePath! };
    case 'citationNoteFilename': return { rendered, result: context.citationNote!.vaultNotePath! };
    case 'commentFilename': return { rendered, result: (context as CommentContext).comment.vaultNotePath! };
    case 'assetPath': {
      const annotation = context as AnnotationContext;
      return { rendered, result: await templates.assetDestination(annotation, settings,
        required(example.asset, 'an Annotation with an image or attachment filename'), annotation.annotationsBase!) };
    }
    default: return { rendered, result: rendered };
  }
}
