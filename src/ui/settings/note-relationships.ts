import { SettingGroup, type SettingDefinitionGroup, type SettingDefinitionPage } from 'obsidian';
import { defaultNoteRelationships, relationshipID, type NoteRelationship } from '../../note-relationships';
import type { NoteKind } from '../../types';
import { NOTE_KIND_LABELS, noteRelationshipMatrix, noteRelationshipSelection, setRelationshipChoices } from '../note-relationship-controls';
import { noteRelationshipPreview } from '../note-relationship-preview';
import { preview, run, type SettingsContext } from './context';
import { SettingsEditor, textField } from './editor';
import { bindPreview, previewInput } from './preview-fields';

export function noteRelationshipDefaultsGroup(ctx: SettingsContext, origin: NoteKind): SettingDefinitionGroup {
  return { type: 'group', heading: 'Links and related notes', items: [
    { name: 'Creation defaults', desc: 'Initial choices for new creation operations. Property names and display text are configured in Notes → Relationship link property names.', render: setting => {
      setting.settingEl.addClass('zaf-note-relationship-setting');
      const container = setting.controlEl.createDiv();
      const rows = ctx.owner.settings.noteRelationships.filter(row => row.origin === origin).map(row => ({ ...row }));
      const header = container.createDiv({ cls: 'zaf-note-relationship-header' });
      noteRelationshipSelection(header, value => {
        for (const relation of rows) setRelationshipChoices(relation, value);
        matrix.refresh();
        run(ctx, () => ctx.patch({ noteRelationships: ctx.owner.settings.noteRelationships.map(row => {
          if (row.origin !== origin) return row;
          const updated = { ...row }; setRelationshipChoices(updated, value); return updated;
        }) }));
      });
      const matrix = noteRelationshipMatrix(container, rows, (relation, key, value) => {
        relation[key] = value;
        run(ctx, () => ctx.patch({ noteRelationships: ctx.owner.settings.noteRelationships.map(row =>
          relationshipID(row) === relationshipID(relation) ? { ...row, [key]: value } : row) }));
      });
    } },
  ] };
}

export function noteRelationshipsPage(ctx: SettingsContext): SettingDefinitionPage {
  return { type: 'page', name: 'Relationship link property names',
    desc: 'Set link property names and display text for every note relationship.', items: [
      { name: 'Link settings', desc: 'Property names and display text accept Liquid. Blank display text creates [[path]]. A blank property result skips that link. Descriptor relationships can use zoteroDescriptorTag.name; Collection relationships can use collection.name and collection.fullPathName. Creation defaults are under Links and related notes in each note type’s settings.' },
      { name: 'Restore defaults', desc: 'Reset property names and display text for every relationship. Creation choices are unchanged.', render: setting => {
        setting.addButton(button => button.setButtonText('Restore defaults').onClick(() => run(ctx, async () => {
          const defaults = new Map(defaultNoteRelationships().map(row => [relationshipID(row), row]));
          await ctx.patch({ noteRelationships: ctx.owner.settings.noteRelationships.map(row => ({ ...row, ...relationshipText(defaults.get(relationshipID(row))!) })) });
          ctx.update();
        })));
      } },
      ...ctx.owner.settings.noteRelationships.map(relation => ({
        name: `${NOTE_KIND_LABELS[relation.origin]} → ${NOTE_KIND_LABELS[relation.destination]}`,
        desc: `Forward: ${preview(relation.forwardProperty)} · Backlink: ${preview(relation.backlinkProperty)}`,
        render: (setting: import('obsidian').Setting) => { setting.addButton(button => button.setButtonText('Edit').onClick(() => editRelationship(ctx, relation))); },
      })),
    ] };
}

function relationshipText(relation: NoteRelationship) {
  return { forwardProperty: relation.forwardProperty, forwardTitle: relation.forwardTitle,
    backlinkProperty: relation.backlinkProperty, backlinkTitle: relation.backlinkTitle };
}

function editRelationship(ctx: SettingsContext, relation: NoteRelationship): void {
  new SettingsEditor(ctx.owner.app, `${NOTE_KIND_LABELS[relation.origin]} → ${NOTE_KIND_LABELS[relation.destination]}`, relationshipText(relation), {
    defaults: () => relationshipText(defaultNoteRelationships().find(row => relationshipID(row) === relationshipID(relation))!),
    render: (container, draft) => {
      const originKind = relation.origin;
      const selector = previewInput(ctx, originKind), group = new SettingGroup(container);
      let cleanupInput: void | (() => void);
      group.addSetting(setting => { setting.setName(selector.name); setting.setDesc(selector.desc ?? ''); cleanupInput = selector.render(setting, group); });
      let cacheKey = '', cached: ReturnType<typeof noteRelationshipPreview> | undefined;
      let catalog = ctx.previews.catalog;
      let controller = new AbortController();
      const result = () => {
        const key = JSON.stringify([draft, ctx.previews.selection(originKind)?.id, ctx.owner.settings]);
        if (key !== cacheKey || !cached || catalog !== ctx.previews.catalog) {
          catalog = ctx.previews.catalog;
          controller.abort(); controller = new AbortController(); cacheKey = key;
          cached = noteRelationshipPreview(ctx.owner, ctx.owner.settings,
            { ...relation, ...draft, forwardLink: true, createDestination: true, backlink: true }, ctx.previews, controller.signal);
        }
        return cached;
      };
      const bindings: ReturnType<typeof bindPreview>[] = [];
      const changed = (): void => { bindings.forEach(binding => binding.refresh()); };
      const forwardProperty = textField(container, 'Forward link property', draft.forwardProperty, value => { draft.forwardProperty = value; changed(); }, 'String or Liquid template evaluated for each related note.', 2);
      bindings.push(bindPreview(ctx, forwardProperty.settingEl, async () => (await result()).forward, 'Forward property result', originKind));
      const forwardTitle = textField(container, 'Forward link display text', draft.forwardTitle, value => { draft.forwardTitle = value; changed(); }, 'String or Liquid template. Blank uses the destination path.', 2);
      bindings.push(bindPreview(ctx, forwardTitle.settingEl, async () => (await result()).forward, 'Forward display text result', originKind));
      const backwardProperty = textField(container, 'Backlink property', draft.backlinkProperty, value => { draft.backlinkProperty = value; changed(); }, 'String or Liquid template evaluated on the destination.', 2);
      bindings.push(bindPreview(ctx, backwardProperty.settingEl, async () => (await result()).backward, 'Backlink property result', originKind));
      const backwardTitle = textField(container, 'Backlink display text', draft.backlinkTitle, value => { draft.backlinkTitle = value; changed(); }, 'String or Liquid template. Blank uses the originating path.', 2);
      bindings.push(bindPreview(ctx, backwardTitle.settingEl, async () => (await result()).backward, 'Backlink display text result', originKind));
      bindings.push(bindPreview(ctx, container, async () => (await result()).forward, 'Forward link preview', originKind));
      bindings.push(bindPreview(ctx, container, async () => (await result()).backward, 'Backlink preview', originKind));
      return () => { controller.abort(); cleanupInput?.(); bindings.forEach(binding => binding.dispose()); };
    },
    save: async draft => {
      await ctx.patch({ noteRelationships: ctx.owner.settings.noteRelationships.map(row => relationshipID(row) === relationshipID(relation) ? { ...row, ...draft } : row) });
      ctx.update();
    },
  }).open();
}
