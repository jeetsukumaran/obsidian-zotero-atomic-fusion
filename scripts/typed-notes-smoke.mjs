import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Run both built plugins in an isolated Obsidian vault. */
export async function verifyTypedNotes({ page, context, pluginID, vault, artifacts, checks }) {
  await page.evaluate(async id => {
    const app = window.app;
    await app.vault.createFolder('Types');
    for (const type of ['topic', 'concept']) await app.vault.create(`Types/${type}.md`, '---\nfields:\n  - name: ready\n    type: Boolean\n---\n');
    const plugin = app.plugins.plugins[id];
    Object.assign(plugin.settings, { annotationsBase: 'Annotations', filenameTemplate: '{{ annotation.key }}', importImages: false });
    plugin.settings.noteRelationships = plugin.settings.noteRelationships.map(row => ({ ...row,
      forwardLink: row.origin === 'annotation' && row.destination === 'tag',
      createDestination: row.origin === 'annotation' && row.destination === 'tag',
      backlink: row.origin === 'annotation' && row.destination === 'tag' }));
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
  let ui;
  await expect.poll(async () => {
    ui = (await Promise.all(context.pages().map(async candidate => await candidate.locator('.zaf-settings').isVisible() ? candidate : undefined))).find(Boolean);
    return !!ui;
  }).toBe(true);
  ui.setDefaultTimeout(15000);
  await ui.setViewportSize({ width: 1300, height: 1000 });
  const row = name => ui.locator('.setting-item:visible').filter({ has: ui.locator('.setting-item-name').getByText(name, { exact: true }) }).last();
  const editor = () => ui.locator('.zaf-settings-editor:visible').last();
  const templateTab = ui.getByRole('tab', { name: 'Template', exact: true });
  const typedTab = ui.getByRole('tab', { name: 'Typed note', exact: true });
  await row('Tag notes').click();
  await expect(templateTab).toHaveAttribute('aria-selected', 'true');
  await expect(row('Typed note settings')).toHaveCount(0);
  await expect(row('Assign note type').getByRole('combobox')).toHaveValue('');
  await typedTab.click();
  await expect(typedTab).toHaveAttribute('aria-selected', 'true');
  for (const name of ['Base directory', 'Filename template', 'Body template', 'Assign note type']) await expect(row(name)).toHaveCount(0);
  await row('Typed note settings').getByRole('button', { name: 'Edit', exact: true }).click();
  await editor().getByLabel('Note type', { exact: true }).selectOption('topic');
  await editor().getByRole('button', { name: 'Save', exact: true }).click();
  await templateTab.click();
  await expect(templateTab).toHaveAttribute('aria-selected', 'true');
  await expect(row('Assign note type').getByRole('combobox')).toHaveValue('topic');
  for (const name of ['Base directory', 'Filename template', 'Body template']) await expect(row(name)).toBeVisible();
  await typedTab.click();
  await row('Typed note settings').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Note type', { exact: true })).toHaveValue('topic');
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await row('Title template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('Typed/island biogeography.md');
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(0);
  await ui.screenshot({ path: join(artifacts, 'typed-tag-note-preview.png') });
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  if (ui === page) await page.evaluate(() => window.app.setting.close()); else await ui.close();
  checks.push('With real Typed Note Workflows installed, Tag notes default to Template, retain type selection across mutually exclusive creation tabs, expose optional type assignment in Template, and preview native destinations without creating notes.');

  const generate = async () => {
    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      plugin.annotationAction('annotation-notes', [snapshot.catalog.annotations.find(item => item.zt.itemKey === 'ANNOT001')], snapshot,
        { targetLabel: 'Selected', table: { availableFields: [], displayedFields: [], rows: [{}] } });
    }, pluginID);
    const modal = page.locator('.zaf-modal:visible').last();
    await modal.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(modal).toHaveCount(0);
    await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  };
  const text = path => readFile(join(vault, path), 'utf8');
  const fm = async path => parse((await text(path)).split('---\n')[1]);
  await page.evaluate(id => {
    window.app.plugins.plugins[id].settings.tagNotes.filters.exclusions.rules = [{ field: 'tag', predicate: 'equals', value: 'theory' }];
  }, pluginID);
  await generate();
  expect(await page.evaluate(() => !!window.app.vault.getAbstractFileByPath('Typed/theory.md'))).toBe(false);
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(0);
  expect((await fm('Annotations/ANNOT001.md'))['reference-tag-notes'] ?? []).toEqual([]);
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.tagNotes.filters.exclusions.enabled = false; }, pluginID);
  checks.push('Mapping exclusions apply before native Tag creation and links; disabling that set allows the same input.');
  await generate();
  expect(await fm('Typed/theory.md')).toMatchObject({ title: 'theory', ready: false, 'content-type': 'topic', 'reference-annotations': ['[[Annotations/ANNOT001]]'] });
  expect((await fm('Annotations/ANNOT001.md'))['reference-tag-notes']).toEqual(['[[Typed/theory]]']);
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(1);
  checks.push('Native Tag note creation uses Typed Note Workflows destination, content and type, then writes configured forward links and backlinks.');

  await page.evaluate(async id => {
    await window.app.vault.process(window.app.vault.getAbstractFileByPath('Typed/theory.md'), text => text + '\nHandwritten body\n');
    const plugin = window.app.plugins.plugins[id];
    plugin.settings.tagNotes.properties.push({ name: 'reviewed', type: 'checkbox', template: 'true', ifExists: 'overwrite' });
    plugin.settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'tag').createDestination = false;
  }, pluginID);
  await generate();
  expect(await text('Typed/theory.md')).toContain('Handwritten body');
  expect((await fm('Typed/theory.md')).reviewed).toBe(true);
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(1);
  checks.push('Creation-disabled existing native notes receive properties and links while preserving handwritten content and avoiding repeated native creation.');

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    Object.assign(plugin.settings.tagNotes, { creationMode: 'template', baseDirectory: 'Template topics', bodyTemplate: '# {{ tagNote.title }}', noteType: 'topic' });
    plugin.settings.noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'tag').createDestination = true;
  }, pluginID);
  await generate();
  expect(await fm('Template topics/theory.md')).toMatchObject({ 'content-type': 'topic' });
  expect(await text('Template topics/theory.md')).toContain('# theory');
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(1);
  checks.push('Template creation can assign a Typed Note Workflows type while keeping its configured path and body.');
}
