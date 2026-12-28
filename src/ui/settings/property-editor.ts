import type { App } from 'obsidian';
import type { NotePropertyRule, PropertyType } from '../../types';
import { validateMetadataNoteProperty } from '../../metadata-note-settings';
import { isListProperty, isPropertyTemplate, PROPERTY_DESCRIPTIONS, PROPERTY_TYPES, validateProperty } from '../../properties';
import { SettingsEditor, selectField, textField } from './editor';

export function editProperty(app: App, value: NotePropertyRule, save: (value: NotePropertyRule) => Promise<void>, namespace?: 'tag' | 'collection'): void {
  new SettingsEditor(app, 'Note property', value, {
    save, validate: draft => { if (namespace) validateMetadataNoteProperty(draft); else validateProperty(draft); },
    render: (container, draft, validate) => {
      container.createEl('p', { text: namespace ? `Names and values accept LiquidJS with ${namespace}.name${namespace === 'collection' ? ' and collection.fullPathName' : ''}, plus the standard note variables. Choose how to update existing properties.`
        : 'Property names and values accept LiquidJS templates. For example, use List and {{ annotation.tagsCombined.list }} to store annotation and reference tags after exclusions.' });
      const nameField = container.createDiv(), typeField = container.createDiv(), valueField = container.createDiv(), policy = container.createDiv();
      const renderPolicy = (): void => {
        policy.empty();
        if (!namespace) return;
        selectField(policy, 'If property exists', draft.ifExists ?? 'overwrite', {
          ...(isListProperty(draft.type) ? { append: 'Add value if not already listed' } : {}),
          overwrite: 'Overwrite value', skip: 'Skip update',
        }, value => { draft.ifExists = value as NotePropertyRule['ifExists']; validate(); });
      };
      const description = valueField.createDiv({ cls: 'setting-item-description' });
      const showType = (): void => {
        typeField.empty();
        const choices = isPropertyTemplate(draft.name) ? PROPERTY_TYPES : draft.name.trim() === 'tags' ? { tags: PROPERTY_TYPES.tags }
          : Object.fromEntries(Object.entries(PROPERTY_TYPES).filter(([type]) => type !== 'tags'));
        selectField(typeField, 'Property type', draft.type, choices, value => {
          draft.type = value as PropertyType;
          if (!isListProperty(draft.type) && draft.ifExists === 'append') draft.ifExists = 'overwrite';
          description.setText(PROPERTY_DESCRIPTIONS[draft.type]); renderPolicy(); validate();
        });
        description.setText(PROPERTY_DESCRIPTIONS[draft.type]);
      };
      textField(nameField, 'Property name', draft.name, value => {
        draft.name = value;
        if (value.trim() === 'tags') draft.type = 'tags';
        else if (!isPropertyTemplate(value) && (draft.type === 'tags' || ['aliases', 'cssclasses'].includes(value.trim()))) draft.type = 'list';
        showType(); renderPolicy(); validate();
      }, 'Literal name or LiquidJS template. A null or blank result silently skips this property.', 2);
      selectField(valueField, 'Empty value', draft.emptyValue ?? 'keep', { keep: 'Keep empty value', skip: 'Skip property' }, value => {
        draft.emptyValue = value as 'keep' | 'skip'; validate();
      }).setDesc('Applies to empty strings and whitespace. Null or nil always skips the property.');
      textField(valueField, 'Value', draft.template, value => { draft.template = value; validate(); },
        namespace ? `Enter a value or LiquidJS template, such as {{ ${namespace}.name }} or {{ ${namespace}Note.title }}. Matching rules expose match.groups and match.values. YAML quoting is automatic.`
          : 'Enter a value or LiquidJS template, such as {{ reference.title }}, [[{{ annotation.vaultNotePath }}]], or {{ annotation.tagsCombined.list }}. YAML quoting is automatic.', 6);
      showType(); renderPolicy();
    },
  }).open();
}
