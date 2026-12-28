import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { revealWorkbenchAction } from './workbench-menu-helper.mjs';

/** Exercise both citation actions with a clipped LaTeX heading in an isolated vault. */
export async function verifyCitationPaths({ page, pluginID, vault, artifacts, checks }) {
  const filename = await page.evaluate(id => {
    const settings = window.app.plugins.plugins[id].settings;
    settings.importImages = false;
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
  for (const opening of [false, true]) {
    await action(opening ? 'Open citation notes' : 'Generate citation notes');
    await modal.getByRole('button', { name: opening ? 'Create and open' : 'Generate', exact: true }).click();
    await expect(modal).toContainText('Annotation note ANNOT001');
    await expect(modal).toContainText('annotation.vaultNotePath');
    await expect(modal).toContainText('Rendered path: "lovelace2024/ANNOT001/"');
    await expect(modal).toContainText('base directory: "Sources/Notes"');
    expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(0);
    await page.screenshot({ path: join(artifacts, `citation-path-error-${opening ? 'open' : 'generate'}.png`) });
    await modal.getByRole('button', { name: opening ? 'Close' : 'Cancel', exact: true }).click();
  }
  checks.push('Generate and Create and open identify the related annotation, derived field, rendered filename, and base; both reject invalid custom paths before writing.');

  await page.evaluate(({ id, filename }) => { window.app.plugins.plugins[id].settings.filenameTemplate = filename; }, { id: pluginID, filename });
  const citation = 'Sources/Notes/lovelace2024/@lovelace2024.md';
  const annotation = `Sources/Notes/lovelace2024/lovelace2024__ATTACH01__00012-000001__${'a'.repeat(119)}-.md`;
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
