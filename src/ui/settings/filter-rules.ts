import { type SettingGroupItem } from 'obsidian';
import { ANNOTATION_COLORS } from '../../annotation-colors';
import { COLOR_PREDICATES, FILTER_MODES, TEXT_PREDICATES } from '../../filters';
import type { FilterMode, FilterRule, TargetFilters } from '../../types';
import { editableList, run, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField } from './editor';
import { bindPreview } from './preview-fields';
import type { PreviewNoteKind } from './note-preview';

const FILTER_ROW_CLASSES = ['zaf-filter-set-header', 'zaf-settings-entry',
  ...Object.keys(FILTER_MODES).flatMap(mode => [`zaf-${mode}-header`, `zaf-${mode}-rule`])];

export interface FilterRuleOptions {
  label: string;
  fields: Record<string, string>;
  defaultField: string;
  allowCustomFields: boolean;
  read: () => TargetFilters;
  write: (filters: TargetFilters) => Promise<void>;
  validateRule: (rule: FilterRule) => void;
  previewRule?: (rule: FilterRule) => Promise<string>;
  previewKind?: PreviewNoteKind;
}

/** Shared inclusion/exclusion controls for catalog filters and metadata note mappings. */
export function filterRules(ctx: SettingsContext, options: FilterRuleOptions): SettingGroupItem[] {
  const save = async (change: (filters: TargetFilters) => void): Promise<void> => {
    const filters = structuredClone(options.read()); change(filters);
    await options.write(filters); ctx.update();
  };
  const sections: SettingGroupItem[] = [];
  for (const mode of Object.keys(FILTER_MODES) as FilterMode[]) {
    const rules = editableList(ctx, {
      heading: FILTER_MODES[mode], reorder: false, cls: '', noun: 'filter',
      read: () => options.read()[mode].rules,
      write: rules => save(filters => { filters[mode].rules = rules; }),
      create: (): FilterRule => ({ field: options.defaultField, predicate: 'contains', value: '' }),
      name: rule => `${options.fields[rule.field] ?? rule.field} · ${({ ...TEXT_PREDICATES, ...COLOR_PREDICATES })[rule.predicate]}`,
      describe: rule => Array.isArray(rule.value) ? rule.value.map(color => ANNOTATION_COLORS[color] ?? color).join(', ')
        : rule.value || '(empty)',
      edit: (rule, persist) => new SettingsEditor(ctx.owner.app, `${options.label} ${mode === 'inclusions' ? 'inclusion' : 'exclusion'} filter`, rule, {
        save: persist, validate: options.validateRule,
        render: (container, draft, validateDraft) => {
          let output: ReturnType<typeof bindPreview> | undefined;
          const validate = (): void => { validateDraft(); output?.refresh(); };
          let custom = options.allowCustomFields && !Object.hasOwn(options.fields, draft.field);
          const fieldDetails = container.createDiv(), controls = container.createDiv();
          const renderValue = (): void => {
            controls.empty();
            const color = draft.field === 'annotationColor';
            selectField(controls, 'Predicate', draft.predicate, color ? COLOR_PREDICATES : TEXT_PREDICATES, value => {
              draft.predicate = value as FilterRule['predicate']; renderValue(); validate();
            });
            if (color) {
              const choices = controls.createEl('fieldset', { cls: 'zaf-filter-colors' });
              choices.createEl('legend', { text: 'Annotation colors' });
              for (const [value, name] of Object.entries(ANNOTATION_COLORS)) {
                const label = choices.createEl('label');
                const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': name } });
                input.checked = Array.isArray(draft.value) && draft.value.includes(value);
                const swatch = label.createSpan({ cls: 'zaf-color-swatch' }); swatch.style.backgroundColor = value;
                label.createSpan({ text: `${name} (${value})` });
                input.addEventListener('change', () => {
                  const selected = Array.isArray(draft.value) ? draft.value : [];
                  draft.value = input.checked ? [...selected, value] : selected.filter(color => color !== value); validate();
                });
              }
            } else if (!['is-empty', 'is-not-empty'].includes(draft.predicate)) {
              textField(controls, 'Value', typeof draft.value === 'string' ? draft.value : '', value => { draft.value = value; validate(); },
                'Case-sensitive text or /regex/flags, such as /^private\\//i. Equals matches the entire value; Starts with and Ends with anchor the match.');
            }
          };
          const changeField = (value: string): void => {
            draft.field = value;
            if (value === 'annotationColor') { draft.predicate = 'is-any-of'; draft.value = []; }
            else if (Array.isArray(draft.value)) { draft.predicate = 'contains'; draft.value = ''; }
            renderValue(); validate();
          };
          const field = selectField(container, 'Field', custom ? '__custom' : draft.field,
            { ...options.fields, ...(options.allowCustomFields ? { __custom: 'Other Zotero field…' } : {}) }, value => {
              custom = options.allowCustomFields && value === '__custom'; fieldDetails.empty();
              if (custom) {
                changeField('');
                textField(fieldDetails, 'Field name', draft.field, changeField, 'A Zotero field or dotted path, such as DOI or creators.name.');
              } else changeField(value);
            });
          container.prepend(field.settingEl);
          if (custom) textField(fieldDetails, 'Field name', draft.field, changeField);
          renderValue();
          if (options.previewRule) output = bindPreview(ctx, container, () => options.previewRule!(draft), 'Filter rule result', options.previewKind);
          return () => output?.dispose();
        },
      }).open(),
    });
    for (const [index, item] of (rules.items ?? []).entries()) {
      const rule = options.read()[mode].rules[index]!;
      if ('render' in item && item.render) {
        const render = item.render;
        item.render = (setting, group) => {
          setting.settingEl.removeClass(...FILTER_ROW_CLASSES);
          setting.settingEl.addClass(`zaf-${mode}-rule`);
          const cleanup = render(setting, group);
          const output = options.previewRule ? bindPreview(ctx, setting.infoEl, () => options.previewRule!(rule), 'Filter rule result', options.previewKind) : undefined;
          return () => { cleanup?.(); output?.dispose(); };
        };
      }
    }
    sections.push({ name: FILTER_MODES[mode], desc: options.read()[mode].rules.length ? undefined : 'No filters configured.', render: setting => {
      setting.settingEl.removeClass(...FILTER_ROW_CLASSES);
      setting.settingEl.addClass('zaf-filter-set-header', `zaf-${mode}-header`);
      const label = setting.controlEl.createEl('label', { cls: 'zaf-filter-enabled' });
      const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': `${options.label} ${FILTER_MODES[mode].toLowerCase()} enabled` } });
      input.checked = options.read()[mode].enabled;
      label.createSpan({ text: 'Enabled' });
      input.addEventListener('change', () => {
        const enabled = input.checked; input.disabled = true;
        run(ctx, () => save(filters => { filters[mode].enabled = enabled; }));
      });
      setting.addExtraButton(button => button.setIcon('plus').setTooltip('Add filter').onClick(() => { rules.addItem!.action(button.extraSettingsEl); }));
    } }, ...(rules.items ?? []));
  }
  return sections;
}
