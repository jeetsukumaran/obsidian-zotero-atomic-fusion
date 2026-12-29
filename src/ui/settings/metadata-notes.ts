import type { SettingDefinitionPage, SettingDefinitionRender } from 'obsidian';
import { generationCheck } from './generation-check';
import { compileMetadataNoteFilters, defaultMetadataNoteSettings, METADATA_NOTE_FILTER_FIELDS, validateMetadataNoteSettings, type MetadataNoteSettings } from '../../metadata-note-settings';
import { MetadataNotes, type MetadataNotePlan, type MetadataNode } from '../../metadata-notes';
import { renderNote } from '../../note';
import { ObsidianStore } from '../../obsidian-store';
import { PropertyProcessing } from '../../property-processing';
import { Templates } from '../../templates';
import { isObject, stringValue, type TemplateSource } from '../../types';
import { preview, run, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField, toggleField } from './editor';
import { filterRules } from './filter-rules';
import { bindPreview, previewInput } from './preview-fields';
import { propertyPreview } from './property-editor';
import { propertyTable } from './property-table';
import { noteRelationshipDefaultsGroup } from './note-relationships';

type MetadataKind = 'tag' | 'collection';

export function metadataNotesPage(ctx: SettingsContext, kind: MetadataKind): SettingDefinitionPage {
  const key = kind === 'tag' ? 'tagNotes' : 'collectionNotes';
  const label = kind === 'tag' ? 'Tag' : 'Collection';
  const read = (): MetadataNoteSettings => ctx.owner.settings[key];
  const save = async (settings: MetadataNoteSettings, update = true): Promise<void> => {
    validateMetadataNoteSettings(settings, kind);
    await ctx.patch({ [key]: settings });
    if (update) ctx.update();
  };
  // Fields share in-flight planning, then reread templates for the next preview.
  let lastNode: MetadataNode | undefined, lastKey = '', lastPlan: Promise<MetadataNotePlan> | undefined;
  const plan = async (draft = read()): Promise<MetadataNotePlan> => {
    await ctx.previews.ensure(kind);
    const node = ctx.previews.metadataNode(kind);
    if (!node) throw new Error(`No ${kind === 'tag' ? 'tags' : 'collections'} are available in the loaded library.`);
    const cacheKey = JSON.stringify([draft, ctx.owner.settings.maxFilenameLength]);
    if (lastNode !== node || lastKey !== cacheKey || !lastPlan) {
      lastNode = node; lastKey = cacheKey;
      const vault = new ObsidianStore(ctx.owner.app, ctx.owner.manifest), settings = { ...ctx.owner.settings, [key]: draft };
      lastPlan = new MetadataNotes(vault, new Templates(vault, settings), settings)
        .plan(node, undefined, undefined, { content: false }).then(result => {
          if (!result) throw new Error('This input is excluded by the filters.');
          return result;
        }).finally(() => { if (lastPlan === pending) lastPlan = undefined; });
      const pending = lastPlan;
    }
    return lastPlan;
  };
  const result = async (field: 'baseDirectory' | 'filename' | 'title' | 'body', draft = read()): Promise<string> => {
    const note = await plan(draft);
    const templates = new Templates(new ObsidianStore(ctx.owner.app, ctx.owner.manifest), ctx.owner.settings);
    if (field === 'filename') return note.path;
    if (field === 'title') return note.title;
    if (field === 'baseDirectory') return note.baseDirectory || '(vault root)';
    return templates.renderTextSource(draft.bodySource, draft.bodyTemplate, draft.bodyTemplatePath, note.scope);
  };
  type EditableField = 'baseDirectory' | 'filename' | 'title' | 'body';
  const fieldSettings = (settings: MetadataNoteSettings, field: EditableField): Partial<MetadataNoteSettings> => ({
    ...(field === 'baseDirectory' ? { baseDirectory: settings.baseDirectory } : {
      [`${field}Source`]: settings[`${field}Source`], [`${field}Template`]: settings[`${field}Template`],
      [`${field}TemplatePath`]: settings[`${field}TemplatePath`],
    }),
    ...(field === 'body' ? {} : { [`${field}Expression`]: settings[`${field}Expression`] }),
    ...(field === 'filename' ? { filenameAutoSanitize: settings.filenameAutoSanitize } : {}),
  });
  const field = (name: string, field: EditableField): SettingDefinitionRender => ({
    name, desc: field !== 'body' && read()[`${field}Expression`].mode === 'regex'
      ? `Regular expression: ${preview(read()[`${field}Expression`].pattern)}`
      : field === 'baseDirectory' ? 'Vault-relative folder or LiquidJS template. Edit to use a regular expression.'
        : preview(read()[`${field}Source`] === 'file' ? read()[`${field}TemplatePath`] : read()[`${field}Template`]),
    aliases: field === 'body' ? ['LiquidJS'] : ['LiquidJS', 'regex', 'regular expression', 'replacement'],
    render: setting => {
      const binding = bindPreview(ctx, setting.infoEl, () => result(field), `${name} result`, kind);
      if (field === 'baseDirectory' && read().baseDirectoryExpression.mode === 'template') setting.addText(input => {
        input.inputEl.setAttribute('aria-label', 'Base directory');
        input.setValue(read().baseDirectory).onChange(value => run(ctx, () => save({ ...read(), baseDirectory: value }, false)));
      });
      setting.addButton(button => button.setButtonText('Edit').onClick(() => {
        new SettingsEditor(ctx.owner.app, `${label} note ${name.toLowerCase()}`, read(), {
          defaults: () => ({ ...read(), ...fieldSettings(defaultMetadataNoteSettings(kind), field) }),
          render: (container, draft, validate) => {
            const editor = container.createDiv();
            const output = bindPreview(ctx, container, () => result(field, draft), 'Predicted result', kind);
            container.createEl('p', { cls: 'setting-item-description', text: 'Uses the Preview input selected on the settings page, including custom text.' });
            const change = (): void => { validate(); output.refresh(); };
            const mode = editor.createDiv(), fields = editor.createDiv();
            const renderFields = (): void => {
              fields.empty();
              if (field !== 'body' && draft[`${field}Expression`].mode === 'regex') {
                const expression = draft[`${field}Expression`];
                fields.createEl('p', { cls: 'setting-item-description', text: `Matches ${kind === 'tag' ? 'tag.name (the raw Zotero tag name)' : 'collection.fullPathName (the full path, with / between parent names)'}. Only matched text is replaced; any unmatched prefix or suffix is kept. Replacement results are not evaluated as Liquid.` });
                textField(fields, 'Regex pattern', expression.pattern, value => { expression.pattern = value; change(); }, 'JavaScript regular expression without / delimiters. Use ^ and $ to match the entire input.', 3);
                textField(fields, 'Replacement', expression.replacement, value => { expression.replacement = value; change(); }, 'Use $1, $2, $<name>, $& or $$ for a literal $. Empty replacement removes the match.', 3);
                textField(fields, 'Regex flags', expression.flags, value => { expression.flags = value; change(); }, 'For example, i ignores case; g replaces every match.');
              } else if (field === 'baseDirectory') {
                textField(fields, 'Template text', draft.baseDirectory, value => { draft.baseDirectory = value; change(); }, 'Vault-relative folder or LiquidJS template. Blank uses the vault root.', 4);
              } else {
                const source = fields.createDiv(), value = fields.createDiv();
                const renderValue = (): void => {
                  value.empty();
                  if (draft[`${field}Source`] === 'file') textField(value, 'Template note path', draft[`${field}TemplatePath`], text => { draft[`${field}TemplatePath`] = text; change(); }, 'Vault-relative path or Liquid template.');
                  else textField(value, 'Template text', draft[`${field}Template`], text => { draft[`${field}Template`] = text; change(); }, `Use ${kind}.name${kind === 'collection' ? ', collection.fullPathName' : ''}.`, field === 'body' ? 12 : 4);
                };
                selectField(source, 'Template source', draft[`${field}Source`], { inline: 'Inline text', file: 'Note in this vault' }, value => { draft[`${field}Source`] = value as TemplateSource; renderValue(); change(); });
                renderValue();
              }
            };
            if (field !== 'body') selectField(mode, 'Expression type', draft[`${field}Expression`].mode, { template: 'Template', regex: 'Regular expression' }, value => {
              draft[`${field}Expression`].mode = value as 'template' | 'regex'; renderFields(); change();
            });
            renderFields();
            if (field === 'filename') toggleField(editor, 'Auto-sanitize result', draft.filenameAutoSanitize, value => { draft.filenameAutoSanitize = value; change(); }).setDesc('Clean filename characters after rendering. Slashes remain folder separators; .md is added automatically.');
            return output.dispose;
          },
          validate: draft => validateMetadataNoteSettings(draft, kind), save: draft => save({ ...read(), ...fieldSettings(draft, field) }),
        }).open();
      }));
      return binding.dispose;
    },
  });
  return { type: 'page', name: `${label} notes`, desc: `Create Obsidian notes for Zotero ${kind === 'tag' ? 'tags' : 'collections'}.`, items: [
    previewInput(ctx, kind),
    generationCheck(ctx, kind),
    { type: 'group', heading: 'Filters', items: [
      { name: 'Selected input', render: setting => bindPreview(ctx, setting.infoEl, () => inputResult(read()), 'Filter result', kind).dispose },
      ...filterRules(ctx, {
        label: `${label} note`, fields: METADATA_NOTE_FILTER_FIELDS[kind], defaultField: kind === 'tag' ? 'tag' : 'fullPathName', allowCustomFields: false,
        previewKind: kind,
        read: () => read().filters, write: filters => save({ ...read(), filters }),
        validateRule: rule => { compileMetadataNoteFilters({ inclusions: { enabled: true, rules: [rule] }, exclusions: { enabled: false, rules: [] } }, kind); },
        previewRule: async rule => {
          const node = ctx.previews.metadataNode(kind);
          if (!node) throw new Error(`No ${kind} selected from the library.`);
          const fields = { tag: node.name, name: node.name, key: node.key ?? '', fullPathName: isObject(node.scope.collection) ? stringValue(node.scope.collection.fullPathName) : '' };
          const matches = compileMetadataNoteFilters({ inclusions: { enabled: true, rules: [rule] }, exclusions: { enabled: false, rules: [] } }, kind)(fields);
          return `${fields[rule.field as keyof typeof fields]}\n${matches ? 'Matches this filter.' : 'Does not match this filter.'}`;
        },
      }),
    ] },
    { type: 'group', heading: 'Destination', items: [
      field('Base directory', 'baseDirectory'),
      field('Filename template', 'filename'),
    ] },
    { type: 'group', heading: 'Content', items: [
      field('Title template', 'title'),
      field('Body template', 'body'),
    ] },
    { type: 'group', heading: 'Properties', items: [
      { name: 'Preserve unmanaged fields', desc: 'Keep existing properties that are not configured below.', render: setting => {
        setting.addToggle(input => input.setValue(read().preserveUnmanagedFields).onChange(value => run(ctx, () => save({ ...read(), preserveUnmanagedFields: value }))));
      } },
      { name: 'Note properties', render: setting => {
        setting.settingEl.addClass('zaf-property-table-setting');
        return propertyTable(ctx.owner.app, setting.controlEl.createDiv({ cls: 'zaf-settings-properties' }), { read: () => read().properties,
          write: properties => save({ ...read(), properties }), label: `${label} note properties`, namespace: kind,
          openTemplateFields: () => { void ctx.owner.openTemplateFields(); },
          preview: propertyPreview(ctx, kind, async () => {
            const note = await plan();
            return note.scope;
          }), defaults: () => defaultMetadataNoteSettings(kind).properties });
      } },
    ] },
    noteRelationshipDefaultsGroup(ctx, kind),
    { name: 'Note preview', desc: 'New note content for the selected preview input. Relationship links depend on the creation operation.', render: setting => bindPreview(ctx, setting.infoEl, async () => {
      const note = await plan();
      const vault = new ObsidianStore(ctx.owner.app, ctx.owner.manifest);
      const content = await new MetadataNotes(vault, new Templates(vault, ctx.owner.settings), ctx.owner.settings).content(note, new PropertyProcessing('stop'));
      const properties = content.properties;
      return `${note.path}\n\n${renderNote(undefined, { properties, body: content.body })}`;
    }, 'Complete note preview', kind).dispose },
  ] };

  async function inputResult(draft: MetadataNoteSettings): Promise<string> {
    const node = ctx.previews.metadataNode(kind);
    if (!node) throw new Error(`No ${kind} selected from the library.`);
    const fullPathName = isObject(node.scope.collection) ? stringValue(node.scope.collection.fullPathName) : undefined;
    const allowed = compileMetadataNoteFilters(draft.filters, kind)(kind === 'tag' ? { tag: node.name } : { name: node.name, fullPathName: fullPathName ?? '', key: node.key ?? '' });
    return `${kind === 'collection' ? fullPathName ?? node.name : node.name}\n${allowed ? 'Included.' : 'Excluded by filters.'}`;
  }
}
