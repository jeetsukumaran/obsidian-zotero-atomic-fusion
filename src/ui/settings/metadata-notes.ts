import type { SettingDefinitionPage, SettingDefinitionRender } from 'obsidian';
import { compileMetadataNoteFilters, defaultMetadataNoteSettings, METADATA_NOTE_FILTER_FIELDS, validateMetadataNoteSettings, type MetadataNoteSettings } from '../../metadata-note-settings';
import { MetadataNotes, type MetadataNotePlan, type MetadataNode } from '../../metadata-notes';
import { evaluateNoteMatches } from '../../note-expression-evaluator';
import { renderNote } from '../../note';
import { ObsidianStore } from '../../obsidian-store';
import { PropertyProcessing } from '../../property-processing';
import { Templates } from '../../templates';
import { isObject, stringValue, type TemplateSource } from '../../types';
import { typedNoteWorkflowsClient } from '../../typed-note-workflows';
import { typedNotePreviewIntegration } from '../typed-note-integration';
import { typeMappingEditor } from '../type-mapping-editor';
import { preview, run, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField, toggleField } from './editor';
import { filterRules } from './filter-rules';
import { bindPreview, previewInput } from './preview-fields';
import { propertyPreview } from './property-editor';
import { propertyTable } from './property-table';
import { noteRelationshipDefaultsGroup } from './note-relationships';

type MetadataKind = 'tag' | 'collection';

