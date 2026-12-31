import { expect } from '@playwright/test';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

/** Exercise actual settings rendering and both adapters against isolated fixture data. */
export async function verifyConnections({ page, context, pluginID, data, artifacts, checks, offline, writeControls, mutations, holdCatalog, editorReads }) {
  await writeFile(join(data, 'prefs.js'), '');
  await page.evaluate(async ({ id, data }) => {
    const plugin = window.app.plugins.plugins[id];
    plugin.device.dataDirectory = data;
    plugin.device.profileDirectory = data;
    await plugin.saveDevice();
    await plugin.settingsTab.setControlValue('connectionMethod', 'auto');
    window.app.setting.open(); window.app.setting.openTabById(id);
  }, { id: pluginID, data });
  await expect.poll(async () => (await Promise.all(context.pages().map(candidate => candidate.locator('.zaf-settings').isVisible()))).some(Boolean)).toBe(true);
  let settingsPage;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) settingsPage = candidate;
  await settingsPage.setViewportSize({ width: 1300, height: 900 });
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  const status = name => row('Connection').locator(name === 'Read connection' ? '.zaf-connection-read' : '.zaf-connection-write');
  const screenshot = async name => {
    await expect(settingsPage.locator('.notice')).toHaveCount(0, { timeout: 10000 });
    await settingsPage.screenshot({ path: join(artifacts, name) });
  };
  const home = async () => {
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const finishConnection = async () => {
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].busy, pluginID)).toBe(false);
    for (const candidate of context.pages()) {
      const details = candidate.locator('.modal').filter({ has: candidate.locator('.modal-title').getByText('Connection details', { exact: true }) });
      await expect(details).not.toBeVisible();
    }
  };
  const connect = async () => {
    await row('Library snapshot').getByRole('button', { name: 'Connect / refresh' }).click();
    await finishConnection();
  };
  const method = async value => {
    await home(); await row('Connection').click();
    const select = row('Connection method').getByRole('combobox');
    await expect(select.locator('option')).toHaveText(['Auto', 'HTTP API']);
    await select.selectOption(value);
    await home();
  };
  const directory = value => page.evaluate(async ({ id, value }) => {
    const plugin = window.app.plugins.plugins[id]; plugin.device.dataDirectory = value; await plugin.saveDevice(); plugin.settingsTab.update();
  }, { id: pluginID, value });

  await expect(status('Read connection')).toContainText('Not checked');
  await expect(status('Write connection')).toContainText('Not checked');
  await expect(row('Read connection')).toHaveCount(0);
  await expect(row('Write connection')).toHaveCount(0);
  await expect(row('Connection')).toContainText('Setup: Auto · All libraries · Snapshot: Auto');
  await expect(row('Connection')).toContainText('HTTP fallback: Personal library (0)');
  await expect(row('Connection')).toContainText(await page.evaluate(id => window.app.plugins.plugins[id].settings.endpoint, pluginID));
  await screenshot('connection-unchecked.png');
  await connect();
  await expect(status('Read connection')).toContainText('Local database · Working');
  await expect(status('Write connection')).toContainText('Local HTTP API · Reachable');
  await expect(status('Write connection')).toContainText('permission is checked');
  expect(await page.evaluate(id => {
    const catalog = window.app.plugins.plugins[id].session.snapshot.catalog;
    return { annotations: catalog.annotations.length, warnings: catalog.warnings,
      includesTrashed: catalog.items.some(item => item.key.startsWith('TRASH')) };
  }, pluginID)).toEqual({ annotations: 3, warnings: [], includesTrashed: false });
  await screenshot('connection-auto-database.png');
  await row('Connection').click();
  await expect(row('Read mode')).toBeVisible();
  await expect(row('Library ID')).toBeVisible();
  await screenshot('connection-options-auto.png');

  await method('http');
  await expect(status('Read connection')).toContainText('Not checked');
  await expect(row('Connection')).toContainText('Setup: HTTP API · Personal library (0)');
  const release = holdCatalog();
  try {
    await row('Library snapshot').getByRole('button', { name: 'Connect / refresh' }).click();
    await expect(settingsPage.locator('.notice').filter({ hasText: 'Zotero library snapshot' })).toBeVisible();
    await expect(row('Library snapshot').getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
    await expect(status('Read connection')).toContainText('Loading item-type metadata');
    await expect(status('Write connection')).toContainText('Reachable');
    await settingsPage.screenshot({ path: join(artifacts, 'connection-http-loading.png') });
  } finally { release(); }
  await finishConnection();
  await expect(status('Read connection')).toHaveText('Read: Local HTTP API · Working');
  await expect(status('Write connection')).toContainText('Reachable');
  await screenshot('connection-http.png');

  const catalogReads = () => editorReads.filter(url => /\/(items|collections|schema)(?:\?|$)/.test(url)).length;
  const readsBeforePreviews = catalogReads();
  await row('Descriptor tag notes').click();
  await expect(row('Base directory').locator('.zaf-preview-result')).toHaveText('References/Descriptors');
  await expect(row('Title template').locator('.zaf-preview-result')).not.toBeEmpty();
  await expect(row('Body template').locator('.zaf-preview-result')).not.toBeEmpty();
  const input = row('Base directory').getByRole('textbox');
  await input.fill('Preview/Tags');
  await expect(row('Base directory').locator('.zaf-preview-result')).toHaveText('Preview/Tags');
  await expect(input).toBeFocused();
  // Background connection progress must preserve the visible preview DOM and editor focus.
  await input.evaluate(element => { element.dataset.connectionFocus = 'retained'; });
  await page.evaluate(async id => { await window.app.plugins.plugins[id].backend.checkWrites(); }, pluginID);
  await expect(input).toHaveAttribute('data-connection-focus', 'retained');
  await expect(input).toBeFocused();
  await screenshot('connection-shared-tag-preview.png');
  await home(); await row('Citation notes').click();
  await expect(settingsPage.locator('.zaf-inline-preview .zaf-preview-result').first()).not.toBeEmpty();
  expect(catalogReads()).toBe(readsBeforePreviews);
  await home();

  await method('auto'); await directory(join(data, 'missing'));
  await connect();
  await expect(status('Read connection')).toContainText('Local HTTP API · Working');
  await expect(status('Read connection')).toContainText('No local database detected');
  await screenshot('connection-auto-http.png');

  await directory(data); offline(true);
  try {
    await connect();
    await expect(status('Read connection')).toContainText('Local database · Working');
    await expect(status('Write connection')).toContainText('Local HTTP API · Failed');
    await screenshot('connection-database-http-offline.png');
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await screenshot('connection-offline-narrow.png');
    expect(await settingsPage.locator('.zaf-settings').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  } finally { offline(false); }
  await connect();
  await expect(status('Write connection')).toContainText('Reachable');
  expect(writeControls.authorizationRequests).toBe(0);
  expect(mutations).toEqual([]);
  checks.push('Auto database reads, forced HTTP reads, missing-database HTTP fallback, and independent HTTP write failure/recovery render on the main settings page at wide and narrow widths.');
  checks.push('Connection checks neither request Zotero write permission nor modify fixture records.');
  checks.push('Database connection excludes a trashed Reference and its unmarked descendants, retains all live annotations, and opens no misleading Connection details dialog.');
  checks.push('Compact connection summary shows configured mode, scope, endpoint, immediate loading feedback, and independent read/write status.');
  checks.push('Connect / refresh populates the shared snapshot: opening and editing Descriptor tag notes and opening Citation notes makes no further catalog requests; background status updates preserve input focus.');
}
