import type { SettingDefinitionRender } from 'obsidian';
import { defaultSettings } from '../../defaults';
import { ObsidianStore } from '../../obsidian-store';
import { previewNoteScope, previewTemplate } from '../../template-preview';
import { Templates } from '../../templates';
import { isPathTemplate, type Settings, type TemplateKind, type TemplateSource } from '../../types';
import { preview, run, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField, toggleField } from './editor';
import { bindPreview } from './preview-fields';

export function baseDirectorySetting(ctx: SettingsContext, kind: 'annotation' | 'citation' | 'comment'): SettingDefinitionRender {
  const key = kind === 'annotation' ? 'annotationsBase' : kind === 'citation' ? 'citationNotesBase' : 'commentsBase';
  return { name: 'Base directory', desc: 'Vault-relative folder or LiquidJS template.', render: setting => {
    const output = bindPreview(ctx, setting.infoEl, async () => {
      const settings = ctx.owner.settings, vault = new ObsidianStore(ctx.owner.app, ctx.owner.manifest);
      const scope = await previewNoteScope(kind, settings, vault, ctx.previews.templateExample(), { content: false });
      return await new Templates(vault, settings).renderText(`{{ ${key} }}`, scope) || '(vault root)';
    }, 'Base directory result');
    setting.addText(input => {
      input.inputEl.setAttribute('aria-label', 'Base directory');
      input.setValue(ctx.owner.settings[key]).onChange(value => run(ctx, async () => { await ctx.patch({ [key]: value }); output.refresh(); }));
    });
    return output.dispose;
  } };
}

export function templateSetting(ctx: SettingsContext, kind: TemplateKind, name: string, desc: string): SettingDefinitionRender {
  const read = (settings: Settings) => ({ source: settings[`${kind}Source`], text: settings[`${kind}Template`], path: settings[`${kind}TemplatePath`],
    autoSanitize: isPathTemplate(kind) ? settings[`${kind}AutoSanitize`] : false });
  const patch = (draft: ReturnType<typeof read>): Partial<Settings> => ({
    [`${kind}Source`]: draft.source, [`${kind}Template`]: draft.text, [`${kind}TemplatePath`]: draft.path,
    ...(isPathTemplate(kind) ? { [`${kind}AutoSanitize`]: draft.autoSanitize } : {}),
  });
  const current = read(ctx.owner.settings), vault = new ObsidianStore(ctx.owner.app, ctx.owner.manifest);
  const render = (settings: Settings) => previewTemplate(kind, settings, vault, ctx.previews.templateExample());
  return {
    name, desc: `${current.source === 'file' ? 'Vault note' : 'Inline'}: ${preview(current.source === 'file' ? current.path : current.text)}`,
    aliases: [desc, 'LiquidJS', 'template source', 'restore default', 'preview', 'auto-sanitize'],
    render: setting => {
      const inlinePreview = bindPreview(ctx, setting.infoEl, async () => (await render(ctx.owner.settings)).result, `${name} result`);
      setting.addButton(button => button.setButtonText('Edit').setTooltip(`Edit ${name.toLowerCase()}`).onClick(() => {
        new SettingsEditor(ctx.owner.app, name, read(ctx.owner.settings), {
          defaults: () => read(defaultSettings()),
          render: (container, draft, validate) => {
            const source = container.createDiv(), file = container.createDiv(), inline = container.createDiv();
            let refresh = (): void => {};
            const change = (): void => { validate(); refresh(); };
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
            preview.createEl('p', { text: 'Library preview', cls: 'zaf-template-preview-title' });
            preview.createEl('p', { text: 'Uses the preview input selected on the settings page.', cls: 'setting-item-description' });
            const result = bindPreview(ctx, preview, async () => (await render({ ...ctx.owner.settings, ...patch(draft) })).result);
            const before = preview.createEl('details'); before.hidden = !isPathTemplate(kind);
            before.createEl('summary', { text: 'Rendered template before path processing' });
            const raw = isPathTemplate(kind) ? bindPreview(ctx, before, async () => (await render({ ...ctx.owner.settings, ...patch(draft) })).rendered, 'Rendered template') : undefined;
            refresh = () => { result.refresh(); raw?.refresh(); };
            show();
            return () => { result.dispose(); raw?.dispose(); };
          },
          validate: draft => { if (draft.source === 'file' && !draft.path.trim()) throw new Error('Enter a template note path.'); },
          save: async draft => { await ctx.patch(patch(draft)); ctx.update(); },
        }).open();
      }));
      return inlinePreview.dispose;
    },
  };
}

export function blockIDSetting(ctx: SettingsContext): SettingDefinitionRender {
  const render = async (text = ctx.owner.settings.blockIDTemplate): Promise<string> => {
    const settings = { ...ctx.owner.settings, blockIDTemplate: text }, vault = new ObsidianStore(ctx.owner.app, ctx.owner.manifest);
    const scope = await previewNoteScope('annotation', settings, vault, ctx.previews.templateExample(), { content: false });
    return new Templates(vault, settings).renderText('{{ zt.blockID }}', scope);
  };
  return {
    name: 'Block ID template', desc: preview(ctx.owner.settings.blockIDTemplate), aliases: ['annotation block link', 'LiquidJS'],
    render: setting => {
      const result = bindPreview(ctx, setting.infoEl, () => render(), 'Block ID template result');
      setting.addButton(button => button.setButtonText('Edit').setTooltip('Edit block ID template').onClick(() => {
        new SettingsEditor(ctx.owner.app, 'Block ID template', { text: ctx.owner.settings.blockIDTemplate }, {
          defaults: () => ({ text: defaultSettings().blockIDTemplate }),
          render: (container, draft) => {
            let refresh = (): void => {};
            textField(container, 'Template text', draft.text, value => { draft.text = value; refresh(); },
              'Render letters, digits, and hyphens without ^. Derived fields are available unless they create a circular dependency.', 6);
            const preview = bindPreview(ctx, container, () => render(draft.text));
            refresh = preview.refresh;
            return preview.dispose;
          },
          save: async draft => { await ctx.patch({ blockIDTemplate: draft.text }); ctx.update(); },
        }).open();
      }));
      return result.dispose;
    },
  };
}
