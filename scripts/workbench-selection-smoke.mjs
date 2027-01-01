import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyWorkbenchSelection({ page, pluginID, artifacts, checks }) {
  const open = async kind => {
    await page.evaluate(({ id, kind }) => window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind), { id: pluginID, kind });
    await expect.poll(() => page.evaluate(() => {
      const view = window.app.workspace.getMostRecentLeaf().view;
      return !!view.valid && !!view.table && view.table.getRows('active').length >= 2;
    })).toBe(true);
  };
  for (const kind of ['references', 'comments', 'attachments', 'annotations', 'zoteroDescriptorTags']) {
    await open(kind);
    if (kind === 'references') expect(await page.evaluate(() => {
      const table = window.app.workspace.getMostRecentLeaf().view.table;
      return table.getRows('active').length > table.element.querySelectorAll('.tabulator-row').length;
    })).toBe(true);
    const row = page.locator('.zaf-workbench-grid:visible .tabulator-row:not(.tabulator-group)').first();
    await expect(async () => { await row.focus(); await expect(row).toBeFocused({ timeout: 1000 }); }).toPass();
    await page.keyboard.press('Control+a');
    await expect.poll(() => page.evaluate(() => {
      const table = window.app.workspace.getMostRecentLeaf().view.table;
      return [table.getSelectedRows().length, table.getRows('active').length];
    })).toEqual(await page.evaluate(() => {
      const length = window.app.workspace.getMostRecentLeaf().view.table.getRows('active').length;
      return [length, length];
    }));
    await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.deselectRow());
    await page.keyboard.press('Meta+a');
    await expect.poll(() => page.evaluate(() => {
      const table = window.app.workspace.getMostRecentLeaf().view.table;
      return table.getSelectedRows().length === table.getRows('active').length;
    })).toBe(true);
    checks.push(`${kind}: Ctrl+A and Cmd+A select all active rows.`);
  }
  await open('comments');
  const root = page.locator('.zaf-workbench:visible').last();
  const search = root.getByLabel('Search Zotero', { exact: true });
  await search.fill('First child note');
  await expect.poll(() => page.evaluate(() => {
    const view = window.app.workspace.getMostRecentLeaf().view;
    return view.valid && view.table.getRows('active').length === 1;
  })).toBe(true);
  await search.focus(); await page.keyboard.press('Control+a');
  expect(await search.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('First child note');
  await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.getRows('active')[0].getElement().focus());
  await page.keyboard.press('Control+a');
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.getSelectedRows().length)).toBe(1);
  checks.push('Search text retains normal selection and the shortcut selects only filtered rows.');

  await open('references');
  const reference = page.locator('.zaf-workbench:visible').last();
  await page.evaluate(() => {
    const table = window.app.workspace.getMostRecentLeaf().view.table;
    const parent = table.getRows('active').find(row => String(row.getIndex()).endsWith('PARENT01'));
    return table.scrollToRow(parent);
  });
  const parent = reference.locator('.tabulator-row[data-zotero-item$="PARENT01"]');
  await parent.locator('button[aria-label="Expand children"]').click();
  const embedded = parent.locator('.zaf-embedded-grid');
  await expect(embedded.locator('.tabulator-row')).toHaveCount(2);
  await embedded.locator('.tabulator-row').first().focus();
  await page.keyboard.press('Control+a');
  await expect(embedded.locator('.tabulator-row.tabulator-selected')).toHaveCount(2);
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.getSelectedRows().length)).toBe(0);
  await page.screenshot({ path: join(artifacts, 'workbench-select-all.png') });
  checks.push('An embedded table selects its own rows without selecting its parent Reference.');
}
