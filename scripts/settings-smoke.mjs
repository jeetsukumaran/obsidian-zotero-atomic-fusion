import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { selectPreviewInput } from './preview-input-helper.mjs';

/** Exercise the native settings host against an isolated vault, including persisted values. */
export async function verifySettings({ page, context, pluginID, vault, artifacts, checks, keywordZoteroDescriptorTags = ['islands', 'evolution', 'theory'] }) {
  const saved = async () => {
    // Obsidian may truncate data.json while rewriting it; inspect persistence after the queued save finishes.
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  const current = () => page.evaluate(id => structuredClone(window.app.plugins.plugins[id].settings), pluginID);
  await page.evaluate(id => { window.app.plugins.plugins[id].settingsTab.update(); window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let settingsPage = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) settingsPage = candidate;
  settingsPage.setDefaultTimeout(10000);
  await settingsPage.setViewportSize({ width: 1300, height: 1000 });
  const root = settingsPage.locator('.zaf-settings');
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  const home = async () => {
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const navigate = async (name, parent = 'Annotation notes') => {
    await home();
    await row(name === 'Properties' ? parent : name).click();
    if (name === 'Properties') await row('Note properties').scrollIntoViewIfNeeded();
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const editor = settingsPage.locator('.zaf-settings-editor:visible');
  const saveEditor = async () => { await editor.getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor).toHaveCount(0); };
  const listRows = cls => settingsPage.locator(`.${cls} .zaf-settings-entry:visible`);
  const add = (cls, noun) => settingsPage.locator(`.${cls}:visible`).getByLabel(`Add ${noun}`, { exact: true }).click();
  const edit = (cls, index, noun) => listRows(cls).nth(index).getByLabel(`Edit ${noun}`, { exact: true }).click();

  try {
    await expect(root.locator('textarea')).toHaveCount(0);
    await expect(root.locator('h1, h2, h3, h4')).toHaveCount(0);
    const notePages = ['Citation notes', 'Comment notes', 'Annotation notes', 'Descriptor notes', 'Collection notes', 'Relationship link property names'];
    const workbenchPages = ['References workbench', 'Child notes workbench', 'Attachments workbench', 'Annotations workbench', 'Descriptor tags workbench'];
    const policyItems = ['Global filters', 'Error handling', 'Images and attachments'];
    const homeRows = ['Connection', 'Library snapshot', 'Template variables', ...notePages, ...workbenchPages, ...policyItems];
    let previousY = -Infinity;
    for (const name of homeRows) {
      await expect(row(name)).toBeVisible();
      const y = await row(name).evaluate(element => element.getBoundingClientRect().top);
      expect(y).toBeGreaterThan(previousY); previousY = y;
    }
    for (const name of ['Notes', 'Workbenches', 'Policies']) await expect(root.getByText(name, { exact: true })).toBeVisible();
    await expect(root.getByText('Metadata', { exact: true })).toHaveCount(0);
    const groups = await page.evaluate(id => window.app.plugins.plugins[id].settingsTab.getSettingDefinitions()
      .filter(item => item.type === 'group')
      .map(group => ({ heading: group.heading, items: (group.items ?? []).map(item => ({ type: item.type, name: item.name })) })), pluginID);
    expect(groups.map(group => group.heading)).toEqual([undefined, 'Notes', 'Workbenches', 'Policies']);
    expect(groups.find(group => group.heading === 'Notes').items).toEqual(notePages.map(name => ({ type: 'page', name })));
    expect(groups.find(group => group.heading === 'Policies').items.map(item => item.name)).toEqual(policyItems);
    await expect(row('Metadata property link names')).toHaveCount(0);
    await expect(root.getByText('General', { exact: true })).toHaveCount(0);
    for (const [name, item] of [['Citation notes', 'references'], ['Comment notes', 'child notes'], ['Annotation notes', 'annotations'], ['Descriptor notes', 'descriptor tags'], ['Collection notes', 'collections']]) {
      await expect(row(name).locator('.setting-item-description')).toHaveText(`Configure Obsidian notes generated from Zotero ${item}`);
    }
    for (const name of ['Properties', 'Tag metadata', 'Collections metadata', 'Backlinks', 'Shared link profiles']) await expect(row(name)).toHaveCount(0);
    await settingsPage.setViewportSize({ width: 1300, height: 1400 });
    await settingsPage.screenshot({ path: join(artifacts, 'settings-home.png') });
    await row('Relationship link property names').scrollIntoViewIfNeeded();
    await settingsPage.screenshot({ path: join(artifacts, 'settings-home-metadata.png') });
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    for (const name of ['Citation notes', 'Comment notes', 'Annotation notes', 'Descriptor notes', 'Collection notes']) {
      await navigate(name);
      const properties = row('Note properties');
      await expect(properties).toContainText('Define frontmatter properties and values using templates. See here for syntax and available variables.');
      await expect(properties.locator('.zaf-property-template').filter({ hasText: /^zotero-key$/ })).toHaveCount(1);
      await expect(properties.locator('.zaf-property-template').filter({ hasText: /^zotero-link$/ })).toHaveCount(1);
      expect(await properties.evaluate(element => element.getBoundingClientRect().top)).toBeLessThan(await row('Preserve unmanaged fields').evaluate(element => element.getBoundingClientRect().top));
      const buttons = properties.locator('.zaf-property-table-buttons button');
      expect(await buttons.count()).toBe(2);
      await properties.scrollIntoViewIfNeeded();
      await expect.poll(() => properties.locator('.zaf-property-table-buttons').evaluate(element => {
        const [first, second] = [...element.querySelectorAll('button')].map(button => button.getBoundingClientRect());
        return second.left >= first.right + 1 || second.top >= first.bottom + 1;
      })).toBe(true);
      await settingsPage.screenshot({ path: join(artifacts, `properties-${name.toLowerCase().replaceAll(' ', '-')}.png`) });
      const check = row('Check generation rules');
      await expect(check.locator('[aria-label="Generation rules check result"]')).toBeHidden();
      await expect(check).not.toContainText('Checks destinations');
      await expect(check).not.toContainText('Other records');
      await expect(settingsPage.locator('.zaf-preview-input:visible').last().locator('.setting-item-name')).toBeHidden();
    }
    checks.push('Generation rules check results start hidden on all note settings pages.');
    for (const [name, key] of [['Annotation notes', 'annotationNoteModality'], ['Comment notes', 'commentNoteModality']]) {
      await navigate(name);
      await expect(row('Note modality').locator('input[value="atomic"]')).toBeChecked();
      await row('Note modality').locator('input[value="aggregate"]').check();
      await expect.poll(async () => (await saved())[key]).toBe('aggregate');
      await navigate(name);
      await expect(row('Note modality').locator('input[value="aggregate"]')).toBeChecked();
      await expect(row(name === 'Comment notes' ? 'Aggregate title template' : 'Title template')).toBeVisible();
      await expect.poll(async () => (await row('Note modality').boundingBox())?.x ?? Infinity).toBeLessThan(900);
      const atomicBox = await row('Note modality').locator('input[value="atomic"]').boundingBox();
      const aggregateBox = await row('Note modality').locator('input[value="aggregate"]').boundingBox();
      expect(Math.abs(atomicBox.y - aggregateBox.y)).toBeLessThan(2);
      expect(aggregateBox.x).toBeGreaterThan(atomicBox.x);
      await settingsPage.screenshot({ path: join(artifacts, `settings-${key}-aggregate.png`) });
      await row('Note modality').locator('input[value="atomic"]').check();
      await expect.poll(async () => (await saved())[key]).toBe('atomic');
    }
    checks.push('Annotation and Comment modality settings persist and expose aggregate templates.');
    for (const [kind, name] of [['references', 'References'], ['comments', 'Child notes'], ['attachments', 'Attachments'], ['annotations', 'Annotations'], ['zoteroDescriptorTags', 'Descriptor tags']]) {
      await navigate(`${name} workbench`);
      const headings = ['Display columns', 'Table organization', ...(kind === 'zoteroDescriptorTags' ? ['Saved groups', 'Saved conflations'] : ['Search', 'Additional hidden search fields', 'Opening and editing']), 'Shared workbench settings', 'Restore defaults'];
      let previousTop = -Infinity;
      for (const heading of headings) {
        const label = settingsPage.getByText(heading, { exact: true }).filter({ visible: true });
        await expect(label).toHaveCount(1);
        const top = await label.evaluate(element => element.getBoundingClientRect().top);
        expect(top).toBeGreaterThan(previousTop); previousTop = top;
      }
      // Columns must precede every ordinary setting, including the shared preferences.
      await expect(settingsPage.locator('.setting-item:visible').first().locator('.setting-item-name')).toHaveText('Display columns');
      for (const label of ['Render Markdown and math', 'Maximum default sidebar width', 'Bulk opening warning threshold', 'Restore display columns']) await expect(row(label)).toHaveCount(1);
      if (kind !== 'zoteroDescriptorTags') for (const label of ['Default search mode', 'Default search target', 'Default reference fields', 'Default search engine', 'Include displayed columns in custom search', 'Include Liquid reference variables in custom search', 'Restore additional hidden search fields']) await expect(row(label)).toHaveCount(1);
      if (kind === 'zoteroDescriptorTags') {
        for (const [heading, noun, key] of [['Saved groups', 'group', 'zoteroDescriptorTagWorkbenchSavedGroups'], ['Saved conflations', 'conflation', 'zoteroDescriptorTagWorkbenchSavedConflations']]) {
          const list = settingsPage.locator('.zaf-settings-expression-profiles:visible').filter({ hasText: heading });
          await list.getByLabel(`Add ${noun}`, { exact: true }).click();
          await editor.getByLabel('Profile name', { exact: true }).fill(`Test ${noun}`);
          await editor.getByLabel('LiquidJS template', { exact: true }).fill('{{ zoteroDescriptorTag.name | downcase }}');
          await saveEditor();
          await expect.poll(async () => (await saved())[key].map(entry => entry.name)).toEqual([`Test ${noun}`]);
          await list.locator('.zaf-settings-entry').getByLabel(`Edit ${noun}`, { exact: true }).click();
          await editor.getByLabel('Profile name', { exact: true }).fill(`Edited ${noun}`);
          await saveEditor();
          await expect.poll(async () => (await saved())[key].map(entry => entry.name)).toEqual([`Edited ${noun}`]);
          await list.locator('.zaf-settings-entry').getByLabel(`Delete ${noun}`, { exact: true }).click();
          await expect.poll(async () => (await saved())[key]).toEqual([]);
        }
        await settingsPage.getByText('Table organization', { exact: true }).scrollIntoViewIfNeeded();
        await settingsPage.screenshot({ path: join(artifacts, 'settings-descriptor-profiles.png') });
      }
      await settingsPage.getByText('Display columns', { exact: true }).filter({ visible: true }).scrollIntoViewIfNeeded();
      await settingsPage.screenshot({ path: join(artifacts, `settings-${kind}-sections.png`) });
      await settingsPage.setViewportSize({ width: 780, height: 720 });
      for (const heading of ['Display columns', 'Shared workbench settings']) {
        const label = settingsPage.getByText(heading, { exact: true }).filter({ visible: true });
        await label.scrollIntoViewIfNeeded();
        const bounds = await label.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(780);
        await settingsPage.screenshot({ path: join(artifacts, `settings-${kind}-${heading === 'Display columns' ? 'columns' : 'shared'}-narrow.png`) });
      }
      await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    }
    checks.push('All five workbench settings pages put display columns first, share ordered sections and labels, and expose the shared preferences at wide and narrow widths.');

    const sharedBefore = await current();
    await row('Maximum default sidebar width').locator('input').fill('400');
    await row('Maximum default sidebar width').locator('input').press('Tab');
    await expect.poll(async () => (await saved()).maximumDefaultSidebarWidth).toBe(400);
    await navigate('References workbench');
    await expect(row('Maximum default sidebar width').locator('input')).toHaveValue('400');
    await row('Maximum default sidebar width').locator('input').fill(String(sharedBefore.maximumDefaultSidebarWidth));
    await row('Maximum default sidebar width').locator('input').press('Tab');

    for (const [name, prefix] of [['Child notes', 'commentWorkbench'], ['Attachments', 'attachmentWorkbench']]) {
      await navigate(`${name} workbench`);
      const before = await saved();
      await add('zaf-settings-search-fields', 'search field');
      await editor.getByLabel('Name', { exact: true }).fill('Independent hidden field');
      await editor.getByLabel('LiquidJS template').fill('{{ reference.title }}');
      await saveEditor();
      const hiddenFields = (await saved())[`${prefix}SearchFields`];
      await edit('zaf-settings-columns', 0, 'column');
      await editor.getByLabel('Name', { exact: true }).fill('Customized column');
      await saveEditor();
      await row('Restore display columns').getByRole('button', { name: 'Restore', exact: true }).click();
      await expect.poll(async () => (await saved())[`${prefix}Columns`]).toEqual(before[`${prefix}Columns`]);
      expect((await saved())[`${prefix}SearchFields`]).toEqual(hiddenFields);
      await edit('zaf-settings-columns', 0, 'column');
      await editor.getByLabel('Name', { exact: true }).fill('Retained column');
      await saveEditor();
      const columns = (await saved())[`${prefix}Columns`];
      await row('Restore additional hidden search fields').getByRole('button', { name: 'Restore', exact: true }).click();
      await expect.poll(async () => (await saved())[`${prefix}SearchFields`]).toEqual(before[`${prefix}SearchFields`]);
      expect((await saved())[`${prefix}Columns`]).toEqual(columns);
      await row('Restore display columns').getByRole('button', { name: 'Restore', exact: true }).click();
      await expect.poll(async () => (await saved())[`${prefix}Columns`]).toEqual(before[`${prefix}Columns`]);
    }
    checks.push('Shared settings persist across workbench pages; Child notes and Attachments restore columns and hidden search fields independently.');

    await navigate('Descriptor tags workbench');
    await expect(listRows('zaf-settings-columns')).toHaveCount(5);
    for (const name of ['Default grouping', 'Default conflation']) {
      await row(name).getByRole('button', { name: 'Edit', exact: true }).click();
      await editor.getByLabel('LiquidJS template').fill('{{ zoteroDescriptorTag.name | downcase }}');
      await editor.getByRole('button', { name: 'Apply', exact: true }).click(); await expect(editor).toHaveCount(0);
    }
    expect((await saved()).zoteroDescriptorTagWorkbenchGrouping).toMatchObject({ mode: 'template', template: '{{ zoteroDescriptorTag.name | downcase }}' });
    expect((await saved()).zoteroDescriptorTagWorkbenchConflation).toMatchObject({ mode: 'template', template: '{{ zoteroDescriptorTag.name | downcase }}' });
    await edit('zaf-settings-columns', 1, 'column');
    await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('References');
    await expect(editor.getByLabel('Header display', { exact: true })).toHaveValue('text');
    await expect(editor.getByLabel('Header emoji', { exact: true })).toHaveValue('📚');
    await editor.getByLabel('Header display', { exact: true }).selectOption('both');
    await editor.getByLabel('Header icon type', { exact: true }).selectOption('lucide');
    await editor.getByLabel('Header Lucide icon', { exact: true }).fill('not-a-real-icon');
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor.getByRole('button', { name: 'Choose Lucide icon', exact: true }).click();
    const picker = settingsPage.locator('.prompt:visible');
    await picker.locator('input').fill('book-open');
    await expect(picker.locator('.suggestion-item')).toHaveCount(3);
    const suggestions = await picker.locator('.suggestion-item').evaluateAll(elements => elements.map(element => ({ top: element.getBoundingClientRect().top, bottom: element.getBoundingClientRect().bottom })));
    expect(suggestions[1].top).toBeGreaterThanOrEqual(suggestions[0].bottom);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-lucide-picker.png') });
    await picker.locator('.suggestion-item').getByText('lucide-book-open', { exact: true }).click();
    await expect(editor.getByLabel('Header Lucide icon', { exact: true })).toHaveValue('lucide-book-open');
    await expect(editor.locator('.zaf-column-heading svg')).toHaveCount(1);
    await expect(editor.locator('.zaf-column-heading-text')).toHaveText('References');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-column-header.png') });
    await saveEditor();
    expect((await saved()).zoteroDescriptorTagWorkbenchColumns[1]).toMatchObject({ name: 'References', headerDisplay: 'both', headerIcon: { kind: 'lucide', value: 'lucide-book-open' } });
    await edit('zaf-settings-columns', 1, 'column');
    await expect(editor.getByLabel('Header display', { exact: true })).toHaveValue('both');
    await editor.getByLabel('Header icon type', { exact: true }).selectOption('none');
    await editor.getByLabel('Header display', { exact: true }).selectOption('icon');
    await expect(editor.locator('.zaf-column-heading')).toHaveText('References');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).zoteroDescriptorTagWorkbenchColumns[1].headerIcon.kind).toBe('lucide');
    checks.push('Shared header editor selects emoji/Lucide and text/icon/both, previews safely, validates Lucide names, persists on Save, and discards Cancel.');
    await edit('zaf-settings-columns', 0, 'column');
    await editor.getByLabel('Name', { exact: true }).fill('Tag label'); await saveEditor();
    expect((await saved()).zoteroDescriptorTagWorkbenchColumns[0].name).toBe('Tag label');
    await row('Restore display columns').getByRole('button', { name: 'Restore', exact: true }).click();
    await expect.poll(async () => (await saved()).zoteroDescriptorTagWorkbenchColumns[0].name).toBe('Name');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-tags.png') });
    checks.push('Descriptor tags settings edit and persist columns and virtual group/conflation defaults, and restore all five default columns.');
    await navigate('Annotation notes');
    await expect(row('Filename template')).toBeVisible();
    await expect(settingsPage.getByText('Content', { exact: true })).toBeVisible();
    await expect(settingsPage.getByText('Properties', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(settingsPage.getByRole('table', { name: 'Links and related notes', exact: true })).toBeVisible();
    await expect(settingsPage.getByRole('checkbox', { name: 'Annotation notes → Descriptor notes: Generate', exact: true })).not.toBeChecked();
    for (const name of ['Tags and collections', 'Backlinks']) await expect(row(name)).toHaveCount(0);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-annotation-notes.png') });
    await navigate('Relationship link property names');
    const originalRelationship = (await saved()).noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'descriptor');
    await row('Annotation notes → Descriptor notes').getByRole('button', { name: 'Edit', exact: true }).click();
    const relationshipInput = await page.evaluate(async id => {
      const session = window.app.plugins.plugins[id].settingsTab.context.previews;
      await session.ensure();
      const context = session.catalog.annotations.find(context => context.annotation.zoteroDescriptorTags.list.includes('theory'));
      return { label: session.options('annotation').find(option => option.id === context.zt.stableID).label, tags: context.annotation.zoteroDescriptorTagsCombined.list, key: context.zt.itemKey };
    }, pluginID);
    await selectPreviewInput(settingsPage, editor, relationshipInput.label);
    await expect(editor.getByLabel('Forward link preview', { exact: true })).toContainText(`[[References/Descriptors/${relationshipInput.tags[0]}]]`);
    expect(parse(await editor.getByLabel('Forward link preview', { exact: true }).innerText())).toEqual({
      'semantic-descriptors': relationshipInput.tags.map(tag => `[[References/Descriptors/${tag}]]`),
    });
    expect(await editor.getByLabel('Forward link preview', { exact: true }).innerText()).toMatch(/\n *- /);
    await editor.getByLabel('Backlink display text', { exact: true }).fill('{{ zoteroDescriptorTag.name }}');
    await expect(editor.getByLabel('Backlink preview', { exact: true })).toContainText(`|${relationshipInput.tags[0]}]]`);
    await editor.getByLabel('Backlink display text', { exact: true }).fill('{{ zoteroDescriptorTag.name }} — {{ zt.itemKey }}');
    await expect(editor.getByLabel('Backlink preview', { exact: true })).toContainText(`|${relationshipInput.tags[0]} — ${relationshipInput.key}]]`);
    await expect(editor.getByLabel('Backlink display text result', { exact: true })).toContainText(`${relationshipInput.tags[0]} — ${relationshipInput.key}`);
    await expect(editor.getByLabel('Example descriptor tag name', { exact: true })).toHaveCount(0);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-relationship-preview.png') });
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'descriptor')).toEqual(originalRelationship);
    checks.push('Central relationship templates preview YAML lists through the note planner; zoteroDescriptorTag.name and zt.itemKey use the selected library annotation and its direct descriptor tags, while Cancel preserves defaults.');

    await home();
    const helpWindow = context.waitForEvent('page');
    void helpWindow.catch(() => {});
    await row('Template variables').getByRole('button').click();
    const helpPage = await helpWindow;
    await expect(helpPage.locator('.zaf-template-fields')).toBeVisible();
    await helpPage.getByLabel('Filter template variables').fill('compiledTitleAbstract');
    await expect(helpPage.getByText('reference.compiledTitleAbstractCollectionNames', { exact: true })).toBeVisible();
    await navigate('Properties');
    await expect(row('Template variables')).toHaveCount(0);
    await row('Note properties').getByRole('link', { name: 'syntax and available variables', exact: true }).click();
    expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-template-fields').length)).toBe(1);
    await add('zaf-settings-properties', 'property');
    await editor.getByRole('link', { name: 'See available variables', exact: true }).click();
    expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-template-fields').length)).toBe(1);
    await expect(editor).toBeVisible();
    await settingsPage.screenshot({ path: join(artifacts, 'property-editor-variables.png') });
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await navigate('Descriptor notes');
    await expect(row('Template variables')).toHaveCount(0);
    await row('Note properties').getByRole('link', { name: 'syntax and available variables', exact: true }).click();
    expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-template-fields').length)).toBe(1);
    await add('zaf-settings-properties', 'property');
    await editor.getByRole('link', { name: 'See available variables', exact: true }).click();
    expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-template-fields').length)).toBe(1);
    await expect(editor).toBeVisible();
    await settingsPage.screenshot({ path: join(artifacts, 'tag-property-editor-variables.png') });
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await helpPage.setViewportSize({ width: 680, height: 700 });
    await helpPage.screenshot({ path: join(artifacts, 'liquid-variables-narrow.png') });
    expect(await helpPage.locator('.zaf-template-fields').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await helpPage.close();
    checks.push('The native home page orders general controls, Notes, Workbenches, then Policies. Notes includes Descriptor notes, Collection notes, and Relationship link property names; Policies includes Images and attachments. Nested pages and the reusable template variables window remain accessible.');

    await navigate('Connection');
    const originalConnection = (await current()).connectionMethod;
    const method = row('Connection method').getByRole('combobox');
    await expect(method.locator('option')).toHaveText(['Auto', 'HTTP API']);
    await method.selectOption('http');
    await expect(row('Library ID')).toBeVisible();
    await expect(row('Read mode')).toHaveCount(0);
    await method.selectOption('auto');
    await expect(row('Read mode')).toBeVisible();
    await expect(row('Library ID')).toBeVisible();
    expect((await saved()).connectionMethod).toBe('auto');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-connection-database.png') });
    const originalDevice = await page.evaluate(id => ({ ...window.app.plugins.plugins[id].device }), pluginID);
    await row('Read mode').getByRole('combobox').selectOption('copy');
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].device.readMode, pluginID)).toBe('copy');
    expect(await saved()).not.toHaveProperty('readMode');
    await row('Read mode').getByRole('combobox').selectOption(originalDevice.readMode);
    const originalEndpoint = (await current()).endpoint;
    const endpoint = row('Zotero URL').getByRole('textbox');
    await endpoint.focus(); await endpoint.press('End');
    await endpoint.pressSequentially('/typing-check', { delay: 100 });
    await expect(endpoint).toHaveValue(`${originalEndpoint}/typing-check`);
    await endpoint.fill(originalEndpoint);
    const dataDirectory = row('Data directory override').getByRole('textbox');
    await dataDirectory.focus(); await dataDirectory.press('End');
    await dataDirectory.pressSequentially('-typing-check', { delay: 100 });
    await expect(dataDirectory).toHaveValue(`${originalDevice.dataDirectory}-typing-check`);
    await dataDirectory.fill(originalDevice.dataDirectory);
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].device.dataDirectory, pluginID)).toBe(originalDevice.dataDirectory);
    await method.selectOption(originalConnection);
    expect((await saved()).connectionMethod).toBe(originalConnection);
    if (originalConnection === 'auto') {
      await row('Library scope').getByRole('combobox').selectOption('user');
      await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
      expect(await page.locator('.zaf-library-group').count()).toBe(1);
      await row('Library scope').getByRole('combobox').selectOption('all');
      await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
      await expect(page.locator('.zaf-library-group')).toHaveCount(2);
    }
    await settingsPage.screenshot({ path: join(artifacts, 'settings-connection.png') });
    checks.push('Connection mode changes update conditional controls in place; device preferences stay out of synced data and library scope still filters workbenches.');

    await navigate('Annotation notes');
    const beforeTemplate = await saved();
    const filenameRow = () => row('Filename template');
    const openFilename = () => filenameRow().getByLabel('Edit filename template', { exact: true }).click();
    const prediction = () => editor.getByLabel('Predicted result', { exact: true });
    const sample = await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      await plugin.settingsTab.context.previews.ensure();
      const context = await plugin.settingsTab.context.previews.scope('annotation');
      return { path: context.annotation.vaultNotePath, sourceKey: context.reference.citationKey || context.reference.key, blockID: context.zt.blockID };
    }, pluginID);
    await openFilename();
    await expect(editor.getByLabel('Auto-sanitize result')).toHaveClass(/is-enabled/);
    await expect(prediction()).toHaveText(sample.path);
    await editor.getByText('Rendered template before path processing', { exact: true }).click();
    await expect(editor.getByLabel('Rendered template', { exact: true })).toContainText('Diversity depends on isolation. Colonization provides a second influence');
    await settingsPage.screenshot({ path: join(artifacts, 'template-preview-default.png') });
    await editor.getByLabel('Template text', { exact: true }).fill('/Research/Models/{{ sourceKey }}: why?');
    await expect(prediction()).toHaveText(`Research/Models/${sample.sourceKey}- why-.md`);
    await editor.getByLabel('Auto-sanitize result').click();
    await expect(editor.locator('.zaf-preview-status').filter({ hasText: 'Preview unavailable' }).first()).toBeVisible();
    await expect(editor.locator('.zaf-template-preview .zaf-preview-status').filter({ hasText: 'Enable Auto-sanitize result' }).first()).toContainText('Enable Auto-sanitize result');
    await editor.getByLabel('Template text', { exact: true }).fill('/Research/Models/{{ sourceKey }}');
    await expect(prediction()).toHaveText(`Research/Models/${sample.sourceKey}.md`);
    await saveEditor();
    expect((await saved()).filenameAutoSanitize).toBe(false);
    await openFilename();
    await expect(editor.getByLabel('Auto-sanitize result')).not.toHaveClass(/is-enabled/);
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    await expect(editor.getByLabel('Auto-sanitize result')).toHaveClass(/is-enabled/);
    await expect(prediction()).toHaveText(sample.path);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).filenameAutoSanitize).toBe(false);
    await openFilename();
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    await editor.getByLabel('Template source').selectOption('file');
    await editor.getByLabel('Template note path').fill('Templates/preview-name.md');
    await expect(editor.locator('.zaf-preview-status').filter({ hasText: 'Preview unavailable' }).first()).toBeVisible();
    await page.evaluate(async () => {
      if (!window.app.vault.getAbstractFileByPath('Templates')) await window.app.vault.createFolder('Templates');
      await window.app.vault.create('Templates/preview-name.md', '/File preview/{{ sourceKey }}/A: B?');
    });
    await editor.getByLabel('Template note path').fill('/Templates/preview-name.md');
    await expect(prediction()).toHaveText(`File preview/${sample.sourceKey}/A- B-.md`);
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    await expect(prediction()).toHaveText(sample.path);
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await prediction().scrollIntoViewIfNeeded();
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const previewSaveBox = await editor.getByRole('button', { name: 'Save', exact: true }).boundingBox();
    expect(previewSaveBox.y + previewSaveBox.height).toBeLessThan(720);
    await settingsPage.screenshot({ path: join(artifacts, 'template-preview-narrow.png') });
    await saveEditor();
    expect((await saved()).filenameAutoSanitize).toBe(true);
    await page.evaluate(async () => { await window.app.vault.delete(window.app.vault.getAbstractFileByPath('Templates/preview-name.md')); });
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    checks.push('Template previews render the final destination and raw text, preserve folder separators, report invalid names with sanitization off, read vault templates, persist toggles, discard Cancel drafts, and restore defaults. Narrow dialogs keep Save visible.');

    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await expect(editor.getByLabel('Auto-sanitize result')).toHaveCount(0);
    await expect(prediction()).toContainText(`^${sample.blockID}`);
    await editor.getByLabel('Template text', { exact: true }).fill('Discarded body');
    await settingsPage.keyboard.press('Escape');
    expect((await saved()).bodyTemplate).toBe(beforeTemplate.bodyTemplate);
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByLabel('Template source').selectOption('file');
    await expect(editor.getByLabel('Template text')).not.toBeVisible();
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor.getByLabel('Template note path').fill('Templates/body.md');
    await saveEditor();
    expect(await saved()).toMatchObject({ bodySource: 'file', bodyTemplatePath: 'Templates/body.md', bodyTemplate: beforeTemplate.bodyTemplate });
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    expect((await saved()).bodySource).toBe('file');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByLabel('Template note path').fill(beforeTemplate.bodyTemplatePath);
    await editor.getByLabel('Template source').selectOption(beforeTemplate.bodySource);
    await saveEditor();
    await row('Maximum filename length').locator('input').fill('250');
    await row('Maximum filename length').locator('input').press('Tab');
    await expect.poll(async () => (await saved()).maxFilenameLength).toBe(250);
    await row('Maximum filename length').locator('input').fill('');
    await row('Maximum filename length').locator('input').press('Tab');
    await expect.poll(async () => (await saved()).maxFilenameLength).toBeNull();
    checks.push('Template editors preserve both source forms, reject missing file paths, discard Escape/Cancel drafts, and restore defaults only on Save; optional filename limits still support blank.');

    const originalReferences = await current();
    await navigate('Citation notes');
    await expect(row('Base directory').getByRole('textbox')).toHaveValue('References/Sources');
    for (const name of ['Filename template', 'Title template', 'Body template', 'Note properties']) await expect(row(name)).toBeVisible();
    await row('Base directory').getByRole('textbox').fill('References test');
    await expect.poll(async () => (await saved()).citationNotesBase).toBe('References test');
    expect((await saved()).annotationsBase).toBe(originalReferences.annotationsBase);
    await row('Base directory').getByRole('textbox').fill(originalReferences.citationNotesBase);
    await row('Title template').getByLabel('Edit title template', { exact: true }).click();
    await expect(editor.getByLabel('Template text')).toHaveValue('{{ reference.citation.apaLong | default: reference.title | default: reference.key }}');
    await editor.getByLabel('Template text').fill('{{ reference.title }}');
    await saveEditor();
    expect((await saved()).citationNoteTitleTemplate).toBe('{{ reference.title }}');
    expect((await saved()).headingTemplate).toBe(originalReferences.headingTemplate);
    await row('Title template').getByLabel('Edit title template', { exact: true }).click();
    await editor.getByRole('button', { name: 'Restore defaults' }).click(); await saveEditor();
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await expect(editor.getByLabel('Template text')).toHaveValue('');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.screenshot({ path: join(artifacts, 'settings-citation-notes.png') });
    await navigate('Properties', 'Citation notes');
    await expect(settingsPage.getByRole('table', { name: 'Citation note properties' })).toBeVisible();
    expect(await listRows('zaf-settings-properties').locator('td:first-child .zaf-property-template').allTextContents()).toEqual(['type', 'citation-key', 'zotero-key', 'zotero-link', 'authors', 'title', 'aliases', 'year', 'abstract', 'citation', 'descriptor-tags']);
    await edit('zaf-settings-properties', 5, 'property');
    await editor.getByLabel('Value', { exact: true }).fill('{{ citationNote.title }}'); await saveEditor();
    await expect(settingsPage.getByRole('table', { name: 'Citation note properties' })).toHaveCount(1);
    await expect(listRows('zaf-settings-properties')).toHaveCount(11);
    expect((await saved()).citationNoteProperties[5].template).toBe('{{ citationNote.title }}');
    expect((await saved()).properties).toEqual(originalReferences.properties);
    await edit('zaf-settings-properties', 5, 'property');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await saved()).citationNoteProperties).toEqual(originalReferences.citationNoteProperties);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-reference-properties.png') });
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    expect(await settingsPage.locator('.zaf-property-table-setting').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-reference-properties-narrow.png') });
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    await navigate('Properties');
    const properties = 'zaf-settings-properties';
    const originalProperties = (await current()).properties;
    await add(properties, 'property');
    await editor.getByLabel('Property name', { exact: true }).fill('discarded');
    await editor.locator('.modal-header-button').click();
    expect((await saved()).properties).toEqual(originalProperties);
    await add(properties, 'property');
    await editor.getByLabel('Property name', { exact: true }).fill('settings-test');
    await editor.getByLabel('Value', { exact: true }).fill('{{ reference.title }}');
    await saveEditor();
    await expect(listRows(properties)).toHaveCount(originalProperties.length + 1);
    await listRows(properties).last().getByLabel('Copy property', { exact: true }).click();
    await expect(editor.getByLabel('Property name', { exact: true })).toHaveValue('settings-test-copy');
    await saveEditor();
    await listRows(properties).last().getByLabel('Move property up', { exact: true }).click();
    await expect(listRows(properties).nth(originalProperties.length)).toContainText('settings-test-copy');
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await saved()).properties).toEqual(originalProperties);

    const sampleAnnotationID = await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.catalog.annotations.find(context => context.annotation.zoteroDescriptorTags.list.includes('theory')).zt.stableID, pluginID);
    const exportedProperties = async () => {
      const markdown = await page.evaluate(async ({ id, sampleAnnotationID }) => {
        const plugin = window.app.plugins.plugins[id];
        await plugin.session.ensure('annotations');
        const snapshot = plugin.session.snapshot;
        const annotation = snapshot.catalog.annotations.find(context => context.zt.stableID === sampleAnnotationID);
        if (!annotation) throw new Error('The settings fixture annotation disappeared.');
        await plugin.copyAnnotationNotes([annotation], snapshot, true);
        return require('@electron/remote').clipboard.readText();
      }, { id: pluginID, sampleAnnotationID });
      return parse(markdown.split('---')[1]);
    };
    await navigate('Properties');
    await add(properties, 'property');
    await editor.getByLabel('Property name', { exact: true }).fill('Keyword');
    await editor.getByLabel('Property type').selectOption('list');
    await editor.getByLabel('Value', { exact: true }).fill('{{ annotation.zoteroDescriptorTagsCombined.list }}');
    await expect.poll(async () => parse(await editor.getByLabel('Rendered property value', { exact: true }).innerText())).toEqual(keywordZoteroDescriptorTags);
    await expect(editor.getByLabel('Rendered property name', { exact: true })).toHaveText('Keyword');
    expect(await editor.getByLabel('Rendered property value', { exact: true }).innerText()).toMatch(/^- /);
    expect(parse(await editor.getByLabel('Rendered property', { exact: true }).innerText())).toEqual({ Keyword: keywordZoteroDescriptorTags });
    await saveEditor();
    expect((await exportedProperties()).Keyword).toEqual(keywordZoteroDescriptorTags);
    await listRows(properties).last().getByLabel('Delete property', { exact: true }).click();
    for (const [type, value, expected] of [
      ['text', '00123: [[A note]]', '00123: [[A note]]'],
      ['number', '42', 42], ['checkbox', 'false', false],
      ['date', '2024-02-29', '2024-02-29'], ['datetime', '2024-02-29T12:30', '2024-02-29T12:30'],
      ['list', 'Smith, Jane\n[[A note]]', ['Smith, Jane', '[[A note]]']],
    ]) {
      await add(properties, 'property');
      await editor.getByLabel('Property name', { exact: true }).fill('typed-value');
      await expect(editor.getByLabel('Value format', { exact: true })).toHaveCount(0);
      await expect(editor.getByLabel('Maintain property as', { exact: true })).toHaveCount(0);
      await editor.getByLabel('Property type').selectOption(type);
      await editor.getByLabel('Value', { exact: true }).fill(value);
      await saveEditor();
      expect((await exportedProperties())['typed-value']).toEqual(expected);
      expect((await saved()).properties.at(-1)).toEqual({ name: 'typed-value', type, template: value });
      await listRows(properties).last().getByLabel('Delete property', { exact: true }).click();
    }
    await add(properties, 'property');
    await editor.getByLabel('Property name', { exact: true }).fill('tags');
    await expect(editor.getByLabel('Property type')).toHaveValue('tags');
    await editor.getByLabel('Value', { exact: true }).fill('two words\nsecond');
    await settingsPage.screenshot({ path: join(artifacts, 'typed-property-editor.png') });
    await saveEditor();
    expect((await exportedProperties()).tags).toEqual(['two-words', 'second']);
    await listRows(properties).last().getByLabel('Delete property', { exact: true }).click();
    checks.push('One Property type and Value editor exports Text, List, Number, Checkbox, Date, Date & time, and descriptor tags with automatic quoting and no YAML or scalar/list mode.');
    await navigate('References workbench');
    const originalAnnotationColumns = (await saved()).annotationWorkbenchColumns;
    await expect(listRows('zaf-settings-columns')).toHaveCount(7);
    await expect(row('Default grouping')).toHaveCount(0);
    await row('Default reference fields').getByRole('combobox').selectOption('everything');
    await expect(row('Default search engine').getByRole('combobox')).toHaveValue('zotero');
    await row('Default search engine').getByRole('combobox').selectOption('snapshot');
    await expect(row('Default reference fields').getByRole('combobox')).toHaveValue('titleCreatorYear');
    await edit('zaf-settings-columns', 0, 'column');
    await expect(editor.getByLabel('Content', { exact: true }).locator('option')).toHaveText(['Text', 'Number', 'Color', 'List']);
    await editor.getByLabel('Width preference').selectOption('compact');
    await saveEditor();
    expect((await saved()).referenceWorkbenchColumns[0].widthPreference).toBe('compact');
    expect((await saved()).annotationWorkbenchColumns).toEqual(originalAnnotationColumns);
    await edit('zaf-settings-columns', 0, 'column');
    await editor.getByLabel('Width preference').selectOption('short'); await saveEditor();
    await settingsPage.screenshot({ path: join(artifacts, 'settings-references-workbench.png') });
    checks.push('References workbench settings expose seven text columns and independent search defaults, share the column editor, and preserve annotation configuration.');

    await navigate('Annotations workbench');
    await row('Default search target').getByRole('combobox').selectOption('annotations');
    await expect.poll(async () => (await saved()).annotationWorkbenchSearchTarget).toBe('annotations');
    await row('Default reference fields').getByRole('combobox').selectOption('everything');
    await expect(row('Default search engine').getByRole('combobox')).toHaveValue('zotero');
    await expect.poll(async () => (await saved()).annotationWorkbenchSearchEngine).toBe('zotero');
    await row('Default search engine').getByRole('combobox').selectOption('snapshot');
    await expect(row('Default reference fields').getByRole('combobox')).toHaveValue('titleCreatorYear');
    await expect.poll(async () => (await saved()).annotationWorkbenchReferenceMode).toBe('titleCreatorYear');
    await row('Default search target').getByRole('combobox').selectOption('references');
    const threshold = row('Bulk opening warning threshold').locator('input');
    await threshold.fill('25'); await threshold.press('Tab');
    await expect.poll(async () => (await saved()).bulkOpenWarningThreshold).toBe(25);
    await threshold.fill('-1'); await threshold.press('Tab');
    expect((await saved()).bulkOpenWarningThreshold).toBe(25);
    await threshold.fill('50'); await threshold.press('Tab');
    await row('Default grouping').getByRole('combobox').selectOption('reference');
    const autoCreate = row('Automatically create missing annotation notes').locator('.checkbox-container');
    if ((await current()).autoCreateAnnotationNote) await autoCreate.click();
    const columns = 'zaf-settings-columns';
    await expect(listRows(columns)).toHaveCount(7);
    for (const content of ['has-image', 'image', 'highlight-or-image', 'text-or-image', 'text']) {
      await edit(columns, 1, 'column');
      await editor.getByLabel('Content', { exact: true }).selectOption(content);
      if (['image', 'highlight-or-image', 'text-or-image'].includes(content)) await editor.getByLabel('Image size', { exact: true }).fill('160');
      if (content === 'text') {
        await editor.getByLabel('Width preference').selectOption('short');
        await editor.getByLabel('Text format').selectOption('plain');
        await editor.getByLabel('Wrap text').click();
        await editor.getByLabel('LiquidJS template').fill('{{ annotation.highlight }}\n{{ reference.title }}');
      }
      await saveEditor();
      expect((await saved()).annotationWorkbenchColumns[1].content).toBe(content);
      await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
      if (content === 'has-image') await expect.poll(async () => (await page.locator('.tabulator-row .tabulator-cell[tabulator-field=c1]').allTextContents()).map(text => text.trim())).toContain('Y');
      if (['image', 'highlight-or-image', 'text-or-image'].includes(content)) await expect(page.locator('.zaf-workbench .zaf-image-thumbnail').first()).toHaveCSS('height', '160px');
    }
    for (const [index, width] of [[0, 'compact'], [2, 'default'], [6, 'long']]) {
      await edit(columns, index, 'column'); await editor.getByLabel('Width preference').selectOption(width); await saveEditor();
    }
    await listRows(columns).nth(1).getByLabel('Copy column', { exact: true }).click();
    await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Annotation copy');
    await expect(editor.getByLabel('Width preference')).toHaveValue('short');
    await expect(editor.getByLabel('Wrap text')).toHaveClass(/is-enabled/);
    await saveEditor();
    await listRows(columns).nth(2).getByLabel('Move column up', { exact: true }).click();
    await expect(listRows(columns).nth(1)).toContainText('Annotation copy');
    await listRows(columns).nth(1).getByLabel('Delete column', { exact: true }).click();
    await expect.poll(async () => (await saved()).annotationWorkbenchColumns.map(column => column.widthPreference)).toEqual(['compact', 'short', 'default', 'default', 'short', 'short', 'long']);
    await add('zaf-settings-search-fields', 'search field');
    await editor.getByLabel('Name', { exact: true }).fill('Custom');
    await editor.getByLabel('LiquidJS template').fill('{{ reference.title | upcase }}');
    await saveEditor();
    expect((await saved()).annotationWorkbenchSearchFields[0]).toEqual({ name: 'Custom', template: '{{ reference.title | upcase }}' });
    await row('Restore additional hidden search fields').getByRole('button').click();
    await expect.poll(async () => (await saved()).annotationWorkbenchSearchFields).toEqual([]);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-workbench.png') });
    await edit(columns, 1, 'column');
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await editor.getByLabel('LiquidJS template').scrollIntoViewIfNeeded();
    const saveBox = await editor.getByRole('button', { name: 'Save', exact: true }).boundingBox();
    expect(saveBox.y + saveBox.height).toBeLessThan(720);
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-column-narrow.png') });
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    checks.push('Workbench controls validate and persist; column content modes render correctly, copy/reorder preserve width and wrapping, hidden fields restore, and the column editor keeps Save visible at narrow widths.');

    await navigate('Properties');
    await add(properties, 'property');
    await editor.getByLabel('Property name', { exact: true }).fill('keywords');
    await editor.getByLabel('Property type').selectOption('list');
    await editor.getByLabel('Value', { exact: true }).fill('{{ annotation.zoteroDescriptorTagsCombined.list }}');
    await saveEditor();
    await navigate('Global filters');
    const exclusions = 'zaf-filters-zoteroDescriptorTags';
    await settingsPage.locator(`.${exclusions} .zaf-exclusions-header`).getByLabel('Add filter', { exact: true }).click();
    await editor.getByLabel('Value', { exact: true }).fill('/[/');
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor.getByLabel('Value', { exact: true }).fill('/^theory$/');
    await saveEditor();
    expect((await exportedProperties()).keywords).not.toContain('theory');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-exclusions.png') });
    await listRows(exclusions).last().getByLabel('Delete filter').click();
    expect((await exportedProperties()).keywords).toContain('theory');
    checks.push('Exclusion editor validation prevents invalid regex saves; mandatory source exclusions govern explicit property mappings.');

    await navigate('Images and attachments');
    const locations = settingsPage.getByRole('radiogroup', { name: 'Asset location', exact: true });
    const parent = locations.getByRole('radio', { name: 'Save in subdirectory of asset parent', exact: true });
    const vaultDirectory = locations.getByRole('radio', { name: 'Save in vault directory', exact: true });
    await expect(parent).toBeChecked(); await expect(vaultDirectory).not.toBeChecked();
    await expect(row('Asset subdirectory').getByRole('textbox')).toHaveValue('_assets');
    await expect(row('Vault asset directory')).toBeVisible();
    await vaultDirectory.check();
    await expect.poll(async () => (await saved()).assetLocation).toBe('vault');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-asset-location-vault.png') });
    await parent.check();
    await expect.poll(async () => (await saved()).assetLocation).toBe('parent');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-asset-location-parent.png') });
    await expect(settingsPage.locator('textarea:visible')).toHaveCount(0);
    await row('Missing images').getByRole('combobox').selectOption('export');
    await expect.poll(async () => (await saved()).missingImagePolicy).toBe('export');
    await row('Missing images').getByRole('combobox').selectOption('abort');
    await home();
    const search = settingsPage.getByPlaceholder(/Search settings/);
    await search.fill('Block ID template');
    await expect(settingsPage.getByText('Block ID template', { exact: true })).toBeVisible();
    await search.fill('');
    await home();
    checks.push('Obsidian global settings search finds a template inside a subpage.');
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await settingsPage.screenshot({ path: join(artifacts, 'settings-home-narrow.png') });
    expect(await root.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  } catch (error) {
    console.error('Settings check failed:', error);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-failure.png') }).catch(() => {});
    console.error('Settings DOM:', await settingsPage.locator('body').innerText());
    throw error;
  } finally {
    if (settingsPage === page) await page.evaluate(() => window.app.setting.close()); else if (!settingsPage.isClosed()) await settingsPage.close();
  }
}
