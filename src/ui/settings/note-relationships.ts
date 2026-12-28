import type { SettingDefinitionPage } from 'obsidian';
import type { NoteRelationship } from '../../note-relationships';
import { defaultSettings } from '../../defaults';
import { NOTE_KIND_LABELS } from '../note-relationship-controls';
import { noteRelationshipPreview } from '../note-relationship-preview';
import { errorMessage } from '../../types';
import { preview, type SettingsContext } from './context';
import { SettingsEditor, textField, toggleField } from './editor';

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
      let tagName = ctx.owner.settings.tagNotes.expression.mode === 'regex' ? '~Concept > islands : supports' : 'islands';
      let revision = 0;
      let controller = new AbortController();
      const refresh = async (): Promise<void> => {
        const current = ++revision;
        controller.abort(); controller = new AbortController();
        try {
          const result = await noteRelationshipPreview(ctx.owner.app, ctx.owner.settings, draft, tagName, controller.signal);
          if (current !== revision || !container.isConnected) return;
          forward.setText(result.forward); backward.setText(result.backward);
        } catch (error) {
          if (current !== revision || !container.isConnected) return;
          forward.setText(errorMessage(error)); backward.setText('Preview unavailable.');
        }
      };
      const changed = (): void => { void refresh(); };
      toggleField(container, 'Create/update forward link', draft.forwardLink, value => { draft.forwardLink = value; changed(); });
      textField(container, 'Forward link property', draft.forwardProperty, value => { draft.forwardProperty = value; changed(); }, 'String or Liquid template evaluated for each related note.', 2);
      textField(container, 'Forward link display text', draft.forwardTitle, value => { draft.forwardTitle = value; changed(); }, 'String or Liquid template. Blank uses the destination path.', 2);
      const forward = container.createDiv({ cls: 'zaf-template-preview' }).createEl('pre', { attr: { 'aria-label': 'Forward link preview', 'aria-live': 'polite' } });
      toggleField(container, 'Create destination if missing', draft.createDestination, value => { draft.createDestination = value; changed(); }).setDesc('Create missing related notes. Existing note bodies are preserved; configured properties and links are updated.');
      toggleField(container, 'Create/update backlink', draft.backlink, value => { draft.backlink = value; changed(); });
      textField(container, 'Backlink property', draft.backlinkProperty, value => { draft.backlinkProperty = value; changed(); }, 'String or Liquid template evaluated on the destination.', 2);
      textField(container, 'Backlink display text', draft.backlinkTitle, value => { draft.backlinkTitle = value; changed(); }, 'String or Liquid template. Blank uses the originating path.', 2);
      const backward = container.createDiv({ cls: 'zaf-template-preview' }).createEl('pre', { attr: { 'aria-label': 'Backlink preview', 'aria-live': 'polite' } });
      container.createEl('p', { cls: 'setting-item-description', text: 'Example: lovelace2024, annotation ANNOT001, child note COMMENT1, and Ecology/Island biogeography. The preview uses your note settings and creates no files.' });
      if (draft.origin === 'tag' || draft.destination === 'tag') textField(container, 'Example tag name', tagName, value => { tagName = value; changed(); });
      changed();
    },
    save: async draft => {
      await ctx.patch({ noteRelationships: ctx.owner.settings.noteRelationships.map(row => row.origin === relation.origin && row.destination === relation.destination ? draft : row) });
      ctx.update();
    },
  }).open();
}
