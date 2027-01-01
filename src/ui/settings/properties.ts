import type { SettingDefinitionGroup } from 'obsidian';
import { defaultSettings } from '../../defaults';
import type { NoteProperty } from '../../types';
import { toggle, type SettingsContext } from './context';
import { propertyPreview } from './property-editor';
import { propertyTable, propertyTableHelp } from './property-table';
import { aggregateNoteScope } from '../../note-destinations';
import type { AnnotationContext, CommentContext } from '../../types';

export function propertiesGroup(ctx: SettingsContext, kind: 'annotation' | 'citation' | 'comment' = 'annotation'): SettingDefinitionGroup {
  const aggregate = kind === 'comment' ? ctx.owner.settings.commentNoteModality === 'aggregate' : kind === 'annotation' && ctx.owner.settings.annotationNoteModality === 'aggregate';
  const key = kind === 'comment' ? aggregate ? 'aggregateCommentProperties' : 'commentProperties' : kind === 'citation' ? 'citationNoteProperties' : aggregate ? 'aggregateAnnotationProperties' : 'properties';
  const read = (): NoteProperty[] => ctx.owner.settings[key];
  const write = async (properties: NoteProperty[]): Promise<void> => { await ctx.patch({ [key]: properties }); ctx.update(); };
  return {
    type: 'group', heading: 'Properties', items: [
      { name: 'Note properties', render: setting => {
        setting.settingEl.addClass('zaf-property-table-setting');
        propertyTableHelp(setting, () => { void ctx.owner.openTemplateFields(); });
        return propertyTable(ctx.owner.app, setting.controlEl.createDiv({ cls: 'zaf-settings-properties' }), {
          read, write, label: `${kind === 'comment' ? 'Comment' : kind === 'citation' ? 'Citation' : 'Annotation'} note properties`,
          openTemplateFields: () => { void ctx.owner.openTemplateFields(); },
          preview: propertyPreview(ctx, kind, aggregate ? async () => {
            const context = await ctx.previews.scope(kind) as AnnotationContext | CommentContext;
            return aggregateNoteScope(context, [context]);
          } : undefined), defaults: () => defaultSettings()[key],
        });
      } },
      toggle('Preserve unmanaged fields', kind === 'comment' ? 'commentPreserveUnmanagedFields' : kind === 'citation' ? 'citationNotePreserveUnmanagedFields' : 'preserveUnmanagedFields', 'Keep existing frontmatter fields absent from these mappings.'),
    ],
  };
}
