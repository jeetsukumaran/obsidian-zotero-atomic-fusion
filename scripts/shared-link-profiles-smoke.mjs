import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Exercise shared-file authoring through Obsidian's settings host in a temporary vault. */
export async function verifySharedLinkProfiles({ page, context, pluginID, vault, artifacts, checks }) {
  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    window.profilePreviewCreates = 0;
    window.app.plugins.plugins['typed-note-workflows'] = { manifest: { id: 'typed-note-workflows', name: 'Typed Note Workflows fixture', version: '1.0.0', minAppVersion: '1.0.0', author: 'Fixture' }, api: {
      version: 1, getNoteTypes: () => ['Concept'], getNoteTypePropertyName: () => 'type',
      prepareNote: async ({ noteType, title }) => {
        if (window.profilePreviewHold) await window.profilePreviewHold;
        return { path: `Typed/${noteType}/${title}.md`, create: async () => {
          window.profilePreviewCreates++; throw new Error('A preview attempted native creation.');
        } };
      },
    } };
    plugin.settingsTab.update(); window.app.setting.open(); window.app.setting.openTabById(id);
  }, pluginID);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let ui = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) ui = candidate;
  ui.setDefaultTimeout(15000);
  await ui.setViewportSize({ width: 1400, height: 1100 });
  const row = name => ui.locator('.setting-item:visible').filter({ has: ui.locator('.setting-item-name').getByText(name, { exact: true }) }).last();
  const editor = () => ui.locator('.zaf-shared-link-profile-dialog:visible').last();
  const binding = () => ui.locator('.zaf-link-binding-dialog:visible');
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  const home = async () => {
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
  };
  const navigateLinks = async (kind, compilation = false) => {
    await home(); await row(compilation ? 'Compilations' : `${kind} notes`).click();
    if (compilation) await row(`${kind} compilation links`).click();
    await row('Tags and collections').click(); await row('Tag metadata').click();
  };
  const shared = async () => { await home(); await row('Shared link profiles').click(); };
  const fileProfile = async path => {
    const text = await readFile(join(vault, path), 'utf8');
    return { text, profile: parse(/^---\n([\s\S]*?)\n---/.exec(text)[1])['zaf-link-profile'] };
  };
  const selectFile = async path => {
    await binding().getByRole('button', { name: 'Select existing', exact: true }).click();
    const picker = ui.locator('.prompt:visible');
    await picker.locator('input').fill(path);
    await picker.locator('.suggestion-item').getByText(path, { exact: true }).click();
  };
  const expectPreview = text => expect(editor().getByLabel('Profile preview', { exact: true })).toContainText(text);
  const matching = () => editor().locator('details').filter({ has: ui.locator('summary').getByText('Matching rules and captures', { exact: true }) });
  const templateOptions = () => editor().locator('details').filter({ has: ui.locator('summary').getByText('Use a vault template or assign a note type', { exact: true }) });
  const openMatching = async () => {
    if (!await matching().evaluate(element => element.open)) await matching().locator('summary').click();
  };
  const exampleOptions = () => editor().locator('.zaf-link-profile-example-options');
  const configureClassifierExample = async () => {
    await editor().getByLabel('Example input', { exact: true }).fill('~Concept > foo bar : predicate');
    if (!await exampleOptions().evaluate(element => element.open)) await exampleOptions().locator('summary').click();
    await editor().getByLabel('Example citation key', { exact: true }).fill('author1821foobar');
  };
  const field = key => editor().locator(`.zaf-profile-field-preview[data-preview-field="${key}"]`).filter({ visible: true });
  const fieldValue = key => field(key).locator('pre').first();
  const fullValue = label => editor().getByLabel('Profile preview', { exact: true }).locator('dt').getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]').locator('pre');
  const equalField = async (key, label) => {
    await expect.poll(async () => ({ local: await fieldValue(key).textContent(), full: await fullValue(label).textContent() }))
      .toEqual({ local: await fullValue(label).textContent(), full: await fullValue(label).textContent() });
  };
  const screenshotFields = async (name, label, narrow = false) => {
    if (narrow) await ui.setViewportSize({ width: 780, height: 720 });
    await editor().getByLabel(label, { exact: true }).scrollIntoViewIfNeeded();
    expect(await editor().evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const save = await editor().getByRole('button', { name: /Save (profile|and use)/ }).boundingBox();
    expect(save.y + save.height).toBeLessThanOrEqual(narrow ? 720 : 1100);
    if (label === 'Example input') {
      for (const control of [editor().getByLabel('Quick start', { exact: true }), editor().getByRole('button', { name: 'Apply preset', exact: true })]) {
        const box = await control.boundingBox();
        expect(box.y).toBeGreaterThan(0);
        expect(box.y + box.height).toBeLessThan(save.y);
      }
    }
    await ui.screenshot({ path: join(artifacts, name) });
    if (narrow) await ui.setViewportSize({ width: 1400, height: 1100 });
  };
  try {
    await shared();
    await ui.getByRole('button', { name: 'New profile', exact: true }).click();
    await expect(editor().getByRole('tab', { name: 'Template', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(editor().getByLabel('Assign note type', { exact: true })).toHaveValue('');
    await expect(editor().getByLabel('Matching mode', { exact: true })).toHaveValue('template');
    await expect(matching()).toHaveJSProperty('open', false);
    await expect(templateOptions()).toHaveJSProperty('open', false);
    const sectionOrder = await editor().evaluate(element => [...element.querySelectorAll('h3, summary')].map(node => node.textContent));
    expect(sectionOrder).toEqual(expect.arrayContaining(['Try an example', 'Linked note', 'Linked note properties', 'Matching rules and captures', 'Save this profile']));
    expect(sectionOrder.indexOf('Try an example')).toBeLessThan(sectionOrder.indexOf('Linked note'));
    expect(sectionOrder.indexOf('Linked note')).toBeLessThan(sectionOrder.indexOf('Linked note properties'));
    expect(sectionOrder.indexOf('Linked note properties')).toBeLessThan(sectionOrder.indexOf('Matching rules and captures'));
    expect(sectionOrder.indexOf('Matching rules and captures')).toBeLessThan(sectionOrder.indexOf('Save this profile'));
    expect(await editor().getByLabel('Quick start', { exact: true }).evaluate(element => {
      const nextHeading = [...element.closest('.zaf-note-link-editor').querySelectorAll('h3')].find(heading => element.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING);
      return nextHeading?.textContent;
    })).toBe('Linked note');
    await editor().getByLabel('Example input', { exact: true }).fill('islands');
    await expectPreview('islands.md');
    await screenshotFields('shared-profile-start-wide.png', 'Example input');
    await screenshotFields('shared-profile-start-narrow.png', 'Example input', true);
    await expect(editor().getByText('Update linked note properties below', { exact: true })).toHaveCount(0);
    await templateOptions().locator('summary').click();
    await editor().getByLabel('Assign note type', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-template-default.png') });
    await editor().getByLabel('Linked note folder', { exact: true }).fill('Topics');
    await editor().getByLabel('Linked note title', { exact: true }).fill('{{ tag.name | capitalize }}');
    await editor().getByLabel('Link text in the originating note', { exact: true }).fill('{{ tag.name }} topic');
    await editor().getByLabel('Link text back to the originating note', { exact: true }).fill('{{ reference.citationKey }}');
    await expectPreview('Topics/islands.md');
    for (const [key, label] of [['path', 'Destination path'], ['title', 'Target title'], ['forward', 'Forward link'], ['backlinkProperty', 'Backlink property'], ['backlinkDisplay', 'Backlink display']]) await equalField(key, label);
    await expect(fieldValue('folder')).toHaveText('Topics');
    await expect(fieldValue('body')).toContainText('# Islands');
    await editor().getByLabel('Example input', { exact: true }).fill('colonization');
    await expectPreview('Topics/colonization.md');
    await expect(fieldValue('title')).toHaveText('Colonization');
    await expect(fieldValue('forward')).toHaveText('[[Topics/colonization|colonization topic]]');
    await expect(fieldValue('body')).toContainText('# Colonization');
    await editor().getByLabel('Create missing notes', { exact: true }).click();
    await expect(fieldValue('creation')).toContainText('Create missing notes is disabled');
    await expect(fieldValue('forward')).toHaveText('[[Topics/colonization|colonization topic]]');
    await expect(fieldValue('body')).toContainText('Existing note bodies are preserved');
    await editor().getByLabel('Create missing notes', { exact: true }).click();
    await expect(fieldValue('body')).toContainText('# Colonization');
    await screenshotFields('shared-profile-fields-wide.png', 'Linked note path');
    await screenshotFields('shared-profile-fields-narrow.png', 'Linked note path', true);
    for (const [preset, input, path] of [
      ['plain-tag', 'island biogeography', 'Topics/island biogeography.md'],
      ['hierarchical-tag', 'Ecology/Island biogeography', 'Topics/Ecology/Island biogeography.md'],
      ['collection', 'Ecology/Island biogeography', 'Collections/Ecology/Island biogeography.md'],
      ['classifier', '~Concept > island biogeography : supports', 'Classifiers/Concept/island biogeography.md'],
      ['blank', 'island biogeography', 'island biogeography.md'],
    ]) {
      const previousPath = await fieldValue('path').textContent();
      await editor().getByLabel('Quick start', { exact: true }).selectOption(preset);
      await expect(editor().locator('.zaf-profile-preset-example')).toContainText(input);
      await expect(editor().locator('.zaf-profile-preset-example')).toContainText(`→ ${path}`);
      await expect(fieldValue('path')).toHaveText(previousPath);
      await editor().getByRole('button', { name: 'Apply preset', exact: true }).click();
      await expect(editor().getByLabel('Example input', { exact: true })).toHaveValue(input);
      await expect(fieldValue('path')).toHaveText(path);
      await expectPreview(path);
      if (preset === 'classifier') await screenshotFields('shared-profile-preset-classifier.png', 'Quick start');
    }
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('Templates/')).length)).toBe(0);
    checks.push('A new profile opens with an example, Quick start immediately before Linked note, collapsed matching and optional Template controls, and save metadata last; Template and no assigned type remain the defaults. Wide and narrow views keep Save visible.');
    checks.push('Local folder, path, title, body, forward-link and backlink previews match the full preview and refresh after template edits and example changes; Cancel leaves no saved file.');
    checks.push('Each Quick start choice explains a concrete input and output before Apply, then installs its matching tag or collection example and the predicted destination.');

    await navigateLinks('Annotation');
    await ui.locator('.zaf-settings-note-links:visible').getByLabel('Add binding', { exact: true }).click();
    await binding().getByLabel('Outgoing link property', { exact: true }).fill('classifiers');
    await binding().getByRole('button', { name: 'New profile', exact: true }).click();
    await editor().getByLabel('Quick start', { exact: true }).selectOption('classifier');
    await editor().getByRole('button', { name: 'Apply preset', exact: true }).click();
    await expect(editor().getByLabel('Matching mode', { exact: true })).toHaveValue('regex');
    await expect(matching()).toHaveJSProperty('open', false);
    await expect(fieldValue('path')).toHaveText('Classifiers/Concept/island biogeography.md');
    await expect(fieldValue('backlinkDisplay')).toHaveText('supports (macarthur1967)');
    await configureClassifierExample();
    await expectPreview('Classifiers/Concept/foo bar.md');
    await expectPreview('predicate (author1821foobar)');
    await expectPreview('- foo bar');
    await expect(fieldValue('path')).toHaveText('Classifiers/Concept/foo bar.md');
    await expect(fieldValue('properties')).toContainText('aliases:');
    await expect(fieldValue('properties')).toContainText('- foo bar');
    const classifierTitle = await editor().getByLabel('Linked note title', { exact: true }).inputValue();
    await editor().getByLabel('Linked note title', { exact: true }).fill('{{ match.groups.name | upcase }}');
    await expect(fieldValue('title')).toHaveText('FOO BAR');
    await expect(fieldValue('properties')).toContainText('- FOO BAR');
    await expect(fieldValue('forward')).toHaveText('[[Classifiers/Concept/foo bar|foo bar]]');
    await editor().getByLabel('Linked note title', { exact: true }).fill(classifierTitle);
    await expect(fieldValue('properties')).toContainText('- foo bar');
    await openMatching();
    const classifierPattern = await editor().getByLabel('Matching expression', { exact: true }).inputValue();
    await editor().getByLabel('Matching expression', { exact: true }).fill('[');
    await expect(editor().locator('.zaf-link-profile-preview .zaf-error')).toContainText('Preview unavailable');
    await expect(field('path')).not.toContainText('Classifiers/Concept/foo bar.md');
    await expect(field('forward')).not.toContainText('[[Classifiers/Concept/foo bar');
    await editor().getByLabel('Matching expression', { exact: true }).fill(classifierPattern);
    await expectPreview('Classifiers/Concept/foo bar.md');
    await editor().getByLabel('Example input', { exact: true }).fill('not a classifier tag');
    await expectPreview('produces no target');
    await expect(field('path')).not.toContainText('Classifiers/Concept/foo bar.md');
    await expect(field('properties')).not.toContainText('- foo bar');
    await editor().getByLabel('Example input', { exact: true }).fill('~Concept > foo bar : predicate');
    await expectPreview('Classifiers/Concept/foo bar.md');
    await matching().locator('summary').click();
    await editor().getByLabel('Example input', { exact: true }).fill('~Concept > foo bar');
    await expectPreview('[[Sources/Notes/author1821foobar/');
    await expectPreview('(author1821foobar)');
    await expect(editor().getByLabel('Profile preview', { exact: true })).not.toContainText('predicate (');
    await editor().getByLabel('Example citation key', { exact: true }).fill('');
    await expectPreview('(PARENT01)');
    await editor().getByLabel('Example citation key', { exact: true }).fill('author1821foobar');
    await editor().getByLabel('Example input', { exact: true }).fill('~Concept > foo bar : predicate');
    for (const [kind, property] of [['citation', 'reference-citations'], ['comment', 'reference-comments'], ['compilation-annotation', 'reference-compilations'], ['compilation-comment', 'reference-compilations'], ['annotation', 'reference-annotations']]) {
      await editor().getByLabel('Example note kind', { exact: true }).selectOption(kind); await expectPreview(property);
      await expect(fieldValue('backlinkProperty')).toHaveText(property);
    }
    const backlinkTemplate = await editor().getByLabel('Link text back to the originating note', { exact: true }).inputValue();
    await editor().getByLabel('Link text back to the originating note', { exact: true }).fill('{{ origin.title }}');
    await editor().getByLabel('Example note kind', { exact: true }).selectOption('compilation-annotation');
    await editor().getByLabel('Example originating path', { exact: true }).fill('Compilations/Island synthesis.md');
    await expect(fieldValue('backlinkDisplay')).toHaveText('Island synthesis');
    await expectPreview('[[Compilations/Island synthesis|Island synthesis]]');
    await editor().getByLabel('Example originating path', { exact: true }).fill('');
    await editor().getByLabel('Example note kind', { exact: true }).selectOption('annotation');
    await editor().getByLabel('Link text back to the originating note', { exact: true }).fill(backlinkTemplate);
    await expect(fieldValue('backlinkDisplay')).toHaveText('predicate (author1821foobar)');
    await editor().getByLabel('Profile preview', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-classifier-preview.png') });
    await editor().getByRole('button', { name: 'Save and use', exact: true }).click();
    await expect(ui.locator('.zaf-shared-link-profile-dialog:visible')).toHaveCount(0);
    await binding().getByRole('button', { name: 'Save binding', exact: true }).click();
    const classifierPath = 'Templates/Zotero/Link profiles/Classifier.md';
    const classifier = await fileProfile(classifierPath);
    expect(classifier.profile.linkedNote.creationMode).toBe('template');
    expect(classifier.profile.linkedNote).not.toHaveProperty('update');
    expect((await saved()).annotationNoteLinks[0]).toMatchObject({ profileId: classifier.profile.id, profilePath: classifierPath, propertyName: 'classifiers' });
    checks.push('The Classifier preset previews the exact target, YAML aliases, optional predicate and item-key fallback across five example contexts, then Save and use creates the file and binding.');
    checks.push('Invalid regex and nonmatching examples clear the previous local outputs; fixing the rule or example restores evaluated fields without changing collapsed matching by default.');

    for (const [kind, key, compilation] of [['Citation', 'citationNoteLinks', false], ['Comment', 'commentNoteLinks', false], ['Annotation', 'compilationAnnotationNoteLinks', true], ['Comment', 'compilationCommentNoteLinks', true]]) {
      await navigateLinks(kind, compilation);
      await ui.locator('.zaf-settings-note-links:visible').getByLabel('Add binding', { exact: true }).click();
      await binding().getByLabel('Outgoing link property', { exact: true }).fill('classifiers');
      await selectFile(classifierPath);
      await binding().getByRole('button', { name: 'Save binding', exact: true }).click();
      expect((await saved())[key][0]).toMatchObject({ profileId: classifier.profile.id, profilePath: classifierPath });
    }
    await shared(); await expect(ui.locator('.zaf-shared-profile-browser')).toContainText('Citation notes, Annotation notes, Comment notes, Annotation compilations, Comment compilations');
    await row('Classifier').getByRole('button', { name: 'Edit', exact: true }).click();
    await editor().getByLabel('Link text back to the originating note', { exact: true }).fill('Discarded edit');
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await fileProfile(classifierPath)).text).toBe(classifier.text);
    await row('Classifier').getByRole('button', { name: 'Duplicate', exact: true }).click();
    await editor().getByRole('button', { name: 'Save profile', exact: true }).click();
    expect((await fileProfile('Templates/Zotero/Link profiles/Classifier copy.md')).profile.id).not.toBe(classifier.profile.id);
    checks.push('Citation, Annotation, Comment and both compilation settings select one file; the shared page lists every use, Cancel preserves the file, and Duplicate creates an independent identifier.');

    await navigateLinks('Annotation');
    await page.evaluate(() => {
      const vault = window.app.vault, read = vault.read;
      let pending = true;
      const held = new Promise(resolve => { window.releaseProfileRead = resolve; });
      const lastPath = vault.getMarkdownFiles().at(-1).path;
      window.profileReadHeld = false;
      window.restoreProfileRead = () => { vault.read = read; window.releaseProfileRead(); };
      vault.read = async function (file) {
        const text = await read.call(this, file);
        if (pending && file.path === lastPath) { pending = false; window.profileReadHeld = true; await held; }
        return text;
      };
    });
    await ui.locator('.zaf-settings-note-links:visible').getByLabel('Edit binding', { exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.profileReadHeld)).toBe(true);
    await selectFile('Templates/Zotero/Link profiles/Classifier copy.md');
    await expect(binding().getByLabel('Link binding example', { exact: true })).toContainText('Classifier copy.md');
    await page.evaluate(async () => {
      window.restoreProfileRead();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expect(binding().getByLabel('Link binding example', { exact: true })).toContainText('Classifier copy.md');
    await binding().getByRole('button', { name: 'Cancel', exact: true }).click();
    checks.push('A delayed initial vault scan cannot replace a newer shared-profile selection in an existing binding.');
    await shared();

    await page.evaluate(async () => {
      await window.app.vault.createFolder('Classifiers/Concept');
      await window.app.vault.create('Classifiers/Concept/foo bar.md', '---\ntitle: Existing title\naliases:\n  - manual alias\nmanual: retained\n---\nExisting body stays.\n');
    });
    await row('Classifier').getByRole('button', { name: 'Edit', exact: true }).click();
    await configureClassifierExample();
    await expectPreview('manual alias');
    const originalTarget = await readFile(join(vault, 'Classifiers/Concept/foo bar.md'), 'utf8');
    await editor().getByText('Existing target property changes', { exact: true }).click();
    await editor().getByText('New target preview', { exact: true }).click();
    await expectPreview('Existing title');
    await editor().getByLabel('Link text back to the originating note', { exact: true }).fill('Edited preview backlink');
    const propertyChanges = editor().locator('details').filter({ has: ui.locator('summary').getByText('Existing target property changes', { exact: true }) });
    await expect(propertyChanges).toHaveJSProperty('open', true);
    await expect(editor().locator('details').filter({ has: ui.locator('summary').getByText('New target preview', { exact: true }) })).toHaveJSProperty('open', false);
    await expect(propertyChanges).toContainText('Edited preview backlink');
    await templateOptions().locator('summary').click();
    await editor().getByLabel('Body template source', { exact: true }).selectOption('inline');
    await expectPreview('Edited preview backlink');
    await expect(propertyChanges).toHaveJSProperty('open', true);
    await expect(editor().locator('details').filter({ has: ui.locator('summary').getByText('New target preview', { exact: true }) })).toHaveJSProperty('open', false);
    await expect(editor().getByLabel('Example input', { exact: true })).toHaveValue('~Concept > foo bar : predicate');
    await editor().getByLabel('Profile preview', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-existing-target-preview.png') });
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await readFile(join(vault, 'Classifiers/Concept/foo bar.md'), 'utf8')).toBe(originalTarget);
    checks.push('Existing-target details stay expanded while edited fields refresh their property changes; the target body and file remain unchanged.');

    const retiredFixture = await page.evaluate(async id => {
      const app = window.app, binding = app.plugins.plugins[id].settings.annotationNoteLinks[0];
      const origin = { id: 'annotation:zotero-user-12345-ANNOT001', recordID: 'zotero-user-12345-ANNOT001', kind: 'annotation',
        vaultNotePath: 'Profile preview origin.md', title: 'Profile preview origin', backlinkProperty: 'reference-annotations' };
      const edge = { path: 'Classifiers/Retired.md', property: 'reference-annotations', link: '[[Profile preview origin|old generated label]]' };
      const claim = JSON.stringify([edge.path, edge.property, edge.link]);
      const text = '---\nreference-annotations:\n  - "[[Profile preview origin|old generated label]]"\n  - "[[Manual backlink]]"\n---\nRetired target body stays.\n';
      await app.vault.create(edge.path, text);
      const statePath = `${app.vault.configDir}/plugins/${id}/link-relationships.json`;
      const state = JSON.stringify({ version: 1, origins: { [origin.id]: { origin, outgoing: {} } },
        groups: { [JSON.stringify(['profiles', origin.id, binding.id])]: { originID: origin.id, bindingID: binding.id, purpose: 'profiles', links: [claim] } },
        claims: { [claim]: { ...edge, inserted: true } } });
      await app.vault.adapter.write(statePath, state);
      return { path: edge.path, text, statePath, state };
    }, pluginID);
    await row('Classifier').getByRole('button', { name: 'Edit', exact: true }).click();
    await editor().getByLabel('Example input', { exact: true }).fill('does not match the classifier');
    await expectPreview('Previous target relationship changes: Classifiers/Retired.md');
    await expectPreview('old generated label');
    await expectPreview('+ - "[[Manual backlink]]"');
    await editor().getByLabel('Profile preview', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-retired-target-preview.png') });
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await readFile(join(vault, retiredFixture.path), 'utf8')).toBe(retiredFixture.text);
    expect(await readFile(join(vault, retiredFixture.statePath), 'utf8')).toBe(retiredFixture.state);
    await page.evaluate(async path => { await window.app.vault.adapter.remove(path); }, retiredFixture.statePath);
    checks.push('A no-match draft previews retirement of the saved binding\'s generated backlink, retains the manual backlink, and leaves the target and relationship records unchanged.');

    await row('Classifier').getByRole('button', { name: 'Edit', exact: true }).click();
    await configureClassifierExample();
    await editor().getByRole('tab', { name: 'Typed note', exact: true }).click();
    await editor().getByLabel('Note type', { exact: true }).selectOption('Concept');
    await expectPreview('Typed/Concept/foo bar.md');
    await equalField('path', 'Destination path');
    await expect(editor().getByLabel('Link text back to the originating note', { exact: true })).toBeVisible();
    await editor().getByLabel('Link text back to the originating note', { exact: true }).fill('Typed label');
    await expectPreview('Typed label');
    await expect(fieldValue('backlinkDisplay')).toHaveText('Typed label');
    await editor().getByRole('tab', { name: 'Template', exact: true }).click();
    await expectPreview('Classifiers/Concept/foo bar.md');
    await expect(fieldValue('backlinkDisplay')).toHaveText('Typed label');
    await editor().getByRole('tab', { name: 'Typed note', exact: true }).click();
    await expectPreview('Typed/Concept/foo bar.md');
    await expect(editor().getByLabel('Note type', { exact: true })).toHaveValue('Concept');
    await equalField('path', 'Destination path');
    await page.evaluate(() => { window.profilePreviewHold = new Promise(resolve => { window.releaseProfilePreview = resolve; }); });
    await editor().getByLabel('Example input', { exact: true }).fill('~Concept > pending example : predicate');
    await expect(fieldValue('path')).toHaveText('Updating example…');
    await expect(field('forward')).not.toContainText('Typed/Concept/foo bar');
    await page.evaluate(() => { window.releaseProfilePreview(); window.profilePreviewHold = undefined; });
    await expectPreview('Typed/Concept/pending example.md');
    await equalField('path', 'Destination path');
    await editor().getByLabel('Example input', { exact: true }).fill('~Concept > foo bar : predicate');
    await expectPreview('Typed/Concept/foo bar.md');
    await editor().getByLabel('Profile preview', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-typed-preview.png') });
    expect(await page.evaluate(() => window.profilePreviewCreates)).toBe(0);
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    checks.push('Template and Typed Note switches preserve draft values, local fields follow the native prepared destination, pending work clears old outputs, and preview never invokes native creation.');

    await ui.getByRole('button', { name: 'New profile', exact: true }).click();
    await editor().getByLabel('Profile name', { exact: true }).fill('Regex example');
    await editor().getByLabel('Profile Markdown file', { exact: true }).fill('Templates/Zotero/Link profiles/Regex example.md');
    await openMatching();
    await editor().getByLabel('Matching mode', { exact: true }).selectOption('regex');
    await expect(matching()).toHaveJSProperty('open', true);
    await editor().getByLabel('Matching expression', { exact: true }).fill('^(?<topic>.+)$');
    await editor().getByRole('button', { name: 'Add replacement', exact: true }).click();
    await editor().getByLabel('Replacement 1 name', { exact: true }).fill('title');
    await editor().getByLabel('Replacement 1 value', { exact: true }).fill('$<topic>');
    await editor().getByLabel('Linked note path', { exact: true }).fill('Regex/{{ match.values.title }}');
    await editor().getByLabel('Example input', { exact: true }).fill('literal {{ untouched }}');
    await expectPreview('Regex/literal {{ untouched }}.md');
    await editor().getByText('Browse template variables', { exact: true }).click();
    await editor().getByLabel('Filter profile variables', { exact: true }).fill('match.values.title');
    await expect(editor().locator('.zaf-field-browser')).toContainText('match.values.title');
    await editor().getByRole('button', { name: 'Save profile', exact: true }).click();
    await row('Regex example').getByRole('button', { name: 'Edit', exact: true }).click();
    await openMatching();
    await expect(editor().getByLabel('Replacement 1 value', { exact: true })).toHaveValue('$<topic>');
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    checks.push('Regex authoring persists named replacements, exposes them in the variable browser, and keeps Liquid-looking input literal.');

    await page.evaluate(async () => { await window.app.vault.create('Plain body.md', '# Existing body template\n{{ targetTitle }}\n'); });
    await navigateLinks('Comment');
    await ui.locator('.zaf-settings-note-links:visible').getByLabel('Add binding', { exact: true }).click();
    await binding().getByLabel('Outgoing link property', { exact: true }).fill('topics');
    await selectFile('Plain body.md');
    await expect(editor().getByLabel('Body template source', { exact: true })).toHaveValue('file');
    await expect(editor().getByLabel('Body template path', { exact: true })).toHaveValue('Plain body.md');
    await editor().getByLabel('Example input', { exact: true }).fill('islands');
    await expectPreview('# Existing body template');
    await editor().getByRole('button', { name: 'Save and use', exact: true }).click();
    await binding().getByRole('button', { name: 'Save binding', exact: true }).click();
    expect(await readFile(join(vault, 'Plain body.md'), 'utf8')).toBe('# Existing body template\n{{ targetTitle }}\n');
    checks.push('Selecting an ordinary Markdown body opens a new Liquid profile that references the original file and preserves its contents.');
  } finally {
    await page.evaluate(() => { window.restoreProfileRead?.(); window.releaseProfilePreview?.(); delete window.app.plugins.plugins['typed-note-workflows']; });
  }
}
