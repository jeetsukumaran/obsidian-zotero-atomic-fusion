import { ButtonComponent, ExtraButtonComponent, Notice, type App, type Setting } from 'obsidian';
import { PROPERTY_TYPES } from '../../properties';
import { errorMessage, type NotePropertyRule } from '../../types';
import { preview } from './context';
import { bindPropertyPreview, editProperty, type PropertyPreview } from './property-editor';

export function propertyTableHelp(setting: Setting, openTemplateFields: () => void): void {
  setting.setDesc('Define frontmatter properties and values using templates. See here for ');
  const link = setting.descEl.createEl('a', { text: 'syntax and available variables', href: '#' });
  link.addEventListener('click', event => { event.preventDefault(); openTemplateFields(); });
  setting.descEl.appendText('.');
}

export function propertyTable(app: App, container: HTMLElement, options: {
  read: () => NotePropertyRule[];
  write: (properties: NotePropertyRule[]) => Promise<void>;
  label: string;
  openTemplateFields: () => void;
  namespace?: 'zoteroDescriptorTag' | 'collection';
  preview?: PropertyPreview;
  defaults?: () => NotePropertyRule[];
}): () => void {
  const bindings: Array<() => void> = [];
  let active = true;
  const run = (action: () => Promise<void>): void => { void action().catch(error => new Notice(errorMessage(error))); };
  const write = async (properties: NotePropertyRule[]): Promise<void> => { await options.write(properties); if (active && container.isConnected) render(); };
  const edit = (property?: NotePropertyRule, copy = false): void => {
    const draft: NotePropertyRule = property ? { ...property } : { name: '', template: '', type: 'text',
      ...(options.namespace ? { emptyValue: 'keep', ifExists: 'overwrite' } : {}) };
    if (property && copy && !options.namespace) {
      draft.name = `${property.name}-copy`;
      for (let count = 2; options.read().some(other => other.name === draft.name); count++) draft.name = `${property.name}-copy-${count}`;
    }
    editProperty(app, draft, async value => {
      const rows = [...options.read()], index = property ? rows.indexOf(property) : -1;
      if (property && index < 0) throw new Error('This property changed while the editor was open. Reopen it to edit the current value.');
      if (!property) rows.push(value);
      else if (copy) rows.splice(index + 1, 0, value);
      else rows[index] = value;
      await write(rows);
    }, options.openTemplateFields, options.namespace, options.preview);
  };
  const render = (): void => {
    for (const dispose of bindings.splice(0)) dispose();
    container.empty();
    const scroll = container.createDiv({ cls: 'zaf-property-table-scroll' });
    const table = scroll.createEl('table', { cls: 'zaf-note-property-table', attr: { 'aria-label': options.label } });
    const header = table.createEl('thead').createEl('tr');
    for (const text of ['Property', 'Value', 'Type', 'Empty value', ...(options.namespace ? ['If present'] : []), 'Actions']) header.createEl('th', { text, attr: { scope: 'col' } });
    const body = table.createEl('tbody');
    options.read().forEach((property, index, rows) => {
      const row = body.createEl('tr', { cls: 'zaf-settings-entry' });
      const name = row.createEl('td'), value = row.createEl('td');
      name.createDiv({ text: preview(property.name), cls: 'zaf-property-template' });
      value.createDiv({ text: preview(property.template), cls: 'zaf-property-template' });
      if (options.preview) {
        const nameResult = name.createEl('pre', { cls: 'zaf-property-preview', attr: { 'aria-label': 'Rendered property name', 'aria-live': 'polite' } });
        const valueResult = value.createEl('pre', { cls: 'zaf-property-preview', attr: { 'aria-label': 'Rendered property value', 'aria-live': 'polite' } });
        bindings.push(bindPropertyPreview(options.preview, () => property, nameResult, valueResult).dispose);
      }
      for (const text of [PROPERTY_TYPES[property.type], property.emptyValue ?? 'keep',
        ...(options.namespace ? [property.ifExists ?? 'overwrite'] : [])]) row.createEl('td', { text });
      const actions = row.createEl('td', { cls: 'zaf-property-actions' });
      const button = (icon: string, label: string, action: () => void, disabled = false): void => {
        new ExtraButtonComponent(actions).setIcon(icon).setTooltip(label).setDisabled(disabled).onClick(action);
      };
      const noun = 'property';
      button('pencil', `Edit ${noun}`, () => edit(property));
      button('copy', `Copy ${noun}`, () => edit(property, true));
      for (const [offset, icon, direction] of [[-1, 'arrow-up', 'up'], [1, 'arrow-down', 'down']] as const) {
        button(icon, `Move ${noun} ${direction}`, () => run(async () => {
          const current = [...options.read()], at = current.indexOf(property), next = at + offset;
          if (at < 0 || next < 0 || next >= current.length) return;
          [current[at], current[next]] = [current[next]!, current[at]!]; await write(current);
        }), index + offset < 0 || index + offset >= rows.length);
      }
      button('trash', `Delete ${noun}`, () => run(() => write(options.read().filter(row => row !== property))));
    });
    const actions = container.createDiv({ cls: 'zaf-property-table-buttons' });
    new ButtonComponent(actions).setButtonText('Add property').onClick(() => edit()).buttonEl.setAttribute('aria-label', 'Add property');
    if (options.defaults) new ButtonComponent(actions).setButtonText('Restore defaults').onClick(() => run(() => write(options.defaults!())));
  };
  render();
  return () => { active = false; for (const dispose of bindings.splice(0)) dispose(); container.remove(); };
}
