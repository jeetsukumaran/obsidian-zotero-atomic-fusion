import { SettingGroup, type SettingDefinitionPage } from 'obsidian';
import type { NoteRelationship } from '../../note-relationships';
import { defaultSettings } from '../../defaults';
import { NOTE_KIND_LABELS } from '../note-relationship-controls';
import { noteRelationshipPreview } from '../note-relationship-preview';
import { preview, type SettingsContext } from './context';
import { SettingsEditor, textField, toggleField } from './editor';
import { bindPreview, previewInput } from './preview-fields';

export function noteRelationshipsPage(ctx: SettingsContext): SettingDefinitionPage {
  return { type: 'page', name: 'Relationship link property names',
    desc: 'Set link properties, display text, and creation defaults for every note relationship.', items: [
      { name: 'Link settings', desc: 'Property names and display text accept Liquid. Blank display text creates [[path]]. A blank property result skips that link. Tag relationships can use tag.name; Collection relationships can use collection.name and collection.fullPathName. The three switches are independent.' },
      ...ctx.owner.settings.noteRelationships.map(relation => ({
        name: `${NOTE_KIND_LABELS[relation.origin]} → ${NOTE_KIND_LABELS[relation.destination]}`,
        desc: `Forward: ${preview(relation.forwardProperty)} · Backlink: ${preview(relation.backlinkProperty)}`,
        render: (setting: import('obsidian').Setting) => { setting.addButton(button => button.setButtonText('Edit').onClick(() => editRelationship(ctx, relation))); },
      })),
    ] };
}

function editRelationship(ctx: SettingsContext, relation: NoteRelationship): void {
  new SettingsEditor(ctx.owner.app, `${NOTE_KIND_LABELS[relation.origin]} → ${NOTE_KIND_LABELS[relation.destination]}`, relation, {
    defaults: () => structuredClone(defaultSettings().noteRelationships.find(row => row.origin === relation.origin && row.destination === relation.destination)!),
    render: (container, draft) => {
      const originKind = draft.origin === 'compilation' ? draft.destination === 'comment' ? 'comment' : 'annotation' : draft.origin;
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
          cached = noteRelationshipPreview(ctx.owner.app, ctx.owner.settings, draft, ctx.previews, controller.signal);
        }
        return cached;
      };
      const bindings: ReturnType<typeof bindPreview>[] = [];
      const changed = (): void => { bindings.forEach(binding => binding.refresh()); };
      const forwardSwitch = toggleField(container, 'Create/update forward link', draft.forwardLink, value => { draft.forwardLink = value; changed(); });
      bindings.push(bindPreview(ctx, forwardSwitch.infoEl, async () => draft.forwardLink ? 'Write the forward link shown below.' : 'Do not write a forward link.'));
      const forwardProperty = textField(container, 'Forward link property', draft.forwardProperty, value => { draft.forwardProperty = value; changed(); }, 'String or Liquid template evaluated for each related note.', 2);
      bindings.push(bindPreview(ctx, forwardProperty.settingEl, async () => (await result()).forward, 'Forward property result'));
      const forwardTitle = textField(container, 'Forward link display text', draft.forwardTitle, value => { draft.forwardTitle = value; changed(); }, 'String or Liquid template. Blank uses the destination path.', 2);
      bindings.push(bindPreview(ctx, forwardTitle.settingEl, async () => (await result()).forward, 'Forward display text result'));
      const create = toggleField(container, 'Create destination if missing', draft.createDestination, value => { draft.createDestination = value; changed(); }).setDesc('Create missing related notes. Existing note bodies are preserved; configured properties and links are updated.');
      bindings.push(bindPreview(ctx, create.infoEl, async () => draft.createDestination ? 'Missing related notes will be created.' : 'Missing destinations will not be created. Forward links may remain unresolved.'));
      const backwardSwitch = toggleField(container, 'Create/update backlink', draft.backlink, value => { draft.backlink = value; changed(); });
      bindings.push(bindPreview(ctx, backwardSwitch.infoEl, async () => draft.backlink ? 'Write the backlink shown below.' : 'Do not write a backlink.'));
      const backwardProperty = textField(container, 'Backlink property', draft.backlinkProperty, value => { draft.backlinkProperty = value; changed(); }, 'String or Liquid template evaluated on the destination.', 2);
      bindings.push(bindPreview(ctx, backwardProperty.settingEl, async () => (await result()).backward, 'Backlink property result'));
      const backwardTitle = textField(container, 'Backlink display text', draft.backlinkTitle, value => { draft.backlinkTitle = value; changed(); }, 'String or Liquid template. Blank uses the originating path.', 2);
      bindings.push(bindPreview(ctx, backwardTitle.settingEl, async () => (await result()).backward, 'Backlink display text result'));
      bindings.push(bindPreview(ctx, container, async () => (await result()).forward, 'Forward link preview'));
      bindings.push(bindPreview(ctx, container, async () => (await result()).backward, 'Backlink preview'));
      return () => { controller.abort(); cleanupInput?.(); bindings.forEach(binding => binding.dispose()); };
    },
    save: async draft => {
      await ctx.patch({ noteRelationships: ctx.owner.settings.noteRelationships.map(row => row.origin === relation.origin && row.destination === relation.destination ? draft : row) });
      ctx.update();
    },
  }).open();
}
