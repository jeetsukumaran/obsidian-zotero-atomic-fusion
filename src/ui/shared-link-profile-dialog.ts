import { ButtonComponent, Modal, Setting, type App } from 'obsidian';
import { defaultLinkProfile, linkProfilePreset, LinkProfileStore, parseLinkProfile, validateLinkProfile } from '../link-profiles';
import { ObsidianStore } from '../obsidian-store';
import { loadTypeRules, TYPE_MAPPINGS_PROPERTY } from '../type-mappings';
import { typedNoteWorkflowsClient } from '../typed-note-workflows';
import { errorMessage, type LinkProfileDefinition, type NoteLinkBinding, type Settings, type TemplateSource } from '../types';
import { FuzzyTextSuggest } from './fuzzy-text-suggest';
import { linkProfilePreviewPane, type LinkProfileExample } from './link-profile-preview-pane';
import { selectField, textField, toggleField } from './settings/editor';
import { propertyTable } from './settings/property-table';
import { typeMappingEditor } from './type-mapping-editor';

interface ProfileEditorOptions {
  path?: string;
  uses?: string[];
  saveLabel?: string;
  exampleKind?: string;
  binding?: NoteLinkBinding;
  onSaved: (saved: { path: string; profile: LinkProfileDefinition }) => Promise<void>;
}

/** Edit a private draft, saving the shared Markdown file only through an explicit action. */
export class SharedLinkProfileDialog extends Modal {
  private draft: LinkProfileDefinition;
  private path: string;
  private expectedText?: string;
  private readonly initialDefinition: string;
  private readonly previewExample: LinkProfileExample = { kind: 'annotation', input: '~Concept > foo bar : predicate', citationKey: 'author1821foobar', originPath: '' };
  private readonly closeEditors: (() => void)[] = [];

  constructor(app: App, private readonly settings: Settings, profile: LinkProfileDefinition, private readonly options: ProfileEditorOptions) {
    super(app);
    this.draft = structuredClone(profile);
    this.initialDefinition = JSON.stringify(profile);
    this.previewExample.kind = options.exampleKind ?? 'annotation';
    this.path = options.path ?? `Templates/Zotero/Link profiles/${profile.name || 'New profile'}.md`;
    this.setTitle(options.path ? 'Edit shared link profile' : 'New shared link profile');
  }

