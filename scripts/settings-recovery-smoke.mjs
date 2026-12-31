import { expect } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Exercise startup recovery using only the isolated vault's plugin data. */
export async function verifySettingsRecovery({ page, pluginID, pluginDirectory, artifacts, checks }) {
  const initial = '{ invalid settings: 🐙';
  const dataPath = join(pluginDirectory, 'data.json');
  const modal = page.locator('.zaf-settings-recovery:visible');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Problem:');
  await expect(modal).toContainText('Both choices remove the current settings file');
  expect(await readFile(dataPath, 'utf8')).toBe(initial);
  await page.keyboard.press('Escape');
  await expect(modal).toBeVisible();
  await page.screenshot({ path: join(artifacts, 'settings-recovery.png') });
  await page.evaluate(() => {
    const adapter = window.app.vault.adapter;
    window.zafOriginalCopy = adapter.copy.bind(adapter);
    adapter.copy = async () => { throw new Error('Simulated backup failure'); };
  });
  await modal.getByRole('button', { name: 'Back up and reset' }).click();
  await expect(modal.getByRole('status')).toContainText('Simulated backup failure');
  expect(await readFile(dataPath, 'utf8')).toBe(initial);
  await page.evaluate(() => { window.app.vault.adapter.copy = window.zafOriginalCopy; delete window.zafOriginalCopy; });
  await modal.getByRole('button', { name: 'Back up and reset' }).click();
  await expect(modal).toBeHidden();
  await page.waitForFunction(id => !!window.app.plugins.plugins[id] && Object.keys(window.app.commands.commands).filter(command => command.startsWith(`${id}:`)).length === 15, pluginID);
  const backups = (await readdir(pluginDirectory)).filter(name => /^data\.backup-\d+(?:-\d+)?\.json$/.test(name));
  expect(backups).toHaveLength(1);
  expect(await readFile(join(pluginDirectory, backups[0]), 'utf8')).toBe(initial);
  await expect.poll(() => readFile(dataPath, 'utf8').then(() => true, () => false)).toBe(false);
  await page.evaluate(async id => { await window.app.plugins.plugins[id].saveSettings(); }, pluginID);
  expect(JSON.parse(await readFile(dataPath, 'utf8')).descriptorNotes.baseDirectory).toBe('References/Descriptors');
  checks.push('Malformed settings open recovery at startup; a failed backup keeps the original, and retry copies it byte-for-byte before starting with defaults.');

  const invalid = JSON.stringify({ descriptorNotes: { filenameExpression: { mode: 'regex' } } });
  await page.evaluate(async ({ id, invalid }) => {
    const app = window.app, path = `${app.plugins.plugins[id].manifest.dir}/data.json`;
    await app.plugins.disablePlugin(id);
    await app.vault.adapter.write(path, invalid);
    window.zafEnable = app.plugins.enablePlugin(id);
  }, { id: pluginID, invalid });
  await expect.poll(async () => {
    for (const candidate of page.context().pages()) if (await candidate.locator('.zaf-settings-recovery:visible').isVisible()) return true;
    return false;
  }).toBe(true);
  let recoveryPage = page;
  for (const candidate of page.context().pages()) if (await candidate.locator('.zaf-settings-recovery:visible').isVisible()) recoveryPage = candidate;
  await recoveryPage.setViewportSize({ width: 1000, height: 800 });
  await recoveryPage.bringToFront();
  const secondModal = recoveryPage.locator('.zaf-settings-recovery:visible');
  await expect(secondModal).toContainText('Descriptor note filename');
  expect(await readFile(dataPath, 'utf8')).toBe(invalid);
  await secondModal.getByRole('button', { name: 'Delete and reset' }).click();
  await expect(secondModal).toBeHidden();
  await page.evaluate(() => window.zafEnable);
  expect((await readdir(pluginDirectory)).filter(name => /^data\.backup-/.test(name))).toEqual(backups);
  await expect.poll(() => readFile(dataPath, 'utf8').then(() => true, () => false)).toBe(false);
  checks.push('Invalid settings offer the same recovery choice; deleting without a backup starts the plugin with defaults and preserves earlier backups.');
}
