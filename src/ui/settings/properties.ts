import type { SettingDefinitionGroup } from 'obsidian';
import { defaultSettings } from '../../defaults';
import type { NoteProperty } from '../../types';
import { toggle, type SettingsContext } from './context';
import { propertyPreview } from './property-editor';
import { propertyTable } from './property-table';

export function propertiesGroup(ctx: SettingsContext, kind: 'annotation' | 'citation' | 'comment' = 'annotation'): SettingDefinitionGroup {
  const key = kind === 'comment' ? 'commentProperties' : kind === 'citation' ? 'citationNoteProperties' : 'properties';
  const read = (): NoteProperty[] => ctx.owner.settings[key];
  const write = async (properties: NoteProperty[]): Promise<void> => { await ctx.patch({ [key]: properties }); ctx.update(); };
  return {
    type: 'group', heading: 'Properties', items: [
      toggle('Preserve unmanaged fields', kind === 'comment' ? 'commentPreserveUnmanagedFields' : kind === 'citation' ? 'citationNotePreserveUnmanagedFields' : 'preserveUnmanagedFields', 'Keep existing frontmatter fields absent from these mappings.'),
      { name: 'Note properties', render: setting => {
        setting.settingEl.addClass('zaf-property-table-setting');
        return propertyTable(ctx.owner.app, setting.controlEl.createDiv({ cls: 'zaf-settings-properties' }), {
          read, write, label: `${kind === 'comment' ? 'Comment' : kind === 'citation' ? 'Citation' : 'Annotation'} note properties`,
          openTemplateFields: () => { void ctx.owner.openTemplateFields(); },
          preview: propertyPreview(ctx, kind), defaults: () => defaultSettings()[key],
        });
      } },
    ],
  };
}
