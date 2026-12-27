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
      prepareNote: async ({ noteType, title }) => ({ path: `Typed/${noteType}/${title}.md`, create: async () => {
        window.profilePreviewCreates++; throw new Error('A preview attempted native creation.');
      } }),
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
  try {
    await shared();
    await ui.getByRole('button', { name: 'New profile', exact: true }).click();
    await expect(editor().getByRole('tab', { name: 'Template', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(editor().getByLabel('Assign note type', { exact: true })).toHaveValue('');
    await expect(editor().getByLabel('Matching mode', { exact: true })).toHaveValue('template');
    await expect(editor().getByText('Update linked note properties below', { exact: true })).toHaveCount(0);
    await editor().getByLabel('Assign note type', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-template-default.png') });
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('Templates/')).length)).toBe(0);
    checks.push('A new shared profile selects Template and no note type even with the Typed Note Workflows API available; Cancel leaves no saved file.');

    await navigateLinks('Annotation');
    await ui.locator('.zaf-settings-note-links:visible').getByLabel('Add binding', { exact: true }).click();
    await binding().getByLabel('Outgoing link property', { exact: true }).fill('classifiers');
    await binding().getByRole('button', { name: 'New profile', exact: true }).click();
    await editor().getByLabel('Quick start', { exact: true }).selectOption('classifier');
    await editor().getByRole('button', { name: 'Apply preset', exact: true }).click();
    await expect(editor().getByLabel('Matching mode', { exact: true })).toHaveValue('regex');
    await expectPreview('Classifiers/Concept/foo bar.md');
    await expectPreview('predicate (author1821foobar)');
    await expectPreview('- foo bar');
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
    }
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
    await editor().getByLabel('Backlink display title', { exact: true }).fill('Discarded edit');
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
    await expectPreview('manual alias');
    await editor().getByText('Existing target property changes', { exact: true }).click();
    await expectPreview('Existing title');
    await editor().getByLabel('Profile preview', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-existing-target-preview.png') });
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await readFile(join(vault, 'Classifiers/Concept/foo bar.md'), 'utf8')).toContain('Existing body stays.');
    checks.push('Existing-target preview displays property changes and retained aliases while leaving the target body and file unchanged.');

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
    await editor().getByRole('tab', { name: 'Typed note', exact: true }).click();
    await editor().getByLabel('Note type', { exact: true }).selectOption('Concept');
    await expectPreview('Typed/Concept/foo bar.md');
    await expect(editor().getByLabel('Backlink display title', { exact: true })).toBeVisible();
    await editor().getByLabel('Backlink display title', { exact: true }).fill('Typed label');
    await expectPreview('Typed label');
    await editor().getByLabel('Profile preview', { exact: true }).scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, 'shared-profile-typed-preview.png') });
    expect(await page.evaluate(() => window.profilePreviewCreates)).toBe(0);
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    checks.push('Typed Note preview uses the native prepared destination, retains shared label controls, and never invokes native creation.');

    await ui.getByRole('button', { name: 'New profile', exact: true }).click();
    await editor().getByLabel('Profile name', { exact: true }).fill('Regex example');
    await editor().getByLabel('Profile Markdown file', { exact: true }).fill('Templates/Zotero/Link profiles/Regex example.md');
    await editor().getByLabel('Matching mode', { exact: true }).selectOption('regex');
    await editor().getByLabel('Matching expression', { exact: true }).fill('^(?<topic>.+)$');
    await editor().getByRole('button', { name: 'Add replacement', exact: true }).click();
    await editor().getByLabel('Replacement 1 name', { exact: true }).fill('title');
    await editor().getByLabel('Replacement 1 value', { exact: true }).fill('$<topic>');
    await editor().getByLabel('Path template', { exact: true }).fill('Regex/{{ match.values.title }}');
    await editor().getByLabel('Example input', { exact: true }).fill('literal {{ untouched }}');
    await expectPreview('Regex/literal {{ untouched }}.md');
    await editor().getByText('Browse template variables', { exact: true }).click();
    await editor().getByLabel('Filter profile variables', { exact: true }).fill('match.values.title');
    await expect(editor().locator('.zaf-field-browser')).toContainText('match.values.title');
    await editor().getByRole('button', { name: 'Save profile', exact: true }).click();
    await row('Regex example').getByRole('button', { name: 'Edit', exact: true }).click();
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
    await page.evaluate(() => { window.restoreProfileRead?.(); delete window.app.plugins.plugins['typed-note-workflows']; });
  }
}
