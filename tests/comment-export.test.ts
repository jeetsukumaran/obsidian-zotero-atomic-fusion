import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CommentExporter } from '../src/comment-exporter';
import { RichContentRenderer } from '../src/rich-content';
import { commentMarkdown } from '../src/comment-content';
import { parseNote } from '../src/note';
import { enableRelationships, MemoryVault, png } from './fixtures';
import { itemFixture } from './item-fixtures';
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

it('converts formatting, math, links, citation text, and embedded-image references in one direction', () => {
  const html = '<p><strong>Question</strong> <em>emphasis</em> <a href="https://example.org">link</a></p><p><span class="math-inline">x^2</span></p><span class="citation" data-citation="{&quot;citationItems&quot;:[{&quot;uris&quot;:[&quot;http://zotero.org/users/123/items/PARENT01&quot;]}]}">(Lovelace, 2024)</span><img data-attachment-key="EMBED001"><script>bad()</script>';
  const text = commentMarkdown(html, ({ key }) => `![[${key}.png]]`);
  expect(text).toContain('**Question**'); expect(text).toContain('*emphasis*'); expect(text).toContain('$x^2$');
  expect(text).toContain('[link](https://example.org)'); expect(text).toContain('[(Lovelace, 2024)](zotero://select/library/items/PARENT01)');
  expect(text).toContain('![[EMBED001.png]]'); expect(text).not.toContain('bad()');
});

it('generates stable Comment destinations, properties, Markdown and citation backlinks', async () => {
  const input = itemFixture(), vault = new MemoryVault(), exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  enableRelationships(input.settings, [['comment', 'citation'], ['comment', 'descriptor'], ['comment', 'collection']]);
  const result = await exporter.export(input.comments);
  expect(result.errors).toEqual([]); expect(result.created).toBe(7);
  const timestamp = String(input.comments[0]!.comment.dateAdded).replace(/[-:T]/g, '');
  const path = result.notes[0]!.path; expect(path).toBe(`References/Sources/L/lovelace2024/lovelace2024--${timestamp}__First research question.md`);
  const note = await vault.read(path); expect(note).toContain('First **research** question');
  expect(note).toContain('zotero://select/library/items/COMMENT1'); expect(note).toContain('reference-citation-note');
  expect(parseNote(note).document.toJS()).toMatchObject({ type: 'Reference--Comment', title: 'First research question', 'descriptor-tags': ['question', 'islands', 'evolution'] });
  expect(parseNote(note).document.toJS()).not.toHaveProperty('_content-type');
  const citationNote = await vault.read('References/Sources/L/lovelace2024/@lovelace2024.md');
  expect(parseNote(citationNote).document.toJS()['reference-comments']).toEqual(result.notes.map(note => `[[${note.path.slice(0, -3)}]]`));
  expect(input.comments[0]!.comment.title).toBe('');
});

it('opens existing outputs without regenerating; explicit regeneration preserves only configured unmanaged YAML', async () => {
  const input = itemFixture(), vault = new MemoryVault(), exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const note = await exporter.destination(input.comments[0]!);
  vault.files.set(note.path, '---\npersonal: keep\n---\n\nUser body\n');
  await exporter.export([input.comments[0]!], { createOnly: true }); expect(await vault.read(note.path)).toContain('User body');
  input.settings.commentPreserveUnmanagedFields = true;
  await exporter.export([input.comments[0]!]); expect(await vault.read(note.path)).toContain('personal: keep'); expect(await vault.read(note.path)).not.toContain('User body');
});

it('regenerates existing Citation-note bodies when related-note creation or update is enabled', async () => {
  const input = itemFixture(), vault = new MemoryVault(), exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  enableRelationships(input.settings, [['comment', 'citation'], ['comment', 'descriptor'], ['comment', 'collection'], ['citation', 'comment']]);
  input.settings.citationNoteBodyTemplate = 'Updated Citation-note body';
  const destination = await exporter.destination(input.comments[0]!);
  vault.files.set(destination.context.citationNote!.vaultNotePath!, '---\nreference-comments: ["[[Other.md]]"]\n---\nPersonal Citation-note body');
  const result = await exporter.export(input.comments); expect(result.errors).toEqual([]);
  const text = await vault.read(destination.context.citationNote!.vaultNotePath!);
  expect(text).toContain('Updated Citation-note body');
  expect(parseNote(text).document.toJS()['reference-comments']).toEqual(['[[Other.md]]', ...result.notes.map(note => `[[${note.path.slice(0, -3)}]]`)]);
});

