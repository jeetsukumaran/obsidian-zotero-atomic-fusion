import type { App } from 'obsidian';
import { stringify } from 'yaml';
import { errorMessage, type NotePropertyRule, type PropertyType } from '../../types';
import { validateMetadataNoteProperty } from '../../metadata-note-settings';
import { isListProperty, isPropertyTemplate, PROPERTY_DESCRIPTIONS, PROPERTY_TYPES, validateProperty } from '../../properties';
import { ObsidianStore } from '../../obsidian-store';
import { PropertyProcessing } from '../../property-processing';
import { Templates } from '../../templates';
import type { SettingsContext } from './context';
import type { PreviewNoteKind } from './note-preview';
import { SettingsEditor, selectField, textField } from './editor';

export interface PropertyPreview {
  render: (property: NotePropertyRule) => Promise<{ name: string; value: string; document: string }>;
  subscribe: (refresh: () => void) => () => void;
}

export function propertyPreview(ctx: SettingsContext, kind: PreviewNoteKind,
  provide?: () => Promise<object>): PropertyPreview {
  return {
    subscribe: refresh => ctx.previews.subscribe(refresh),
    render: async property => {
      await ctx.previews.ensure(kind);
      const settings = ctx.owner.settings, scope = provide ? await provide() : await ctx.previews.scope(kind, settings);
      const result = await new Templates(new ObsidianStore(ctx.owner.app, ctx.owner.manifest), settings)
        .renderPropertyRows([property], scope, settings, new PropertyProcessing('stop'));
      const entry = Object.entries(result.values)[0];
      return entry ? { name: entry[0], value: stringify(entry[1], { lineWidth: 0 }).trimEnd(),
        document: stringify({ [entry[0]]: entry[1] }, { lineWidth: 0 }).trimEnd() }
        : { name: '(skipped)', value: '(skipped)', document: '(skipped)' };
    },
  };
}

export function bindPropertyPreview(preview: PropertyPreview, read: () => NotePropertyRule, name: HTMLElement, value: HTMLElement, document?: HTMLElement) {
  let revision = 0, active = true;
  const refresh = (): void => {
    if (!active) return;
    const current = ++revision;
    name.setText('Rendering…'); value.setText('Rendering…'); document?.setText('Rendering…');
    void preview.render(read()).then(result => {
      if (!active || current !== revision || !name.isConnected) return;
      name.setText(result.name); value.setText(result.value); document?.setText(result.document);
    }).catch(error => {
      if (!active || current !== revision || !name.isConnected) return;
      name.setText('Preview unavailable'); value.setText(errorMessage(error)); document?.setText(`Preview unavailable: ${errorMessage(error)}`);
    });
  };
  const unsubscribe = preview.subscribe(refresh);
  refresh();
  return { refresh, dispose: (): void => { active = false; revision++; unsubscribe(); } };
}

export function editProperty(app: App, value: NotePropertyRule, save: (value: NotePropertyRule) => Promise<void>, openTemplateFields: () => void,
  namespace?: 'zoteroDescriptorTag' | 'collection', preview?: PropertyPreview): void {
  new SettingsEditor(app, 'Note property', value, {
    save, validate: draft => { if (namespace) validateMetadataNoteProperty(draft); else validateProperty(draft); },
    render: (container, draft, validate) => {
      let refresh = (): void => {};
      const change = (): void => { validate(); refresh(); };
      container.createEl('p', { text: namespace ? `Property names and values accept LiquidJS with ${namespace}.name${namespace === 'collection' ? ' and collection.fullPathName' : ''}, plus the standard note variables. Choose how to update existing properties.`
        : 'Property names and values accept LiquidJS templates. For example, use List and {{ annotation.zoteroDescriptorTagsCombined.list }} to store annotation and reference Zotero descriptor tags after exclusions.' });
      const variables = container.createEl('p').createEl('a', { text: 'See available variables', href: '#' });
      variables.addEventListener('click', event => { event.preventDefault(); openTemplateFields(); });
      const nameField = container.createDiv(), typeField = container.createDiv(), valueField = container.createDiv(), policy = container.createDiv();
      const renderPolicy = (): void => {
        policy.empty();
        if (!namespace) return;
        selectField(policy, 'If property exists', draft.ifExists ?? 'overwrite', {
          ...(isListProperty(draft.type) ? { append: 'Add value if not already listed' } : {}),
          overwrite: 'Overwrite value', skip: 'Skip update',
        }, value => { draft.ifExists = value as NotePropertyRule['ifExists']; change(); });
      };
      const description = valueField.createDiv({ cls: 'setting-item-description' });
      const showType = (): void => {
        typeField.empty();
        const choices = isPropertyTemplate(draft.name) ? PROPERTY_TYPES : draft.name.trim() === 'tags' ? { tags: PROPERTY_TYPES.tags }
          : Object.fromEntries(Object.entries(PROPERTY_TYPES).filter(([type]) => type !== 'tags'));
        selectField(typeField, 'Property type', draft.type, choices, value => {
          draft.type = value as PropertyType;
          if (!isListProperty(draft.type) && draft.ifExists === 'append') draft.ifExists = 'overwrite';
          description.setText(PROPERTY_DESCRIPTIONS[draft.type]); renderPolicy(); change();
        });
        description.setText(PROPERTY_DESCRIPTIONS[draft.type]);
      };
      textField(nameField, 'Property name', draft.name, value => {
        draft.name = value;
        if (value.trim() === 'tags') draft.type = 'tags';
        else if (!isPropertyTemplate(value) && (draft.type === 'tags' || ['aliases', 'cssclasses'].includes(value.trim()))) draft.type = 'list';
        showType(); renderPolicy(); change();
      }, 'Literal name or LiquidJS template. A null or blank result silently skips this property.', 2);
      selectField(valueField, 'Empty value', draft.emptyValue ?? 'keep', { keep: 'Keep empty value', skip: 'Skip property' }, value => {
        draft.emptyValue = value as 'keep' | 'skip'; change();
      }).setDesc('Applies to empty strings and whitespace. Null or nil always skips the property.');
      textField(valueField, 'Value', draft.template, value => { draft.template = value; change(); },
        namespace ? `Enter a value or LiquidJS template, such as {{ ${namespace}.name }} or {{ ${namespace}Note.title }}. YAML quoting is automatic.`
          : 'Enter a value or LiquidJS template, such as {{ reference.title }}, [[{{ annotation.vaultNotePath }}]], or {{ annotation.zoteroDescriptorTagsCombined.list }}. YAML quoting is automatic.', 6);
      showType(); renderPolicy();
      if (preview) {
        nameField.createEl('p', { text: 'Rendered property name', cls: 'setting-item-description' });
        const name = nameField.createEl('pre', { cls: 'zaf-preview-result', attr: { 'aria-label': 'Rendered property name', 'aria-live': 'polite' } });
        valueField.createEl('p', { text: 'Rendered property value', cls: 'setting-item-description' });
        const value = valueField.createEl('pre', { cls: 'zaf-preview-result', attr: { 'aria-label': 'Rendered property value', 'aria-live': 'polite' } });
        const result = container.createDiv({ cls: 'zaf-template-preview' });
        result.createEl('p', { text: 'Rendered property', cls: 'setting-item-description' });
        const document = result.createEl('pre', { cls: 'zaf-preview-result', attr: { 'aria-label': 'Rendered property', 'aria-live': 'polite' } });
        const binding = bindPropertyPreview(preview, () => draft, name, value, document);
        refresh = binding.refresh;
        return binding.dispose;
      }
    },
  }).open();
}
