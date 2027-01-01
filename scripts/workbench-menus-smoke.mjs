import { expect } from '@playwright/test';
import { join } from 'node:path';

/** Real Obsidian menus and editors; all writes go to the isolated local API fixture. */
export async function verifyWorkbenchMenus({ page, pluginID, artifacts, checks, records, mutations, editorReads, holdZoteroDescriptorTags }) {
  const library = records[0].library;
  records.push({ key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Research question</p>', tags: [{ tag: 'shared' }] } });
  records.find(record => record.key === 'PARENT01').data.tags.push({ tag: 'shared' });
  records.find(record => record.key === 'ANNOT001').data.tags.push({ tag: 'shared' });
  await page.evaluate(async id => { await window.app.plugins.plugins[id].session.refresh(); }, pluginID);
  const menu = name => page.locator('.menu-item:visible').filter({ has: page.getByText(name, { exact: true }) });
  const modal = () => page.locator('.modal:visible').last();
  const open = async kind => {
    await page.evaluate(async ({ id, kind }) => {
      const plugin = window.app.plugins.plugins[id]; await plugin.openWorkbench({}, 'tab', kind);
      window.__menuLeaf = window.app.workspace.getMostRecentLeaf();
    }, { id: pluginID, kind });
    await page.waitForFunction(kind => kind === 'zoteroDescriptorTags' ? window.__menuLeaf.view.available() : window.__menuLeaf.view.rowActionsAvailable(), kind);
    return page.locator('.zaf-workbench:visible').last();
  };
  let workbench;
  const rowMenu = async key => {
    const index = await page.evaluate(key => window.__menuLeaf.view.table.getRows('active').findIndex(row => row.getData().id.endsWith(key)), key);
    await workbench.locator('.tabulator-row').nth(index).locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  };
  const rowAction = async (key, group, label) => { await rowMenu(key); await menu(group).hover(); await menu(label).click(); };
  const cases = [
    ['references', 'PARENT01', ['Citation notes', 'Associated comment notes', 'Associated annotation notes'], 'Title'],
    ['comments', 'COMMENT1', ['Comment notes', 'Associated citation notes', 'Associated annotation notes'], 'Note (HTML)'],
    ['attachments', 'ATTACH01', ['Associated citation notes', 'Associated annotation notes', 'Associated comment notes'], 'Title'],
    ['annotations', 'ANNOT001', ['Annotation notes', 'Associated citation notes'], 'Annotation text'],
  ];
  for (const [kind, key, groups, field] of cases) {
    workbench = await open(kind); await rowMenu(key);
    for (const group of groups) await expect(menu(group)).toBeVisible();
    await expect(menu('Open annotation notes')).toHaveCount(0);
    await expect(menu('Open citation notes')).toHaveCount(0);
    await expect(menu('Add tags in Zotero…')).toHaveCount(0);
    await expect(menu('Open workbench for')).toBeVisible();
    await expect(menu('Associated References')).toHaveCount(0);
    expect(await page.locator('.menu:visible').last().locator('.menu-item').count()).toBeLessThanOrEqual(13);
    if (kind === 'references') await expect(menu('Citations and bibliography')).toBeVisible();
    if (kind === 'attachments') await expect(menu('Files and links')).toBeVisible();
    await page.screenshot({ path: join(artifacts, `${kind}-action-menu.png`) });
    for (const group of groups) {
      await menu(group).hover();
      const expected = group.toLowerCase().includes('citation')
        ? ['Open citation notes', 'Generate citation notes', 'Copy reference citation keys to clipboard', 'Copy reference zotero keys to clipboard', 'Append reference citation keys to clipboard', 'Append reference zotero keys to clipboard']
        : group.toLowerCase().includes('annotation')
          ? ['Open annotation notes', 'Generate annotation notes', 'Copy annotations to clipboard', 'Copy annotation notes to clipboard', 'Copy annotation keys to clipboard', 'Append annotation keys to clipboard']
          : ['Open comment notes', 'Generate comment notes', 'Copy comments to clipboard', 'Copy comment notes to clipboard', 'Copy child keys to clipboard', 'Append child keys to clipboard'];
      await expect.poll(() => page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(expected);
      await page.screenshot({ path: join(artifacts, `${kind}-${group.toLowerCase().replaceAll(' ', '-')}.png`) });
    }
    await menu('Open workbench for').hover();
    await expect(menu(kind === 'references' ? 'Associated Annotations' : 'Associated References')).toBeVisible();
    await menu('Zotero').hover();
    await expect(menu('Edit fields…')).toBeVisible();
    expect((await page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).slice(0, 2)).toEqual(['Edit fields…', 'Edit descriptor tags…']);
    await menu('Edit fields…').click();
    await expect(modal()).toContainText('Edit Zotero fields');
    await expect(modal().getByLabel(field, { exact: true })).toBeVisible();
    await expect(modal().getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
    await modal().getByLabel(field, { exact: true }).fill(kind === 'comments' ? '<p>Revised question</p>' : 'Revised value');
    await expect(modal().getByRole('button', { name: 'Review changes', exact: true })).toBeEnabled();
    await page.screenshot({ path: join(artifacts, `${kind}-field-editor.png`) });
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(mutations).toHaveLength(0);
    const [keyGroup, noun, expectedKey] = kind === 'references' ? ['Citation notes', 'reference citation keys', 'lovelace2024']
      : kind === 'comments' ? ['Comment notes', 'child keys', 'COMMENT1']
        : kind === 'annotations' ? ['Annotation notes', 'annotation keys', 'ANNOT001'] : ['Files and links', 'attachment keys', 'ATTACH01'];
    await rowAction(key, keyGroup, `Copy ${noun} to clipboard`);
    await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe(expectedKey);
    await rowAction(key, keyGroup, `Append ${noun} to clipboard`);
    await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe(`${expectedKey}\n${expectedKey}`);
    if (kind === 'references') {
      await rowAction(key, keyGroup, 'Copy reference zotero keys to clipboard');
      await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('PARENT01');
      await rowAction(key, keyGroup, 'Append reference citation keys to clipboard');
      await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('PARENT01\nlovelace2024');
      await page.evaluate(() => require('@electron/remote').clipboard.writeText('existing\n'));
      await rowAction(key, keyGroup, 'Append reference zotero keys to clipboard');
      await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('existing\nPARENT01');
    }
    await rowAction(key, groups.find(group => group.toLowerCase().includes('annotation')) ?? 'Annotation notes', 'Generate annotation notes');
    await expect(modal()).toContainText(kind === 'annotations' ? '1 annotation' : '2 annotations');
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
    const citationNotes = groups.find(group => group.toLowerCase().includes('citation'));
    await rowAction(key, citationNotes, 'Generate citation notes');
    await expect(modal()).toContainText('1 reference');
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
    const beforeZoteroDescriptorTags = editorReads.length;
    await rowAction(key, 'Zotero', 'Edit descriptor tags…');
    await expect(modal().locator('.zaf-zotero-descriptor-tag-editor-columns')).toBeVisible();
    expect(editorReads.slice(beforeZoteroDescriptorTags).filter(value => { const url = new URL(value); return url.pathname.endsWith('/items') && !url.searchParams.has('itemKey'); })).toEqual([]);
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  checks.push('All four row menus group note operations and start Zotero with the same field/descriptor tag editors; associated note actions capture the expected records.');

  workbench = await open('references');
  await rowMenu('NOANNOT1'); await menu('Citation notes').hover();
  await expect(menu('Copy reference citation keys to clipboard')).toHaveClass(/is-disabled/);
  await expect(menu('Copy reference zotero keys to clipboard')).not.toHaveClass(/is-disabled/);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  const collectionSection = workbench.locator('.zaf-sidebar-section').filter({ has: page.locator(':scope > summary').getByText('Collections', { exact: true }) });
  if (await collectionSection.getAttribute('open') === null) await collectionSection.locator(':scope > summary').click();
  const collection = workbench.locator('.zaf-collection-option[data-key$=":COLLECT2"]');
  await collection.click({ button: 'right' });
  await menu('Copy collection keys to clipboard').click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('COLLECT2');
  await collection.click({ button: 'right' });
  await menu('Append collection keys to clipboard').click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('COLLECT2\nCOLLECT2');
  await collection.click({ button: 'right' });
  await menu('Collection notes').hover();
  await expect(menu('Create Collection note')).toBeVisible();
  await page.screenshot({ path: join(artifacts, 'collection-action-menu.png') });
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  checks.push('Key actions replace or append newline-separated clipboard values for each workbench and the collection sidebar; missing citation keys disable citation-key actions.');

  workbench = await open('zoteroDescriptorTags');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await expect(menu('Open workbench for')).toBeVisible();
  await page.screenshot({ path: join(artifacts, 'tags-action-menu.png') });
  for (const [group, expected] of [
    ['Associated citation notes', ['Open citation notes', 'Generate citation notes', 'Copy reference citation keys to clipboard', 'Copy reference zotero keys to clipboard', 'Append reference citation keys to clipboard', 'Append reference zotero keys to clipboard']],
    ['Associated comment notes', ['Open comment notes', 'Generate comment notes', 'Copy comments to clipboard', 'Copy comment notes to clipboard', 'Copy child keys to clipboard', 'Append child keys to clipboard']],
    ['Associated annotation notes', ['Open annotation notes', 'Generate annotation notes', 'Copy annotations to clipboard', 'Copy annotation notes to clipboard', 'Copy annotation keys to clipboard', 'Append annotation keys to clipboard']],
  ]) {
    await menu(group).hover();
    await expect.poll(() => page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(expected);
    await page.screenshot({ path: join(artifacts, `tags-${group.toLowerCase().replaceAll(' ', '-')}.png`) });
  }
  await menu('Descriptor notes').hover();
  await menu('Copy descriptor tag names to clipboard').click();
  const copiedNames = await page.evaluate(() => require('@electron/remote').clipboard.readText());
  expect(copiedNames.split('\n')).toContain('shared');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Descriptor notes').hover();
  await menu('Append descriptor tag names to clipboard').click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe(`${copiedNames}\n${copiedNames}`);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  checks.push('Descriptor tags exposes the same supported note actions for its assigned records and owning References.');
  workbench = await open('annotations');

  const releaseZoteroDescriptorTags = holdZoteroDescriptorTags();
  await rowAction('ANNOT001', 'Zotero', 'Edit descriptor tags…');
  await expect(modal()).toContainText('Loading descriptor tag names');
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable(), { timeout: 2000 });
  releaseZoteroDescriptorTags();
  await expect(page.locator('.zaf-zotero-descriptor-tag-editor-modal:visible')).toHaveCount(0);
  checks.push('Descriptor tag loading reads only selected items and descriptor tag names; cancellation releases the workbench before a delayed response returns.');

  await rowAction('ANNOT001', 'Zotero', 'Edit fields…');
  await modal().getByLabel('Annotation color', { exact: true }).fill('red');
  await expect(modal()).toContainText('six-digit hex color');
  await expect(modal().getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
  await modal().getByLabel('Change Annotation color', { exact: true }).uncheck();
  await modal().getByLabel('Annotation comment', { exact: true }).fill('Edited through shared fields');
  await modal().getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal()).toContainText('Edited through shared fields');
  expect(mutations).toHaveLength(0);
  await modal().getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal()).toContainText('1 changed');
  await modal().getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable());
  expect(records.find(record => record.key === 'ANNOT001').data.annotationComment).toBe('Edited through shared fields');
  checks.push('Field editing reviews and writes only the selected native annotation field, then refreshes the workbench.');

  await rowAction('ANNOT001', 'Zotero', 'Edit descriptor tags…');
  let editor = page.locator('.zaf-zotero-descriptor-tag-editor-modal:visible');
  const existing = () => editor.getByRole('list', { name: 'Existing descriptor tag list', exact: true });
  const assigned = () => editor.getByRole('list', { name: 'Assigned descriptor tag list', exact: true });
  await expect(existing().getByRole('button', { name: 'theory', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await existing().getByRole('button', { name: 'islands', exact: true }).dblclick();
  await expect(assigned().getByRole('button', { name: 'islands', exact: true })).toBeVisible();
  await assigned().getByRole('button', { name: 'theory', exact: true }).dblclick();
  await expect(existing().getByRole('button', { name: 'theory', exact: true })).toHaveAttribute('aria-disabled', 'false');
  await editor.getByLabel('New descriptor tag name', { exact: true }).fill('new-tag');
  await editor.getByRole('button', { name: 'Create and assign', exact: true }).click();
  await editor.getByLabel('Hide fully assigned descriptor tags', { exact: true }).check();
  await expect(existing().getByRole('button', { name: 'new-tag', exact: true })).toHaveCount(0);
  await editor.getByLabel('Filter assigned descriptor tags', { exact: true }).fill('shared');
  await assigned().getByRole('button', { name: 'shared', exact: true }).click({ button: 'right' });
  await menu('Rename descriptor tag…').click();
  await expect(modal().getByRole('button', { name: 'Apply across all (3)', exact: true })).toBeDisabled();
  await modal().getByLabel('Descriptor tag name', { exact: true }).fill('renamed-selection');
  await expect(modal().getByRole('button', { name: 'Apply across all (3)', exact: true })).toBeEnabled();
  await modal().getByRole('button', { name: 'Apply to 1 selected', exact: true }).click();
  await editor.getByLabel('Filter assigned descriptor tags', { exact: true }).fill('');
  await editor.getByLabel('Sort existing descriptor tags', { exact: true }).selectOption('match');
  await editor.getByLabel('Filter existing descriptor tags', { exact: true }).fill('sh');
  await expect(existing().getByRole('button', { name: 'shared', exact: true })).toBeVisible();
  await editor.getByLabel('Existing sort direction', { exact: true }).click();
  await editor.getByLabel('Filter existing descriptor tags', { exact: true }).fill('');
  await page.evaluate(() => { document.body.removeClass('theme-dark'); document.body.addClass('theme-light'); });
  await page.screenshot({ path: join(artifacts, 'tag-editor.png') });
  await page.evaluate(() => { document.body.removeClass('theme-light'); document.body.addClass('theme-dark'); });
  await page.screenshot({ path: join(artifacts, 'tag-editor-dark.png') });
  await page.evaluate(() => { document.body.removeClass('theme-dark'); document.body.addClass('theme-light'); });
  await page.setViewportSize({ width: 560, height: 900 });
  await expect(editor.getByRole('button', { name: 'Review changes', exact: true })).toBeVisible();
  expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: join(artifacts, 'tag-editor-narrow.png') });
  await page.setViewportSize({ width: 1400, height: 1000 });
  expect(mutations).toHaveLength(1);
  await editor.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal()).toContainText('renamed-selection');
  await modal().getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal()).toContainText('1 changed');
  await modal().getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable());
  expect(records.find(record => record.key === 'ANNOT001').data.tags.map(tag => tag.tag).sort()).toEqual(['islands', 'new-tag', 'renamed-selection']);
  expect(records.find(record => record.key === 'PARENT01').data.tags.some(tag => tag.tag === 'shared')).toBe(true);
  checks.push('The two-column descriptor tag editor supports assignment, unassignment, creation, fuzzy filtering, sorting, and counted selection-only rename in one reviewed operation.');

  await rowAction('ANNOT001', 'Zotero', 'Edit descriptor tags…');
  editor = page.locator('.zaf-zotero-descriptor-tag-editor-modal:visible');
  await expect(editor.getByLabel('Hide fully assigned descriptor tags', { exact: true })).toBeChecked();
  await existing().getByRole('button', { name: 'shared', exact: true }).click({ button: 'right' });
  await menu('Delete descriptor tag…').click();
  await expect(modal().getByRole('button', { name: 'Apply to 0 selected', exact: true })).toBeDisabled();
  await modal().getByRole('button', { name: 'Apply across all (2)', exact: true }).click();
  await editor.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal()).toContainText('2 items will change');
  await expect(modal()).toContainText('COMMENT1'); await expect(modal()).toContainText('PARENT01');
  await modal().getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal()).toContainText('2 changed');
  await modal().getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable());
  expect(records.some(record => record.data.tags?.some(tag => tag.tag === 'shared'))).toBe(false);
  checks.push('Delete offers both counted scopes, disables the empty selection scope, reviews all affected library items, and preserves the remembered hide-assigned preference.');

  workbench = await open('references');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Citation notes').hover(); await expect.poll(() => page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(['Open citation notes', 'Generate citation notes', 'Copy reference citation keys to clipboard', 'Copy reference zotero keys to clipboard', 'Append reference citation keys to clipboard', 'Append reference zotero keys to clipboard']);
  await menu('Copy reference zotero keys to clipboard').click();
  await expect.poll(async () => (await page.evaluate(() => require('@electron/remote').clipboard.readText())).split('\n').sort()).toEqual(['NOANNOT1', 'PARENT01']);
  await workbench.locator('.tabulator-row[data-zotero-item$="PARENT01"]').getByRole('button', { name: 'Expand children', exact: true }).click();
  const child = workbench.locator('.zaf-reference-comments .tabulator-row').first();
  await child.locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  await expect(menu('Comment notes')).toBeVisible(); await menu('Zotero').hover(); await expect(menu('Edit descriptor tags…')).toBeVisible();
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  checks.push('Toolbar actions and embedded child workbenches use the same grouped menus.');
}
