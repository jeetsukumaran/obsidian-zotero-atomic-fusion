import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

/** Run both built plugins in an isolated Obsidian vault. */
export async function verifyTypedNotes({ page, context, pluginID, vault, artifacts, checks }) {
  await page.evaluate(async id => {
    const app = window.app;
    await app.vault.createFolder('Types');
    for (const type of ['topic', 'concept']) await app.vault.create(`Types/${type}.md`, '---\nfields:\n  - name: ready\n    type: Boolean\n---\n');
    const plugin = app.plugins.plugins[id];
    Object.assign(plugin.settings, { annotationsBase: 'Annotations', filenameTemplate: '{{ annotation.key }}', annotationNoteLinks: [] });
    await plugin.saveSettings();
  }, pluginID);
  await page.waitForFunction(() => window.app.plugins.plugins['typed-note-workflows']?.api.getNoteTypes()?.length === 2);
  await page.evaluate(() => {
    const plugin = window.app.plugins.plugins['typed-note-workflows'];
    window.nativeCreationCalls = 0;
    const prepare = plugin.api.prepareNote.bind(plugin.api);
    plugin.api.prepareNote = async options => {
      const prepared = await prepare(options);
      return { path: prepared.path, create: async () => { window.nativeCreationCalls++; return prepared.create(); } };
    };
  });
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage;
  await expect.poll(async () => {
    settingsPage = (await Promise.all(context.pages().map(async candidate => await candidate.locator('.zaf-settings').isVisible() ? candidate : undefined))).find(Boolean);
    return !!settingsPage;
  }).toBe(true);
  await settingsPage.setViewportSize({ width: 1000, height: 900 });
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) }).last();
  await row('Annotation notes').click();
  await row('Tags and collections').click();
  await row('Tag metadata').click();
  const bindings = settingsPage.locator('.zaf-settings-note-links:visible');
  await bindings.getByLabel('Add binding', { exact: true }).click();
  const binding = settingsPage.locator('.zaf-link-binding-dialog:visible');
  await binding.getByLabel('Outgoing link property', { exact: true }).fill('topics');
  await binding.getByRole('button', { name: 'New profile', exact: true }).click();
  const profile = settingsPage.locator('.zaf-shared-link-profile-dialog:visible');
  const typed = profile.getByRole('tab', { name: 'Typed note', exact: true });
  const protocol = profile.getByRole('tab', { name: 'Template', exact: true });
  await expect(protocol).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByLabel('Create missing notes', { exact: true })).toHaveClass(/is-enabled/);
  await expect(profile.getByLabel('Assign note type', { exact: true })).toHaveValue('');
  await profile.getByLabel('Profile name', { exact: true }).fill('Native typed topics');
  await profile.getByLabel('Profile Markdown file', { exact: true }).fill('Profiles/Native typed topics.md');
  await profile.getByLabel('Linked note folder', { exact: true }).fill('Topics');
  await typed.click();
  const noteType = profile.getByLabel('Note type', { exact: true });
  await expect(noteType.locator('option')).toHaveText(['Choose a note type', 'concept', 'topic']);
  await noteType.selectOption('topic');
  await profile.getByLabel('Note title template', { exact: true }).fill('{{ name }}');
  await profile.getByLabel('Backlink property name', { exact: true }).fill('{{ "EVIDENCE" | downcase }}');
  await protocol.click();
  await expect(profile.getByLabel('Linked note folder', { exact: true })).toHaveValue('Topics');
  await protocol.press('ArrowRight');
  await expect(typed).toBeFocused();
  await expect(typed).toHaveAttribute('aria-selected', 'true');
  await expect(noteType).toHaveValue('topic');
  await expect(profile.getByLabel('Note title template', { exact: true })).toHaveValue('{{ name }}');
  await noteType.scrollIntoViewIfNeeded();
  await settingsPage.screenshot({ path: join(artifacts, 'typed-note-shared-profile.png') });
  await profile.getByRole('button', { name: 'Save and use', exact: true }).click();
  await expect(profile).toHaveCount(0);
  await binding.getByRole('button', { name: 'Save binding', exact: true }).click();
  await expect(binding).toHaveCount(0);
  const savedBinding = await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0], pluginID);
  expect(Object.keys(savedBinding).sort()).toEqual(['id', 'includeAutomaticTags', 'includeManualTags', 'profileId', 'profilePath', 'propertyName', 'source']);
  expect(savedBinding).toMatchObject({ propertyName: 'topics', source: 'annotation-tags', profilePath: 'Profiles/Native typed topics.md' });
  const initialProfile = parse(/^---\n([\s\S]*?)\n---/.exec(await readFile(join(vault, savedBinding.profilePath), 'utf8'))[1])['zaf-link-profile'];
  expect(initialProfile.id).toBe(savedBinding.profileId);
  expect(initialProfile.linkedNote).toMatchObject({ creationMode: 'typed-note-workflows', noteType: 'topic', titleTemplate: '{{ name }}' });
  expect(initialProfile.linkedNote).not.toHaveProperty('update');
  await page.evaluate(async () => {
    await window.app.vault.createFolder('Rules');
    await window.app.vault.create('Rules/Type mappings.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^kind/(concept|topic)/(.+)$'\n    type: '$1'\n    title: '$2'\n---\n# Mapping notes\nOrdinary Markdown.");
    window.app.setting.close();
  });
  checks.push('The real shared-profile editor defaults to Template with no type even when TNW is installed; Typed note remains selectable, keyboard tab switching preserves its draft, and settings store only the binding to the saved vault profile.');

  const locate = async selector => {
    let locator;
    await expect.poll(async () => {
      for (const candidate of context.pages()) {
        const current = candidate.locator(selector);
        if (await current.isVisible()) { locator = current; return true; }
      }
      return false;
    }).toBe(true);
    return locator;
  };
  const generate = async (unmatched, tags, action = 'annotation-notes', corresponding = false) => {
    await page.evaluate(({ id, tags, action }) => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      const annotation = structuredClone(snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory')));
      if (tags) { annotation.annotation.tags.raw = tags.map(tag => ({ tag, type: 0 })); annotation.reference.tags.raw = tags.map(tag => ({ tag, type: 0 })); }
      if (action === 'citation-notes') plugin.referenceOperations.generate([annotation], 'Selected');
      else plugin.annotationAction(action, [annotation], snapshot, { targetLabel: 'Selected', table: { availableFields: [], displayedFields: [], rows: [{}] } });
    }, { id: pluginID, tags, action });
    const generation = await locate('.zaf-modal:visible');
    if (corresponding) await generation.getByLabel('Create or update corresponding citation notes', { exact: true }).click();
    await generation.getByRole('button', { name: 'Generate', exact: true }).click();
    if (unmatched) {
      const prompt = await locate('.zaf-unmatched-tag-dialog:visible');
      await prompt.getByLabel('Unmatched tag action', { exact: true }).selectOption(unmatched.action);
      if (unmatched.type) await prompt.getByLabel('Unmatched tag type', { exact: true }).selectOption(unmatched.type);
      await prompt.getByLabel('Apply to all unmatched', { exact: true }).click();
      await prompt.page().screenshot({ path: join(artifacts, `unmatched-tag-${unmatched.action}.png`) });
      await prompt.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(generation).toHaveCount(0);
    for (const candidate of context.pages()) await expect(candidate.locator('.zaf-typed-note-path-dialog:visible')).toHaveCount(0);
  };
  const read = path => readFile(join(vault, path), 'utf8');
  const fm = async path => parse((await read(path)).split('---\n')[1]);
  const configure = async values => {
    const { base, filename, ...linked } = values;
    const path = await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0].profilePath, pluginID);
    const text = await read(path);
    const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
    const definition = parse(match[1])['zaf-link-profile'];
    if (base !== undefined) definition.baseDirectory = base;
    const body = linked.template ?? match[2];
    delete linked.template;
    Object.assign(definition.linkedNote, linked);
    const content = `---\n${stringify({ 'zaf-link-profile': definition }, { lineWidth: 0 })}---\n${body}`;
    await page.evaluate(async ({ id, path, content, filename }) => {
      const plugin = window.app.plugins.plugins[id];
      await window.app.vault.process(window.app.vault.getAbstractFileByPath(path), () => content);
      if (filename !== undefined) plugin.settings.filenameTemplate = filename;
      await plugin.saveSettings();
    }, { id: pluginID, path, content, filename });
  };

  await generate();
  expect(await fm('Typed/theory.md')).toEqual({ title: 'theory', ready: false, 'content-type': 'topic', evidence: ['[[Annotations/ANNOT001]]'] });
  expect((await fm('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/theory]]']);
  expect(await page.evaluate(() => window.app.vault.getAbstractFileByPath('Topics/theory.md'))).toBeNull();
  await page.evaluate(async () => { const file = window.app.vault.getAbstractFileByPath('Typed/theory.md'); await window.app.vault.process(file, text => text + 'Keep user body\n'); });
  await configure({ base: 'Ignored folder', filename: 'Other-{{ annotation.key }}', create: false, properties: [{ name: 'refreshed', type: 'text', template: 'from shared profile' }] });
  await generate();
  expect(await read('Typed/theory.md')).toContain('Keep user body');
  expect((await fm('Typed/theory.md')).evidence).toEqual(['[[Annotations/Other-ANNOT001]]']);
  expect((await fm('Typed/theory.md')).refreshed).toBe('from shared profile');
  checks.push('Typed-note mode uses the native destination without a chooser, ignores template path settings, reuses existing notes, preserves their bodies, and updates configured properties and reconciles backlinks with creation disabled.');

  await configure({ base: 'Template topics', filename: 'Template-{{ annotation.key }}', creationMode: 'template', create: true, noteType: 'topic', template: '# {{ targetTitle }}', properties: [] });
  await generate();
  expect(await fm('Template topics/theory.md')).toEqual({ 'content-type': 'topic', evidence: ['[[Annotations/Template-ANNOT001]]'] });
  expect(await read('Template topics/theory.md')).toContain('# theory');
  await configure({ base: 'Untyped topics', filename: 'Untyped-{{ annotation.key }}', noteType: '' });
  await generate();
  expect(await fm('Untyped topics/theory.md')).toEqual({ evidence: ['[[Annotations/Untyped-ANNOT001]]'] });
  await configure({ base: 'Typed', filename: 'Rules-{{ annotation.key }}', creationMode: 'typed-note-workflows', typeSource: 'inline',
    typeMappings: "- pattern: '^match'\n  type: topic", noteType: '' });
  await generate({ action: 'skip' }, ['unmatched-one', 'unmatched-two', 'matching']);
  expect((await fm('Annotations/Rules-ANNOT001.md')).topics).toEqual(['[[Typed/matching]]']);
  expect((await fm('Typed/matching.md'))['content-type']).toBe('topic');
  await configure({ base: 'Typed', filename: 'Assign-{{ annotation.key }}' });
  await generate({ action: 'assign', type: 'concept' }, ['unmatched-one', 'unmatched-two', 'matching']);
  for (const name of ['unmatched-one', 'unmatched-two']) {
    expect((await fm(`Typed/${name}.md`))['content-type']).toBe('concept');
    expect((await fm(`Typed/${name}.md`)).evidence).toEqual(['[[Annotations/Assign-ANNOT001]]']);
  }
  await page.evaluate(async () => { await window.app.vault.create('Type rules.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^file-'\n    type: concept\n---\n# Mapping notes\nBody is ignored.\n"); });
  await configure({ base: 'Typed', filename: 'File-{{ annotation.key }}', typeSource: 'file', typeMappingPath: 'Type rules.md' });
  await generate(undefined, ['file-topic']);
  expect((await fm('Typed/file-topic.md'))['content-type']).toBe('concept');
  expect((await fm('Annotations/File-ANNOT001.md')).topics).toEqual(['[[Typed/file-topic]]']);
  await configure({ base: 'Typed', filename: 'Capture-{{ annotation.key }}', typeSource: 'file', typeMappingPath: 'Rules/Type mappings.md' });
  await generate(undefined, ['kind/concept/example']);
  expect((await fm('Typed/example.md'))['content-type']).toBe('concept');
  expect((await fm('Typed/example.md')).title).toBe('example');
  expect((await fm('Typed/example.md')).evidence).toEqual(['[[Annotations/Capture-ANNOT001]]']);
  expect((await fm('Annotations/Capture-ANNOT001.md')).topics).toEqual(['[[Typed/example]]']);
  await configure({ base: 'Typed', filename: 'Named-{{ annotation.key }}', typeSource: 'inline',
    typeMappings: "- pattern: '^kind/(?<kind>concept|topic)/(?<title>.+)$'\n  type: '$<kind>'\n  title: '$<title>'" });
  await generate(undefined, ['kind/topic/named example']);
  expect((await fm('Typed/named example.md'))['content-type']).toBe('topic');
  expect((await fm('Typed/named example.md')).title).toBe('named example');
  checks.push('Shared profile Markdown edits apply on the next generation. Numbered and named mapping captures supply the type and title to native creation with coordinated links and backlinks.');

  await page.evaluate(async () => {
    await window.app.vault.create('Types/Classifier--Subject.md', '---\nfields:\n  - name: ready\n    type: Boolean\n---\n');
    await window.app.vault.create('Rules/Classifiers.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^/?Classifiers/([^/]+)/(.+)$'\n    type: 'Classifier--$1'\n    title: '$2'\n---\n");
    const workflow = window.app.plugins.plugins['typed-note-workflows'];
    workflow.settings.pathMappings = [['^Classifier--(.+)$', 'Classifiers/$1'], ['.*', 'Typed']];
    await workflow.saveSettings();
  });
  await page.waitForFunction(() => window.app.plugins.plugins['typed-note-workflows'].api.getNoteTypes().includes('Classifier--Subject'));
  for (const [source, title] of [['fixed', 'Fixed title'], ['inline', 'Inline title'], ['file', 'Information theory']]) {
    await configure({ base: '', filename: `Classifier-${source}-{{ annotation.key }}`, typeSource: source, noteType: 'Classifier--Subject',
      titleTemplate: source === 'fixed' ? '{{ tag.name | split: "/" | last }}' : 'Unused default title',
      typeMappings: "- pattern: '^/?Classifiers/(?<kind>[^/]+)/(?<title>.+)$'\n  type: 'Classifier--$<kind>'\n  title: '$<title>'",
      typeMappingPath: 'Rules/Classifiers.md', properties: [{ name: 'resolved-title', type: 'text', template: '{{ targetTitle }}' }] });
    await generate(undefined, [`/Classifiers/Subject/${title}`]);
    const path = `Classifiers/Subject/${title}.md`;
    expect(await fm(path)).toMatchObject({ title, 'resolved-title': title, 'content-type': 'Classifier--Subject', ready: false,
      evidence: [`[[Annotations/Classifier-${source}-ANNOT001]]`] });
    expect((await fm(`Annotations/Classifier-${source}-ANNOT001.md`)).topics).toEqual([`[[${path.slice(0, -3)}]]`]);
    expect(await page.evaluate(path => window.app.vault.getAbstractFileByPath(path) === null, `Classifiers/Subject/ClassifiersSubject${title}.md`)).toBe(true);
  }
  await page.evaluate(async () => {
    await window.app.vault.create('Rules/Subject tags.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^([^>]+?) > (.+)$'\n    type: 'Classifier--$1'\n    title: '$2'\n---\n");
  });
  await configure({ typeSource: 'file', typeMappingPath: 'Rules/Subject tags.md', backlinkProperty: '{{ origin.backlinkProperty }}' });
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    const annotationBinding = plugin.settings.annotationNoteLinks[0];
    annotationBinding.source = 'annotation-and-reference-tags';
    plugin.settings.citationNoteLinks = [{ ...annotationBinding, id: crypto.randomUUID(), source: 'reference-tags' }];
    plugin.settings.citationNotesBase = 'References';
    plugin.settings.citationNoteFilenameTemplate = '{{ reference.key }}';
    plugin.settings.filenameTemplate = 'Subject-{{ annotation.key }}';
    await plugin.saveSettings();
  }, pluginID);
  const createsBefore = await page.evaluate(() => window.nativeCreationCalls);
  await generate(undefined, ['Subject > Information theory'], 'citation-notes');
  expect((await fm('References/PARENT01.md')).topics).toEqual(['[[Classifiers/Subject/Information theory]]']);
  await generate(undefined, ['Subject > Information theory'], 'annotation-notes', true);
  expect((await fm('Annotations/Subject-ANNOT001.md')).topics).toEqual(['[[Classifiers/Subject/Information theory]]']);
  expect(await fm('Classifiers/Subject/Information theory.md')).toMatchObject({
    'reference-annotations': ['[[Annotations/Subject-ANNOT001]]'], 'reference-citations': ['[[References/PARENT01]]'],
  });
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(createsBefore);
  expect(await page.evaluate(() => window.app.vault.getAbstractFileByPath('Subject - Information theory.md'))).toBeNull();
  const clipboardText = await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    const annotation = structuredClone(snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory')));
    annotation.annotation.tags.raw = annotation.reference.tags.raw = [{ tag: 'Subject > Clipboard only', type: 0 }];
    const clipboard = require('@electron/remote').clipboard;
    const originalWrite = clipboard.writeText;
    let text;
    clipboard.writeText = value => { text = value; };
    try { await plugin.copyAnnotationNotes([annotation], snapshot); return text; }
    finally { clipboard.writeText = originalWrite; }
  }, pluginID);
  expect(clipboardText).toContain('[[Classifiers/Subject/Clipboard only]]');
  expect(await page.evaluate(() => window.app.vault.getAbstractFileByPath('Classifiers/Subject/Clipboard only.md'))).toBeNull();
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(createsBefore);
  checks.push('Clipboard generation uses the native destination for a missing classifier without creating files; the test intercepts the clipboard write.');
  await page.screenshot({ path: join(artifacts, 'typed-note-destination-reuse.png') });
  checks.push('Subject > Information theory reuses the existing classifier in standalone reference and combined annotation/citation-note generation, without a prompt or duplicate; both note kinds share one profile and resolve their own backlink property.');
  checks.push('All three type sources create Classifiers/Subject/<title>.md through the real TNW command without a conflict prompt, including Information theory. Saved title fields, schema defaults, outgoing links, and evidence backlinks agree.');
  checks.push('Typed mappings work inline and from a vault file, prompt for unmatched tags, and apply skip or assign to all remaining unmatched tags.');
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.app.plugins.plugins['typed-note-workflows'].api.version)).toBe(1);
  checks.push('The versioned integration API prepares destinations without writes and creates through TNW’s native draft; no type/title lookup is used.');
  checks.push('The template protocol assigns only the configured content-type field, while Do not assign type creates no type property.');
}
