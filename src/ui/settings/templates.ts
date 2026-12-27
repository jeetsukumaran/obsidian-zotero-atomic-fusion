import type { SettingDefinition } from 'obsidian';
import { defaultSettings } from '../../defaults';
import { validateBacklinkPropertyTemplate } from '../../properties';
import { citationNotePropertyNames } from '../../citation-notes';
import { ObsidianStore } from '../../obsidian-store';
import { previewTemplate, templateExample } from '../../template-preview';
import { errorMessage, isPathTemplate, stringValue, type Settings, type TemplateKind, type TemplateSource } from '../../types';
import { preview, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField, toggleField } from './editor';

export function templateSetting(ctx: SettingsContext, kind: TemplateKind, name: string, desc: string): SettingDefinition {
  const read = (settings: Settings) => ({ source: settings[`${kind}Source`], text: settings[`${kind}Template`], path: settings[`${kind}TemplatePath`],
    autoSanitize: isPathTemplate(kind) ? settings[`${kind}AutoSanitize`] : false });
  const patch = (draft: ReturnType<typeof read>): Partial<Settings> => ({
    [`${kind}Source`]: draft.source, [`${kind}Template`]: draft.text, [`${kind}TemplatePath`]: draft.path,
    ...(isPathTemplate(kind) ? { [`${kind}AutoSanitize`]: draft.autoSanitize } : {}),
  });
  const current = read(ctx.owner.settings);
  return {
    name, desc: `${current.source === 'file' ? 'Vault note' : 'Inline'}: ${preview(current.source === 'file' ? current.path : current.text)}`,
    aliases: [desc, 'LiquidJS', 'template source', 'restore default', 'preview', 'auto-sanitize'],
    render: setting => void setting.addButton(button => button.setButtonText('Edit').setTooltip(`Edit ${name.toLowerCase()}`).onClick(() => {
      const example = templateExample();
      const vault = new ObsidianStore(ctx.owner.app);
      new SettingsEditor(ctx.owner.app, name, read(ctx.owner.settings), {
        defaults: () => read(defaultSettings()),
        render: (container, draft, validate) => {
          const source = container.createDiv(), file = container.createDiv(), inline = container.createDiv();
          let revision = 0;
          const refresh = async (): Promise<void> => {
            const currentRevision = ++revision;
            output.setText('Rendering example…'); raw.empty(); error.empty();
            try {
              const result = await previewTemplate(kind, { ...ctx.owner.settings, ...patch(draft) }, vault, example);
              if (currentRevision !== revision || !container.isConnected) return;
              output.setText(result.result || '(empty)');
              if (isPathTemplate(kind)) raw.setText(result.rendered || '(empty)');
            } catch (cause) {
              if (currentRevision !== revision || !container.isConnected) return;
              output.setText('Preview unavailable'); error.setText(errorMessage(cause));
            }
          };
          const change = (): void => { validate(); void refresh(); };
          const show = (): void => { file.hidden = draft.source !== 'file'; inline.hidden = draft.source !== 'inline'; };
          selectField(source, 'Template source', draft.source, { inline: 'Inline text', file: 'Note in this vault' }, value => {
            draft.source = value as TemplateSource; show(); change();
          });
          textField(file, 'Template note path', draft.path, value => { draft.path = value; change(); }, 'Vault-relative path or LiquidJS path template.');
          textField(inline, 'Template text', draft.text, value => { draft.text = value; change(); }, `${desc} This template produces text; use .string or join to format lists.`, kind === 'body' || kind === 'citationNoteBody' || kind === 'commentBody' ? 12 : 4);
          if (isPathTemplate(kind)) toggleField(container, 'Auto-sanitize result', draft.autoSanitize, value => {
            draft.autoSanitize = value; change();
          }).setDesc('Clean filename characters after rendering. Slashes remain folder separators. When off, invalid names report an error.');
          const preview = container.createDiv({ cls: 'zaf-template-preview' });
          preview.createEl('p', { text: 'Example preview', cls: 'zaf-template-preview-title' });
          preview.createEl('p', { text: 'Example data: lovelace2024 · attachment ATTACH01 · annotation ANNOT001 · page 12. No Zotero connection is needed.', cls: 'setting-item-description' });
          const details = preview.createEl('details');
          details.createEl('summary', { text: 'Example values' });
          details.createEl('pre', { text: `sourceKey: lovelace2024\nannotation.highlight: ${example.annotation.annotation.highlight}\nannotation.annotationSortIndex: 00012|000001\ncomment.note: ${example.comment.comment.note}\ncomment.dateAdded: ${stringValue(example.comment.comment.dateAdded)}\nasset.key: IMAGE001\nasset.extension: png` });
          preview.createEl('p', { text: isPathTemplate(kind) ? 'Predicted path' : 'Predicted text' });
          const output = preview.createEl('pre', { attr: { 'aria-label': 'Predicted result', 'aria-live': 'polite' } });
          const before = preview.createEl('details'); before.hidden = !isPathTemplate(kind);
          before.createEl('summary', { text: 'Rendered template before path processing' });
          const raw = before.createEl('pre', { attr: { 'aria-label': 'Rendered template' } });
          const error = preview.createDiv({ cls: 'zaf-error', attr: { role: 'status' } });
          show(); void refresh();
        },
        validate: draft => { if (draft.source === 'file' && !draft.path.trim()) throw new Error('Enter a template note path.'); },
        save: async draft => {
          await ctx.patch(patch(draft));
          ctx.update();
        },
      }).open();
    })),
  };
}