  override onOpen(): void {
    this.modalEl.addClass('zaf-note-link-dialog', 'zaf-shared-link-profile-dialog');
    const editor = this.contentEl.createDiv({ cls: 'zaf-note-link-editor' });
    const status = this.contentEl.createDiv({ cls: 'zaf-error', attr: { role: 'status' } });
    const actions = this.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    let saving = false, revision = 0, loaded = !this.options.path;
    let refreshPreview = (): void => {};
    const validate = async (): Promise<boolean> => {
      const current = ++revision;
      save.setDisabled(true);
      try {
        if (!this.path.trim().endsWith('.md')) throw new Error('Enter a vault-relative Markdown file path ending in .md.');
        validateLinkProfile(this.draft);
        await loadTypeRules(this.draft.linkedNote, path => new ObsidianStore(this.app).read(path));
        if (current !== revision) return false;
        status.empty(); save.setDisabled(saving || !loaded); return loaded;
      } catch (cause) { if (current === revision) status.setText(errorMessage(cause)); return false; }
    };
    const changed = (): void => { void validate(); refreshPreview(); };
    const render = (): void => {
      this.closeEditors.splice(0).forEach(close => close());
      editor.empty();
      const draft = this.draft, linked = draft.linkedNote;
      textField(editor, 'Profile name', draft.name, value => { draft.name = value; changed(); });
      textField(editor, 'Profile Markdown file', this.path, value => { this.path = value; changed(); },
        this.options.path ? 'Use Duplicate to save an independent definition in another file.' : 'Save this reusable profile in the vault. Other note types can select the same file.')
        .setClass('zaf-profile-path').setDisabled(!!this.options.path);
      new Setting(editor).setName('Used by').setDesc(this.options.uses?.join(', ') || 'No saved bindings yet.');
      if (this.options.path) new Setting(editor).setName('Shared file').addButton(button => button.setButtonText('Open Markdown file').onClick(() => {
        void this.app.workspace.openLinkText(this.options.path!, '', true).catch(cause => status.setText(errorMessage(cause)));
      }));
      const preset = new Setting(editor).setName('Quick start').setDesc('Apply an editable preset to this draft. Save it as an ordinary shared profile.');
      let presetName = 'plain-tag';
      preset.addDropdown(input => {
        input.selectEl.setAttribute('aria-label', 'Quick start');
        input.addOptions({ blank: 'Blank Liquid profile', classifier: 'Classifier tag', 'plain-tag': 'Plain tag', 'hierarchical-tag': 'Hierarchical tag', collection: 'Collection hierarchy' })
          .setValue(presetName).onChange(value => { presetName = value; });
      });
      preset.addButton(button => button.setButtonText('Apply preset').onClick(() => {
        const replacement = presetName === 'blank' ? defaultLinkProfile(draft.input) : linkProfilePreset(presetName as Parameters<typeof linkProfilePreset>[0]);
        this.draft = { ...replacement, id: draft.id, name: draft.name === 'New link profile' ? replacement.name : draft.name };
        if (!this.options.path && this.path === 'Templates/Zotero/Link profiles/New link profile.md') this.path = `Templates/Zotero/Link profiles/${this.draft.name}.md`;
        render(); changed();
      }));
      editor.createEl('h3', { text: 'Input and matching' });
      selectField(editor, 'Supported input', draft.input, { tag: 'Tags', collection: 'Collections', any: 'Tags and collections' }, value => {
        draft.input = value as LinkProfileDefinition['input']; changed();
      });
      selectField(editor, 'Matching mode', draft.expression.mode, { template: 'Liquid', regex: 'Regex captures and replacements' }, value => {
        draft.expression.mode = value as LinkProfileDefinition['expression']['mode']; render(); changed();
      });
      textField(editor, 'Inclusion patterns', draft.inclusionPatterns.join('\n'), value => {
        draft.inclusionPatterns = value.split(/\r?\n/).filter(pattern => pattern.trim()); changed();
      }, 'Optional case-sensitive regex patterns, one per line. At least one must match the selected tag or full collection path.', 2);
      textField(editor, 'Exclusion patterns', draft.exclusionPatterns.join('\n'), value => {
        draft.exclusionPatterns = value.split(/\r?\n/).filter(pattern => pattern.trim()); changed();
      }, 'Matching inputs are excluded. These rules belong to the shared profile.', 2);
      if (draft.expression.mode === 'regex') {
        selectField(editor, 'Regex input', draft.expression.input, { name: 'Tag name or collection name', fullPathName: 'Full collection path' }, value => {
          draft.expression.input = value as LinkProfileDefinition['expression']['input']; changed();
        });
        textField(editor, 'Matching expression', draft.expression.pattern, value => { draft.expression.pattern = value; changed(); },
          'One regex without / delimiters. No match produces no link. Named captures are available as match.groups.name.', 3);
        textField(editor, 'Regex flags', draft.expression.flags, value => { draft.expression.flags = value; changed(); });
        editor.createEl('p', { cls: 'zaf-note-link-help', text: 'Replacement values use $1, $2, or $<name>; $$ inserts a dollar sign. Use named results as {{ match.values.name }} in Liquid fields. These results remain literal data.' });
        const replacements = editor.createDiv({ cls: 'zaf-link-profile-replacements' });
        const drawReplacements = (): void => {
          replacements.empty();
          draft.expression.replacements.forEach((replacement, index) => {
            const row = replacements.createDiv({ cls: 'zaf-link-profile-replacement' });
            textField(row, `Replacement ${index + 1} name`, replacement.name, value => { replacement.name = value; changed(); });
            textField(row, `Replacement ${index + 1} value`, replacement.replacement, value => { replacement.replacement = value; changed(); });
            new ButtonComponent(row).setButtonText('Remove replacement').onClick(() => {
              draft.expression.replacements.splice(index, 1); drawReplacements(); changed();
            });
          });
          new ButtonComponent(replacements).setButtonText('Add replacement').onClick(() => {
            draft.expression.replacements.push({ name: '', replacement: '' }); drawReplacements(); changed();
          });
        };
        drawReplacements();
      }
      editor.createEl('h3', { text: 'Note creation' });
      toggleField(editor, 'Create missing notes', linked.create, value => { linked.create = value; changed(); });
      const methods = editor.createDiv({ cls: 'zaf-note-link-tabs', attr: { role: 'tablist', 'aria-label': 'Note creation method' } });
      const panels = editor.createDiv({ cls: 'zaf-note-link-panels' });
      const protocol = panels.createDiv(), typed = panels.createDiv();
      const group = `zaf-${crypto.randomUUID()}`;
      const tabs = ([['template', 'Template', protocol], ['typed-note-workflows', 'Typed note', typed]] as const).map(([mode, label, panel]) => {
        const tab = methods.createEl('button', { text: label, attr: { type: 'button', role: 'tab', id: `${group}-${mode}`, 'aria-controls': `${group}-${mode}-panel` } });
        panel.setAttrs({ role: 'tabpanel', id: `${group}-${mode}-panel`, 'aria-labelledby': tab.id });
        tab.addEventListener('click', () => { linked.creationMode = mode; showMethods(); changed(); });
        return { mode, tab, panel };
      });
      methods.addEventListener('keydown', event => {
        const at = tabs.findIndex(({ tab }) => tab === event.target);
        if (at < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[next]!.tab.focus(); tabs[next]!.tab.click();
      });
      const showMethods = (): void => {
        tabs.forEach(({ mode, tab, panel }) => {
          const active = linked.creationMode === mode;
          tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
          panel.hidden = !active;
        });
        for (const input of panels.querySelectorAll<HTMLSelectElement>('select[aria-label="Assign note type"], select[aria-label="Note type"]')) input.value = linked.noteType;
        for (const input of panels.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Target title template"], textarea[aria-label="Note title template"]')) input.value = linked.titleTemplate;
      };
      const noteTypes = typedNoteWorkflowsClient(this.app)?.getNoteTypes() ?? [];
      const typeOptions = { '': 'Choose a note type', ...Object.fromEntries(noteTypes.map(name => [name, name])),
        ...(linked.noteType && !noteTypes.includes(linked.noteType) ? { [linked.noteType]: `${linked.noteType} (unavailable)` } : {}) };
      textField(protocol, 'Base directory', draft.baseDirectory, value => { draft.baseDirectory = value; changed(); }, 'Vault-relative folder or Liquid expression. Blank uses the vault root.');
      textField(protocol, 'Path template', draft.pathTemplate, value => { draft.pathTemplate = value; changed(); }, 'Liquid expression relative to the base directory. A leading / uses the vault root; a blank result skips this input.', 3);
      textField(protocol, 'Target title template', linked.titleTemplate, value => { linked.titleTemplate = value; changed(); }, 'Sets targetTitle for target properties and the body. Blank uses the forward display title, then the destination filename.', 2);
      selectField(protocol, 'Assign note type', linked.noteType, { ...typeOptions, '': 'Do not assign a type' }, value => { linked.noteType = value; changed(); })
        .setDesc('Optional Typed Note Workflows type assignment when creating a Template note.');
      selectField(protocol, 'Body template source', linked.source, { inline: 'Profile Markdown body', file: 'Markdown note in this vault' }, value => {
        linked.source = value as TemplateSource; render(); changed();
      });
      if (linked.source === 'inline') textField(protocol, 'Initial body', linked.template, value => { linked.template = value; changed(); }, 'Liquid Markdown saved as this profile file\'s body. Configuration frontmatter is excluded from target notes.', 8);
      else this.fileField(protocol, 'Body template path', linked.templatePath, value => { linked.templatePath = value; changed(); }, 'Existing Markdown template or Liquid path expression. The selected body template remains unchanged.');
      typed.createEl('p', { cls: 'zaf-note-link-help', text: 'Typed Note Workflows determines the native destination and initial content. Shared target properties and backlinks apply afterward.' });
      if (!noteTypes.length) typed.createEl('p', { cls: 'zaf-error', text: 'Enable Typed Note Workflows with integration API version 1 and configure a note type to use this method.' });
      selectField(typed, 'Note type source', linked.typeSource, { fixed: 'One type for all notes', inline: 'Tag mapping table', file: 'Markdown mapping note' }, value => {
        linked.typeSource = value as typeof linked.typeSource; render(); changed();
      });
      if (linked.typeSource === 'fixed') selectField(typed, 'Note type', linked.noteType, typeOptions, value => { linked.noteType = value; changed(); });
      if (linked.typeSource === 'inline') this.closeEditors.push(typeMappingEditor(this.app, typed, linked.typeMappings, noteTypes, value => { linked.typeMappings = value; changed(); }));
      if (linked.typeSource === 'file') this.fileField(typed, 'Mapping note', linked.typeMappingPath, value => { linked.typeMappingPath = value; changed(); }, `Markdown file containing an ordered ${TYPE_MAPPINGS_PROPERTY} frontmatter list.`);
      textField(typed, 'Note title template', linked.titleTemplate, value => { linked.titleTemplate = value; changed(); }, 'Liquid title for the selected type. An ordered tag-to-type rule can replace it.', 2);
      showMethods();
      editor.createEl('h3', { text: 'Forward link and backlinks' });
      textField(editor, 'Forward link display title', draft.titleTemplate, value => { draft.titleTemplate = value; changed(); }, 'Liquid display text for the link from the originating note to the target. Blank produces [[path]].', 2);
      toggleField(editor, 'Add backlink to the originating note', linked.backlinkEnabled, value => { linked.backlinkEnabled = value; changed(); });
      textField(editor, 'Backlink property name', linked.backlinkProperty, value => { linked.backlinkProperty = value; changed(); },
        'Liquid property on the target. {{ origin.backlinkProperty }} selects reference-citations, reference-annotations, reference-comments, or reference-compilations. Blank omits the backlink.', 2);
      textField(editor, 'Backlink display title', linked.backlinkDisplayTitle, value => { linked.backlinkDisplayTitle = value; changed(); },
        'Liquid display text for the backlink to origin.vaultNotePath. Blank produces [[path]]. Available for both Template and Typed note creation.', 3);
      editor.createEl('h3', { text: 'Target properties' });
      editor.createEl('p', { cls: 'zaf-note-link-help', text: 'Configured properties and backlinks apply to new and existing linked notes. The body template initializes new notes.' });
      propertyTable(this.app, editor.createDiv({ cls: 'zaf-linked-note-properties' }), {
        read: () => linked.properties, write: async properties => { linked.properties = properties; await validate(); refreshPreview(); },
        label: 'Linked note properties', linked: true, namespace: draft.input === 'collection' ? 'collection' : 'tag',
      });
      const preview = linkProfilePreviewPane(this.app, editor, this.settings, () => this.draft, this.previewExample, this.options.binding, this.options.exampleKind);
      refreshPreview = preview.refresh; this.closeEditors.push(preview.close);
      refreshPreview();
    };
    new ButtonComponent(actions).setButtonText('Duplicate').onClick(() => {
      const profile = structuredClone(this.draft);
      profile.id = crypto.randomUUID(); profile.name = `${profile.name} copy`;
      new SharedLinkProfileDialog(this.app, this.settings, profile, { ...this.options, path: undefined, uses: [] }).open();
    });
    const cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
    const save = new ButtonComponent(actions).setButtonText(this.options.saveLabel ?? 'Save profile').setCta().onClick(async () => {
      if (saving || !await validate()) return;
      saving = true; save.setDisabled(true); cancel.setDisabled(true);
      try {
        const profile = structuredClone(this.draft), path = this.path.trim();
        const store = new LinkProfileStore(new ObsidianStore(this.app));
        if (!this.options.path && new ObsidianStore(this.app).exists(path)) throw new Error('A file already exists at this path. Choose another path for this new profile.');
        await store.save(path, profile, this.expectedText);
        await this.options.onSaved({ path, profile }); this.close();
      } catch (cause) {
        status.setText(`Could not save profile: ${errorMessage(cause)}`);
        saving = false; save.setDisabled(false); cancel.setDisabled(false);
      }
    });
    render();
    if (this.options.path) {
      void new ObsidianStore(this.app).read(this.options.path).then(text => {
        if (JSON.stringify(parseLinkProfile(text, this.options.path)) !== this.initialDefinition) throw new Error('The shared profile changed after it was selected. Reopen it before editing.');
        this.expectedText = text; loaded = true; void validate();
      }).catch(cause => status.setText(errorMessage(cause)));
    } else void validate();
  }

  private fileField(container: HTMLElement, label: string, value: string, change: (value: string) => void, description: string): void {
    new Setting(container).setName(label).setDesc(description).addText(input => {
      input.inputEl.setAttribute('aria-label', label); input.setValue(value).onChange(change);
      const suggest = new FuzzyTextSuggest(this.app, input.inputEl, () => this.app.vault.getMarkdownFiles().map(file => file.path))
        .onSelect(path => { input.setValue(path); change(path); suggest.close(); });
      this.closeEditors.push(() => suggest.close());
    });
  }

  override onClose(): void { this.closeEditors.splice(0).forEach(close => close()); this.contentEl.empty(); }
}