export function metadataNotesPage(ctx: SettingsContext, kind: MetadataKind): SettingDefinitionPage {
  const key = kind === 'tag' ? 'tagNotes' : 'collectionNotes';
  const label = kind === 'tag' ? 'Tag' : 'Collection';
  const read = (): MetadataNoteSettings => ctx.owner.settings[key];
  const save = async (settings: MetadataNoteSettings, update = true): Promise<void> => {
    validateMetadataNoteSettings(settings, kind);
    await ctx.patch({ [key]: settings });
    if (update) ctx.update();
  };
  // All fields share one prepared destination, including TNW's potentially dynamic filename.
  let lastNode: MetadataNode | undefined, lastKey = '', lastPlan: Promise<MetadataNotePlan> | undefined;
  const plan = async (draft = read()): Promise<MetadataNotePlan> => {
    await ctx.previews.ensure();
    const node = ctx.previews.metadataNode(kind);
    if (!node) throw new Error(`No ${kind === 'tag' ? 'tags' : 'collections'} are available in the loaded library.`);
    const cacheKey = JSON.stringify([draft, ctx.owner.settings.maxFilenameLength]);
    if (lastNode !== node || lastKey !== cacheKey || !lastPlan) {
      lastNode = node; lastKey = cacheKey;
      const vault = new ObsidianStore(ctx.owner.app), settings = { ...ctx.owner.settings, [key]: draft };
      lastPlan = new MetadataNotes(vault, new Templates(vault, settings), settings, typedNotePreviewIntegration(ctx.owner.app))
        .plan(node, undefined, undefined, { content: false }).then(result => {
          if (!result) throw new Error('This input is excluded by the mapping filters or does not match the rule.');
          return result;
        });
    }
    return lastPlan;
  };
  const result = async (field: 'baseDirectory' | 'filename' | 'title' | 'body' | 'type', draft = read()): Promise<string> => {
    const note = await plan(draft);
    const templates = new Templates(new ObsidianStore(ctx.owner.app), ctx.owner.settings);
    if (field === 'type') return note.typeAssignment ? `${note.typeAssignment.property}: ${note.typeAssignment.value}` : 'No note type assigned.';
    if (field === 'filename') return note.path;
    if (field === 'title') return note.title;
    if (field === 'baseDirectory') return note.baseDirectory || '(vault root)';
    if (draft.creationMode !== 'template') return `Supplied by the “${note.typeAssignment?.value ?? draft.noteType}” note type. Typed Note Workflows does not expose a body preview.`;
    return templates.renderTextSource(draft.bodySource, draft.bodyTemplate, draft.bodyTemplatePath, note.scope);
  };
  type EditableField = 'baseDirectory' | 'filename' | 'title' | 'body';
  const fieldSettings = (settings: MetadataNoteSettings, field: EditableField): Partial<MetadataNoteSettings> => ({
    ...(field === 'baseDirectory' ? { baseDirectory: settings.baseDirectory } : {
      [`${field}Source`]: settings[`${field}Source`], [`${field}Template`]: settings[`${field}Template`],
      [`${field}TemplatePath`]: settings[`${field}TemplatePath`],
    }),
    ...(field === 'body' ? {} : { [`${field}Expression`]: settings[`${field}Expression`] }),
    ...(field === 'filename' ? { filenameAutoSanitize: settings.filenameAutoSanitize } : {}),
  });
  const field = (name: string, field: EditableField): SettingDefinitionRender => ({
    name, desc: field !== 'body' && read()[`${field}Expression`].mode === 'regex'
      ? `Regular expression: ${preview(read()[`${field}Expression`].pattern)}`
      : field === 'baseDirectory' ? 'Vault-relative folder or LiquidJS template. Edit to use a regular expression.'
        : preview(read()[`${field}Source`] === 'file' ? read()[`${field}TemplatePath`] : read()[`${field}Template`]),
    aliases: field === 'body' ? ['LiquidJS'] : ['LiquidJS', 'regex', 'regular expression', 'replacement'],
    render: setting => {
      const binding = bindPreview(ctx, setting.infoEl, () => result(field), `${name} result`);
      if (field === 'baseDirectory' && read().baseDirectoryExpression.mode === 'template') setting.addText(input => {
        input.inputEl.setAttribute('aria-label', 'Base directory');
        input.setValue(read().baseDirectory).onChange(value => run(ctx, () => save({ ...read(), baseDirectory: value }, false)));
      });
      setting.addButton(button => button.setButtonText('Edit').onClick(() => {
        new SettingsEditor(ctx.owner.app, `${label} note ${name.toLowerCase()}`, read(), {
          defaults: () => ({ ...read(), ...fieldSettings(defaultMetadataNoteSettings(kind), field) }),
          render: (container, draft, validate) => {
            const editor = container.createDiv();
            const output = bindPreview(ctx, container, () => result(field, draft), 'Predicted result');
            container.createEl('p', { cls: 'setting-item-description', text: `Using the selected library ${kind}. Change Preview input on the settings page to try another.` });
            const change = (): void => { validate(); output.refresh(); };
            const mode = editor.createDiv(), fields = editor.createDiv();
            const renderFields = (): void => {
              fields.empty();
              if (field !== 'body' && draft[`${field}Expression`].mode === 'regex') {
                const expression = draft[`${field}Expression`];
                fields.createEl('p', { cls: 'setting-item-description', text: `Matches ${kind === 'tag' ? 'tag.name (the raw Zotero tag name)' : 'collection.fullPathName (the full path, with / between parent names)'}. Only matched text is replaced; any unmatched prefix or suffix is kept. Replacement results are not evaluated as Liquid.` });
                textField(fields, 'Regex pattern', expression.pattern, value => { expression.pattern = value; change(); }, 'JavaScript regular expression without / delimiters. Use ^ and $ to match the entire input.', 3);
                textField(fields, 'Replacement', expression.replacement, value => { expression.replacement = value; change(); }, 'Use $1, $2, $<name>, $& or $$ for a literal $. Empty replacement removes the match.', 3);
                textField(fields, 'Regex flags', expression.flags, value => { expression.flags = value; change(); }, 'For example, i ignores case; g replaces every match.');
              } else if (field === 'baseDirectory') {
                textField(fields, 'Template text', draft.baseDirectory, value => { draft.baseDirectory = value; change(); }, 'Vault-relative folder or LiquidJS template. Blank uses the vault root.', 4);
              } else {
                const source = fields.createDiv(), value = fields.createDiv();
                const renderValue = (): void => {
                  value.empty();
                  if (draft[`${field}Source`] === 'file') textField(value, 'Template note path', draft[`${field}TemplatePath`], text => { draft[`${field}TemplatePath`] = text; change(); }, 'Vault-relative path or Liquid template.');
                  else textField(value, 'Template text', draft[`${field}Template`], text => { draft[`${field}Template`] = text; change(); }, `Use ${kind}.name${kind === 'collection' ? ', collection.fullPathName' : ''}, match.groups, and match.values.`, field === 'body' ? 12 : 4);
                };
                selectField(source, 'Template source', draft[`${field}Source`], { inline: 'Inline text', file: 'Note in this vault' }, value => { draft[`${field}Source`] = value as TemplateSource; renderValue(); change(); });
                renderValue();
              }
            };
            if (field !== 'body') selectField(mode, 'Expression type', draft[`${field}Expression`].mode, { template: 'Template', regex: 'Regular expression' }, value => {
              draft[`${field}Expression`].mode = value as 'template' | 'regex'; renderFields(); change();
            });
            renderFields();
            if (field === 'filename') toggleField(editor, 'Auto-sanitize result', draft.filenameAutoSanitize, value => { draft.filenameAutoSanitize = value; change(); }).setDesc('Clean filename characters after rendering. Slashes remain folder separators; .md is added automatically.');
            return output.dispose;
          },
          validate: draft => validateMetadataNoteSettings(draft, kind), save: draft => save({ ...read(), ...fieldSettings(draft, field) }),
        }).open();
      }));
      return binding.dispose;
    },
  });
  const suppliedField = (name: string, field: 'baseDirectory' | 'filename' | 'body'): SettingDefinitionRender => ({
    name, desc: 'Supplied by Typed Note Workflows.', render: setting => bindPreview(ctx, setting.infoEl, () => result(field), `${name} result`).dispose,
  });
  const typedSettings: SettingDefinitionRender = { name: 'Typed note settings', desc: 'Choose the type that supplies the destination and initial body.', render: setting => {
    const binding = bindPreview(ctx, setting.infoEl, () => result('type'), 'Note type result');
    setting.addButton(button => button.setButtonText('Edit').onClick(() => {
      const noteTypes = typedNoteWorkflowsClient(ctx.owner.app)?.getNoteTypes() ?? [];
      new SettingsEditor(ctx.owner.app, `${label} typed note settings`, read(), {
        render: (container, draft, validate) => {
          const editor = container.createDiv();
          const output = bindPreview(ctx, container, async () => `${await result('type', draft)}\n${await result('filename', draft)}`);
          const change = (): void => { validate(); output.refresh(); };
          selectField(editor, 'Note type source', draft.typeSource, { fixed: 'One type for all notes', inline: `${label} name mapping table`, file: 'Markdown mapping note' }, value => { draft.typeSource = value as MetadataNoteSettings['typeSource']; render(); change(); });
          const fields = editor.createDiv();
          let closeMappings: (() => void) | undefined;
          const render = (): void => {
            closeMappings?.(); closeMappings = undefined;
            fields.empty();
            if (draft.typeSource === 'fixed') selectField(fields, 'Note type', draft.noteType, { '': 'Choose a note type', ...Object.fromEntries(noteTypes.map(name => [name, name])) }, value => { draft.noteType = value; change(); });
            else if (draft.typeSource === 'file') textField(fields, 'Mapping note path', draft.typeMappingPath, value => { draft.typeMappingPath = value; change(); });
            else closeMappings = typeMappingEditor(ctx.owner.app, fields, draft.typeMappings, noteTypes, value => { draft.typeMappings = value; change(); }, label);
          };
          render(); return () => { closeMappings?.(); output.dispose(); };
        }, save: draft => save({ ...read(), noteType: draft.noteType, typeSource: draft.typeSource,
          typeMappings: draft.typeMappings, typeMappingPath: draft.typeMappingPath }),
      }).open();
    }));
    return binding.dispose;
  } };
  const template = read().creationMode === 'template';
  return { type: 'page', name: `${label} notes`, desc: `Create Obsidian notes for Zotero ${kind === 'tag' ? 'tags' : 'collections'}.`, items: [
    previewInput(ctx, kind),
    { type: 'group', heading: 'Destination', items: [
      { name: 'Creation method', render: setting => {
        const choices = setting.controlEl.createEl('fieldset', { cls: 'zaf-creation-choices', attr: { 'aria-label': `${label} note creation method`, 'data-metadata-kind': kind } });
        for (const [mode, name] of [['template', 'Template'], ['typed-note-workflows', 'Typed note']] as const) {
          const option = choices.createEl('label', { cls: read().creationMode === mode ? 'is-selected' : '' });
          const input = option.createEl('input', { type: 'radio', attr: { name: `zaf-${kind}-creation`, value: mode, id: `zaf-${kind}-creation-${mode}` } });
          input.checked = read().creationMode === mode;
          option.createSpan({ text: name });
          input.addEventListener('change', () => {
            if (!input.checked || read().creationMode === mode) return;
            const document = choices.ownerDocument;
            const scroller = setting.settingEl.closest<HTMLElement>('.vertical-tab-content');
            const scroll = scroller?.scrollTop;
            choices.disabled = true;
            run(ctx, async () => {
              await save({ ...read(), creationMode: mode });
              document.getElementById(`zaf-${kind}-creation-${mode}`)?.focus({ preventScroll: true });
              if (scroller && scroll !== undefined) scroller.scrollTop = scroll;
            });
          });
        }
      } },
      ...(template ? [
        field('Base directory', 'baseDirectory'),
        field('Filename template', 'filename'),
      ] : [typedSettings, suppliedField('Base directory', 'baseDirectory'), suppliedField('Filename template', 'filename')]),
    ] },
    { type: 'group', heading: 'Content', items: [
      field('Title template', 'title'),
      template ? field('Body template', 'body') : suppliedField('Body template', 'body'),
    ] },
    { type: 'group', heading: 'Properties', items: [
      { name: 'Assign note type', desc: 'Optional type property for Template notes.',
        visible: () => template && (!!typedNoteWorkflowsClient(ctx.owner.app) || !!read().templateNoteType), render: setting => {
          const noteTypes = typedNoteWorkflowsClient(ctx.owner.app)?.getNoteTypes() ?? [];
          setting.addDropdown(input => input.addOptions({ '': 'Do not assign a type', ...Object.fromEntries([...new Set([...noteTypes, ...(read().templateNoteType ? [read().templateNoteType] : [])])].map(name => [name, name])) })
            .setValue(read().templateNoteType).onChange(templateNoteType => run(ctx, () => save({ ...read(), templateNoteType }))));
          return bindPreview(ctx, setting.infoEl, () => result('type'), 'Type property result').dispose;
        } },
      { name: 'Preserve unmanaged fields', desc: 'Keep existing properties that are not configured below.', render: setting => {
        setting.addToggle(input => input.setValue(read().preserveUnmanagedFields).onChange(value => run(ctx, () => save({ ...read(), preserveUnmanagedFields: value }))));
      } },
      { name: 'Template variables', render: setting => { setting.addButton(button => button.setButtonText('Template variables').onClick(() => { void ctx.owner.openTemplateFields(); })); } },
      { name: 'Note properties', render: setting => {
        setting.settingEl.addClass('zaf-property-table-setting');
        return propertyTable(ctx.owner.app, setting.controlEl.createDiv({ cls: 'zaf-settings-properties' }), { read: () => read().properties,
          write: properties => save({ ...read(), properties }), label: `${label} note properties`, namespace: kind,
          preview: propertyPreview(ctx, kind, async () => {
            const note = await plan();
            return { scope: note.scope, reservedProperties: new Set(note.typeAssignment ? [note.typeAssignment.property] : []) };
          }), defaults: () => defaultMetadataNoteSettings(kind).properties });
      } },
    ] },
    noteRelationshipDefaultsGroup(ctx, kind),
    { type: 'group', heading: 'Input rules', items: [
      { type: 'page', name: 'Mapping filters', desc: 'Include or exclude which inputs become notes. These filters also apply to linked notes.', items: [
        previewInput(ctx, kind),
        { name: 'Selected input', render: setting => bindPreview(ctx, setting.infoEl, () => inputResult(read()), 'Filter result').dispose },
        { name: 'Filter matching', desc: 'Keep any inclusion match, then remove any exclusion match. Empty inclusion lists allow everything. Use case-sensitive text or /regex/flags, just like Global filters. Workbench records are unchanged.' },
        ...filterRules(ctx, {
          label: `${label} note`, fields: METADATA_NOTE_FILTER_FIELDS[kind], defaultField: kind === 'tag' ? 'tag' : 'fullPathName', allowCustomFields: false,
          read: () => read().filters, write: filters => save({ ...read(), filters }),
          validateRule: rule => { compileMetadataNoteFilters({ inclusions: { enabled: true, rules: [rule] }, exclusions: { enabled: false, rules: [] } }, kind); },
          previewRule: async rule => {
            const node = ctx.previews.metadataNode(kind);
            if (!node) throw new Error(`No ${kind} selected from the library.`);
            const fields = { tag: node.name, name: node.name, key: node.key ?? '', fullPathName: isObject(node.scope.collection) ? stringValue(node.scope.collection.fullPathName) : '' };
            const matches = compileMetadataNoteFilters({ inclusions: { enabled: true, rules: [rule] }, exclusions: { enabled: false, rules: [] } }, kind)(fields);
            return `${fields[rule.field as keyof typeof fields]}\n${matches ? 'Matches this filter.' : 'Does not match this filter.'}`;
          },
        }),
      ] },
      { name: 'Matching rules and captures', desc: read().expression.mode === 'regex' ? preview(read().expression.pattern) : 'All names; use Liquid templates directly.', render: setting => {
        const binding = bindPreview(ctx, setting.infoEl, () => inputResult(read()), 'Matching result');
        setting.addButton(button => button.setButtonText('Edit').onClick(() => {
          new SettingsEditor(ctx.owner.app, `${label} matching rules and captures`, read(), {
            render: (container, draft, validate) => {
              const bindings: ReturnType<typeof bindPreview>[] = [];
              const change = (): void => { validate(); bindings.forEach(binding => binding.refresh()); };
              const mode = selectField(container, 'Rule mode', draft.expression.mode, { template: 'All names', regex: 'Regular expression' }, value => { draft.expression.mode = value as 'template' | 'regex'; change(); });
              bindings.push(bindPreview(ctx, mode.infoEl, () => inputResult(draft, 'summary')));
              const input = selectField(container, 'Match input', draft.expression.input, kind === 'collection' ? { name: 'Name', fullPathName: 'Full collection path' } : { name: 'Name' }, value => { draft.expression.input = value as 'name' | 'fullPathName'; change(); });
              bindings.push(bindPreview(ctx, input.infoEl, async () => rawInput(draft)));
              const pattern = textField(container, 'Pattern', draft.expression.pattern, value => { draft.expression.pattern = value; change(); }, 'Use named captures such as (?<topic>…). Templates read match.groups.topic.', 3);
              bindings.push(bindPreview(ctx, pattern.settingEl, () => inputResult(draft)));
              const flags = textField(container, 'Flags', draft.expression.flags, value => { draft.expression.flags = value; change(); });
              bindings.push(bindPreview(ctx, flags.infoEl, () => inputResult(draft, 'summary')));
              const replacements = textField(container, 'Named replacements', draft.expression.replacements.map(row => `${row.name}=${row.replacement}`).join('\n'), value => {
                draft.expression.replacements = value.split('\n').filter(line => line.trim()).map(line => { const at = line.indexOf('='); return { name: at < 0 ? line : line.slice(0, at), replacement: at < 0 ? '' : line.slice(at + 1) }; }); change();
              }, 'One name=replacement per line. Captures use $1 or $<name>; templates read match.values.name.', 4);
              bindings.push(bindPreview(ctx, replacements.settingEl, () => inputResult(draft, 'replacements')));
              return () => bindings.forEach(binding => binding.dispose());
            }, validate: draft => validateMetadataNoteSettings(draft, kind), save: draft => save({ ...read(), expression: draft.expression }),
          }).open();
        }));
        return binding.dispose;
      } },
    ] },
    { name: 'Note preview', desc: 'New note content for the selected library input. Relationship links depend on the creation operation.', render: setting => bindPreview(ctx, setting.infoEl, async () => {
      const note = await plan();
      const vault = new ObsidianStore(ctx.owner.app);
      const content = await new MetadataNotes(vault, new Templates(vault, ctx.owner.settings), ctx.owner.settings).content(note, new PropertyProcessing('stop'));
      const properties = { ...content.properties, ...(note.typeAssignment ? { [note.typeAssignment.property]: note.typeAssignment.value } : {}) };
      return `${note.path}\n\n${renderNote(undefined, { properties, body: template ? content.body : '' })}${template ? '' : `\n${await result('body')}`}`;
    }, 'Complete note preview').dispose },
  ] };

  function rawInput(draft: MetadataNoteSettings): string {
    const node = ctx.previews.metadataNode(kind);
    if (!node) throw new Error(`No ${kind} selected from the library.`);
    return draft.expression.input === 'fullPathName' && isObject(node.scope.collection) ? stringValue(node.scope.collection.fullPathName) : node.name;
  }
  async function inputResult(draft: MetadataNoteSettings, detail: 'summary' | 'captures' | 'replacements' = 'captures'): Promise<string> {
    const node = ctx.previews.metadataNode(kind);
    if (!node) throw new Error(`No ${kind} selected from the library.`);
    const fullPathName = isObject(node.scope.collection) ? stringValue(node.scope.collection.fullPathName) : undefined;
    const allowed = compileMetadataNoteFilters(draft.filters, kind)(kind === 'tag' ? { tag: node.name } : { name: node.name, fullPathName: fullPathName ?? '', key: node.key ?? '' });
    if (!allowed) return `${rawInput(draft)}\nExcluded by mapping filters.`;
    const [match] = await evaluateNoteMatches({ values: [{ name: node.name, fullPathName }], expression: draft.expression });
    if (!match) return `${rawInput(draft)}\nDoes not match the regular expression.`;
    if (detail === 'replacements') return Object.keys(match.values).length ? JSON.stringify(match.values, null, 2) : 'No named replacements configured.';
    return `${rawInput(draft)}\nIncluded.${draft.expression.mode === 'regex' && detail === 'captures' ? `\n${JSON.stringify(match.groups, null, 2)}` : ''}`;
  }
}
