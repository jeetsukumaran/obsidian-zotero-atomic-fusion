import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Verify first-class note configuration and direct generation in an isolated vault. */
export async function verifyMetadataNotes({ page, context, pluginID, vault, artifacts, checks, records }) {
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let ui = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) ui = candidate;
  ui.setDefaultTimeout(15000);
  await ui.setViewportSize({ width: 1300, height: 1000 });
  const row = name => ui.locator('.setting-item:visible').filter({ has: ui.locator('.setting-item-name').getByText(name, { exact: true }) }).last();
  const editor = () => ui.locator('.zaf-settings-editor:visible').last();
  const home = async () => { await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID); await expect(row('Connection')).toBeVisible(); };
  const save = async () => { await editor().getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor()).toHaveCount(0); };
  const relation = (origin, destination) => row(`${origin} notes → ${destination} notes`);
  const frontmatter = async path => parse((await readFile(join(vault, path), 'utf8')).split('---\n')[1]);
  const exists = path => page.evaluate(path => !!window.app.vault.getAbstractFileByPath(path), path);

  await expect(row('Shared link profiles')).toHaveCount(0);
  const metadataPages = ['Tag notes', 'Collection notes', 'Relationship link property names'];
  for (const name of metadataPages) await expect(row(name)).toBeVisible();
  await expect(ui.locator('.zaf-settings').getByText('Metadata', { exact: true })).toBeVisible();
  await expect(row('Metadata property link names')).toHaveCount(0);
  const groups = await page.evaluate(id => window.app.plugins.plugins[id].settingsTab.getSettingDefinitions()
    .filter(item => item.type === 'group')
    .map(group => ({ heading: group.heading, items: (group.items ?? []).map(item => ({ type: item.type, name: item.name })) })), pluginID);
  expect(groups.find(group => group.heading === 'Metadata').items).toEqual(metadataPages.map(name => ({ type: 'page', name })));
  expect(groups.find(group => group.heading === 'Notes').items.map(item => item.name)).toEqual([
    'Citation notes', 'Comment notes', 'Annotation notes', 'Compilations', 'Images and attachments',
  ]);
  await row('Relationship link property names').scrollIntoViewIfNeeded();
  await ui.screenshot({ path: join(artifacts, 'settings-home-metadata.png') });
  await row('Tag notes').click();
  await expect(row('Creation method').getByRole('combobox')).toHaveValue('template');
  for (const name of ['Base directory', 'Filename template', 'Title template', 'Body template', 'Properties']) await expect(row(name)).toBeVisible();
  await ui.getByRole('button', { name: 'Use classifier preset', exact: true }).click();
  await expect.poll(async () => (await saved()).tagNotes.baseDirectory).toBe('Classifiers');
  await ui.screenshot({ path: join(artifacts, 'tag-note-settings.png') });
  await row('Properties').click();
  const alias = ui.locator('.zaf-settings-entry').filter({ has: ui.getByText('aliases', { exact: true }) });
  await expect(alias).toContainText('append');
  await alias.getByLabel('Edit property', { exact: true }).click();
  await expect(editor().getByLabel('Property type', { exact: true })).toHaveValue('list');
  await expect(editor().getByLabel('If property exists', { exact: true })).toHaveValue('append');
  await ui.screenshot({ path: join(artifacts, 'tag-property-append-policy.png') });
  await save();
  expect((await saved()).tagNotes.properties.find(property => property.name === 'aliases').ifExists).toBe('append');
  await ui.getByLabel('Add property', { exact: true }).click();
  await expect(editor().getByLabel('Property type', { exact: true })).toHaveValue('text');
  await expect(editor().getByLabel('If property exists', { exact: true })).toHaveValue('overwrite');
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await home(); await row('Tag notes').click();
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('Classifiers/Concept/islands.md');
  await editor().getByLabel('Example input').fill('~Method > natural experiment : compares island populations');
  await expect(editor().getByLabel('Predicted result')).toContainText('Classifiers/Method/natural experiment.md');
  await ui.setViewportSize({ width: 780, height: 720 });
  const button = await editor().getByRole('button', { name: 'Save', exact: true }).boundingBox();
  expect(button).not.toBeNull();
  expect(button.y + button.height).toBeLessThanOrEqual(720);
  expect(await editor().evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await ui.screenshot({ path: join(artifacts, 'tag-note-filename-narrow.png') });
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await ui.setViewportSize({ width: 1300, height: 1000 });
  checks.push('Tag and Collection notes replace shared profiles; Template is the default, classifier settings persist, and the real filename preview fits a narrow dialog.');

  await home(); await row('Collection notes').click();
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('Sources/Collections/Ecology/Island biogeography.md');
  await editor().getByLabel('Template text').fill('{{ collection.name }}');
  await save();
  expect((await saved()).collectionNotes.filenameTemplate).toBe('{{ collection.name }}');
  expect((await saved()).tagNotes.baseDirectory).toBe('Classifiers');
  checks.push('Collection note templates persist independently and preview full collection hierarchy.');

  await home(); await row('Relationship link property names').click();
  const rows = (await saved()).noteRelationships;
  expect(rows).toHaveLength(23);
  for (const entry of rows) expect([entry.forwardLink, entry.createDestination, entry.backlink]).toEqual([true, true, true]);
  await relation('Annotation', 'Tag').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Forward link property', { exact: true })).toHaveValue('reference-tag-notes');
  await editor().getByLabel('Backlink display text', { exact: true }).fill('{{ tag.name }}');
  await expect(editor().getByLabel('Forward link preview', { exact: true })).toContainText('[[Classifiers/Concept/islands]]');
  expect(parse(await editor().getByLabel('Forward link preview', { exact: true }).innerText())).toEqual({ 'reference-tag-notes': ['[[Classifiers/Concept/islands]]'] });
  await expect(editor().getByLabel('Backlink preview', { exact: true })).toContainText('|~Concept > islands : supports]]');
  await editor().getByLabel('Example tag name', { exact: true }).fill('~Method > natural experiment : compares populations');
  await expect(editor().getByLabel('Backlink preview', { exact: true })).toContainText('|~Method > natural experiment : compares populations]]');
  await ui.screenshot({ path: join(artifacts, 'raw-tag-link-label-preview.png') });
  await save();
  await row('Compilations → Collection notes').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Backlink property', { exact: true })).toHaveValue('reference-compilations');
  await expect(editor().getByLabel('Create/update backlink', { exact: true })).toHaveClass(/is-enabled/);
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await ui.screenshot({ path: join(artifacts, 'note-relationship-settings.png') });
  checks.push('All 23 relationships default to three enabled controls; renamed properties and compilation backlinks are editable centrally.');
  if (ui === page) await page.evaluate(() => window.app.setting.close()); else await ui.close();

  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    Object.assign(plugin.settings, { annotationsBase: 'Annotations', filenameTemplate: '{{ annotation.key }}', importImages: false });
    await plugin.saveSettings();
    await plugin.session.refresh();
    const snapshot = plugin.session.snapshot;
    plugin.annotationAction('annotation-notes', [snapshot.catalog.annotations.find(item => item.zt.itemKey === 'ANNOT001')], snapshot,
      { targetLabel: 'fixture selection', table: { availableFields: [], displayedFields: [], rows: [] } });
  }, pluginID);
  const modal = page.locator('.modal:visible').last();
  await modal.locator('summary').getByText('Links and related notes', { exact: true }).click();
  for (const destination of ['Citation', 'Tag', 'Collection']) {
    await modal.locator('summary').getByText(`Annotation notes → ${destination} notes`, { exact: true }).click();
    const control = modal.getByLabel(`${destination} notes: Create destination if missing`, { exact: true });
    await expect(control).toHaveClass(/is-enabled/);
    if (destination !== 'Tag') await control.click();
  }
  await page.screenshot({ path: join(artifacts, 'annotation-direct-relationships.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Annotations/ANNOT001.md')).toBe(true);
  await expect.poll(() => exists('Classifiers/Concept/islands.md')).toBe(true);
  expect(await exists('Sources/Notes/lovelace2024/@lovelace2024.md')).toBe(false);
  expect(await exists('Sources/Collections/Island biogeography.md')).toBe(false);
  expect((await frontmatter('Annotations/ANNOT001.md'))['reference-tag-notes']).toContain('[[Classifiers/Concept/islands]]');
  expect((await frontmatter('Classifiers/Concept/islands.md'))['reference-annotations']).toContain('[[Annotations/ANNOT001|~Concept > islands : supports]]');
  expect((await saved()).noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation').createDestination).toBe(true);
  checks.push('Per-operation overrides create Annotation and Tag notes without recursively creating Citation or Collection notes; tag.name labels backlinks and defaults remain unchanged.');

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    plugin.metadataNoteActions.tags([{ name: '~Concept > islands : supports', library: snapshot.catalog.annotations[0].raw.annotation.library }], snapshot);
  }, pluginID);
  const tagDialog = page.locator('.zaf-settings-editor:visible').last();
  await tagDialog.locator('summary').getByText('Links and related notes', { exact: true }).click();
  await tagDialog.locator('summary').getByText('Tag notes → Citation notes', { exact: true }).click();
  await expect(tagDialog.getByLabel('Citation notes: Create destination if missing', { exact: true })).toHaveClass(/is-enabled/);
  await tagDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(tagDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Sources/Notes/lovelace2024/@lovelace2024.md')).toBe(true);
  expect((await frontmatter('Classifiers/Concept/islands.md'))['reference-citations']).toContain('[[Sources/Notes/lovelace2024/@lovelace2024]]');
  checks.push('Starting from a Tag note creates and cross-links its Citation note when the direct Tag → Citation option is enabled.');

  const attachment = records.find(record => record.key === 'ATTACH01');
  attachment.data.tags = [{ tag: '~Method > attachment-only : documents' }];
  records.push({ key: 'OTHERATT', version: 1, library: attachment.library, data: { itemType: 'attachment', parentItem: 'PARENT01',
    title: 'Unselected attachment', contentType: 'application/pdf', tags: [{ tag: '~Method > unselected-attachment : excludes' }] } });
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    await plugin.session.refresh();
    await plugin.openWorkbench({}, 'tab', 'attachments');
    window.metadataAttachmentLeaf = window.app.workspace.getLeavesOfType(`${id}-attachment-workbench`).at(-1);
  }, pluginID);
  await page.waitForFunction(() => window.metadataAttachmentLeaf.view.rowActionsAvailable());
  const workbench = page.locator('.zaf-workbench:visible').last();
  const selectedAttachment = workbench.locator('.tabulator-row').filter({ hasText: 'Article PDF' });
  await selectedAttachment.locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  const attachmentAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Create notes for attachment tags', { exact: true }) });
  await expect(attachmentAction).toBeVisible();
  await expect(page.locator('.menu-item:visible').filter({ has: page.getByText('Create and link keyword tag notes', { exact: true }) })).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'attachment-tag-note-action.png') });
  await attachmentAction.click();
  const attachmentDialog = page.locator('.zaf-settings-editor:visible').last();
  await expect(attachmentDialog).toContainText('1 selected notes');
  await attachmentDialog.locator('summary').getByText('Links and related notes', { exact: true }).click();
  await expect(attachmentDialog.locator('summary').getByText('Tag notes → Citation notes', { exact: true })).toBeVisible();
  await attachmentDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(attachmentDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Classifiers/Method/attachment-only.md')).toBe(true);
  expect(await exists('Classifiers/Method/unselected-attachment.md')).toBe(false);
  expect((await frontmatter('Classifiers/Method/attachment-only.md'))['reference-citations']).toContain('[[Sources/Notes/lovelace2024/@lovelace2024]]');
  checks.push('The Attachment action creates only tags directly assigned to selected attachments, uses Tag relationship controls, and links their owning Citation notes without an Attachment note type.');

  const collectionButton = workbench.locator('.zaf-collection-option[data-key$=":COLLECT2"]');
  await collectionButton.click({ button: 'right' });
  const collectionAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Create Collection note', { exact: true }) });
  await expect(collectionAction).toBeVisible();
  await collectionAction.click();
  await expect(page.locator('.zaf-settings-editor:visible').last()).toContainText('Create Collection notes');
  await page.locator('.zaf-settings-editor:visible').last().getByRole('button', { name: 'Cancel', exact: true }).click();
  checks.push('Collection sidebar context menus open direct Collection note creation without adding a Collection workbench.');
}
