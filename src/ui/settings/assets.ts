import type { SettingDefinitionPage } from 'obsidian';
import { toggle, type SettingsContext } from './context';
import { templateSetting } from './templates';
import { previewInput } from './preview-fields';

export function assetsPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Images and attachments', desc: 'Configure asset imports and missing-image behavior.', items: [
      previewInput(ctx, 'annotation'),
      toggle('Import images', 'importImages', 'Copy annotation images and locally available embedded Comment images into the vault.'),
      { name: 'Missing images', desc: 'Shared by Annotation and Comment notes. Each annotation export dialog can override this behavior.', control: { type: 'dropdown', key: 'missingImagePolicy', options: { abort: 'Stop this note', export: 'Export available content and report missing images' } } },
      { name: 'Image cache data directory template', desc: 'Optional absolute path or LiquidJS template; blank uses the detected Zotero data directory.', control: { type: 'text', key: 'zoteroDataDirectory' } },
      toggle('Also import the original attachment', 'importAttachment', 'Copy the annotation’s PDF, EPUB, or other local attachment as a secondary asset.'),
      templateSetting(ctx, 'assetPath', 'Asset path template', 'Use asset.key, asset.kind, and asset.extension; the extension is added automatically.'),
    ],
  };
}
