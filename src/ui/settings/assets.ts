import type { SettingDefinitionPage } from 'obsidian';
import { run, toggle, type SettingsContext } from './context';
import { templateSetting } from './templates';
import { previewInput } from './preview-fields';

export function assetsPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Images and attachments', desc: 'Configure asset imports and missing-image behavior.', items: [
      previewInput(ctx, 'citation'),
      toggle('Import images', 'importImages', 'Copy annotation images and locally available embedded Comment images into the vault.'),
      { name: 'Missing images', desc: 'Shared by Annotation and Comment notes. Each annotation export dialog can override this behavior.', control: { type: 'dropdown', key: 'missingImagePolicy', options: { abort: 'Stop this note', export: 'Export available content and report missing images' } } },
      { name: 'Image cache data directory template', desc: 'Optional absolute path or LiquidJS template; blank uses the detected Zotero data directory.', control: { type: 'text', key: 'zoteroDataDirectory' } },
      toggle('Also import the original attachment', 'importAttachment', 'Copy the annotation’s PDF, EPUB, or other local attachment as a secondary asset.'),
      { name: 'Asset location', desc: 'Use the note’s folder or a vault directory shared by its Reference.', render: setting => {
        const group = setting.controlEl.createDiv({ cls: 'zaf-asset-location-options', attr: { role: 'radiogroup', 'aria-label': 'Asset location' } });
        for (const [value, label] of [['parent', 'Save in subdirectory of asset parent'], ['vault', 'Save in vault directory']] as const) {
          const option = group.createEl('label');
          const input = option.createEl('input', { type: 'radio', attr: { name: 'zaf-asset-location', value } });
          input.checked = ctx.owner.settings.assetLocation === value;
          input.addEventListener('change', () => { if (input.checked) run(ctx, () => ctx.patch({ assetLocation: value })); });
          option.createSpan({ text: label });
        }
      } },
      { name: 'Asset subdirectory', desc: 'Relative to the generated Annotation or Comment note’s folder.', control: { type: 'text', key: 'assetSubdirectory' } },
      templateSetting(ctx, 'assetDirectory', 'Vault asset directory', 'Vault-relative directory template. Use Reference, Citation note, and Reference-level Zotero fields.'),
    ],
  };
}