it('detects destination collisions and circular templates before writing notes', async () => {
  const input = itemFixture(), vault = new MemoryVault(); input.settings.commentFilenameTemplate = 'same';
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const result = await exporter.export(input.comments); expect(result.errors).toHaveLength(1); expect(vault.writes).toBe(0);
  input.settings.commentFilenameTemplate = '{{ comment.title }}'; input.settings.commentTitleTemplate = '{{ comment.vaultNotePath }}';
  await expect(exporter.destination(input.comments[0]!)).rejects.toThrow('Circular');
});

it('keeps slash and backslash text in one Comment filename component without truncating its title', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  const comment = input.comments[0]!;
  const title = `${'a'.repeat(100)}/ratio\\`;
  comment.comment.note = `<p>${title}</p>`;
  const destination = await new CommentExporter(vault, input.settings, input.catalog, input.source).destination(comment);
  expect(destination.title).toBe(title);
  expect(destination.path.split('/')).toHaveLength(5);
  expect(destination.path).toContain(`__${'a'.repeat(100)}-ratio-.md`);
});

it('copies only images owned by the Comment, reports missing images, and embeds clipboard images without writes', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  const directory = await mkdtemp(join(tmpdir(), 'zaf-comment-')); directories.push(directory);
  const image = join(directory, 'image.png'); await writeFile(image, png);
  input.comments[0]!.comment.note += '<img data-attachment-key="EMBED001">';
  input.source.attachmentFileURL = async () => pathToFileURL(image).href;
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const clipboard = await exporter.renderMarkdown(input.comments[0]!); expect(clipboard.text).toContain('data:image/png;base64,'); expect(vault.writes).toBe(0);
  const body = await exporter.renderClipboardBody(input.comments[0]!);
  expect(body.text).toContain('# First research question'); expect(body.text).toContain('First **research** question');
  expect(body.text).toContain('data:image/png;base64,'); expect(body.text).not.toContain('reference-citation-note:');
  expect(clipboard.text).toContain(body.text.trim());
  const entry = await exporter.renderEntry(input.comments[0]!, true);
  expect(new RichContentRenderer(entry.embeddedImages).render(entry.body)).toContain('<img src="data:image/png;base64,');
  const result = await exporter.export([input.comments[0]!]); expect(result.errors).toEqual([]);
  expect([...vault.files.keys()].filter(path => path.endsWith('.png'))).toEqual(['References/Sources/L/lovelace2024/_assets/lovelace2024-COMMENT1-EMBED001.png']);
  input.comments[1]!.comment.note += '<img data-attachment-key="EMBED001">';
  const missing = await exporter.export([input.comments[1]!]); expect(missing.errors[0]).toContain('unavailable');
  input.settings.missingImagePolicy = 'export';
  const continued = await exporter.export([input.comments[1]!]); expect(continued.errors).toEqual([]); expect(continued.warnings).toHaveLength(1);
});

it('creates Descriptor notes from direct Comment tags through central relationships', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  enableRelationships(input.settings, [['comment', 'descriptor']]);
  input.settings.descriptorNotes.baseDirectory = 'Topics';
  const result = await new CommentExporter(vault, input.settings, input.catalog, input.source).export([input.comments[0]!]);
  expect(result.errors).toEqual([]); expect(vault.exists('Topics/question.md')).toBe(true);
  expect(await vault.read(result.notes[0]!.path)).toContain('[[Topics/question]]');
});

it('uses catalog tags and supports cancellation before any writes', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  input.settings.commentProperties = [{ name: 'processed', type: 'list', template: '{{ comment.zoteroDescriptorTags.list }}' }];
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const destination = await exporter.destination(input.comments[0]!);
  expect(destination.context.comment.zoteroDescriptorTags.list).toEqual(['question']);
  const controller = new AbortController(); controller.abort();
  const result = await exporter.export(input.comments, {}, controller.signal);
  expect(result.cancelled).toBe(true); expect(vault.writes).toBe(0);
});
