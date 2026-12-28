import type { SettingDefinition, SettingDefinitionPage } from 'obsidian';
import { defaultMetadataNoteSettings, metadataNotePreset, validateMetadataNoteSettings, type MetadataNoteSettings } from '../../metadata-note-settings';
import { MetadataNotes } from '../../metadata-notes';
import type { MetadataNode } from '../../metadata-notes';
import { ObsidianStore } from '../../obsidian-store';
import { Templates } from '../../templates';
import { errorMessage, type TemplateSource } from '../../types';
import { typedNoteWorkflowsClient } from '../../typed-note-workflows';
import { typedNotePreviewIntegration } from '../typed-note-integration';
import { typeMappingEditor } from '../type-mapping-editor';
import { preview, run, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField, toggleField } from './editor';
import { propertyTable } from './property-table';

type MetadataKind = 'tag' | 'collection';

export function metadataNotesPage(ctx: SettingsContext, kind: MetadataKind): SettingDefinitionPage {
  const key = kind === 'tag' ? 'tagNotes' : 'collectionNotes';
  const label = kind === 'tag' ? 'Tag' : 'Collection';
  const read = (): MetadataNoteSettings => ctx.owner.settings[key];
  const save = async (settings: MetadataNoteSettings): Promise<void> => { await ctx.patch({ [key]: settings }); ctx.update(); };
  const field = (name: string, field: 'baseDirectory' | 'filename' | 'title' | 'body'): SettingDefinition => ({
    name, desc: field === 'baseDirectory' ? preview(read().baseDirectory) : preview(read()[`${field}Source`] === 'file' ? read()[`${field}TemplatePath`] : read()[`${field}Template`]),
    render: setting => { setting.addButton(button => button.setButtonText('Edit').onClick(() => {
      new SettingsEditor(ctx.owner.app, `${label} note ${name.toLowerCase()}`, read(), {
        defaults: () => {
          const defaults = defaultMetadataNoteSettings(kind);
          return field === 'baseDirectory' ? { ...read(), baseDirectory: defaults.baseDirectory } : { ...read(),
            [`${field}Source`]: defaults[`${field}Source`], [`${field}Template`]: defaults[`${field}Template`],
            [`${field}TemplatePath`]: defaults[`${field}TemplatePath`], ...(field === 'filename' ? { filenameAutoSanitize: defaults.filenameAutoSanitize } : {}),
          };
        },
        render: (container, draft, validate) => {
          const editor = container.createDiv();
          const example = container.createDiv({ cls: 'zaf-template-preview' });
          let raw = kind === 'tag' ? draft.expression.mode === 'regex' ? '~Concept > islands : supports' : 'island biogeography' : 'Ecology/Island biogeography';
          textField(example, 'Example input', raw, value => { raw = value; void refresh(); });
          const output = example.createEl('pre', { attr: { 'aria-label': 'Predicted result', 'aria-live': 'polite' } });
          let revision = 0;
          const refresh = async (): Promise<void> => {
            const current = ++revision;
            try {
              const vault = new ObsidianStore(ctx.owner.app);
              const settings = { ...ctx.owner.settings, [key]: draft };
              const plan = await new MetadataNotes(vault, new Templates(vault, settings), settings, typedNotePreviewIntegration(ctx.owner.app)).plan(exampleNode(kind, raw));
              if (current !== revision || !container.isConnected) return;
              output.setText(plan ? `${plan.path}\nTitle: ${plan.title}${field === 'body' ? `\n\n${plan.body}` : ''}` : 'This input does not match the rule.');
            } catch (error) { if (current === revision && container.isConnected) output.setText(errorMessage(error)); }
          };
          const change = (): void => { validate(); void refresh(); };
          if (field === 'baseDirectory') textField(editor, 'Base directory', draft.baseDirectory, value => { draft.baseDirectory = value; change(); }, 'Vault-relative folder or Liquid template.');
          else {
            const source = editor.createDiv(), value = editor.createDiv();
            const renderValue = (): void => {
              value.empty();
              if (draft[`${field}Source`] === 'file') textField(value, 'Template note path', draft[`${field}TemplatePath`], text => { draft[`${field}TemplatePath`] = text; change(); }, 'Vault-relative path or Liquid template.');
              else textField(value, 'Template text', draft[`${field}Template`], text => { draft[`${field}Template`] = text; change(); }, `Use ${kind}.name${kind === 'collection' ? ' or collection.fullPathName' : ''}, match.groups, and match.values.`, field === 'body' ? 12 : 4);
            };
            selectField(source, 'Template source', draft[`${field}Source`], { inline: 'Inline text', file: 'Note in this vault' }, value => { draft[`${field}Source`] = value as TemplateSource; renderValue(); change(); });
            renderValue();
            if (field === 'filename') toggleField(editor, 'Auto-sanitize result', draft.filenameAutoSanitize, value => { draft.filenameAutoSanitize = value; change(); }).setDesc('Clean filename characters after rendering. Slashes remain folder separators; .md is added automatically.');
          }
          void refresh();
        },
        validate: draft => validateMetadataNoteSettings(draft), save: draft => save(field === 'baseDirectory' ? { ...read(), baseDirectory: draft.baseDirectory } : { ...read(),
          [`${field}Source`]: draft[`${field}Source`], [`${field}Template`]: draft[`${field}Template`],
          [`${field}TemplatePath`]: draft[`${field}TemplatePath`], ...(field === 'filename' ? { filenameAutoSanitize: draft.filenameAutoSanitize } : {}),
        }),
      }).open();
    })); },
  });
  return { type: 'page', name: `${label} notes`, desc: `Create Obsidian notes for Zotero ${kind === 'tag' ? 'tags' : 'collections'}.`, items: [
    { type: 'group', heading: 'Creation', items: [
      { name: 'Creation method', desc: 'Template uses these destination and body settings. Typed note uses its type’s destination and body; the title and properties below apply to both.', render: setting => {
        setting.addDropdown(input => input.addOptions({ template: 'Template', 'typed-note-workflows': 'Typed note' }).setValue(read().creationMode)
          .onChange(value => run(ctx, () => save({ ...read(), creationMode: value as MetadataNoteSettings['creationMode'] }))));
      } },
      { name: 'Typed note settings', render: setting => { setting.addButton(button => button.setButtonText('Edit').onClick(() => {
        const noteTypes = typedNoteWorkflowsClient(ctx.owner.app)?.getNoteTypes() ?? [];
        new SettingsEditor(ctx.owner.app, `${label} typed note settings`, read(), {
          render: (container, draft) => {
            selectField(container, 'Note type source', draft.typeSource, { fixed: 'One type for all notes', inline: 'Tag mapping table', file: 'Markdown mapping note' }, value => { draft.typeSource = value as MetadataNoteSettings['typeSource']; render(); });
            const fields = container.createDiv();
            const render = (): void => {
              fields.empty();
              if (draft.typeSource === 'fixed') selectField(fields, 'Note type', draft.noteType, { '': 'Choose a note type', ...Object.fromEntries(noteTypes.map(name => [name, name])) }, value => { draft.noteType = value; });
              else if (draft.typeSource === 'file') textField(fields, 'Mapping note path', draft.typeMappingPath, value => { draft.typeMappingPath = value; });
              else typeMappingEditor(ctx.owner.app, fields, draft.typeMappings, noteTypes, value => { draft.typeMappings = value; });
            };
            render();
          }, save,
        }).open();
      })); } },
    ] },
    { type: 'group', heading: 'Destination', items: [field('Base directory', 'baseDirectory'), field('Filename template', 'filename')] },
    { type: 'group', heading: 'Content', items: [field('Title template', 'title'), field('Body template', 'body')] },
    { type: 'page', name: 'Properties', desc: `Set standard ${kind}-note properties.`, items: [
      { name: 'Preserve unmanaged fields', render: setting => { setting.addToggle(input => input.setValue(read().preserveUnmanagedFields).onChange(value => run(ctx, () => save({ ...read(), preserveUnmanagedFields: value })))); } },
      { name: 'Note properties', render: setting => {
        setting.settingEl.addClass('zaf-property-table-setting');
        propertyTable(ctx.owner.app, setting.controlEl.createDiv({ cls: 'zaf-settings-properties' }), { read: () => read().properties,
          write: properties => save({ ...read(), properties }), label: `${label} note properties`, namespace: kind });
      } },
    ] },
    { name: 'Matching rules and captures', desc: read().expression.mode === 'regex' ? preview(read().expression.pattern) : 'All names; use Liquid templates directly.', render: setting => {
      setting.addButton(button => button.setButtonText('Edit').onClick(() => {
        new SettingsEditor(ctx.owner.app, `${label} matching rules and captures`, read(), {
          render: (container, draft, validate) => {
            selectField(container, 'Rule mode', draft.expression.mode, { template: 'All names', regex: 'Regular expression' }, value => { draft.expression.mode = value as 'template' | 'regex'; validate(); });
            selectField(container, 'Match input', draft.expression.input, { name: 'Name', fullPathName: 'Full collection path' }, value => { draft.expression.input = value as 'name' | 'fullPathName'; });
            textField(container, 'Pattern', draft.expression.pattern, value => { draft.expression.pattern = value; validate(); }, 'Use named captures such as (?<class>…) and (?<topic>…). Templates read match.groups.class and match.groups.topic.', 3);
            textField(container, 'Flags', draft.expression.flags, value => { draft.expression.flags = value; validate(); });
            textField(container, 'Named replacements', draft.expression.replacements.map(row => `${row.name}=${row.replacement}`).join('\n'), value => {
              draft.expression.replacements = value.split('\n').filter(line => line.trim()).map(line => { const at = line.indexOf('='); return { name: at < 0 ? line : line.slice(0, at), replacement: at < 0 ? '' : line.slice(at + 1) }; }); validate();
            }, 'One name=replacement per line. Captures use $1 or $<name>; templates read match.values.name.', 4);
          }, validate: draft => validateMetadataNoteSettings(draft), save,
        }).open();
      }));
    } },
    ...(kind === 'tag' ? [{ name: 'Classifier preset', desc: '~Concept > islands : supports → Classifiers/Concept/islands.md. Replaces Tag note templates and matching rules.', render: (setting: import('obsidian').Setting) => {
      setting.addButton(button => button.setButtonText('Use classifier preset').onClick(() => run(ctx, () => save(metadataNotePreset('classifier')))));
    } }] : []),
  ] };
}

function exampleNode(kind: MetadataKind, name: string): MetadataNode {
  const library = { type: 'user' as const, id: 0 };
  const members = { references: [], comments: [], annotations: [], attachments: [] };
  const inputName = kind === 'collection' ? name.split('/').at(-1) ?? name : name;
  return { id: 'preview', kind, name: inputName, library, libraryIdentity: 'user-0',
    memberIDs: members, ownerIDs: [], scope: { [kind]: { name: inputName, fullPathName: name, library }, members, zt: { library, libraryIdentity: 'user-0' } } };
}
