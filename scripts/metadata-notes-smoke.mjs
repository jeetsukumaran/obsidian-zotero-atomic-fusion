import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { openPreviewPicker, selectPreviewInput } from './preview-input-helper.mjs';

/** Verify first-class note configuration and direct generation in an isolated vault. */
export async function verifyMetadataNotes({ page, context, pluginID, vault, artifacts, checks, records }) {
  records.find(record => record.key === 'NOANNOT1').data.tags = [{ tag: '~Method > natural experiment : compares populations' }];
  await page.evaluate(async id => { await window.app.plugins.plugins[id].session.refresh(); }, pluginID);
  const initialNotes = await page.evaluate(() => window.app.vault.getMarkdownFiles().map(file => file.path).sort());
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let ui = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) ui = candidate;
  ui.setDefaultTimeout(15000);
  await ui.setViewportSize({ width: 1300, height: 1000 });
  const row = name => ui.locator('.setting-item:visible').filter({ has: ui.locator('.setting-item-name').getByText(name, { exact: true }) }).last();
  const previewInput = () => ui.locator('.zaf-preview-input:visible').last();
  const editor = () => ui.locator('.zaf-settings-editor:visible').last();
  const home = async () => {
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const save = async () => { await editor().getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor()).toHaveCount(0); };
  const expectSeparated = async (first, second) => {
    const [above, below] = await Promise.all([first.boundingBox(), second.boundingBox()]);
    // Leave room for both focused control outlines, not just nonoverlapping boxes.
    expect(below.y - above.y - above.height).toBeGreaterThanOrEqual(8);
  };
  const relation = (origin, destination) => row(`${origin} notes → ${destination} notes`);
  const frontmatter = async path => parse((await readFile(join(vault, path), 'utf8')).split('---\n')[1]);
  const exists = path => page.evaluate(path => !!window.app.vault.getAbstractFileByPath(path), path);
  const selectPreview = (container, name, query = name) => selectPreviewInput(ui, container, name, query);
  const verifyNoteSettings = async (name, key) => {
    await home(); await row(name).click();
    const before = await page.evaluate(({ id, key }) => window.app.plugins.plugins[id].settings[key], { id: pluginID, key });
    const persistedBefore = (await saved())[key];
    const groups = await page.evaluate(({ id, name }) => {
      const notes = window.app.plugins.plugins[id].settingsTab.getSettingDefinitions().find(item => item.type === 'group' && item.heading === 'Notes');
      return notes.items.find(item => item.name === name).items.filter(item => item.type === 'group').map(item => ({ heading: item.heading, names: item.items.map(field => field.name) }));
    }, { id: pluginID, name });
    expect(groups.map(group => group.heading)).toEqual(['Filters', 'Destination', 'Content', 'Properties', 'Links and related notes']);
    expect(groups[1].names).toEqual(['Base directory', 'Filename template']);
    expect(groups[2].names).toContain('Title template');
    await expect(row('Base directory').getByRole('textbox')).toHaveValue(before.baseDirectory);
    for (const field of ['Filename template', 'Title template', 'Body template']) await expect(row(field).getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
    for (const field of ['Inclusion filters', 'Exclusion filters']) await expect(row(field)).toBeVisible();
    await expect(previewInput()).toHaveCount(1);
    await expect(row('Check generation rules').locator('[aria-label="Generation rules check result"]')).toBeHidden();
    await expect(ui.getByLabel('Add property', { exact: true })).toBeVisible();
    const relationships = ui.getByRole('table', { name: 'Links and related notes', exact: true });
    await expect(relationships).toBeVisible();
    await expect(relationships.getByRole('checkbox')).toHaveCount(12);
    await expect(ui.getByRole('button', { name: 'Use classifier preset', exact: true })).toHaveCount(0);
    await ui.evaluate(() => document.fonts.ready);
    await expect(ui.getByRole('button', { name: 'Find record…', exact: true })).toBeEnabled();
    await expect(previewInput()).not.toContainText('Active input');
    await expect(previewInput()).not.toContainText('Previews do not write notes.');
    await expect(previewInput().locator('.zaf-preview-input-summary')).toHaveClass(/is-selected/);
    await expect(previewInput().getByRole('status')).not.toContainText('My library');
    const picker = await openPreviewPicker(ui);
    expect(await picker.locator('.suggestion-item').allTextContents()).not.toEqual(expect.arrayContaining([expect.stringContaining('My library')]));
    await picker.getByRole('textbox').press('Escape');
    await expect(picker).toBeHidden();
    await expect(row('Base directory').getByLabel('Base directory result')).not.toBeEmpty();
    await ui.screenshot({ path: join(artifacts, `${key}-settings.png`), animations: 'disabled' });
    expect(await page.evaluate(({ id, key }) => window.app.plugins.plugins[id].settings[key], { id: pluginID, key })).toEqual(before);
    expect((await saved())[key]).toEqual(persistedBefore);
  };

  await expect(row('Shared link profiles')).toHaveCount(0);
  const metadataPages = ['Descriptor notes', 'Collection notes', 'Relationship link property names'];
  for (const name of metadataPages) await expect(row(name)).toBeVisible();
  await expect(ui.locator('.zaf-settings').getByText('Metadata', { exact: true })).toHaveCount(0);
  await expect(row('Metadata property link names')).toHaveCount(0);
  const groups = await page.evaluate(id => window.app.plugins.plugins[id].settingsTab.getSettingDefinitions()
    .filter(item => item.type === 'group')
    .map(group => ({ heading: group.heading, items: (group.items ?? []).map(item => ({ type: item.type, name: item.name })) })), pluginID);
  expect(groups.find(group => group.heading === 'Notes').items.map(item => item.name)).toEqual([
    'Citation notes', 'Comment notes', 'Annotation notes', 'Descriptor notes', 'Collection notes', 'Relationship link property names',
  ]);
  expect(groups.find(group => group.heading === 'Policies').items.map(item => item.name)).toEqual(['Global filters', 'Error handling', 'Images and attachments']);
  await row('Relationship link property names').scrollIntoViewIfNeeded();
  await ui.screenshot({ path: join(artifacts, 'settings-home-metadata.png') });
  for (const kind of ['Descriptor', 'Collection']) {
    await home(); await row(kind === 'Descriptor' ? 'Descriptor notes' : 'Collection notes').click();
    for (const field of ['Filename template', 'Title template']) for (const [width, zoom] of [[1300, 1], [780, 1.33]]) {
      await ui.setViewportSize({ width, height: 900 });
      await ui.evaluate(zoom => require('electron').webFrame.setZoomFactor(zoom), zoom);
      await row(field).getByRole('button', { name: 'Edit', exact: true }).click();
      const expression = editor().getByLabel('Expression type', { exact: true });
      const source = editor().getByLabel('Template source', { exact: true });
      const artifact = `${kind.toLowerCase()}-${field.replaceAll(' ', '-')}-spacing-${width}`;
      await expression.focus();
      await ui.screenshot({ path: join(artifacts, `${artifact}-expression.png`) });
      await expectSeparated(expression, source);
      await expression.selectOption('regex'); await expression.selectOption('template');
      await source.focus();
      await ui.screenshot({ path: join(artifacts, `${artifact}-source.png`) });
      await expectSeparated(expression, source);
      await source.selectOption('file');
      await expectSeparated(source, editor().getByLabel('Template note path', { exact: true }));
      await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
      await ui.evaluate(() => require('electron').webFrame.setZoomFactor(1));
    }
  }
  await ui.setViewportSize({ width: 1300, height: 1000 });
  checks.push('Descriptor and Collection filename/title editors separate Expression type, Template source, and file-path controls on opening and after mode changes, including focused controls at 133% zoom.');
  await verifyNoteSettings('Descriptor notes', 'descriptorNotes');
  await verifyNoteSettings('Collection notes', 'collectionNotes');
  checks.push('Descriptor and Collection settings expose independent directory, filename, title, body, and property editors, with Filters before Destination and live library previews.');
  const beforeCustom = await saved();
  // Load a large tag set through the fixture server, then restore it before generation checks.
  const reference = records.find(record => record.key === 'NOANNOT1'), originalZoteroDescriptorTags = reference.data.tags;
  reference.data.tags = [...originalZoteroDescriptorTags, ...Array.from({ length: 2400 }, (_, index) => ({ tag: `Zoology specimen ${index}` }))];
  await home(); await row('Descriptor notes').click();
  await previewInput().getByRole('button', { name: 'Reload library', exact: true }).click();
  await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].settingsTab.context.previews.options('descriptor').length, pluginID)).toBeGreaterThan(2400);
  const selectedBeforeSearch = await previewInput().getByRole('status').innerText();
  let picker = await openPreviewPicker(ui);
  expect(await picker.locator('.suggestion-item').count()).toBeLessThan(2400);
  const search = picker.getByRole('textbox', { name: 'Find preview record', exact: true });
  await search.fill('no-such-preview-record');
  await expect(picker).toContainText('No matching library records.');
  await search.press('Escape');
  await expect(picker).toBeHidden();
  await expect(previewInput().getByRole('status')).toHaveText(selectedBeforeSearch);
  await expect(ui.getByRole('button', { name: 'Find record…', exact: true })).toBeFocused();
  picker = await openPreviewPicker(ui);
  await picker.getByRole('textbox').fill('zlgsp2399');
  await expect(picker.locator('.suggestion-item')).toHaveCount(1);
  await expect(picker.locator('.suggestion-item')).toHaveText('Zoology specimen 2399');
  await ui.screenshot({ path: join(artifacts, 'preview-input-fuzzy-search.png'), animations: 'disabled' });
  await picker.getByRole('textbox').press('Enter');
  await expect(picker).toBeHidden();
  await expect(previewInput().getByRole('status')).toHaveText('Zoology specimen 2399');
  await expect(row('Title template').getByLabel('Title template result')).toHaveText('Zoology specimen 2399');
  await selectPreviewInput(ui, ui, 'Zoology specimen 2398', 'zlgsp2398');
  await home(); await row('Descriptor notes').click();
  await expect(previewInput().getByRole('status')).toHaveText('Zoology specimen 2398');
  await expect(ui.getByRole('button', { name: 'Custom text…', exact: true })).toBeVisible();
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await editor().getByLabel('Expression type', { exact: true }).selectOption('regex');
  await editor().getByLabel('Regex pattern', { exact: true }).fill('^Zoology specimen ');
  await editor().getByLabel('Replacement', { exact: true }).fill('Specimen ');
  await editor().getByLabel('When there is no match', { exact: true }).selectOption('unchanged');
  const validationStart = Date.now();
  await editor().getByRole('button', { name: 'Validate library', exact: true }).click();
  const validation = ui.locator('.zaf-library-validation-modal:visible');
  await expect(validation.getByText(/records validated/)).toBeVisible({ timeout: 120000 });
  const validationSeconds = ((Date.now() - validationStart) / 1000).toFixed(1);
  const validationTable = validation.getByRole('table', { name: 'Library validation results' });
  await expect(validationTable.locator('tbody tr')).toHaveCount(50);
  await expect(validation.locator('.zaf-review-pagination')).toContainText('1–50 of');
  await validation.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(validation.locator('.zaf-review-pagination')).toContainText('51–100 of');
  const heading = validationTable.getByRole('button', { name: 'Descriptor tag', exact: true });
  const headerStyle = await heading.evaluate(node => ({ background: getComputedStyle(node).backgroundColor, shadow: getComputedStyle(node).boxShadow }));
  expect(headerStyle).toEqual({ background: 'rgba(0, 0, 0, 0)', shadow: 'none' });
  await heading.focus(); await heading.press('Enter');
  await expect(validationTable.getByRole('columnheader', { name: 'Descriptor tag' })).toHaveAttribute('aria-sort', 'descending');
  await expect(heading).toBeFocused();
  await expect(validation.locator('.zaf-review-pagination')).toContainText('1–50 of');
  await ui.screenshot({ path: join(artifacts, 'library-validation-sortable-header.png') });
  await validation.getByRole('button', { name: 'Close', exact: true }).click();
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  checks.push(`Library validation uses shared sortable review tables and paginates more than 2400 records (${validationSeconds}s).`);
  reference.data.tags = originalZoteroDescriptorTags;
  await previewInput().getByRole('button', { name: 'Reload library', exact: true }).click();
  await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].settingsTab.context.previews.options('descriptor').length, pluginID)).toBeLessThan(2400);
  await selectPreview(ui, selectedBeforeSearch);
  checks.push('The shared fuzzy picker searches more than 2400 descriptor tags without rendering the full list, supports no-match and Escape without changing selection, selects by keyboard or mouse, and retains the selected preview.');
  for (const [kind, name, text, title, path] of [
    ['descriptor', 'Descriptor notes', 'Custom research topic', 'Custom research topic', 'References/Descriptors/Custom research topic.md'],
    ['collection', 'Collection notes', 'Research/Projects/Islands', 'Islands', 'References/Collections/Research/Projects/Islands.md'],
  ]) {
    await home(); await row(name).click();
    const original = await previewInput().getByRole('status').innerText();
    const customButton = ui.getByRole('button', { name: 'Custom text…', exact: true });
    await customButton.click();
    const custom = ui.getByRole('textbox', { name: kind === 'descriptor' ? 'Custom descriptor tag text' : 'Custom collection path', exact: true });
    await expect(custom).toBeFocused();
    await expect(custom).toHaveClass(/is-selected/);
    await expect(row('Check generation rules').locator('[aria-label="Generation rules check result"]')).toBeHidden();
    await expect(row('Filename template')).toContainText('Enter a custom');
    await expect(row('Check generation rules').getByRole('button', { name: 'Check selected input', exact: true })).toBeDisabled();
    await custom.fill(text);
    await expect(row('Filename template').getByLabel('Filename template result')).toHaveText(path);
    await expect(row('Title template').getByLabel('Title template result')).toHaveText(title);
    await expect(row('Body template').getByLabel('Body template result')).toContainText(`# ${title}`);
    await expect(row('Note preview').getByLabel('Complete note preview')).toContainText(path);
    await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor().getByLabel('Predicted result', { exact: true })).toHaveText(path);
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    const titleProperty = ui.locator('.zaf-settings-entry').filter({ has: ui.getByText('title', { exact: true }) });
    await titleProperty.getByLabel('Edit property', { exact: true }).click();
    await expect(editor().getByLabel('Rendered property value', { exact: true })).toHaveText(title);
    await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
    await ui.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await expect(customButton).toHaveAttribute('aria-pressed', 'true');
    await home(); await row(name).click();
    await previewInput().scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, `${kind}-custom-preview.png`), animations: 'disabled' });
    await ui.setViewportSize({ width: 780, height: 720 });
    const inputBounds = await custom.boundingBox();
    expect(inputBounds.x).toBeGreaterThanOrEqual(0); expect(inputBounds.x + inputBounds.width).toBeLessThanOrEqual(780);
    await ui.screenshot({ path: join(artifacts, `${kind}-custom-preview-narrow.png`), animations: 'disabled' });
    await ui.setViewportSize({ width: 1300, height: 1000 });
    await selectPreview(ui, original);
    await expect(custom).toBeHidden();
    await expect(row('Check generation rules').getByRole('button', { name: 'Check selected input', exact: true })).toBeEnabled();
    await customButton.click(); await expect(custom).toHaveValue(text);
    await selectPreview(ui, original);
  }
  for (const [kind, name] of [['citation', 'Citation notes'], ['annotation', 'Annotation notes'], ['comment', 'Comment notes'], ['citation', 'Images and attachments']]) {
    await home(); await row(name).click();
    await expect(ui.getByRole('button', { name: 'Custom text…', exact: true })).toHaveCount(0);
    const choices = await page.evaluate(({ id, kind }) => window.app.plugins.plugins[id].settingsTab.context.previews.options(kind), { id: pluginID, kind });
    if (choices.length) {
      const original = await previewInput().getByRole('status').innerText();
      await selectPreview(ui, choices.at(-1).label, choices.at(-1).label.split(' · ').at(-1));
      await expect(previewInput().getByRole('status')).toHaveText(choices.at(-1).label);
      await selectPreview(ui, original, original.split(' · ').at(-1));
    } else await expect(ui.getByRole('button', { name: 'Find record…', exact: true })).toBeDisabled();
  }
  await home(); await row('Relationship link property names').click();
  await relation('Descriptor', 'Citation').getByRole('button', { name: 'Edit', exact: true }).click();
  const libraryInput = await editor().locator('.zaf-preview-input').getByRole('status').innerText();
  await editor().getByRole('button', { name: 'Custom text…', exact: true }).click();
  await expect(editor().locator('.zaf-inline-preview').first()).toContainText('Choose a library record');
  await selectPreview(editor(), libraryInput);
  await expect(editor().getByLabel('Forward link preview', { exact: true })).not.toBeEmpty();
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await saved()).toEqual(beforeCustom);
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().map(file => file.path).sort())).toEqual(initialNotes);
  checks.push('Custom descriptor tag/Collection text feeds shared field, editor, property and complete-note previews; selection survives navigation without saving settings or writing notes, fits narrow windows, and real-record-only checks remain explicit.');
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    Object.assign(plugin.settings.descriptorNotes, {
      baseDirectory: 'Classifiers',
      filenameTemplate: "{{ zoteroDescriptorTag.name | split: ' > ' | first | remove: '~' }}/{{ zoteroDescriptorTag.name | split: ' > ' | last | split: ' : ' | first }}",
      titleTemplate: "{{ zoteroDescriptorTag.name | split: ' > ' | last | split: ' : ' | first }}",
      properties: [{ name: 'title', type: 'text', template: '{{ descriptorNote.title }}', ifExists: 'overwrite' },
        { name: 'aliases', type: 'list', template: '{{ descriptorNote.title }}', ifExists: 'append' }],
    });
    await plugin.saveSettings(); plugin.settingsTab.update();
  }, pluginID);
  await home(); await row('Descriptor notes').click();
  await ui.getByRole('button', { name: 'Custom text…', exact: true }).click();
  await ui.getByRole('textbox', { name: 'Custom descriptor tag text', exact: true }).fill('~Concept > imagined islands : predicts');
  await expect(row('Filename template').getByLabel('Filename template result')).toHaveText('Classifiers/Concept/imagined islands.md');
  await selectPreview(ui, '~Concept > islands : supports');
  await expect(row('Base directory').getByLabel('Base directory result')).toHaveText('Classifiers');
  await expect(row('Filename template').getByLabel('Filename template result')).toHaveText('Classifiers/Concept/islands.md');
  await expect(row('Title template').getByLabel('Title template result')).toHaveText('islands');
  await expect(row('Body template').getByLabel('Body template result')).toContainText('# islands');
  await row('Base directory').getByRole('textbox').fill('Classifier drafts');
  await expect(row('Filename template').getByLabel('Filename template result')).toHaveText('Classifier drafts/Concept/islands.md');
  await row('Base directory').getByRole('textbox').fill('Classifiers');
  await expect.poll(async () => (await saved()).descriptorNotes.baseDirectory).toBe('Classifiers');
  await previewInput().scrollIntoViewIfNeeded();
  await ui.screenshot({ path: join(artifacts, 'tag-note-settings.png'), animations: 'disabled' });
  const alias = ui.locator('.zaf-settings-entry').filter({ has: ui.getByText('aliases', { exact: true }) });
  await expect(alias).toContainText('append');
  await alias.getByLabel('Edit property', { exact: true }).click();
  await expect(editor().getByLabel('Property type', { exact: true })).toHaveValue('list');
  await expect(editor().getByLabel('If property exists', { exact: true })).toHaveValue('append');
  await ui.screenshot({ path: join(artifacts, 'tag-property-append-policy.png') });
  await save();
  expect((await saved()).descriptorNotes.properties.find(property => property.name === 'aliases').ifExists).toBe('append');
  await ui.getByLabel('Add property', { exact: true }).click();
  await expect(editor().getByLabel('Property type', { exact: true })).toHaveValue('text');
  await expect(editor().getByLabel('If property exists', { exact: true })).toHaveValue('overwrite');
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await home(); await row('Descriptor notes').click();
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('Classifiers/Concept/islands.md');
  await expect(editor().getByLabel('Example input', { exact: true })).toHaveCount(0);
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await selectPreview(ui, '~Method > natural experiment : compares populations');
  await expect(row('Filename template').getByLabel('Filename template result')).toHaveText('Classifiers/Method/natural experiment.md');
  await expect(row('Title template').getByLabel('Title template result')).toHaveText('natural experiment');
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toHaveText('Classifiers/Method/natural experiment.md');
  await ui.setViewportSize({ width: 780, height: 720 });
  const button = await editor().getByRole('button', { name: 'Save', exact: true }).boundingBox();
  expect(button).not.toBeNull();
  expect(button.y + button.height).toBeLessThanOrEqual(720);
  expect(await editor().evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await ui.screenshot({ path: join(artifacts, 'tag-note-filename-narrow.png') });
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await ui.setViewportSize({ width: 1300, height: 1000 });
  await selectPreview(ui, '~Concept > islands : supports');
  checks.push('Descriptor tag templates create hierarchical paths, preserve alias append policies, and render real filename previews in a narrow dialog.');

  await home(); await row('Collection notes').click();
  await selectPreview(ui, 'Ecology/Island biogeography');
  await expect(row('Title template').getByLabel('Title template result')).toHaveText('Island biogeography');
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('References/Collections/Ecology/Island biogeography.md');
  await ui.screenshot({ path: join(artifacts, 'collection-note-filename-preview.png') });
  await editor().getByLabel('Template text').fill('{{ collection.name }}');
  await save();
  expect((await saved()).collectionNotes.filenameTemplate).toBe('{{ collection.name }}');
  expect((await saved()).descriptorNotes.baseDirectory).toBe('Classifiers');
  await verifyNoteSettings('Collection notes', 'collectionNotes');
  await verifyNoteSettings('Descriptor notes', 'descriptorNotes');
  checks.push('Collection note templates persist independently and preview full collection hierarchy.');

  for (const [name, key, label, field, include, excludeField, excludePredicate, exclude] of [
    ['Descriptor notes', 'descriptorNotes', 'Descriptor note', 'zoteroDescriptorTag', '/^~Concept >/i', 'zoteroDescriptorTag', 'contains', 'excluded-topic'],
    ['Collection notes', 'collectionNotes', 'Collection note', 'fullPathName', '/^Ecology\\//', 'name', 'equals', '/^ISLAND BIOGEOGRAPHY$/i'],
  ]) {
    if (key === 'descriptorNotes') await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      plugin.settings.descriptorNotes.filters.exclusions = { enabled: false, rules: [{ field: 'zoteroDescriptorTag', predicate: 'contains', value: '/[/' }] };
      await plugin.saveSettings(); plugin.settingsTab.update();
    }, pluginID);
    await home(); await row(name).click();
    const add = mode => ui.locator(`.zaf-${mode}-header:visible`).getByLabel('Add filter', { exact: true }).click();
    await expect(ui.getByRole('checkbox', { name: `${label} inclusion filters enabled`, exact: true })).toBeChecked();
    const exclusionsEnabled = ui.getByRole('checkbox', { name: `${label} exclusion filters enabled`, exact: true });
    if (key === 'descriptorNotes') {
      await expect(exclusionsEnabled).not.toBeChecked();
      await exclusionsEnabled.click();
      await expect(exclusionsEnabled).not.toBeChecked();
      expect((await saved()).descriptorNotes.filters.exclusions.enabled).toBe(false);
    } else await expect(exclusionsEnabled).toBeChecked();
    await add('inclusions');
    await expect(editor().getByLabel('Filter rule result', { exact: true })).toHaveCount(0);
    await editor().getByLabel('Field', { exact: true }).selectOption(field);
    await editor().getByLabel('Value', { exact: true }).fill('/[/');
    await expect(editor().getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor().getByLabel('Value', { exact: true }).fill(include);
    await save();
    await ui.locator('.zaf-inclusions-rule:visible').first().getByLabel('Edit filter', { exact: true }).click();
    await expect(editor().getByLabel('Field', { exact: true })).toHaveValue(field);
    await expect(editor().getByLabel('Value', { exact: true })).toHaveValue(include);
    await editor().getByLabel('Predicate', { exact: true }).selectOption('is-not-empty');
    await expect(editor().getByLabel('Value', { exact: true })).toHaveCount(0);
    await editor().getByLabel('Predicate', { exact: true }).selectOption('contains');
    await editor().getByLabel('Value', { exact: true }).fill(include);
    await save();
    if (key === 'descriptorNotes') {
      await add('inclusions');
      await editor().getByLabel('Value', { exact: true }).fill('/^~Method >/i');
      await save();
    }
    if (key === 'descriptorNotes') {
      await ui.locator('.zaf-exclusions-rule:visible').first().getByLabel('Edit filter', { exact: true }).click();
      await expect(editor().locator('.zaf-error')).toContainText('Invalid filter regex');
      await expect(editor().getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    } else await add('exclusions');
    await expect(editor().getByLabel('Filter rule result', { exact: true })).toHaveCount(0);
    await editor().getByLabel('Field', { exact: true }).selectOption(excludeField);
    await editor().getByLabel('Predicate', { exact: true }).selectOption(excludePredicate);
    await editor().getByLabel('Value', { exact: true }).fill(exclude);
    await ui.screenshot({ path: join(artifacts, `${key}-exclusion-filter-editor.png`), animations: 'disabled' });
    await save();
    if (key === 'descriptorNotes') await exclusionsEnabled.check();
    await expect.poll(async () => (await saved())[key].filters.exclusions.enabled).toBe(true);
    const enabled = ui.getByRole('checkbox', { name: `${label} inclusion filters enabled`, exact: true });
    await enabled.uncheck();
    await expect.poll(async () => (await saved())[key].filters.inclusions.enabled).toBe(false);
    await enabled.check();
    await expect.poll(async () => (await saved())[key].filters.inclusions.enabled).toBe(true);
    expect((await saved())[key].filters.exclusions.rules).toEqual([{ field: excludeField, predicate: excludePredicate, value: exclude }]);
    await expect(ui.locator('.zaf-inclusions-rule, .zaf-exclusions-rule').getByLabel('Filter rule result', { exact: true })).toHaveCount(0);
    await selectPreview(ui, key === 'descriptorNotes' ? '~Concept > islands : supports' : 'Ecology/Island biogeography');
    await expect(ui.locator('.notice:visible')).toHaveCount(0, { timeout: 10000 });
    await ui.mouse.move(5, 5);
    await expect(ui.locator('.tooltip:visible')).toHaveCount(0);
    await ui.screenshot({ path: join(artifacts, `${key}-filters.png`), animations: 'disabled' });
  }
  checks.push('Descriptor and Collection filter dialogs and saved rules omit single-record results; both filter groups validate and persist text/regex rules and enabled states.');

  await home(); await row('Relationship link property names').click();
  const rows = (await saved()).noteRelationships;
  expect(rows).toHaveLength(18);
  for (const entry of rows) expect([entry.forwardLink, entry.createDestination, entry.backlink]).toEqual([entry.destination !== 'collection', false, entry.destination !== 'collection']);
  await relation('Annotation', 'Descriptor').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Forward link property', { exact: true })).toHaveValue('semantic-descriptors');
  await editor().getByLabel('Backlink display text', { exact: true }).fill('{{ zoteroDescriptorTag.name }}');
  await expect(editor().getByLabel('Forward link preview', { exact: true })).toContainText('[[Classifiers/Concept/islands]]');
  expect(parse(await editor().getByLabel('Forward link preview', { exact: true }).innerText())).toEqual({ 'semantic-descriptors': ['[[Classifiers/Concept/islands]]'] });
  await expect(editor().getByLabel('Backlink preview', { exact: true })).toContainText('|~Concept > islands : supports]]');
  await expect(editor().getByLabel('Example descriptor tag name', { exact: true })).toHaveCount(0);
  await selectPreview(editor(), 'Species richness across islands');
  await expect(editor().getByLabel('Forward link preview', { exact: true })).toContainText('has no matching destination');
  await selectPreview(editor(), 'Diversity depends on isolation.');
  await expect(editor().getByLabel('Backlink preview', { exact: true })).toContainText('|~Concept > islands : supports]]');
  await editor().getByLabel('Backlink preview', { exact: true }).scrollIntoViewIfNeeded();
  await ui.screenshot({ path: join(artifacts, 'raw-tag-link-label-preview.png') });
  await save();
  await ui.screenshot({ path: join(artifacts, 'note-relationship-settings.png') });
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().map(file => file.path).sort())).toEqual(initialNotes);
  checks.push('All 18 relationships default to disabled missing-note creation and enable links except to Collection notes; central editors configure property names and display text while note-type settings control creation choices.');
  if (ui === page) await page.evaluate(() => window.app.setting.close()); else await ui.close();

  records.find(record => record.key === 'ANNOT001').data.tags.push({ tag: '~Concept > excluded-topic : omits' }, { tag: '~Other > outside-inclusions : omits' });

  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    Object.assign(plugin.settings, { annotationsBase: 'Annotations', filenameTemplate: '{{ annotation.key }}', importImages: false });
    await plugin.saveSettings();
    await plugin.session.refresh();
    const snapshot = plugin.session.snapshot;
    plugin.annotationAction('annotation-notes', [snapshot.catalog.annotations.find(item => item.zt.itemKey === 'ANNOT001')], snapshot,
      { targetLabel: 'fixture selection', table: { availableFields: [], displayedFields: [], rows: [] } });
  }, pluginID);
  const modal = page.locator('.modal:visible').last();
  const relationships = modal.getByRole('table', { name: 'Links and related notes', exact: true });
  await expect(relationships).toBeVisible();
  await expect(relationships.getByRole('rowheader')).toHaveText([/Citation notes \(\d+\)/, /Descriptor notes \(\d+\)/, /Collection notes \(\d+\)/]);
  for (const destination of ['Citation', 'Descriptor', 'Collection']) {
    const control = relationships.getByRole('checkbox', { name: `Annotation notes → ${destination} notes: Generate`, exact: true });
    await expect(control).not.toBeChecked();
  }
  for (const action of ['Create/update forward link', 'Generate', 'Create/update backlink']) {
    await relationships.getByRole('checkbox', { name: `Annotation notes → Descriptor notes: ${action}`, exact: true }).check();
  }
  await page.screenshot({ path: join(artifacts, 'annotation-direct-relationships.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Annotations/ANNOT001.md')).toBe(true);
  await expect.poll(() => exists('Classifiers/Concept/islands.md')).toBe(true);
  expect(await exists('Classifiers/Concept/excluded-topic.md')).toBe(false);
  expect(await exists('Classifiers/Other/outside-inclusions.md')).toBe(false);
  expect(await exists('References/Sources/L/lovelace2024/@lovelace2024.md')).toBe(false);
  expect(await exists('References/Collections/Island biogeography.md')).toBe(false);
  expect((await frontmatter('Annotations/ANNOT001.md'))['semantic-descriptors']).toContain('[[Classifiers/Concept/islands]]');
  expect((await frontmatter('Annotations/ANNOT001.md'))['semantic-descriptors']).toHaveLength(1);
  expect(await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.catalog.annotations.find(item => item.zt.itemKey === 'ANNOT001').raw.annotation.data.tags.map(tag => tag.tag), pluginID))
    .toContain('~Concept > excluded-topic : omits');
  expect((await frontmatter('Classifiers/Concept/islands.md'))['reference-annotations']).toContain('[[Annotations/ANNOT001|~Concept > islands : supports]]');
  expect((await saved()).noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation').createDestination).toBe(false);
  checks.push('Per-operation overrides create Annotation and admitted Descriptor notes only; excluded and non-included raw descriptor tags remain in the catalog but create no note or link. zoteroDescriptorTag.name labels backlinks and defaults remain unchanged.');

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    plugin.metadataNoteActions.zoteroDescriptorTags([{ name: '~Concept > islands : supports', library: snapshot.catalog.annotations[0].raw.annotation.library }], snapshot);
  }, pluginID);
  const zoteroDescriptorTagDialog = page.locator('.zaf-settings-editor:visible').last();
  await expect(zoteroDescriptorTagDialog.getByRole('table', { name: 'Links and related notes', exact: true })).toBeVisible();
  for (const action of ['Create/update forward link', 'Generate', 'Create/update backlink']) {
    await zoteroDescriptorTagDialog.getByRole('checkbox', { name: `Descriptor notes → Citation notes: ${action}`, exact: true }).check();
  }
  await zoteroDescriptorTagDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(zoteroDescriptorTagDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('References/Sources/L/lovelace2024/@lovelace2024.md')).toBe(true);
  expect((await frontmatter('Classifiers/Concept/islands.md'))['reference-citations']).toContain('[[References/Sources/L/lovelace2024/@lovelace2024]]');
  expect(await exists('References/Collections/Island biogeography.md')).toBe(false);
  checks.push('Starting from a Descriptor note creates and cross-links its Citation note when the direct descriptor tag → Citation option is enabled.');

  const attachment = records.find(record => record.key === 'ATTACH01');
  attachment.data.tags = [{ tag: '~Method > attachment-only : documents' }];
  records.push({ key: 'OTHERATT', version: 1, library: attachment.library, data: { itemType: 'attachment', parentItem: 'PARENT01',
    title: 'Unselected attachment', contentType: 'application/pdf', tags: [{ tag: '~Method > unselected-attachment : excludes' }] } });
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    await plugin.session.refresh();
    await plugin.openWorkbench({}, 'tab', 'attachments');
    window.metadataAttachmentLeaf = window.app.workspace.getLeavesOfType(`${id}-attachment-workbench`).at(-1);
  }, pluginID);
  await page.waitForFunction(() => window.metadataAttachmentLeaf.view.rowActionsAvailable());
  const workbench = page.locator('.zaf-workbench:visible').last();
  const selectedAttachment = workbench.locator('.tabulator-row').filter({ hasText: 'Article PDF' });
  await selectedAttachment.locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  const attachmentAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Create notes for attachment descriptor tags', { exact: true }) });
  await expect(attachmentAction).toBeVisible();
  await expect(page.locator('.menu-item:visible').filter({ has: page.getByText('Create and link descriptor notes', { exact: true }) })).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'attachment-tag-note-action.png') });
  await attachmentAction.click();
  const attachmentDialog = page.locator('.zaf-settings-editor:visible').last();
  await expect(attachmentDialog).toContainText('1 selected notes');
  await expect(attachmentDialog.getByRole('table', { name: 'Links and related notes', exact: true })).toBeVisible();
  for (const action of ['Create/update forward link', 'Generate', 'Create/update backlink']) {
    await attachmentDialog.getByRole('checkbox', { name: `Descriptor notes → Citation notes: ${action}`, exact: true }).check();
  }
  await attachmentDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(attachmentDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Classifiers/Method/attachment-only.md')).toBe(true);
  expect(await exists('Classifiers/Method/unselected-attachment.md')).toBe(false);
  expect((await frontmatter('Classifiers/Method/attachment-only.md'))['reference-citations']).toContain('[[References/Sources/L/lovelace2024/@lovelace2024]]');
  checks.push('The Attachment action creates only descriptor tags directly assigned to selected attachments, uses descriptor tag relationship controls, and links their owning Citation notes without an Attachment note type.');

  const collectionSection = workbench.locator('.zaf-sidebar-section').filter({ has: page.locator(':scope > summary').getByText('Collections', { exact: true }) });
  if (await collectionSection.getAttribute('open') === null) await collectionSection.locator(':scope > summary').click();
  const collectionButton = workbench.locator('.zaf-collection-option[data-key$=":COLLECT2"]');
  await collectionButton.click({ button: 'right' });
  await page.getByText('Copy collection keys to clipboard', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('COLLECT2');
  await collectionButton.click({ button: 'right' });
  await page.getByText('Append collection keys to clipboard', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('COLLECT2\nCOLLECT2');
  await collectionButton.click({ button: 'right' });
  await page.locator('.menu-item:visible').filter({ has: page.getByText('Collection notes', { exact: true }) }).hover();
  const collectionAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Create Collection note', { exact: true }) });
  await expect(collectionAction).toBeVisible();
  await collectionAction.click();
  await expect(page.locator('.zaf-settings-editor:visible').last()).toContainText('Create Collection notes');
  const collectionDialog = page.locator('.zaf-settings-editor:visible').last();
  await collectionDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(collectionDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  expect(await exists('References/Collections/Island biogeography.md')).toBe(false);
  await expect(collectionButton).toBeVisible();
  checks.push('Collection sidebar actions respect Collection note filters during direct creation while retaining the collection in the sidebar.');

  for (const [kind, key, selected, pattern, category, title] of [
    ['descriptor', 'descriptorNotes', '~Concept > islands : supports', '^~(?<category>[^ ]+) > (?<name>.+?) :.*$', 'Concept', 'islands'],
    ['collection', 'collectionNotes', 'Ecology/Island biogeography', '^(?<category>[^/]+)/(?<name>.*)$', 'Ecology', 'Island biogeography'],
  ]) {
    const before = await saved();
    await page.evaluate(async ({ id, key }) => {
      const plugin = window.app.plugins.plugins[id], settings = plugin.settings[key];
      settings.filters = { inclusions: { enabled: true, rules: [] }, exclusions: { enabled: true, rules: [] } };
      settings.titleSource = 'inline'; settings.titleTemplate = key === 'descriptorNotes' ? '{{ zoteroDescriptorTag.name }}' : '{{ collection.name }}';
      settings.filenameSource = 'inline'; settings.filenameTemplate = key === 'descriptorNotes' ? '{{ zoteroDescriptorTag.name | sanitizeFilepath }}' : '{{ collection.fullPathName }}';
      await plugin.saveSettings(); plugin.settingsTab.update();
    }, { id: pluginID, key });
    await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
    await expect.poll(async () => {
      for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) return true;
      return false;
    }).toBe(true);
    for (const candidate of context.pages()) if (await candidate.locator('.zaf-settings').isVisible()) ui = candidate;
    ui.setDefaultTimeout(15000); await ui.setViewportSize({ width: 1300, height: 1000 });
    await home(); await row(kind === 'descriptor' ? 'Descriptor notes' : 'Collection notes').click();
    await selectPreview(ui, selected);
    for (const [name, field, replacement, expected] of [
      ['Base directory', 'baseDirectory', 'Regex/$<category>', `Regex/${category}`],
      ['Filename template', 'filename', '$<name>', `Regex/${category}/${title}.md`],
      ['Title template', 'title', '$<name>', title],
    ]) {
      const prior = (await saved())[key];
      await row(name).getByRole('button', { name: 'Edit', exact: true }).click();
      await editor().getByLabel('Expression type', { exact: true }).selectOption('regex');
      await editor().getByLabel('Regex pattern', { exact: true }).fill('[');
      await expect(editor().getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
      await editor().getByLabel('Regex pattern', { exact: true }).fill(pattern);
      await editor().getByLabel('Replacement', { exact: true }).fill(replacement);
      await editor().getByLabel('Regex flags', { exact: true }).fill('ii');
      await expect(editor().getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
      await editor().getByLabel('Regex flags', { exact: true }).fill('');
      await expect(editor().getByLabel('Predicted result', { exact: true })).toHaveText(expected);
      const validateButton = editor().getByRole('button', { name: 'Validate library', exact: true });
      await expect(validateButton).toBeVisible();
      if (field === 'baseDirectory') {
        const policy = editor().getByLabel('When there is no match', { exact: true });
        await expect(policy).toHaveValue('error');
        const dialog = ui.locator('.zaf-library-validation-modal:visible');
        const openValidation = async () => {
          await validateButton.click();
          await expect(dialog.getByText(/records validated/)).toBeVisible({ timeout: 60000 });
        };
        await openValidation();
        const table = dialog.getByRole('table', { name: 'Library validation results' });
        await expect(table.locator('tbody')).toContainText(selected);
        await expect(table.locator('tbody')).toContainText(`Regex/${category}`);
        await table.getByRole('button', { name: 'Filepath', exact: true }).click();
        await expect(table.getByRole('columnheader', { name: 'Filepath' })).toHaveAttribute('aria-sort', 'ascending');
        await dialog.getByRole('tab', { name: /^Errors \(/ }).click();
        await expect(table.locator('tbody')).toContainText('regular expression did not match');
        await expect(table.locator('tbody')).toContainText('Hypothetical destination');
        await ui.screenshot({ path: join(artifacts, `${kind}-regex-library-validation.png`) });
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await policy.selectOption('skip');
        await openValidation();
        await dialog.getByRole('tab', { name: /^Skipped \(/ }).click();
        await expect(table.locator('tbody')).toContainText('note skipped');
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await policy.selectOption('unchanged');
        await openValidation();
        await expect(dialog.getByRole('tab', { name: /^Valid \(/ })).toBeVisible();
        await expect(dialog.getByRole('tab', { name: /^Errors \(0\// })).toBeVisible();
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await policy.selectOption('error');
      }
      await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
      expect((await saved())[key]).toEqual(prior);
      await row(name).getByRole('button', { name: 'Edit', exact: true }).click();
      await editor().getByLabel('Expression type', { exact: true }).selectOption('regex');
      await editor().getByLabel('Regex pattern', { exact: true }).fill(pattern);
      await editor().getByLabel('Replacement', { exact: true }).fill(replacement);
      await expect(editor().getByLabel('Predicted result', { exact: true })).toHaveText(expected);
      if (field === 'filename') {
        await ui.setViewportSize({ width: 780, height: 720 });
        const button = await editor().getByRole('button', { name: 'Save', exact: true }).boundingBox();
        expect(button.y + button.height).toBeLessThanOrEqual(720);
        expect(await editor().evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await ui.screenshot({ path: join(artifacts, `${kind}-regex-filename-narrow.png`) });
        await ui.setViewportSize({ width: 1300, height: 1000 });
      }
      await save();
      await expect(row(name).getByLabel(`${name} result`, { exact: true })).toHaveText(expected);
      expect((await saved())[key][`${field}Expression`]).toEqual({ mode: 'regex', pattern, replacement, flags: '', nonMatch: 'error' });
      for (const other of ['baseDirectory', 'filename', 'title'].filter(other => other !== field)) {
        expect((await saved())[key][`${other}Expression`]).toEqual(prior[`${other}Expression`]);
      }
      await ui.setViewportSize({ width: 780, height: 720 });
      await ui.evaluate(() => require('electron').webFrame.setZoomFactor(1.33));
      await row(name).getByRole('button', { name: 'Edit', exact: true }).click();
      const bounds = await editor().evaluate(node => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight,
          fits: node.scrollWidth <= node.clientWidth + 1 };
      });
      expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.right).toBeLessThanOrEqual(bounds.width + 1);
      expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.bottom).toBeLessThanOrEqual(bounds.height + 1);
      expect(bounds.fits).toBe(true);
      await expect(editor().getByLabel('Predicted result', { exact: true })).toHaveText(expected);
      await ui.screenshot({ path: join(artifacts, `${kind}-${field}-regex-opening.png`) });
      await editor().getByLabel('Expression type', { exact: true }).selectOption('template');
      await editor().getByLabel('Expression type', { exact: true }).selectOption('regex');
      await expect(editor().getByLabel('Regex pattern', { exact: true })).toHaveValue(pattern);
      await expect(editor().getByLabel('Replacement', { exact: true })).toHaveValue(replacement);
      await editor().getByRole('button', { name: 'Restore defaults', exact: true }).click();
      await expect(editor().getByLabel('Expression type', { exact: true })).toHaveValue('template');
      await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
      expect((await saved())[key][`${field}Expression`].mode).toBe('regex');
      await ui.evaluate(() => require('electron').webFrame.setZoomFactor(1));
      await ui.setViewportSize({ width: 1300, height: 1000 });
    }
    await expect(row('Body template').getByLabel('Body template result')).toContainText(`# ${title}`);
    await previewInput().scrollIntoViewIfNeeded();
    await ui.screenshot({ path: join(artifacts, `${kind}-regex-settings.png`), animations: 'disabled' });
    if (kind === 'descriptor') {
      await selectPreview(ui, '~Method > natural experiment : compares populations');
      await expect(row('Base directory').getByLabel('Base directory result')).toHaveText('Regex/Method');
      await expect(row('Filename template').getByLabel('Filename template result')).toHaveText('Regex/Method/natural experiment.md');
      await expect(row('Title template').getByLabel('Title template result')).toHaveText('natural experiment');
      await selectPreview(ui, selected);
    }
    expect((await saved())[kind === 'descriptor' ? 'collectionNotes' : 'descriptorNotes']).toEqual(before[kind === 'descriptor' ? 'collectionNotes' : 'descriptorNotes']);
    if (ui === page) await page.evaluate(() => window.app.setting.close()); else await ui.close();
    await page.evaluate(async ({ id, kind, selected }) => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      plugin.settings.noteRelationships = plugin.settings.noteRelationships.map(row => ({ ...row, forwardLink: false, createDestination: false, backlink: false }));
      if (kind === 'descriptor') plugin.metadataNoteActions.zoteroDescriptorTags([{ name: selected, library: snapshot.catalog.annotations[0].raw.annotation.library }], snapshot);
      else { const collection = snapshot.catalog.collections.find(item => item.key === 'COLLECT2'); plugin.metadataNoteActions.collection(`${collection.library.type}-${collection.library.id}:${collection.key}`, snapshot); }
    }, { id: pluginID, kind, selected });
    const create = page.locator('.zaf-settings-editor:visible').last();
    await expect(create).toContainText('1 selected notes');
    await create.getByRole('button', { name: 'Create notes', exact: true }).click();
    await expect(create).toHaveCount(0);
    await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
    const path = `Regex/${category}/${title}.md`;
    await expect.poll(() => exists(path)).toBe(true);
    expect((await frontmatter(path)).title).toBe(title);
    expect(await readFile(join(vault, path), 'utf8')).toContain(`# ${title}`);
    await page.evaluate(async ({ id, key, settings, relationships }) => {
      const plugin = window.app.plugins.plugins[id]; plugin.settings[key] = settings; plugin.settings.noteRelationships = relationships;
      await plugin.saveSettings();
    }, { id: pluginID, key, settings: before[key], relationships: before.noteRelationships });
  }
  checks.push('Descriptor and Collection base directory, filename, and title regex modes independently validate, preview, persist, cancel, retain drafts, and create the exact previewed notes. Initial openings in a narrow window at 133% zoom and changing library records are covered.');

}
