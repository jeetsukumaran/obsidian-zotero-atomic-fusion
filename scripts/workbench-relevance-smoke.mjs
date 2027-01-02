import { expect } from '@playwright/test';
import { join } from 'node:path';

/** Exercise real workers, headers, saved tabs, and grouping in the isolated fixture vault. */
export async function verifyWorkbenchRelevance({ page, context, pluginID, artifacts, checks, records }) {
  const library = records[0].library;
  for (const [suffix, title, date] of [['1', 'Ecology', '2024-01-01T00:00:00Z'], ['2', 'Topics in paleoecology', '2025-01-01T00:00:00Z']]) {
    const item = (key, data) => ({ key, library, version: 1, data: { tags: [], collections: [], dateAdded: date, dateModified: date, ...data } });
    records.push(
      item(`RANKREF${suffix}`, { itemType: 'book', title, tags: [{ tag: suffix === '1' ? 'ecology' : 'paleoecology' }] }),
      item(`RANKATT${suffix}`, { itemType: 'attachment', parentItem: `RANKREF${suffix}`, title, linkMode: 'linked_url', url: 'https://example.org' }),
      item(`RANKNOT${suffix}`, { itemType: 'note', parentItem: `RANKREF${suffix}`, note: `<p>${title}</p>` }),
      item(`RANKANN${suffix}`, { itemType: 'annotation', parentItem: `RANKATT${suffix}`, annotationType: 'highlight', annotationText: title, annotationComment: '', annotationColor: '#ffff00', annotationPageLabel: '1', annotationSortIndex: `0000${suffix}|000001|00000`, annotationPosition: JSON.stringify({ pageIndex: 0, rects: [[0, 0, 100, 20]] }) }),
    );
  }
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    for (const prefix of ['referenceWorkbench', 'commentWorkbench', 'attachmentWorkbench', 'annotationWorkbench', 'zoteroDescriptorTagWorkbench']) {
      plugin.settings[`${prefix}DefaultSortField`] = 'relevance';
      plugin.settings[`${prefix}DefaultSortDirection`] = 'desc';
    }
    await plugin.saveSettings();
  }, pluginID);
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage;
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) { settingsPage = candidate; return true; }
    return false;
  }).toBe(true);
  await settingsPage.setViewportSize({ width: 1700, height: 1000 });
  const setting = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  for (const name of ['References', 'Child notes', 'Attachments', 'Annotations', 'Descriptor tags']) {
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await setting(`${name} workbench`).click();
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    const field = setting('Default sort field').getByRole('combobox');
    await expect(field).toHaveValue('relevance');
    await field.selectOption(name === 'Descriptor tags' ? 'name' : 'dateAdded');
    await expect(setting('Default sort direction').getByRole('combobox').locator('option[value="desc"]')).toHaveText('Descending (newest first, Z–A)');
    await field.selectOption('relevance');
    await expect(setting('Default sort direction').getByRole('combobox')).toHaveValue('desc');
    await expect(setting('Default sort direction').getByRole('combobox').locator('option[value="desc"]')).toHaveText('Strongest first');
    if (name === 'Descriptor tags') await expect(field.locator('option[value="dateAdded"]')).toHaveCount(0);
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await expect(field).toBeInViewport({ ratio: 1 });
    await settingsPage.screenshot({ path: join(artifacts, `${name.toLowerCase().replaceAll(' ', '-')}-relevance-settings.png`) });
  }
  if (settingsPage === page) await page.evaluate(() => window.app.setting.close());
  else await settingsPage.close();
  checks.push('All five settings pages offer Relevance, update direction labels, and use strongest first; descriptor tags omit unsupported date sorts.');
  const current = () => page.locator('.zaf-workbench:visible').last();
  const order = () => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table?.getData('active').map(row => row.id));
  const ready = () => expect.poll(() => page.evaluate(() => {
    const view = window.app.workspace.getMostRecentLeaf().view;
    return view.valid && (view.ready ?? true) && typeof view.table?.getSorters === 'function' && view.table.getDataCount() > 0;
  })).toBe(true);
  const input = () => current().getByRole('textbox', { name: 'Search Zotero', exact: true });
  const search = async text => { await input().fill(text); await input().press('Enter'); await ready(); };
  const kinds = [
    ['references', 'references', 'RANKREF'], ['comments', 'items', 'RANKNOT'],
    ['attachments', 'items', 'RANKATT'], ['annotations', 'annotations', 'RANKANN'],
    ['zoteroDescriptorTags', 'items', ''],
  ];
  for (const [kind, target, prefix] of kinds) {
    await page.evaluate(async ({ id, kind, target }) => {
      await window.app.plugins.plugins[id].openWorkbench({ text: 'ecology', searchSyntax: 'text', searchTarget: target, group: false }, 'tab', kind);
    }, { id: pluginID, kind, target });
    await ready();
    const identity = kind === 'annotations' ? 'zotero-user-12345-' : 'user-12345:';
    const expected = prefix ? [`${identity}${prefix}1`, `${identity}${prefix}2`] : await page.evaluate(() => {
      const rows = window.app.workspace.getMostRecentLeaf().view.table.getData('active');
      return ['ecology', 'paleoecology'].map(name => rows.find(row => row.name === name).id);
    });
    for (const syntax of ['text', 'filters']) {
      await current().getByRole('combobox', { name: 'Search mode', exact: true }).selectOption(syntax);
      await search('ecology');
      await expect.poll(order).toEqual(expected);
      const header = current().locator('.tabulator-col[tabulator-field="relevance"]');
      await expect(header).toHaveAttribute('aria-sort', 'descending');
      await header.click();
      await expect.poll(order).toEqual([...expected].reverse());
      await expect(header).toHaveAttribute('aria-sort', 'ascending');
      await header.click();
      await expect.poll(order).toEqual(expected);
      await page.evaluate(async () => { await window.app.workspace.getMostRecentLeaf().view.table.getColumn('relevance').scrollTo('left', true); });
      await expect(header).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: join(artifacts, `${kind}-${syntax}-relevance.png`) });
      // Rebuild the tab from serialized workspace state, preserving its search and chosen sort.
      await page.evaluate(async () => {
        const leaf = window.app.workspace.getMostRecentLeaf(), state = JSON.parse(JSON.stringify(leaf.view.getState()));
        await leaf.setViewState({ type: leaf.view.getViewType(), state });
      });
      await ready(); await expect.poll(order).toEqual(expected);
      // Clearing hides Match and removes its active sorter, without losing the preference.
      await current().getByRole('button', { name: 'Clear search', exact: true }).click();
      await ready();
      await expect(current().locator('.tabulator-col[tabulator-field="relevance"]')).toBeHidden();
      await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.getSorters().some(sort => sort.field === 'relevance'))).toBe(false);
      await search('ecology'); await expect.poll(order).toEqual(expected);
      checks.push(`${kind}: ${syntax} ranks strongest first, reverses by header, survives tab restoration, and resumes after clearing.`);
    }
    await search(kind === 'zoteroDescriptorTags' ? 'references:>=1' : '-title:absent');
    await expect(current().locator('.zaf-workbench-status')).toContainText('Relevance unavailable');
    await search('ecology');
    await current().getByRole('button', { name: 'Refresh', exact: true }).click();
    await ready(); await expect.poll(order).toEqual(expected);
    if (kind === 'annotations') {
      await current().getByRole('combobox', { name: 'Group annotations', exact: true }).selectOption('reference');
      await expect(current().locator('.tabulator-group:visible')).toHaveCount(2);
      await page.screenshot({ path: join(artifacts, 'annotations-grouped-relevance.png') });
      await current().getByRole('combobox', { name: 'Group annotations', exact: true }).selectOption('none');
      await expect.poll(order).toEqual(expected);
      checks.push('Grouped annotations retain groups; Group: None restores one ranked list.');
    }
    await page.evaluate(() => window.app.workspace.getMostRecentLeaf().detach());
  }
}
