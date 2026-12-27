import { ButtonComponent, FuzzySuggestModal, Modal, Setting, type App, type TFile } from 'obsidian';
import { defaultLinkProfile, hasLinkProfileConfiguration, LinkProfileStore, parseLinkProfile } from '../link-profiles';
import { NOTE_LINK_SOURCES } from '../note-links';
import { ObsidianStore } from '../obsidian-store';
import { errorMessage, type LinkProfileDefinition, type NoteLinkBinding, type NoteLinkSource, type Settings } from '../types';
import { selectField, textField, toggleField } from './settings/editor';
import { SharedLinkProfileDialog } from './shared-link-profile-dialog';
import { profileUses } from './link-profile-uses';

/** A binding selects one shared file without copying the file's matching or destination rules. */
export class NoteLinkProfileDialog extends Modal {
  private readonly draft: NoteLinkBinding;

  constructor(app: App, binding: NoteLinkBinding, title: string, private readonly saveBinding: (binding: NoteLinkBinding) => Promise<void>,
    private readonly kind: 'annotation' | 'citation' | 'comment', private readonly settings: Settings, private readonly compilation = false) {
    super(app);
    this.draft = structuredClone(binding);
    this.setTitle(title);
  }

  override onOpen(): void {
    this.modalEl.addClass('zaf-note-link-dialog', 'zaf-link-binding-dialog');
    const editor = this.contentEl.createDiv({ cls: 'zaf-note-link-editor' });
    const draft = this.draft;
    let validate = (): boolean => false;
    textField(editor, 'Outgoing link property', draft.propertyName, value => { draft.propertyName = value; validate(); },
      'Property on the generated note. Accepts a literal name or Liquid expression; a blank result omits that link.');
    if (draft.source === 'reference-collections') {
      new Setting(editor).setName('Input metadata').setDesc('Reference collections');
    } else {
      const choices = Object.fromEntries(Object.entries(NOTE_LINK_SOURCES)
        .filter(([source]) => source !== 'reference-collections' && (source.startsWith(this.kind + '-') || source === 'reference-tags')));
      selectField(editor, 'Tag source', draft.source, choices, value => { draft.source = value as NoteLinkSource; validate(); });
      toggleField(editor, 'Include manual tags', draft.includeManualTags, value => { draft.includeManualTags = value; });
      toggleField(editor, 'Include automatic tags', draft.includeAutomaticTags, value => { draft.includeAutomaticTags = value; });
    }
    editor.createEl('p', { cls: 'zaf-note-link-help', text: 'The shared profile supplies matching rules, target paths, target properties, and backlinks. Editing it changes every binding that selects that file.' });
    const selected = new Setting(editor).setName('Shared link profile');
    const summary = editor.createEl('p', { cls: 'zaf-note-link-help', attr: { 'aria-label': 'Link binding example' } });
    const status = this.contentEl.createDiv({ cls: 'zaf-error', attr: { role: 'status' } });
    let profileRevision = 0;
    const setProfile = (path: string, profile: LinkProfileDefinition): void => {
      profileRevision++;
      draft.profileId = profile.id; draft.profilePath = path;
      status.empty();
      selected.setDesc(`${profile.name} · ${path}`);
      validate();
    };
    const editProfile = (profile: LinkProfileDefinition, path?: string): void => {
      new SharedLinkProfileDialog(this.app, this.settings, profile, {
        path, uses: profileUses(this.settings, profile.id), saveLabel: 'Save and use', exampleKind: this.compilation ? `compilation-${this.kind}` : this.kind,
        binding: this.draft,
        onSaved: async saved => { setProfile(saved.path, saved.profile); },
      }).open();
    };
    selected.addButton(button => button.setButtonText('Select existing').onClick(() => {
      new LinkProfileFilePicker(this.app, file => {
        void (async () => {
          const text = await this.app.vault.read(file);
          if (hasLinkProfileConfiguration(text)) setProfile(file.path, parseLinkProfile(text, file.path));
          else {
            const profile = defaultLinkProfile(draft.source === 'reference-collections' ? 'collection' : 'tag');
            profile.name = file.basename;
            profile.linkedNote.source = 'file'; profile.linkedNote.templatePath = file.path;
            editProfile(profile);
          }
        })().catch(cause => status.setText(errorMessage(cause)));
      }).open();
    }));
    selected.addButton(button => button.setButtonText('New profile').onClick(() => {
      editProfile(defaultLinkProfile(draft.source === 'reference-collections' ? 'collection' : 'tag'));
    }));
    const edit = new ButtonComponent(selected.controlEl).setButtonText('Edit').onClick(() => {
      void new LinkProfileStore(new ObsidianStore(this.app)).load(draft)
        .then(saved => editProfile(saved.profile, saved.path)).catch(cause => status.setText(errorMessage(cause)));
    });
    const actions = this.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
    const save = new ButtonComponent(actions).setButtonText('Save binding').setCta().onClick(async () => {
      if (!validate()) return;
      save.setDisabled(true);
      try {
        const store = new LinkProfileStore(new ObsidianStore(this.app));
        const saved = await store.load(draft);
        await store.resolve(draft);
        await this.saveBinding({ ...structuredClone(draft), profileId: saved.profile.id, profilePath: saved.path });
        this.close();
      } catch (cause) { status.setText(errorMessage(cause)); save.setDisabled(false); }
    });
    validate = () => {
      edit.setDisabled(!draft.profileId && !draft.profilePath);
      const valid = !!draft.propertyName.trim() && !!draft.profileId && !!draft.profilePath;
      save.setDisabled(!valid);
      summary.setText(`${NOTE_LINK_SOURCES[draft.source]} → ${draft.propertyName || '(choose a property)'} → ${draft.profilePath || '(select a shared profile)'}`);
      return valid;
    };
    validate();
    if (draft.profileId || draft.profilePath) {
      const revision = profileRevision;
      void new LinkProfileStore(new ObsidianStore(this.app)).load({ ...draft })
        .then(saved => { if (this.contentEl.isConnected && revision === profileRevision) setProfile(saved.path, saved.profile); })
        .catch(cause => { if (this.contentEl.isConnected && revision === profileRevision) status.setText(errorMessage(cause)); });
    }
  }

  override onClose(): void { this.contentEl.empty(); }
}

/** Selecting an ordinary Markdown file opens a new profile that references its body. */
export class LinkProfileFilePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private readonly choose: (file: TFile) => void) {
    super(app); this.setPlaceholder('Select a shared profile or a Markdown body template…');
  }
  override getItems(): TFile[] { return this.app.vault.getMarkdownFiles(); }
  override getItemText(file: TFile): string { return file.path; }
  override onChooseItem(file: TFile): void { this.choose(file); }
}
