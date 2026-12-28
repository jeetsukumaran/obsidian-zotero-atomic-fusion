import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Verify first-class note configuration and direct generation in an isolated vault. */
export async function verifyMetadataNotes({ page, context, pluginID, vault, artifacts, checks, records }) {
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
  const editor = () => ui.locator('.zaf-settings-editor:visible').last();
  const home = async () => { await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID); await expect(row('Connection')).toBeVisible(); };
  const save = async () => { await editor().getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor()).toHaveCount(0); };
  const relation = (origin, destination) => row(`${origin} notes → ${destination} notes`);
  const frontmatter = async path => parse((await readFile(join(vault, path), 'utf8')).split('---\n')[1]);
  const exists = path => page.evaluate(path => !!window.app.vault.getAbstractFileByPath(path), path);
  const verifyCreationTabs = async (name, key) => {
    await home(); await row(name).click();
    const template = ui.getByRole('tab', { name: 'Template', exact: true });
    const typed = ui.getByRole('tab', { name: 'Typed note', exact: true });
    const before = await page.evaluate(({ id, key }) => window.app.plugins.plugins[id].settings[key], { id: pluginID, key });
    const panelMatches = async selected => {
      const panel = ui.getByRole('tabpanel', { name: selected === 'template' ? 'Template' : 'Typed note', exact: true });
      await expect(panel).toBeVisible();
      expect(await panel.getAttribute('aria-labelledby')).toBe(await (selected === 'template' ? template : typed).getAttribute('id'));
      for (const tab of [template, typed]) expect(await tab.getAttribute('aria-controls')).toBe(await panel.getAttribute('id'));
    };
    await expect(template).toHaveAttribute('aria-selected', 'true');
    await expect(typed).toHaveAttribute('aria-selected', 'false');
    await panelMatches('template');
    await expect(row('Creation method').getByRole('combobox')).toHaveCount(0);
    await expect(row('Typed note settings')).toHaveCount(0);
    for (const field of ['Base directory', 'Filename template', 'Body template']) await expect(row(field)).toBeVisible();
    for (const field of ['Title template', 'Properties', 'Matching rules and captures', 'Mapping filters']) await expect(row(field)).toBeVisible();
    await expect(ui.getByRole('button', { name: 'Use classifier preset', exact: true })).toHaveCount(0);
    await template.focus(); await template.press('ArrowRight');
    await expect(typed).toBeFocused();
    await expect(template).toHaveAttribute('aria-selected', 'true');
    await typed.press('Enter');
    await expect(typed).toHaveAttribute('aria-selected', 'true');
    await expect(typed).toBeFocused();
    await panelMatches('typed-note-workflows');
    await expect.poll(async () => (await saved())[key].creationMode).toBe('typed-note-workflows');
    await expect(row('Typed note settings')).toBeVisible();
    for (const field of ['Base directory', 'Filename template', 'Body template']) await expect(row(field)).toHaveCount(0);
    for (const field of ['Title template', 'Properties', 'Matching rules and captures', 'Mapping filters']) await expect(row(field)).toBeVisible();
    await ui.screenshot({ path: join(artifacts, `${key}-typed-tab.png`), animations: 'disabled' });
    await home(); await row(name).click();
    await expect(typed).toHaveAttribute('aria-selected', 'true');
    await typed.focus(); await typed.press('ArrowLeft');
    await expect(template).toBeFocused();
    await template.press('End');
    await expect(typed).toBeFocused();
    await typed.press('Home');
    await expect(template).toBeFocused();
    await expect(typed).toHaveAttribute('aria-selected', 'true');
    await template.press('Space');
    await expect(template).toHaveAttribute('aria-selected', 'true');
    await expect(template).toBeFocused();
    await panelMatches('template');
    await expect.poll(async () => (await saved())[key]).toEqual(before);
    await expect(row('Typed note settings')).toHaveCount(0);
    for (const field of ['Base directory', 'Filename template', 'Body template']) await expect(row(field)).toBeVisible();
  };

  await expect(row('Shared link profiles')).toHaveCount(0);
  const metadataPages = ['Tag notes', 'Collection notes', 'Relationship link property names'];
  for (const name of metadataPages) await expect(row(name)).toBeVisible();
  await expect(ui.locator('.zaf-settings').getByText('Metadata', { exact: true })).toBeVisible();
  await expect(row('Metadata property link names')).toHaveCount(0);
  const groups = await page.evaluate(id => window.app.plugins.plugins[id].settingsTab.getSettingDefinitions()
    .filter(item => item.type === 'group')
    .map(group => ({ heading: group.heading, items: (group.items ?? []).map(item => ({ type: item.type, name: item.name })) })), pluginID);
  expect(groups.find(group => group.heading === 'Metadata').items).toEqual(metadataPages.map(name => ({ type: 'page', name })));
  expect(groups.find(group => group.heading === 'Notes').items.map(item => item.name)).toEqual([
    'Citation notes', 'Comment notes', 'Annotation notes', 'Compilations', 'Images and attachments',
  ]);
  await row('Relationship link property names').scrollIntoViewIfNeeded();
  await ui.screenshot({ path: join(artifacts, 'settings-home-metadata.png') });
  await verifyCreationTabs('Tag notes', 'tagNotes');
  await verifyCreationTabs('Collection notes', 'collectionNotes');
  checks.push('Tag and Collection creation tabs default to Template, show only their method-specific controls, support keyboard navigation and activation, and persist the selected method without changing retained settings.');
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    Object.assign(plugin.settings.tagNotes, {
      baseDirectory: 'Classifiers', filenameTemplate: '{{ match.groups.class | strip | sanitizeFilepath }}/{{ match.groups.name | strip | sanitizeFilepath }}',
      titleTemplate: '{{ match.groups.name | strip }}',
      expression: { mode: 'regex', input: 'name', pattern: '^\\s*~\\s*(?<class>[^>]*[^\\s>])\\s*>\\s*(?<name>\\S(?:.*?\\S)?)(?:\\s+:\\s+(?<predicate>.*))?\\s*$', flags: '', replacements: [] },
      properties: [{ name: 'title', type: 'text', template: '{{ tagNote.title }}', ifExists: 'overwrite' },
        { name: 'aliases', type: 'list', template: '{{ tagNote.title }}', ifExists: 'append' }],
    });
    await plugin.saveSettings(); plugin.settingsTab.update();
  }, pluginID);
  await home(); await row('Tag notes').click();
  await row('Matching rules and captures').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Rule mode', { exact: true })).toHaveValue('regex');
  await expect(editor().getByLabel('Pattern', { exact: true })).toHaveValue(/\(\?<class>/);
  await save();
  await ui.screenshot({ path: join(artifacts, 'tag-note-settings.png'), animations: 'disabled' });
  await row('Properties').click();
  const alias = ui.locator('.zaf-settings-entry').filter({ has: ui.getByText('aliases', { exact: true }) });
  await expect(alias).toContainText('append');
  await alias.getByLabel('Edit property', { exact: true }).click();
  await expect(editor().getByLabel('Property type', { exact: true })).toHaveValue('list');
  await expect(editor().getByLabel('If property exists', { exact: true })).toHaveValue('append');
  await ui.screenshot({ path: join(artifacts, 'tag-property-append-policy.png') });
  await save();
  expect((await saved()).tagNotes.properties.find(property => property.name === 'aliases').ifExists).toBe('append');
  await ui.getByLabel('Add property', { exact: true }).click();
  await expect(editor().getByLabel('Property type', { exact: true })).toHaveValue('text');
  await expect(editor().getByLabel('If property exists', { exact: true })).toHaveValue('overwrite');
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await home(); await row('Tag notes').click();
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('Classifiers/Concept/islands.md');
  await editor().getByLabel('Example input').fill('~Method > natural experiment : compares island populations');
  await expect(editor().getByLabel('Predicted result')).toContainText('Classifiers/Method/natural experiment.md');
  await ui.setViewportSize({ width: 780, height: 720 });
  const button = await editor().getByRole('button', { name: 'Save', exact: true }).boundingBox();
  expect(button).not.toBeNull();
  expect(button.y + button.height).toBeLessThanOrEqual(720);
  expect(await editor().evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await ui.screenshot({ path: join(artifacts, 'tag-note-filename-narrow.png') });
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await ui.setViewportSize({ width: 1300, height: 1000 });
  checks.push('Custom regex settings create hierarchical Tag paths, preserve alias append policies, and render real filename previews in a narrow dialog.');

  await home(); await row('Collection notes').click();
  await row('Filename template').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Predicted result')).toContainText('Sources/Collections/Ecology/Island biogeography.md');
  await editor().getByLabel('Template text').fill('{{ collection.name }}');
  await save();
  expect((await saved()).collectionNotes.filenameTemplate).toBe('{{ collection.name }}');
  expect((await saved()).tagNotes.baseDirectory).toBe('Classifiers');
  await verifyCreationTabs('Collection notes', 'collectionNotes');
  await verifyCreationTabs('Tag notes', 'tagNotes');
  checks.push('Collection note templates persist independently and preview full collection hierarchy.');

  for (const [name, key, label, field, include, excludeField, excludePredicate, exclude] of [
    ['Tag notes', 'tagNotes', 'Tag note', 'tag', '/^~Concept >/i', 'tag', 'contains', 'excluded-topic'],
    ['Collection notes', 'collectionNotes', 'Collection note', 'fullPathName', '/^Ecology\\//', 'name', 'equals', '/^ISLAND BIOGEOGRAPHY$/i'],
  ]) {
    if (key === 'tagNotes') await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      plugin.settings.tagNotes.filters.exclusions = { enabled: false, rules: [{ field: 'tag', predicate: 'contains', value: '/[/' }] };
      await plugin.saveSettings(); plugin.settingsTab.update();
    }, pluginID);
    await home(); await row(name).click(); await row('Mapping filters').click();
    const add = mode => ui.locator(`.zaf-${mode}-header:visible`).getByLabel('Add filter', { exact: true }).click();
    await expect(ui.getByRole('checkbox', { name: `${label} inclusion filters enabled`, exact: true })).toBeChecked();
    const exclusionsEnabled = ui.getByRole('checkbox', { name: `${label} exclusion filters enabled`, exact: true });
    if (key === 'tagNotes') {
      await expect(exclusionsEnabled).not.toBeChecked();
      await exclusionsEnabled.click();
      await expect(exclusionsEnabled).not.toBeChecked();
      expect((await saved()).tagNotes.filters.exclusions.enabled).toBe(false);
    } else await expect(exclusionsEnabled).toBeChecked();
    await add('inclusions');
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
    if (key === 'tagNotes') {
      await add('inclusions');
      await editor().getByLabel('Value', { exact: true }).fill('/^~Method >/i');
      await save();
    }
    if (key === 'tagNotes') {
      await ui.locator('.zaf-exclusions-rule:visible').first().getByLabel('Edit filter', { exact: true }).click();
      await expect(editor().getByRole('status')).toContainText('Invalid filter regex');
      await expect(editor().getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    } else await add('exclusions');
    await editor().getByLabel('Field', { exact: true }).selectOption(excludeField);
    await editor().getByLabel('Predicate', { exact: true }).selectOption(excludePredicate);
    await editor().getByLabel('Value', { exact: true }).fill(exclude);
    await save();
    if (key === 'tagNotes') await exclusionsEnabled.check();
    await expect.poll(async () => (await saved())[key].filters.exclusions.enabled).toBe(true);
    const enabled = ui.getByRole('checkbox', { name: `${label} inclusion filters enabled`, exact: true });
    await enabled.uncheck();
    await expect.poll(async () => (await saved())[key].filters.inclusions.enabled).toBe(false);
    await enabled.check();
    await expect.poll(async () => (await saved())[key].filters.inclusions.enabled).toBe(true);
    expect((await saved())[key].filters.exclusions.rules).toEqual([{ field: excludeField, predicate: excludePredicate, value: exclude }]);
    await ui.screenshot({ path: join(artifacts, `${key}-mapping-filters.png`), animations: 'disabled' });
  }
  checks.push('Both Mapping filters pages edit shared text/regex predicates, reject invalid rules and enabling an invalid saved set, preserve disabled state after failed saves, and persist repaired enabled sets.');

  await home(); await row('Relationship link property names').click();
  const rows = (await saved()).noteRelationships;
  expect(rows).toHaveLength(23);
  for (const entry of rows) expect([entry.forwardLink, entry.createDestination, entry.backlink]).toEqual([true, true, true]);
  await relation('Annotation', 'Tag').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Forward link property', { exact: true })).toHaveValue('reference-tag-notes');
  await editor().getByLabel('Backlink display text', { exact: true }).fill('{{ tag.name }}');
  await expect(editor().getByLabel('Forward link preview', { exact: true })).toContainText('[[Classifiers/Concept/islands]]');
  expect(parse(await editor().getByLabel('Forward link preview', { exact: true }).innerText())).toEqual({ 'reference-tag-notes': ['[[Classifiers/Concept/islands]]'] });
  await expect(editor().getByLabel('Backlink preview', { exact: true })).toContainText('|~Concept > islands : supports]]');
  await editor().getByLabel('Example tag name', { exact: true }).fill('~Method > natural experiment : compares populations');
  await expect(editor().getByLabel('Backlink preview', { exact: true })).toContainText('|~Method > natural experiment : compares populations]]');
  await ui.screenshot({ path: join(artifacts, 'raw-tag-link-label-preview.png') });
  await save();
  await row('Compilations → Collection notes').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor().getByLabel('Backlink property', { exact: true })).toHaveValue('reference-compilations');
  await expect(editor().getByLabel('Create/update backlink', { exact: true })).toHaveClass(/is-enabled/);
  await editor().getByRole('button', { name: 'Cancel', exact: true }).click();
  await ui.screenshot({ path: join(artifacts, 'note-relationship-settings.png') });
  checks.push('All 23 relationships default to three enabled controls; renamed properties and compilation backlinks are editable centrally.');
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
  await modal.locator('summary').getByText('Links and related notes', { exact: true }).click();
  for (const destination of ['Citation', 'Tag', 'Collection']) {
    await modal.locator('summary').getByText(`Annotation notes → ${destination} notes`, { exact: true }).click();
    const control = modal.getByLabel(`${destination} notes: Create destination if missing`, { exact: true });
    await expect(control).toHaveClass(/is-enabled/);
    if (destination !== 'Tag') await control.click();
  }
  await page.screenshot({ path: join(artifacts, 'annotation-direct-relationships.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Annotations/ANNOT001.md')).toBe(true);
  await expect.poll(() => exists('Classifiers/Concept/islands.md')).toBe(true);
  expect(await exists('Classifiers/Concept/excluded-topic.md')).toBe(false);
  expect(await exists('Classifiers/Other/outside-inclusions.md')).toBe(false);
  expect(await exists('Sources/Notes/lovelace2024/@lovelace2024.md')).toBe(false);
  expect(await exists('Sources/Collections/Island biogeography.md')).toBe(false);
  expect((await frontmatter('Annotations/ANNOT001.md'))['reference-tag-notes']).toContain('[[Classifiers/Concept/islands]]');
  expect((await frontmatter('Annotations/ANNOT001.md'))['reference-tag-notes']).toHaveLength(1);
  expect(await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.catalog.annotations.find(item => item.zt.itemKey === 'ANNOT001').raw.annotation.data.tags.map(tag => tag.tag), pluginID))
    .toContain('~Concept > excluded-topic : omits');
  expect((await frontmatter('Classifiers/Concept/islands.md'))['reference-annotations']).toContain('[[Annotations/ANNOT001|~Concept > islands : supports]]');
  expect((await saved()).noteRelationships.find(row => row.origin === 'annotation' && row.destination === 'citation').createDestination).toBe(true);
  checks.push('Per-operation overrides create Annotation and admitted Tag notes only; excluded and non-included raw tags remain in the catalog but create no note or link. tag.name labels backlinks and defaults remain unchanged.');

  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    plugin.metadataNoteActions.tags([{ name: '~Concept > islands : supports', library: snapshot.catalog.annotations[0].raw.annotation.library }], snapshot);
  }, pluginID);
  const tagDialog = page.locator('.zaf-settings-editor:visible').last();
  await tagDialog.locator('summary').getByText('Links and related notes', { exact: true }).click();
  await tagDialog.locator('summary').getByText('Tag notes → Citation notes', { exact: true }).click();
  await expect(tagDialog.getByLabel('Citation notes: Create destination if missing', { exact: true })).toHaveClass(/is-enabled/);
  await tagDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(tagDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Sources/Notes/lovelace2024/@lovelace2024.md')).toBe(true);
  expect((await frontmatter('Classifiers/Concept/islands.md'))['reference-citations']).toContain('[[Sources/Notes/lovelace2024/@lovelace2024]]');
  expect(await exists('Sources/Collections/Island biogeography.md')).toBe(false);
  checks.push('Starting from a Tag note creates and cross-links its Citation note when the direct Tag → Citation option is enabled.');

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
  const attachmentAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Create notes for attachment tags', { exact: true }) });
  await expect(attachmentAction).toBeVisible();
  await expect(page.locator('.menu-item:visible').filter({ has: page.getByText('Create and link keyword tag notes', { exact: true }) })).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'attachment-tag-note-action.png') });
  await attachmentAction.click();
  const attachmentDialog = page.locator('.zaf-settings-editor:visible').last();
  await expect(attachmentDialog).toContainText('1 selected notes');
  await attachmentDialog.locator('summary').getByText('Links and related notes', { exact: true }).click();
  await expect(attachmentDialog.locator('summary').getByText('Tag notes → Citation notes', { exact: true })).toBeVisible();
  await attachmentDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(attachmentDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await expect.poll(() => exists('Classifiers/Method/attachment-only.md')).toBe(true);
  expect(await exists('Classifiers/Method/unselected-attachment.md')).toBe(false);
  expect((await frontmatter('Classifiers/Method/attachment-only.md'))['reference-citations']).toContain('[[Sources/Notes/lovelace2024/@lovelace2024]]');
  checks.push('The Attachment action creates only tags directly assigned to selected attachments, uses Tag relationship controls, and links their owning Citation notes without an Attachment note type.');

  const collectionButton = workbench.locator('.zaf-collection-option[data-key$=":COLLECT2"]');
  await collectionButton.click({ button: 'right' });
  const collectionAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Create Collection note', { exact: true }) });
  await expect(collectionAction).toBeVisible();
  await collectionAction.click();
  await expect(page.locator('.zaf-settings-editor:visible').last()).toContainText('Create Collection notes');
  const collectionDialog = page.locator('.zaf-settings-editor:visible').last();
  await collectionDialog.getByRole('button', { name: 'Create notes', exact: true }).click();
  await expect(collectionDialog).toHaveCount(0);
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  expect(await exists('Sources/Collections/Island biogeography.md')).toBe(false);
  await expect(collectionButton).toBeVisible();
  checks.push('Collection sidebar actions respect Collection mapping filters during direct creation while retaining the collection in the sidebar.');
}
