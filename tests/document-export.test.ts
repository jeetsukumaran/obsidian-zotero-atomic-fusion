import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AnnotationExporter } from '../src/exporter';
import { CommentExporter } from '../src/comment-exporter';
import { exportCommentMarkdown, exportDocument } from '../src/workbench/documents';
import { itemFixture } from './item-fixtures';
import { MemoryVault, png } from './fixtures';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

it('exports selected annotations as one Markdown file with embedded images', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zaf-markdown-')); directories.push(directory);
  const input = itemFixture(), vault = new MemoryVault();
  input.settings.bodyTemplate += '\n{{ annotation.image | image_embed: 160 }}';
  const exporter = new AnnotationExporter(vault, input.settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
  const options = { title: 'Selected', base: directory, filename: 'annotations.md', format: 'markdown' as const, destination: 'file' as const };
  const result = await exportDocument(vault, exporter, input.settings, input.catalog.annotations, options, async () => new Uint8Array());
  const text = await readFile(result.path, 'utf8');
  expect(text).toContain('Diversity depends on isolation.');
  expect(text).toContain('Species richness across islands');
  expect(text).toContain('![Annotation image](data:image/png;base64,');
  expect(text).not.toContain('![[');
  expect(vault.files.size).toBe(0);
  await expect(exportDocument(vault, exporter, input.settings, input.catalog.annotations, options, async () => new Uint8Array())).rejects.toThrow('already exists');
});

it('exports selected child notes as one Markdown file with embedded images', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zaf-comments-')); directories.push(directory);
  const input = itemFixture(), vault = new MemoryVault(), image = join(directory, 'image.png');
  await writeFile(image, png);
  input.comments[0]!.comment.note += '<img data-attachment-key="EMBED001">';
  input.source.attachmentFileURL = async () => pathToFileURL(image).href;
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const path = join(directory, 'comments.md');
  await exportCommentMarkdown(exporter, input.comments, path, 'Selected comments');
  const text = await readFile(path, 'utf8');
  expect(text).toContain('First **research** question');
  expect(text).toContain('data:image/png;base64,');
  expect(vault.files.size).toBe(0);
  await expect(exportCommentMarkdown(exporter, input.comments, path, 'Selected comments')).rejects.toThrow();
});
