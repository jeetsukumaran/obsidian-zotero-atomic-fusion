import { ButtonComponent, Notice, SearchComponent, Setting, type SettingDefinitionPage } from 'obsidian';
import { defaultLinkProfile, LinkProfileStore } from '../../link-profiles';
import { ObsidianStore } from '../../obsidian-store';
import { errorMessage, type LinkProfileDefinition } from '../../types';
import { profileUses } from '../link-profile-uses';
import { SharedLinkProfileDialog } from '../shared-link-profile-dialog';
import type { SettingsContext } from './context';

/** Shared profile files are listed from the vault, independently of note-kind settings. */
export function sharedLinkProfilesPage(ctx: SettingsContext): SettingDefinitionPage {
  return { type: 'page', name: 'Shared link profiles', desc: 'Create and edit reusable Markdown definitions for every note kind.', items: [
    { name: 'Apply profiles to existing notes', desc: 'Refresh configured links and target properties while preserving originating note bodies.', render: setting => {
      setting.addButton(button => button.setButtonText('Apply profiles').onClick(async () => {
        button.setDisabled(true);
        try { await ctx.owner.applyLinkProfiles(); }
        catch (cause) { new Notice(`Could not apply profiles: ${errorMessage(cause)}`); }
        finally { button.setDisabled(false); }
      }));
    } },
    { name: 'Vault profiles', desc: 'Bindings select these files. Changes apply on the next generation or when applying profiles to existing notes.', render: setting => {
      const container = setting.settingEl.createDiv({ cls: 'zaf-shared-profile-browser' });
      setting.settingEl.addClass('zaf-shared-profile-setting');
      const controls = container.createDiv({ cls: 'zaf-shared-profile-controls' });
      let query = '', entries: { path: string; profile: LinkProfileDefinition }[] = [], generation = 0;
      const rows = container.createDiv(), status = container.createDiv({ cls: 'zaf-error', attr: { role: 'status' } });
      const edit = (profile: LinkProfileDefinition, path?: string): void => {
        new SharedLinkProfileDialog(ctx.owner.app, ctx.owner.settings, profile, {
          path, uses: profileUses(ctx.owner.settings, profile.id), onSaved: async () => { await refresh(); },
        }).open();
      };
      const draw = (): void => {
        rows.empty();
        const visible = entries.filter(entry => `${entry.path} ${entry.profile.name}`.toLocaleLowerCase().includes(query));
        if (!visible.length) rows.createEl('p', { text: entries.length ? 'No profiles match this filter.' : 'No shared link profiles found. Create a profile, then select it in a note type’s Tags and collections settings.' });
        for (const { path, profile } of visible) {
          const uses = profileUses(ctx.owner.settings, profile.id);
          new Setting(rows).setName(profile.name).setDesc(`${path} · Used by: ${uses.join(', ') || 'no saved bindings'}`)
            .addButton(button => button.setButtonText('Edit').onClick(() => edit(profile, path)))
            .addButton(button => button.setButtonText('Duplicate').onClick(() => edit({ ...structuredClone(profile), id: crypto.randomUUID(), name: `${profile.name} copy` })))
            .addExtraButton(button => button.setIcon('file-text').setTooltip('Open Markdown file').onClick(() => {
              void ctx.owner.app.workspace.openLinkText(path, '', true).catch(cause => status.setText(errorMessage(cause)));
            }));
        }
      };
      const refresh = async (): Promise<void> => {
        const current = ++generation;
        status.setText('Reading shared profiles…');
        try {
          const store = new LinkProfileStore(new ObsidianStore(ctx.owner.app));
          const values = await store.list();
          if (current !== generation || !container.isConnected) return;
          entries = values;
          status.setText(store.diagnostics.map(diagnostic => `${diagnostic.path}: ${diagnostic.message}`).join('\n'));
          draw();
        } catch (cause) { if (current === generation) status.setText(errorMessage(cause)); }
      };
      const search = new SearchComponent(controls).setPlaceholder('Find a profile…').onChange(value => { query = value.toLocaleLowerCase(); draw(); });
      search.inputEl.setAttribute('aria-label', 'Find a shared profile');
      new ButtonComponent(controls).setButtonText('New profile').setCta().onClick(() => edit(defaultLinkProfile()));
      new ButtonComponent(controls).setButtonText('Refresh').onClick(() => { void refresh(); });
      void refresh();
    } },
  ] };
}
