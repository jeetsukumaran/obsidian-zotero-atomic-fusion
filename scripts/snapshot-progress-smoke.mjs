import { expect } from '@playwright/test';
import { join } from 'node:path';

/** First workbench load and notification preference against a representative fixture library. */
export async function verifySnapshotProgress({ page, context, pluginID, artifacts, checks, editorReads, writeControls, mutations, holdPage, holdCatalog }) {
  const notice = page.locator('.notice').filter({ hasText: 'Zotero library snapshot' });
  const reads = () => editorReads.filter(url => /\/(items|collections|schema)(?:\?|$)/.test(url)).length;
  const refresh = () => page.evaluate(id => {
    window.snapshotSmokeRefresh = window.app.plugins.plugins[id].session.refresh();
  }, pluginID);
  const finishRefresh = () => page.evaluate(async () => { await window.snapshotSmokeRefresh; });
  const initialReads = reads();
  const releasePage = holdPage(), releaseCatalog = holdCatalog();
  try {
    await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-annotations-workbench`), pluginID);
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText('1000 Zotero items');
    await notice.evaluate(element => { element.dataset.snapshotNotice = 'same'; });
    await page.screenshot({ path: join(artifacts, 'snapshot-first-load-progress.png') });
    releasePage();
    await expect(notice).toContainText('Loading item-type metadata');
    await expect(notice).toHaveAttribute('data-snapshot-notice', 'same');
  } finally { releasePage(); releaseCatalog(); }
  await expect(page.locator('.zaf-workbench-status')).toContainText('852 filtered', { timeout: 30000 });
  await expect(notice).toHaveCount(0);
  expect(reads() - initialReads).toBe(10);
  await page.screenshot({ path: join(artifacts, 'snapshot-annotations-loaded.png') });
  const afterLoad = reads();
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    await plugin.session.ensure('annotations');
    await plugin.templateContexts();
  }, pluginID);
  expect(reads()).toBe(afterLoad);
  await expect(notice).toHaveCount(0);
  checks.push('First Annotations opening shows one live notification through multiple HTTP stages; all 7908 items and 369 collections load in ten catalog requests and produce 852 annotation rows.');
  checks.push('Cached Annotations and Template variables reuse the snapshot without HTTP reads or progress notifications.');

  await page.evaluate(id => {
    window.app.setting.open(); window.app.setting.openTabById(id);
  }, pluginID);
  await expect.poll(async () => (await Promise.all(context.pages().map(candidate => candidate.locator('.zaf-settings').isVisible()))).some(Boolean)).toBe(true);
  let settingsPage;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) settingsPage = candidate;
  await settingsPage.setViewportSize({ width: 1300, height: 900 });
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  await expect(row('Connection').locator('.zaf-connection-read')).toContainText('Working');
  await row('Connection').click();
  const readStatus = row('Connection status').locator('.zaf-connection-read');
  await expect(readStatus).toContainText('Working');
  const toggle = row('Show snapshot progress').locator('.checkbox-container');
  await expect(toggle).toHaveClass(/is-enabled/);
  await toggle.click();
  await expect.poll(() => page.evaluate(async id => (await window.app.plugins.plugins[id].loadData()).showSnapshotProgress, pluginID)).toBe(false);
  await settingsPage.screenshot({ path: join(artifacts, 'snapshot-progress-setting-off.png') });
  expect(await page.evaluate(id => window.app.plugins.plugins[id].session.needsRefresh, pluginID)).toBe(false);
  const releaseDisabled = holdPage();
  try {
    await refresh();
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].backend.readStatus.detail, pluginID)).toContain('1000 Zotero items');
    await expect(readStatus).toContainText('1000 Zotero items');
    for (const candidate of context.pages()) await expect(candidate.locator('.notice').filter({ hasText: 'Zotero library snapshot' })).toHaveCount(0);
    await toggle.click();
    await expect.poll(() => page.evaluate(async id => (await window.app.plugins.plugins[id].loadData()).showSnapshotProgress, pluginID)).toBe(true);
    const liveNotice = settingsPage.locator('.notice').filter({ hasText: 'Zotero library snapshot' });
    await expect(liveNotice).toContainText('1000 Zotero items');
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await settingsPage.screenshot({ path: join(artifacts, 'snapshot-progress-setting-live.png') });
    await toggle.click();
    await expect(liveNotice).toHaveCount(0);
  } finally { releaseDisabled(); }
  await finishRefresh();
  await expect(readStatus).toContainText('Working');
  checks.push('Show snapshot progress defaults on, persists off, does not invalidate the catalog, and hides/shows the active notification immediately while a refresh is running.');

  await toggle.click();
  await expect.poll(() => page.evaluate(async id => (await window.app.plugins.plugins[id].loadData()).showSnapshotProgress, pluginID)).toBe(true);
  if (settingsPage === page) await page.evaluate(() => window.app.setting.close());
  else await settingsPage.close();
  await page.bringToFront();
  const releaseDismiss = holdPage(), releaseAfterDismiss = holdCatalog();
  try {
    await refresh();
    await expect(notice).toContainText('1000 Zotero items');
    await notice.click();
    await expect(notice).toHaveCount(0);
    releaseDismiss();
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].backend.readStatus.detail, pluginID)).toContain('Loading item-type metadata');
    await expect(notice).toHaveCount(0);
  } finally { releaseDismiss(); releaseAfterDismiss(); }
  await finishRefresh();
  expect(writeControls.authorizationRequests).toBe(0);
  expect(mutations).toEqual([]);
  checks.push('Manually dismissing the live notification keeps it dismissed for the rest of that refresh; these snapshot reads request no write authorization and modify no records.');
}
