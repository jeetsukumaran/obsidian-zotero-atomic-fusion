import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { AnnotationExporter } from '../src/exporter';
import { CommentExporter } from '../src/comment-exporter';
import { previewNoteScope } from '../src/template-preview';
import { exportCommentCompilation, exportDocument } from '../src/workbench/documents';
import { itemFixture } from './item-fixtures';
import { MemoryVault, png } from './fixtures';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function setup() {
  const input = itemFixture(), vault = new MemoryVault();
  const directory = await mkdtemp(join(tmpdir(), 'zaf-asset-location-')); directories.push(directory);
  const image = join(directory, 'image.png'); await writeFile(image, png);
  input.comments[0]!.comment.note += '<img data-attachment-key="EMBED001">';
  input.source.attachmentFileURL = async () => pathToFileURL(image).href;
  const annotation = new AnnotationExporter(vault, input.settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
  const comment = new CommentExporter(vault, input.settings, input.catalog, input.source);
  return { ...input, vault, annotation, comment };
}

describe('shared asset destinations', () => {
  it('places Annotation and Comment images beside their notes, including overridden folders', async () => {
    const state = await setup();
    const annotation = await state.annotation.export([state.catalog.annotations[0]!]);
    const comment = await state.comment.export([state.comments[0]!]);
    expect(annotation.errors).toEqual([]); expect(comment.errors).toEqual([]);
    const folder = 'References/Sources/L/lovelace2024/_assets';
    expect(state.vault.exists(`${folder}/lovelace2024-ANNOT001-image.png`)).toBe(true);
    expect(state.vault.exists(`${folder}/lovelace2024-COMMENT1-EMBED001.png`)).toBe(true);
    expect(await state.vault.read(comment.notes[0]!.path)).toContain(`![[${folder}/lovelace2024-COMMENT1-EMBED001.png]]`);
    state.settings.assetSubdirectory = 'media/images';
    const moved = await state.comment.export([state.comments[0]!], { baseOverride: 'Selected' });
    expect(moved.errors).toEqual([]);
    expect(state.vault.exists('Selected/L/lovelace2024/media/images/lovelace2024-COMMENT1-EMBED001.png')).toBe(true);
    const movedAnnotation = await state.annotation.export([state.catalog.annotations[0]!], { baseOverride: 'Selected' });
    expect(movedAnnotation.errors).toEqual([]);
    expect(state.vault.exists('Selected/L/lovelace2024/media/images/lovelace2024-ANNOT001-image.png')).toBe(true);
  });

  it('uses the same Reference-only vault directory for both kinds and their previews', async () => {
    const state = await setup(); state.settings.assetLocation = 'vault';
    state.settings.assetDirectoryTemplate = "Media/{{ reference.key }}/{{ annotation.key | default: 'none' }}/{{ comment.key | default: 'none' }}";
    const folder = 'Media/PARENT01/none/none';
    const annotation = await state.annotation.export([state.catalog.annotations[0]!]);
    const comment = await state.comment.export([state.comments[0]!]);
    expect(annotation.errors).toEqual([]); expect(comment.errors).toEqual([]);
    expect(state.vault.exists(`${folder}/lovelace2024-ANNOT001-image.png`)).toBe(true);
    const imagePath = `${folder}/lovelace2024-COMMENT1-EMBED001.png`;
    expect(state.vault.exists(imagePath)).toBe(true);
    const preview = await previewNoteScope('comment', state.settings, state.vault, { comment: state.comments[0], catalog: state.catalog });
    expect('comment' in preview && preview.comment.note).toContain(`![[${imagePath}]]`);
  });

  it('supports notes at the vault root and falls back to the Reference key', async () => {
    const state = await setup();
    const context = structuredClone(state.catalog.annotations[0]!);
    context.reference.citationKey = '';
    state.settings.filenameTemplate = '/{{ annotation.key }}';
    const result = await state.annotation.export([context]);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe('ANNOT001.md');
    expect(state.vault.exists('_assets/PARENT01-ANNOT001-image.png')).toBe(true);
  });

  it.each(['../outside', '/rooted', 'C:\\outside', ''])('rejects unsafe parent subdirectories: %j', async subdirectory => {
    const state = await setup(); state.settings.assetSubdirectory = subdirectory;
    const annotation = await state.annotation.export([state.catalog.annotations[0]!]);
    const comment = await state.comment.export([state.comments[0]!]);
    expect(annotation.errors.length).toBeGreaterThan(0); expect(comment.errors.length).toBeGreaterThan(0);
    expect(state.vault.writes).toBe(0);
  });

  it('does not suppress an invalid asset directory as a missing image', async () => {
    const state = await setup(); state.settings.missingImagePolicy = 'export'; state.settings.assetSubdirectory = '../outside';
    const result = await state.comment.export([state.comments[0]!]);
    expect(result.errors).toHaveLength(1);
    expect(state.vault.writes).toBe(0);
  });

  it('puts aggregate Annotation and Comment assets beside the aggregate note', async () => {
    const state = await setup();
    await exportDocument(state.vault, state.annotation, state.settings, [state.catalog.annotations[0]!],
      { title: 'Annotations', base: 'Aggregates', filename: 'Annotations', format: 'markdown' }, async () => new Uint8Array(), undefined, undefined, state.catalog);
    await exportCommentCompilation(state.vault, state.comment, state.settings, [state.comments[0]!], 'Aggregates/Comments.md', 'Comments', undefined, undefined, state.catalog);
    for (const name of ['lovelace2024-ANNOT001-image.png', 'lovelace2024-COMMENT1-EMBED001.png']) expect(state.vault.exists(`Aggregates/_assets/${name}`)).toBe(true);
    expect(await state.vault.read('Aggregates/Comments.md')).toContain('![[Aggregates/_assets/lovelace2024-COMMENT1-EMBED001.png]]');
  });
});
