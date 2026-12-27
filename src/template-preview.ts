import { buildCatalog } from './catalog';
import { defaultSettings } from './defaults';
import { commentMarkdown } from './comment-content';
import { Templates } from './templates';
import { projectItemContexts } from './workbench/items';
import type { NoteLinkContext, Settings, TemplateKind, VaultStore, ZoteroRecord } from './types';

/** Fixed example records keep previews available without a Zotero connection. */
export function templateExample() {
  const settings = defaultSettings();
  const library = { type: 'user' as const, id: 12345, name: 'Example library' };
  const records: ZoteroRecord[] = [
    { key: 'PARENT01', version: 1, library, primaryCreatorType: 'author', data: {
      itemType: 'journalArticle', title: 'The evolution of island diversity', date: '2024-05-01',
      creators: [{ creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' }],
      extra: 'Citation Key: lovelace2024', tags: [{ tag: 'islands' }], collections: [],
    } },
    { key: 'ATTACH01', version: 1, library, data: {
      itemType: 'attachment', parentItem: 'PARENT01', title: 'Article PDF', filename: 'paper.pdf', contentType: 'application/pdf',
    } },
    { key: 'ANNOT001', version: 1, library, data: {
      itemType: 'annotation', parentItem: 'ATTACH01', annotationType: 'highlight',
      annotationText: 'Diversity: isolation matters?', annotationComment: 'Compare dispersal models.',
      annotationPageLabel: '12', annotationSortIndex: '00012|000001', annotationPosition: '{"pageIndex":11}',
      annotationColor: '#ffd400', dateAdded: '2024-05-01T10:00:00Z', tags: [{ tag: 'theory' }],
    } },
    { key: 'COMMENT1', version: 1, library, data: {
      itemType: 'note', parentItem: 'PARENT01', note: '<p>Questions: island diversity?</p>',
      dateAdded: '2024-05-01T10:00:00Z', tags: [{ tag: 'question' }],
    } },
  ];
  const catalog = buildCatalog(records, [], settings);
  return { annotation: catalog.annotations[0]!, reference: catalog.references[0]!,
    comment: projectItemContexts(catalog, settings).comments[0]!,
    asset: { key: 'IMAGE001', kind: 'image', extension: 'png' } };
}

/** Render through the same destination functions used by note and asset generation. No files are written. */
export async function previewTemplate(kind: TemplateKind, settings: Settings, vault: VaultStore, example = templateExample()): Promise<{ rendered: string; result: string }> {
  const templates = new Templates(vault, settings);
  let context: NoteLinkContext = kind.startsWith('comment') ? example.comment : kind.startsWith('citationNote') ? example.reference : example.annotation;
  if (kind === 'commentBody') {
    const destination = await templates.commentDestination(example.comment, settings);
    context = { ...destination.context, comment: { ...destination.context.comment, note: commentMarkdown(example.comment.comment.note, () => '') } };
  }
  const rendered = await templates.renderTextTemplate(kind, settings, { ...context, asset: example.asset, assets: [] });
  switch (kind) {
    case 'filename': return { rendered, result: (await templates.annotationDestination(example.annotation, settings)).path };
    case 'citationNoteFilename': return { rendered, result: (await templates.citationNoteDestination(example.reference, settings)).path };
    case 'commentFilename': return { rendered, result: (await templates.commentDestination(example.comment, settings)).path };
    case 'assetPath': {
      const base = await templates.renderText('{{ annotationsBase }}', example.annotation);
      return { rendered, result: await templates.assetDestination(example.annotation, settings, example.asset, base) };
    }
    default: return { rendered, result: rendered };
  }
}
