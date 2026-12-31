import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { revealWorkbenchAction } from './workbench-menu-helper.mjs';

/** Exercise both citation actions with a clipped LaTeX heading in an isolated vault. */
export async function verifyCitationPaths({ page, context, pluginID, vault, artifacts, checks }) {
  const pluginDirectory = await page.evaluate(id => window.app.plugins.plugins[id].manifest.dir, pluginID);
  expect(pluginDirectory).toBe(`.obsidian/plugins/obsidian-${pluginID}`);
  const filename = await page.evaluate(id => {
    const settings = window.app.plugins.plugins[id].settings;
    settings.importImages = false;
    const relationship = settings.noteRelationships.find(row => row.origin === 'citation' && row.destination === 'annotation');
    relationship.forwardLink = relationship.createDestination = relationship.backlink = true;
    const original = settings.filenameTemplate;
    settings.filenameTemplate = '{{ sourceKey }}/{{ annotation.key }}/';
    window.app.commands.executeCommandById(`${id}:open-references-workbench`);
    return original;
  }, pluginID);
  const workbench = page.locator('.zaf-workbench:visible').last();
  await expect(workbench.locator('.zaf-workbench-status')).toContainText('filtered');
  const leaf = await page.evaluateHandle(() => window.app.workspace.getMostRecentLeaf());
  const action = async label => {
    await page.evaluate(leaf => window.app.workspace.setActiveLeaf(leaf, { focus: true }), leaf);
    await workbench.locator('.tabulator-row').filter({ hasText: 'lovelace2024' }).locator('.tabulator-cell').nth(2).click({ button: 'right' });
    await revealWorkbenchAction(page, label);
    await page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) }).click();
  };
  const modal = page.locator('.modal:visible').last();
  await page.evaluate(id => { window.app.plugins.plugins[id].settingsTab.update(); window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let ui = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) ui = candidate;
  await ui.setViewportSize({ width: 1400, height: 1000 });
  const row = name => ui.locator('.setting-item:visible').filter({ has: ui.locator('.setting-item-name').getByText(name, { exact: true }) });
  const previewInput = () => ui.locator('.zaf-preview-input:visible').last();
  const navigate = async name => {
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
    await row(name).click();
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  await navigate('Citation notes');
  const checkResult = row('Check generation rules').locator('[aria-label="Generation rules check result"]');
  await expect(checkResult).toBeHidden();
  await expect(previewInput()).not.toContainText('Active input');
  await expect(previewInput()).not.toContainText('Previews do not write notes.');
  await expect(previewInput().locator('.zaf-preview-input-summary')).toHaveClass(/is-selected/);
  await row('Check generation rules').getByRole('button', { name: 'Check selected input' }).click();
  await expect(checkResult).toBeVisible();
  await expect(row('Check generation rules')).toContainText('Annotation note ANNOT001');
  await expect(row('Check generation rules')).toContainText('Rendered path: "lovelace2024/ANNOT001/"');
  await ui.screenshot({ path: join(artifacts, 'citation-settings-path-check.png') });
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(0);
  await page.evaluate(({ id, filename }) => {
    const plugin = window.app.plugins.plugins[id];
    plugin.settings.filenameTemplate = filename; plugin.settingsTab.context.previews.invalidate();
  }, { id: pluginID, filename });
  await expect(checkResult).toBeHidden();
  await row('Check generation rules').getByRole('button', { name: 'Check selected input' }).click();
  await expect(row('Check generation rules')).toContainText('Destination check passed');
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(0);
  await ui.screenshot({ path: join(artifacts, 'citation-settings-destinations.png') });
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.filenameTemplate = '{{ sourceKey }}/{{ annotation.key }}/'; }, pluginID);
  if (ui === page) await page.evaluate(() => window.app.setting.close()); else await ui.close();
  checks.push('The selected input is highlighted; generation results appear only after a check and clear after settings change. Checks do not write notes.');

  for (const opening of [false, true]) {
    await action(opening ? 'Open citation notes' : 'Generate citation notes');
    await modal.getByRole('button', { name: opening ? 'Create and open' : 'Generate', exact: true }).click();
    await expect(modal).toContainText('Annotation note ANNOT001');
    await expect(modal).toContainText('annotation.vaultNotePath');
    await expect(modal).toContainText('Rendered path: "lovelace2024/ANNOT001/"');
    await expect(modal).toContainText('base directory: "References/Sources"');
    expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(0);
    await page.screenshot({ path: join(artifacts, `citation-path-error-${opening ? 'open' : 'generate'}.png`) });
    await modal.getByRole('button', { name: opening ? 'Close' : 'Cancel', exact: true }).click();
  }
  checks.push('Generate and Create and open identify the related annotation, derived field, rendered filename, and base; both reject invalid custom paths before writing.');

  await page.evaluate(({ id, filename }) => { window.app.plugins.plugins[id].settings.filenameTemplate = filename; }, { id: pluginID, filename });
  const citation = 'References/Sources/L/lovelace2024/@lovelace2024.md';
  const annotation = `References/Sources/L/lovelace2024/lovelace2024__ATTACH01__00012-000001__${'a'.repeat(119)}-.md`;
  for (const opening of [true, false]) {
    await action(opening ? 'Open citation notes' : 'Generate citation notes');
    await modal.getByRole('button', { name: opening ? 'Create and open' : 'Generate', exact: true }).click();
    await expect(page.locator('.modal:visible')).toHaveCount(0);
    await expect.poll(() => page.evaluate(path => !!window.app.vault.getAbstractFileByPath(path), annotation)).toBe(true);
    expect(await readFile(join(vault, citation), 'utf8')).toContain(`[[${annotation.slice(0, -3)}]]`);
    expect(await readFile(join(vault, annotation), 'utf8')).toContain(`[[${citation.slice(0, -3)}]]`);
    if (opening) {
      await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.file?.path)).toBe(citation);
      await page.screenshot({ path: join(artifacts, 'citation-math-heading-created.png') });
      await page.evaluate(async () => {
        for (const file of window.app.vault.getMarkdownFiles()) await window.app.vault.delete(file);
      });
    }
  }
  await leaf.dispose();
  checks.push('Generate and Create and open create the citation plus related annotations with a heading clipped at a LaTeX backslash, preserving reciprocal links.');
}
