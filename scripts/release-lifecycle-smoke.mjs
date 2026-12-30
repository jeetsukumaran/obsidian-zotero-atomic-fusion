import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Exercise actual host registration/restoration and a delayed profile read across unload. */
export async function verifyReleaseLifecycle({ page, pluginID, data, artifacts, checks }) {
  await writeFile(join(data, 'zotero.sqlite'), 'Fixture existence check only; HTTP supplies the catalog.');
  await writeFile(join(data, 'prefs.js'), '');
  await page.evaluate(async ({ id, data }) => {
    await window.app.plugins.disablePlugin(id);
    window.app.saveLocalStorage('zotero-atomic-fusion-device', { dataDirectory: data, profileDirectory: data, readMode: 'auto' });
    const fs = require('node:fs/promises');
    window.zafOriginalAccess = fs.access;
    window.zafDiscoveryBlocked = false;
    const gate = new Promise(resolve => { window.zafReleaseDiscovery = resolve; });
    fs.access = async function(path, ...args) {
      if (path === `${data}/zotero.sqlite`) { window.zafDiscoveryBlocked = true; await gate; }
      return window.zafOriginalAccess.call(this, path, ...args);
    };
    window.zafEnable = window.app.plugins.enablePlugin(id);
  }, { id: pluginID, data });
  await page.waitForFunction(id => window.zafDiscoveryBlocked && !!window.app.plugins.plugins[id]
    && Object.keys(window.app.commands.commands).filter(key => key.startsWith(`${id}:`)).length === 28, pluginID);
  await page.evaluate(async id => {
    await window.zafEnable;
    const old = window.app.plugins.plugins[id];
    const pending = old.refreshLocation();
    await window.app.plugins.disablePlugin(id);
    window.zafReleaseDiscovery();
    try {
      await pending;
      if (old.location !== undefined || old.locationError !== '') throw new Error('Unloaded discovery changed plugin state');
    } finally {
      require('node:fs/promises').access = window.zafOriginalAccess;
      delete window.zafOriginalAccess; delete window.zafEnable; delete window.zafReleaseDiscovery;
    }
  }, pluginID);
  expect(await page.evaluate(id => Object.keys(window.app.commands.commands).filter(key => key.startsWith(`${id}:`)).length, pluginID)).toBe(0);
  checks.push('A blocked fixture profile check does not delay command registration; disabling the plugin unregisters commands and prevents pending discovery from changing unloaded state.');
  await page.evaluate(id => window.app.plugins.enablePlugin(id), pluginID);
  for (const kind of ['references', 'comments', 'attachments', 'annotations', 'zoteroDescriptorTags']) {
    await page.evaluate(async ({ id, kind }) => { await window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind); }, { id: pluginID, kind });
    await expect(page.locator('.zaf-workbench:visible .zaf-workbench-status')).toBeVisible();
  }
  const layout = await page.evaluate(() => window.app.workspace.getLayout());
  await page.evaluate(async ({ id, layout }) => {
    await window.app.plugins.disablePlugin(id);
    await window.app.plugins.enablePlugin(id);
    await window.app.workspace.changeLayout(layout);
  }, { id: pluginID, layout });
  for (const type of ['zotero-atomic-fusion-reference-workbench', 'zotero-atomic-fusion-comment-workbench', 'zotero-atomic-fusion-attachment-workbench', 'zotero-atomic-fusion-annotation-workbench', 'zotero-atomic-fusion-zotero-descriptor-tags-workbench']) {
    await page.evaluate(async type => {
      const leaf = window.app.workspace.getLeavesOfType(type)[0];
      if (!leaf) throw new Error(`Missing restored view: ${type}`);
      await window.app.workspace.revealLeaf(leaf);
    }, type);
    await expect(page.locator('.zaf-workbench:visible .zaf-workbench-status')).toBeVisible();
  }
  await page.screenshot({ path: join(artifacts, 'restored-workbenches.png') });
  checks.push('All five workbenches open, survive disable/re-enable and workspace restoration, and render when each restored tab is revealed.');
}
