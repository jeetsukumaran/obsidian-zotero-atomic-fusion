import { ButtonComponent, Modal, Setting, type App } from 'obsidian';
import { defaultLinkProfile, linkProfilePreset, LinkProfileStore, parseLinkProfile, validateLinkProfile } from '../link-profiles';
import { ObsidianStore } from '../obsidian-store';
import { loadTypeRules, TYPE_MAPPINGS_PROPERTY } from '../type-mappings';
import { typedNoteWorkflowsClient } from '../typed-note-workflows';
import { errorMessage, type LinkProfileDefinition, type NoteLinkBinding, type Settings, type TemplateSource } from '../types';
import { FuzzyTextSuggest } from './fuzzy-text-suggest';
import { formatProfileFieldPreview, type ProfilePreviewField } from './link-profile-field-preview';
import { linkProfilePreviewPane, type LinkProfileExample } from './link-profile-preview-pane';
import { selectField, textField, toggleField } from './settings/editor';
import { propertyTable } from './settings/property-table';
import { typeMappingEditor } from './type-mapping-editor';

const PROFILE_STARTERS = {
  'plain-tag': { label: 'One note per tag', name: 'Plain tag', input: 'island biogeography', path: 'Topics/island biogeography.md',
    description: 'A simple topic note for each tag.' },
  classifier: { label: 'Classified tags: ~Class > topic : relationship', name: 'Classifier', input: '~Concept > island biogeography : supports', path: 'Classifiers/Concept/island biogeography.md',
    description: 'Organize by class and topic. The optional relationship becomes backlink text: supports (macarthur1967).' },
  'hierarchical-tag': { label: 'Nested tags: field/topic', name: 'Hierarchical tag', input: 'Ecology/Island biogeography', path: 'Topics/Ecology/Island biogeography.md',
    description: 'Turn the / parts of a tag into nested folders.' },
  collection: { label: 'Zotero collection folders', name: 'Collection hierarchy', input: 'Ecology/Island biogeography', path: 'Collections/Ecology/Island biogeography.md',
    description: 'Mirror a Zotero collection’s full folder path in your vault.' },
  blank: { label: 'Build your own template', name: 'New link profile', input: 'island biogeography', path: 'island biogeography.md',
    description: 'Start with a tag name at the vault root, then choose your own folder, body, and properties.' },
} as const;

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
  private readonly previewExample: LinkProfileExample = { kind: 'annotation', input: 'island biogeography', citationKey: 'macarthur1967', originPath: '' };
  private readonly closeEditors: (() => void)[] = [];

  constructor(app: App, private readonly settings: Settings, profile: LinkProfileDefinition, private readonly options: ProfileEditorOptions) {
    super(app);
    this.draft = structuredClone(profile);
    this.initialDefinition = JSON.stringify(profile);
    this.previewExample.kind = options.exampleKind ?? 'annotation';
    this.previewExample.input = profile.input === 'collection' ? 'Ecology/Island biogeography'
      : profile.expression.mode === 'regex' ? '~Concept > island biogeography : supports' : 'island biogeography';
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
    let presetName: keyof typeof PROFILE_STARTERS = this.draft.input === 'collection' ? 'collection' : this.draft.expression.mode === 'regex' ? 'classifier' : 'plain-tag';
    const disclosures = new Map<string, boolean>();
    const targetDisclosures = new Map<string, boolean>();
    const details = (container: HTMLElement, label: string): HTMLDetailsElement => {
      const section = container.createEl('details', { cls: 'zaf-profile-options' });
      section.createEl('summary', { text: label });
      section.open = disclosures.get(label) ?? false;
      section.addEventListener('toggle', () => { if (section.isConnected) disclosures.set(label, section.open); });
      return section;
    };
    const validate = async (): Promise<boolean> => {
      const current = ++revision;
      save.setDisabled(true);
      try {
        if (!this.path.trim().endsWith('.md')) throw new Error('Enter a vault-relative Markdown file path ending in .md.');
        validateLinkProfile(this.draft);
        await loadTypeRules(this.draft.linkedNote, path => new ObsidianStore(this.app).read(path));
        if (current !== revision) return false;
        status.empty(); save.setDisabled(saving || !loaded); return loaded;
      } catch (cause) {
        if (current === revision) {
          const message = errorMessage(cause);
          status.setText(message);
          if (/regular expression|regex|replacement names/i.test(message)) {
            const matching = editor.querySelector<HTMLDetailsElement>('[data-profile-section="matching"]');
            if (matching) matching.open = true;
          }
        }
        return false;
      }
    };
    const changed = (): void => { void validate(); refreshPreview(); };
    const render = (): void => {
      const scrollTop = editor.scrollTop;
      for (const section of editor.querySelectorAll('details')) {
        const label = section.querySelector(':scope > summary')?.textContent;
        if (label) disclosures.set(label, section.open);
      }
      this.closeEditors.splice(0).forEach(close => close());
      editor.empty();
      const draft = this.draft, linked = draft.linkedNote;
      const fields: { key: ProfilePreviewField; output: HTMLElement }[] = [];
      const exampleFor = (container: Setting | HTMLElement, key: ProfilePreviewField, label = 'Example result'): void => {
        const host = container instanceof Setting ? container.settingEl : container;
        const preview = host.createDiv({ cls: 'zaf-profile-field-preview', attr: { 'data-preview-field': key } });
        preview.createSpan({ cls: 'zaf-profile-field-label', text: label });
        fields.push({ key, output: preview.createEl('pre', { text: 'Updating example…' }) });
      };
      editor.createEl('p', { cls: 'zaf-profile-introduction', text: 'Turn a Zotero tag or collection into a linked note. Try an example, choose a starting point, then adjust the note and its links below.' });
      if (this.options.path) {
        editor.createEl('p', { cls: 'zaf-note-link-help', text: `Editing “${draft.name}”. Changes apply wherever this shared profile is selected.` });
        new Setting(editor).setName('Used by').setDesc(this.options.uses?.join(', ') || 'This profile has no saved uses yet.');
      }
      const examples = editor.createDiv({ cls: 'zaf-profile-examples' });
      const preset = new Setting(editor).setName('Quick start').setDesc('Replace the settings below with a ready-to-edit example. Nothing is saved until you save the profile.');
      const presetExample = editor.createDiv({ cls: 'zaf-profile-preset-example' });
      const showPreset = (): void => {
        presetExample.empty();
        const starter = PROFILE_STARTERS[presetName];
        presetExample.createEl('p', { text: starter.description });
        presetExample.createDiv({ cls: 'zaf-profile-starter-input' }).createEl('code', { text: starter.input });
        presetExample.createDiv({ cls: 'zaf-profile-starter-output' }).createEl('code', { text: `→ ${starter.path}` });
      };
      preset.addDropdown(input => {
        input.selectEl.setAttribute('aria-label', 'Quick start');
        input.addOptions(Object.fromEntries(Object.entries(PROFILE_STARTERS).map(([key, value]) => [key, value.label])))
          .setValue(presetName).onChange(value => { presetName = value as keyof typeof PROFILE_STARTERS; showPreset(); });
      });
      preset.addButton(button => button.setButtonText('Apply preset').onClick(() => {
        const replacement = presetName === 'blank' ? defaultLinkProfile() : linkProfilePreset(presetName);
        const autoName = draft.name === 'New link profile' || Object.values(PROFILE_STARTERS).some(starter => starter.name === draft.name);
        const autoPath = this.path === `Templates/Zotero/Link profiles/${draft.name}.md`;
        this.draft = { ...replacement, id: draft.id, name: !this.options.path && autoName ? replacement.name : draft.name };
        if (!this.options.path && autoPath) this.path = `Templates/Zotero/Link profiles/${this.draft.name}.md`;
        this.previewExample.input = PROFILE_STARTERS[presetName].input;
        this.previewExample.inputSource = 'binding';
        render(); changed();
      }));
      showPreset();
      editor.createEl('h3', { text: 'Linked note' });
      editor.createEl('p', { cls: 'zaf-note-link-help', text: 'This is the note the tag or collection will link to. Text inside {{ ... }} is filled from the example; the result appears beneath each field.' });
      exampleFor(toggleField(editor, 'Create missing notes', linked.create, value => { linked.create = value; changed(); }), 'creation');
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
        for (const input of panels.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Linked note title"], textarea[aria-label="Note title template"]')) input.value = linked.titleTemplate;
      };
      const noteTypes = typedNoteWorkflowsClient(this.app)?.getNoteTypes() ?? [];
      const typeOptions = { '': 'Choose a note type', ...Object.fromEntries(noteTypes.map(name => [name, name])),
        ...(linked.noteType && !noteTypes.includes(linked.noteType) ? { [linked.noteType]: `${linked.noteType} (unavailable)` } : {}) };
      protocol.createEl('p', { cls: 'zaf-note-link-help', text: 'Template chooses the folder, title, and initial body here. Typed note uses a note type configured in Typed Note Workflows.' });
      exampleFor(textField(protocol, 'Linked note folder', draft.baseDirectory, value => { draft.baseDirectory = value; changed(); },
        'Folder in your vault, such as Classifiers. Variables are allowed. Blank starts at the vault root.'), 'folder', 'Final containing folder');
      exampleFor(textField(protocol, 'Linked note path', draft.pathTemplate, value => { draft.pathTemplate = value; changed(); },
        'Filename or nested path within that folder, such as Concept/island biogeography. The .md extension is added automatically. A leading / starts at the vault root; a blank result skips this input.', 3), 'path', 'Complete note path');
      exampleFor(textField(protocol, 'Linked note title', linked.titleTemplate, value => { linked.titleTemplate = value; changed(); },
        'Available as {{ targetTitle }} in the body and properties below. Blank uses the outgoing link text, then the filename. The title property is controlled in Linked note properties.', 2), 'title');
      const templateOptions = details(protocol, 'Use a vault template or assign a note type');
      exampleFor(selectField(templateOptions, 'Assign note type', linked.noteType, { ...typeOptions, '': 'Do not assign a type' }, value => { linked.noteType = value; changed(); })
        .setDesc('Optionally assign a Typed Note Workflows type while using this profile’s folder and body.'), 'noteType');
      selectField(templateOptions, 'Body template source', linked.source, { inline: 'Write the body in this profile', file: 'Use another Markdown file' }, value => {
        linked.source = value as TemplateSource; render(); changed();
      }).setDesc('Use the Initial body field below, or select an existing vault note as the body template.');
      if (linked.source === 'inline') exampleFor(textField(protocol, 'Initial body', linked.template, value => { linked.template = value; changed(); },
        'Content for a newly created linked note. Variables are replaced with their values. Existing note bodies are preserved.', 5), 'body', 'Body of a new note');
      else {
        const bodyFile = protocol.createDiv();
        this.fileField(bodyFile, 'Body template path', linked.templatePath, value => { linked.templatePath = value; changed(); }, 'Select a Markdown note in the vault, or use variables in its path. Its content supplies the new linked note body.');
        exampleFor(bodyFile, 'body', 'Body of a new note');
      }
      typed.createEl('p', { cls: 'zaf-note-link-help', text: 'Typed Note Workflows determines the native destination and initial content. Shared target properties and backlinks apply afterward.' });
      if (!noteTypes.length) typed.createEl('p', { cls: 'zaf-error', text: 'Enable Typed Note Workflows with integration API version 1 and configure a note type to use this method.' });
      selectField(typed, 'Note type source', linked.typeSource, { fixed: 'One type for all notes', inline: 'Tag mapping table', file: 'Markdown mapping note' }, value => {
        linked.typeSource = value as typeof linked.typeSource; render(); changed();
      });
      if (linked.typeSource === 'fixed') selectField(typed, 'Note type', linked.noteType, typeOptions, value => { linked.noteType = value; changed(); });
      if (linked.typeSource === 'inline') this.closeEditors.push(typeMappingEditor(this.app, typed, linked.typeMappings, noteTypes, value => { linked.typeMappings = value; changed(); }));
      if (linked.typeSource === 'file') this.fileField(typed, 'Mapping note', linked.typeMappingPath, value => { linked.typeMappingPath = value; changed(); }, `Markdown file containing an ordered ${TYPE_MAPPINGS_PROPERTY} frontmatter list.`);
      exampleFor(textField(typed, 'Note title template', linked.titleTemplate, value => { linked.titleTemplate = value; changed(); }, 'Title passed to the selected note type. A matching tag-to-type rule can replace it.', 2), 'title');
      exampleFor(typed, 'noteType', 'Selected note type');
      exampleFor(typed, 'path', 'Complete note path from Typed Note Workflows');
      exampleFor(typed, 'body', 'Body of a new note');
      showMethods();
      editor.createEl('h3', { text: 'Links between notes' });
      editor.createEl('p', { cls: 'zaf-note-link-help', text: 'The originating note is your Annotation, Citation, Comment, or compilation note. It links to the linked note; a backlink lets you navigate back.' });
      exampleFor(textField(editor, 'Link text in the originating note', draft.titleTemplate, value => { draft.titleTemplate = value; changed(); },
        'How the link to the linked note is displayed, for example island biogeography. Blank uses a link without custom display text: [[path]].', 2), 'forward', 'Link stored in the originating note');
      exampleFor(toggleField(editor, 'Add backlink to the originating note', linked.backlinkEnabled, value => { linked.backlinkEnabled = value; changed(); }), 'backlinkEnabled');
      exampleFor(textField(editor, 'Backlink property name', linked.backlinkProperty, value => { linked.backlinkProperty = value; changed(); },
        'Property in the linked note that stores links back. {{ origin.backlinkProperty }} chooses reference-annotations, reference-citations, reference-comments, or reference-compilations for the originating note. Blank omits the backlink.', 2), 'backlinkProperty', 'Property in the linked note');
      exampleFor(textField(editor, 'Link text back to the originating note', linked.backlinkDisplayTitle, value => { linked.backlinkDisplayTitle = value; changed(); },
        'Display text for that backlink, for example supports (macarthur1967). Blank uses the originating path without custom display text. Works with both creation methods.', 3), 'backlinkDisplay', 'Backlink display text');
      editor.createEl('h3', { text: 'Linked note properties' });
      editor.createEl('p', { cls: 'zaf-note-link-help', text: 'These properties and backlinks apply to new and existing linked notes. Presets use {{ targetTitle }} for title and aliases, so both follow the Linked note title above.' });
      propertyTable(this.app, editor.createDiv({ cls: 'zaf-linked-note-properties' }), {
        read: () => linked.properties, write: async properties => { linked.properties = properties; await validate(); refreshPreview(); },
        label: 'Linked note properties', linked: true, namespace: draft.input === 'collection' ? 'collection' : 'tag',
      });
      exampleFor(editor, 'properties', 'Properties in the linked note');
      const matchSummary = editor.createDiv({ cls: 'zaf-profile-match-summary' });
      matchSummary.createEl('strong', { text: 'Which inputs are processed?' });
      const matchState = matchSummary.createEl('p', { cls: 'zaf-note-link-help' });
      const matching = details(editor, 'Matching rules and captures');
      matching.dataset.profileSection = 'matching';
      matching.createEl('p', { cls: 'zaf-note-link-help', text: 'Most presets are ready to use. Open these controls to limit which tags or collections are processed, or to extract parts of a structured tag.' });
      exampleFor(matching, 'matching', 'How this example is read');
      selectField(matching, 'Supported input', draft.input, { tag: 'Tags', collection: 'Collections', any: 'Tags and collections' }, value => {
        draft.input = value as LinkProfileDefinition['input']; changed();
      }).setDesc('Tags are labels on Zotero records. Collections are folders in the Zotero library.');
      selectField(matching, 'Matching mode', draft.expression.mode, { template: 'Use the whole input', regex: 'Extract parts with regex' }, value => {
        draft.expression.mode = value as LinkProfileDefinition['expression']['mode']; render(); changed();
      }).setDesc('Both choices support Liquid templates below. Regex first extracts named parts, such as Concept, island biogeography, and supports.');
      textField(matching, 'Inclusion patterns', draft.inclusionPatterns.join('\n'), value => {
        draft.inclusionPatterns = value.split(/\r?\n/).filter(pattern => pattern.trim()); changed();
      }, 'Only process inputs matching at least one of these regex patterns. One per line; case-sensitive. Blank allows all inputs. Example: ^~Concept selects tags starting with ~Concept.', 2);
      textField(matching, 'Exclusion patterns', draft.exclusionPatterns.join('\n'), value => {
        draft.exclusionPatterns = value.split(/\r?\n/).filter(pattern => pattern.trim()); changed();
      }, 'Skip any input matching one of these regex patterns. One per line; case-sensitive. Blank excludes nothing. Example: ^private/ skips tags under private/.', 2);
      if (draft.expression.mode === 'regex') {
        selectField(matching, 'Regex input', draft.expression.input, { name: 'Tag name or collection name', fullPathName: 'Full collection path' }, value => {
          draft.expression.input = value as LinkProfileDefinition['expression']['input']; changed();
        });
        textField(matching, 'Matching expression', draft.expression.pattern, value => { draft.expression.pattern = value; changed(); },
          'A regex extracts pieces of the input. (?<name>...) makes a piece available as {{ match.groups.name }}. Enter the expression without / delimiters. Nonmatching inputs produce no link.', 3);
        textField(matching, 'Regex flags', draft.expression.flags, value => { draft.expression.flags = value; changed(); }, 'Optional regex flags, for example i to ignore letter case.');
        matching.createEl('p', { cls: 'zaf-note-link-help', text: 'Replacement values use $1, $2, or $<name>; $$ inserts a dollar sign. Use named results as {{ match.values.name }} in Liquid fields. These results remain literal data.' });
        const replacements = matching.createDiv({ cls: 'zaf-link-profile-replacements' });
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
      const preview = linkProfilePreviewPane(this.app, editor, this.settings, () => this.draft, this.previewExample, this.options.binding, this.options.exampleKind, {
        exampleContainer: examples,
        targetDisclosures,
        onPreview: state => {
          for (const { key, output } of fields) output.setText(formatProfileFieldPreview(key, state));
          const rules = draft.expression.mode === 'regex' ? 'Extracts parts with regex' : 'Uses the whole input';
          const filters = draft.inclusionPatterns.length + draft.exclusionPatterns.length;
          matchState.setText(state.status === 'ready'
            ? `${rules}${filters ? ` · ${filters} filters` : ' · no extra filters'}. ${state.result.targets.length ? 'This example produces a link.' : 'This example produces no link. Open the rules below to check the input and matching.'}`
            : state.status === 'error' ? `Preview unavailable: ${state.message}` : 'Checking this example…');
        },
      });
      refreshPreview = preview.refresh; this.closeEditors.push(preview.close);
      editor.createEl('h3', { text: 'Save this profile' });
      textField(editor, 'Profile name', draft.name, value => { draft.name = value; changed(); }, 'A name to recognize when selecting this profile for other note types.');
      textField(editor, 'Profile Markdown file', this.path, value => { this.path = value; changed(); },
        this.options.path ? 'Use Duplicate to save an independent profile in another file.' : 'This file stores the reusable profile in your vault. It is separate from the linked notes created by the profile.')
        .setClass('zaf-profile-path').setDisabled(!!this.options.path);
      if (this.options.path) new Setting(editor).setName('Shared file').addButton(button => button.setButtonText('Open Markdown file').onClick(() => {
        void this.app.workspace.openLinkText(this.options.path!, '', true).catch(cause => status.setText(errorMessage(cause)));
      }));
      for (const section of editor.querySelectorAll('details')) {
        const label = section.querySelector(':scope > summary')?.textContent;
        if (label && disclosures.has(label)) section.open = disclosures.get(label)!;
      }
      editor.scrollTop = scrollTop;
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
