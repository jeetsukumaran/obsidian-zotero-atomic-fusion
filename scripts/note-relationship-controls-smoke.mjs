import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { revealWorkbenchAction } from './workbench-menu-helper.mjs';

/** Check persisted defaults and temporary operation choices through the actual Obsidian UI. */
export async function verifyNoteRelationshipControls({ page, context, pluginID, vault, artifacts, checks }) {
  const labels = { citation: 'Citation notes', annotation: 'Annotation notes', comment: 'Comment notes', descriptor: 'Descriptor notes', collection: 'Collection notes' };
  const choices = { forwardLink: 'Create/update forward link', createDestination: 'Generate', backlink: 'Create/update backlink' };
  const label = (relation, key) => `${labels[relation.origin]} → ${labels[relation.destination]}: ${choices[key]}`;
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    plugin.settings.importImages = false;
    await plugin.saveSettings();
    plugin.settingsTab.update(); window.app.setting.open(); window.app.setting.openTabById(id);
  }, pluginID);
  const initial = (await saved()).noteRelationships;
  expect(initial.every(relation => relation.forwardLink === (relation.destination !== 'collection') && !relation.createDestination && relation.backlink === (relation.destination !== 'collection'))).toBe(true);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let ui = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) ui = candidate;
  ui.setDefaultTimeout(10000);
  await ui.setViewportSize({ width: 1300, height: 1000 });
  const row = name => ui.locator('.setting-item:visible').filter({ has: ui.locator('.setting-item-name').getByText(name, { exact: true }) });
  const navigate = async name => {
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
    await row(name).click();
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const matrix = ui.locator('.zaf-note-relationship-matrix:visible');
  for (const [kind, name] of Object.entries(labels)) {
    await navigate(kind === 'descriptor' ? 'Descriptor notes' : name);
    const defaults = initial.filter(relation => relation.origin === kind);
    await expect(matrix.locator('tbody tr')).toHaveCount(defaults.length);
    await expect(matrix.locator('thead th')).toHaveText(['Related note', 'Generate', 'Forward link', 'Backlink']);
    await expect(matrix.locator('tbody tr').first().locator('td').first().getByRole('checkbox')).toHaveAttribute('aria-label', label(defaults[0], 'createDestination'));
    await expect(matrix.getByRole('checkbox')).toHaveCount(defaults.length * 3);
    await matrix.scrollIntoViewIfNeeded();
    expect((await matrix.boundingBox()).height).toBeLessThan(300);
    for (const relation of defaults) for (const key of Object.keys(choices)) await expect(matrix.getByLabel(label(relation, key), { exact: true })).toBeChecked({ checked: relation[key] });
    const section = ui.locator('.zaf-note-relationship-setting:visible');
    await section.getByRole('button', { name: 'Clear', exact: true }).click();
    await section.getByRole('button', { name: 'Link all', exact: true }).click();
    await expect(matrix.locator('input:checked')).toHaveCount(defaults.length * 2);
    await expect.poll(async () => (await saved()).noteRelationships.filter(relation => relation.origin === kind).every(relation => relation.forwardLink && !relation.createDestination && relation.backlink)).toBe(true);
    await section.getByRole('button', { name: 'Generate all', exact: true }).click();
    await expect(matrix.locator('input:checked')).toHaveCount(defaults.length * 3);
    await expect.poll(async () => (await saved()).noteRelationships.filter(relation => relation.origin === kind).every(relation => relation.forwardLink && relation.createDestination && relation.backlink)).toBe(true);
    expect((await saved()).noteRelationships.filter(relation => relation.origin !== kind)).toEqual(initial.filter(relation => relation.origin !== kind));
    await section.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(matrix.locator('input:checked')).toHaveCount(0);
    await expect.poll(async () => (await saved()).noteRelationships.filter(relation => relation.origin === kind).every(relation => !relation.forwardLink && !relation.createDestination && !relation.backlink)).toBe(true);
    const first = defaults[0];
    await matrix.getByLabel(label(first, 'forwardLink'), { exact: true }).check();
    await expect.poll(async () => (await saved()).noteRelationships.find(relation => relation.origin === kind && relation.destination === first.destination).forwardLink).toBe(true);
    expect((await saved()).noteRelationships.filter(relation => relation.origin === kind)).toEqual(defaults.map((relation, index) => ({ ...relation, forwardLink: index === 0, createDestination: false, backlink: false })));
    for (const relation of defaults) for (const key of Object.keys(choices)) await matrix.getByLabel(label(relation, key), { exact: true }).setChecked(relation[key]);
    await expect.poll(async () => (await saved()).noteRelationships.filter(relation => relation.origin === kind)).toEqual(defaults);
  }
  checks.push('All five note-creation settings use the expected link defaults; Generate all, Link all, and Clear save independent choices while preserving other rows and property names.');

  await navigate('Citation notes');
  const citationAnnotation = initial.find(relation => relation.origin === 'citation' && relation.destination === 'annotation');
  const backlink = matrix.getByLabel(label(citationAnnotation, 'backlink'), { exact: true });
  await backlink.focus(); await backlink.press('Space');
  await expect(backlink).not.toBeChecked();
  await expect(backlink).toBeFocused();
  await expect.poll(async () => (await saved()).noteRelationships.find(relation => relation.origin === 'citation' && relation.destination === 'annotation').backlink).toBe(false);
  await backlink.press('Space');
  await expect.poll(async () => (await saved()).noteRelationships.find(relation => relation.origin === 'citation' && relation.destination === 'annotation').backlink).toBe(true);
  await ui.screenshot({ path: join(artifacts, 'relationship-defaults-wide.png') });
  await ui.setViewportSize({ width: 780, height: 720 });
  await matrix.scrollIntoViewIfNeeded();
  expect(await matrix.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await ui.screenshot({ path: join(artifacts, 'relationship-defaults-narrow.png') });
  await ui.setViewportSize({ width: 1300, height: 1000 });

  const defaultsBeforeEditor = (await saved()).noteRelationships;
  await navigate('Relationship link property names');
  const editor = ui.locator('.zaf-settings-editor:visible');
  const edit = () => row('Citation notes → Annotation notes').getByRole('button', { name: 'Edit', exact: true }).click();
  await edit();
  await expect(editor.getByLabel('Create/update forward link', { exact: true })).toHaveCount(0);
  await expect(editor.getByLabel('Forward link preview', { exact: true })).toContainText('reference-annotations');
  await editor.getByLabel('Forward link property', { exact: true }).fill('related-highlights');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect((await saved()).noteRelationships).toEqual(defaultsBeforeEditor.map(relation => relation.origin === 'citation' && relation.destination === 'annotation' ? { ...relation, forwardProperty: 'related-highlights' } : relation));
  await edit();
  await editor.getByRole('button', { name: 'Restore defaults', exact: true }).click();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect((await saved()).noteRelationships).toEqual(defaultsBeforeEditor);
  await edit();
  await editor.getByLabel('Forward link property', { exact: true }).fill('custom-annotation-link');
  await editor.getByLabel('Backlink display text', { exact: true }).fill('Custom label');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await row('Comment notes → Citation notes').getByRole('button', { name: 'Edit', exact: true }).click();
  await editor.getByLabel('Backlink property', { exact: true }).fill('custom-comment-backlink');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await saved()).noteRelationships.find(relation => relation.origin === 'comment' && relation.destination === 'citation').backlinkProperty).toBe('custom-comment-backlink');
  await row('Restore defaults').getByRole('button', { name: 'Restore defaults', exact: true }).click();
  await expect.poll(async () => (await saved()).noteRelationships).toEqual(defaultsBeforeEditor);
  await expect(row('Citation notes → Annotation notes')).toContainText('Forward: reference-annotations');
  await ui.screenshot({ path: join(artifacts, 'relationship-property-defaults-restored.png') });
  checks.push('Keyboard changes persist without losing focus; individual and page-wide Restore defaults reset property names and display text while preserving independent creation choices.');
  if (ui === page) await page.evaluate(() => window.app.setting.close()); else await ui.close();

  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-references-workbench`), pluginID);
  const workbench = page.locator('.zaf-workbench:visible').last();
  await expect(workbench.locator('.zaf-workbench-status')).toContainText('filtered');
  const openDialog = async () => {
    await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
    await revealWorkbenchAction(page, 'Generate citation notes');
    await page.locator('.menu-item').filter({ has: page.getByText('Generate citation notes', { exact: true }) }).click();
  };
  await openDialog();
  const modal = page.locator('.modal:visible').last();
  const operationMatrix = modal.locator('.zaf-note-relationship-matrix');
  await expect(operationMatrix.locator('tbody tr')).toHaveCount(4);
  await expect(operationMatrix.locator('thead th')).toHaveText(['Related note', 'Generate', 'Forward link', 'Backlink']);
  const summary = modal.locator('.zaf-note-generation-summary');
  await expect(operationMatrix.locator('tbody th').first()).toHaveText('Annotation notes (2)');
  await expect(summary).toContainText('2 citation notes');
  await expect(summary).toHaveText('2 notes to generate: 2 citation notes.');
  await expect(modal.locator('.zaf-note-relationship-controls details')).toHaveCount(0);
  for (const relation of defaultsBeforeEditor.filter(relation => relation.origin === 'citation')) for (const key of Object.keys(choices)) {
    await expect(operationMatrix.getByLabel(label(relation, key), { exact: true })).toBeChecked({ checked: relation[key] });
  }
  const generateAll = modal.getByRole('button', { name: 'Generate all', exact: true });
  const linkAll = modal.getByRole('button', { name: 'Link all', exact: true });
  const clear = modal.getByRole('button', { name: 'Clear', exact: true });
  await clear.click();
  await generateAll.press('Enter');
  await expect(operationMatrix.locator('input:checked')).toHaveCount(4);
  await expect(summary).toContainText('2 annotation notes');
  await expect(operationMatrix.locator('tbody th').first()).toHaveText('Annotation notes (2)');
  await expect(generateAll).toBeFocused();
  await linkAll.click();
  await expect(operationMatrix.locator('input:checked')).toHaveCount(12);
  await clear.press('Space');
  await expect(operationMatrix.locator('input:checked')).toHaveCount(0);
  await expect(summary).toHaveText('2 notes to generate: 2 citation notes.');
  await expect(clear).toBeFocused();
  await generateAll.click();
  await linkAll.click();
  await operationMatrix.getByLabel(label(citationAnnotation, 'forwardLink'), { exact: true }).uncheck();
  await expect(operationMatrix.locator('input:checked')).toHaveCount(11);
  expect((await saved()).noteRelationships).toEqual(defaultsBeforeEditor);
  expect((await modal.boundingBox()).height).toBeLessThan(800);
  await page.screenshot({ path: join(artifacts, 'citation-relationships-wide.png') });
  await page.setViewportSize({ width: 520, height: 900 });
  expect(await operationMatrix.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const bounds = await operationMatrix.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(520);
  const header = await modal.locator('.zaf-note-relationship-header').boundingBox();
  const heading = await modal.getByRole('heading', { name: 'Links and related notes', exact: true }).boundingBox();
  const buttons = await modal.getByRole('group', { name: 'Select relationship choices', exact: true }).boundingBox();
  expect(header.height).toBeLessThanOrEqual(30);
  expect(heading.x + heading.width).toBeLessThan(buttons.x);
  expect(buttons.x + buttons.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  await page.screenshot({ path: join(artifacts, 'citation-relationships-narrow.png') });
  await operationMatrix.getByLabel(label(citationAnnotation, 'forwardLink'), { exact: true }).check();
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await saved()).noteRelationships).toEqual(defaultsBeforeEditor);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await openDialog();
  await expect(operationMatrix.getByLabel(label(citationAnnotation, 'forwardLink'), { exact: true })).toBeChecked();
  await clear.click();
  await operationMatrix.getByLabel(label(citationAnnotation, 'forwardLink'), { exact: true }).check();
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const paths = await page.evaluate(() => window.app.vault.getMarkdownFiles().map(file => file.path));
  const citationPath = paths.find(path => path.endsWith('/@lovelace2024.md'));
  expect(citationPath).toBeTruthy();
  const properties = parse((await readFile(join(vault, citationPath), 'utf8')).split('---')[1]);
  expect(properties['reference-annotations']).toHaveLength(2);
  expect(paths).toHaveLength(2);
  expect((await saved()).noteRelationships).toEqual(defaultsBeforeEditor);
  checks.push('Bulk controls work with mouse and keyboard, preserve individual choices and saved defaults, fit in wide/narrow windows, discard Cancel changes, and apply temporary link-only choices without creating related notes.');

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    plugin.metadataNoteActions.link('descriptor', [snapshot.catalog.references[0], snapshot.catalog.annotations[0]], snapshot);
  }, pluginID);
  await expect(operationMatrix.locator('thead th').first()).toHaveText('From → To');
  await expect(operationMatrix.locator('thead th')).toHaveText(['From → To', 'Generate', 'Forward link', 'Backlink']);
  await expect(operationMatrix.locator('tbody th')).toHaveText([/Annotation notes → Descriptor notes \(\d+\)/, /Citation notes → Descriptor notes \(\d+\)/]);
  await expect(operationMatrix.getByRole('checkbox')).toHaveCount(6);
  await clear.click();
  await expect(operationMatrix.locator('input:checked')).toHaveCount(0);
  await generateAll.click();
  await linkAll.click();
  await expect(operationMatrix.locator('input:checked')).toHaveCount(6);
  const annotationZoteroDescriptorTag = initial.find(relation => relation.origin === 'annotation' && relation.destination === 'descriptor');
  const citationZoteroDescriptorTag = initial.find(relation => relation.origin === 'citation' && relation.destination === 'descriptor');
  await operationMatrix.getByLabel(label(annotationZoteroDescriptorTag, 'forwardLink'), { exact: true }).uncheck();
  await expect(operationMatrix.getByLabel(label(citationZoteroDescriptorTag, 'forwardLink'), { exact: true })).toBeChecked();
  await page.screenshot({ path: join(artifacts, 'mixed-note-relationships.png') });
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await saved()).noteRelationships).toEqual(defaultsBeforeEditor);
  checks.push('Mixed-note operations label both origin and destination; similarly named controls affect only their own relationship.');

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    plugin.annotationAction('annotation-notes', [snapshot.catalog.annotations[0]], snapshot,
      { targetLabel: 'Selected annotation', table: { availableFields: [], displayedFields: [], rows: [] } });
  }, pluginID);
  await expect(operationMatrix.locator('tbody th').first()).toHaveText('Citation notes (1)');
  await expect(summary).toContainText('1 annotation note');
  await operationMatrix.getByLabel('Annotation notes → Citation notes: Generate').check();
  await expect(summary).toContainText('1 citation note');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    void plugin.openAnnotationNotes([snapshot.catalog.annotations[0]], snapshot);
  }, pluginID);
  await expect(modal.locator('.modal-title')).toContainText('Annotation note does not exist');
  await expect(operationMatrix.locator('tbody th').first()).toHaveText('Citation notes (1)');
  await expect(summary).toContainText('1 annotation note');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:create-comment-note`), pluginID);
  await page.locator('.prompt:visible .suggestion-item').first().click();
  await expect(operationMatrix.locator('tbody th').first()).toHaveText('Citation notes (1)');
  await expect(summary).toContainText('1 comment note');
  await modal.getByLabel('Update existing notes only').click();
  await expect(summary).toContainText('No notes to generate.');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();

  for (const [command, kind] of [['create-descriptor-note', 'descriptor'], ['create-collection-note', 'collection']]) {
    await page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
    await page.locator('.prompt:visible .suggestion-item').first().click();
    await expect(operationMatrix.locator('tbody tr')).toHaveCount(4);
    await expect(summary).toContainText(`1 ${kind} note`);
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    const reference = snapshot.catalog.references.find(item => item.zt.referenceKey === 'NOANNOT1');
    const file = window.app.vault.getMarkdownFiles().find(item => item.path.endsWith('/@NOANNOT1.md'));
    if (!file) throw new Error('Expected generated citation note for the fixture.');
    await window.app.vault.delete(file);
    void plugin.referenceOperations.openCitationNotes([reference]);
  }, pluginID);
  await expect(modal.locator('.modal-title')).toContainText('Citation notes do not exist');
  await expect(operationMatrix.locator('tbody th').first()).toHaveText('Annotation notes (0)');
  await expect(summary).toContainText('1 citation note');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  checks.push('Annotation creation, missing-note confirmation, Comment generation, Descriptor notes, and Collection notes show row totals and generation counts, including existing destinations and update-only mode.');
}