export function blockIDSetting(ctx: SettingsContext): SettingDefinition {
  return {
    name: 'Block ID template', desc: preview(ctx.owner.settings.blockIDTemplate), aliases: ['annotation block link', 'LiquidJS'],
    render: setting => void setting.addButton(button => button.setButtonText('Edit').setTooltip('Edit block ID template').onClick(() => {
      new SettingsEditor(ctx.owner.app, 'Block ID template', { text: ctx.owner.settings.blockIDTemplate }, {
        defaults: () => ({ text: defaultSettings().blockIDTemplate }),
        render: (container, draft) => { textField(container, 'Template text', draft.text, value => { draft.text = value; },
          'Render letters, digits, and hyphens without ^. Derived fields are available unless they create a circular dependency.', 6); },
        save: async draft => { await ctx.patch({ blockIDTemplate: draft.text }); ctx.update(); },
      }).open();
    })),
  };
}

export function citationNoteBacklinkSetting(ctx: SettingsContext): SettingDefinition {
  const name = 'Default backlink property';
  return {
    name, desc: `Property on each citation note containing links to its annotation notes. Current default: ${preview(ctx.owner.settings.correspondingCitationNoteBacklinkProperty)}`,
    aliases: ['Add backlink to annotation note under property', 'reference-annotations', 'LiquidJS'],
    render: setting => void setting.addButton(button => button.setButtonText('Edit').setTooltip(`Edit ${name.toLowerCase()}`).onClick(() => {
      new SettingsEditor(ctx.owner.app, name, { text: ctx.owner.settings.correspondingCitationNoteBacklinkProperty }, {
        defaults: () => ({ text: defaultSettings().correspondingCitationNoteBacklinkProperty }),
        render: (container, draft, validate) => { textField(container, 'Template text', draft.text, value => { draft.text = value; validate(); },
          'Names the property on each citation note that contains links back to annotation notes. Used by “Add backlink to annotation note under property” in annotation generation dialogs. Enter a literal name or LiquidJS template, evaluated per annotation with annotation and reference variables. No single tag or collection is selected. Changing this default replaces the older remembered backlink choice; the dialog remains editable.', 6); },
        validate: draft => validateBacklinkPropertyTemplate(draft.text, citationNotePropertyNames(ctx.owner.settings)),
        save: async draft => { await ctx.patch({ correspondingCitationNoteBacklinkProperty: draft.text }); ctx.update(); },
      }).open();
    })),
  };
}
