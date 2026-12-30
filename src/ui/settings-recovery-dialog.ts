import { ButtonComponent, Modal, Notice, type App } from 'obsidian';
import type { SettingsReset } from '../settings-recovery';
import { errorMessage, type Settings } from '../types';

/** A deliberate choice is required before removing settings that could not be loaded. */
export function recoverSettings(app: App, cause: unknown, reset: SettingsReset): Promise<Settings> {
  return new Promise(resolve => {
    let completed = false, busy = false;
    const modal = new class extends Modal {
      override close(): void { if (completed) super.close(); }
    }(app);
    modal.modalEl.addClass('zaf-modal', 'zaf-settings-recovery');
    modal.modalEl.querySelector<HTMLElement>('.modal-close-button')?.hide();
    modal.setTitle('Cannot load plugin settings');
    modal.contentEl.createEl('p', { text: 'The settings file could not be read or contains invalid settings. Choose whether to save a backup, then start with fresh defaults.' });
    modal.contentEl.createEl('p', { cls: 'zaf-error', text: `Problem: ${errorMessage(cause)}` });
    modal.contentEl.createEl('p', { text: 'Both choices remove the current settings file. A backup is saved alongside it in the plugin folder. Your notes and Zotero library are not changed.' });
    const status = modal.contentEl.createDiv({ cls: 'zaf-error', attr: { role: 'status', 'aria-live': 'polite' } });
    const actions = modal.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    let backupButton: ButtonComponent, deleteButton: ButtonComponent;
    const apply = (backup: boolean): void => {
      if (busy) return;
      busy = true; backupButton.setDisabled(true); deleteButton.setDisabled(true); status.empty();
      void reset(backup).then(result => {
        completed = true; modal.close();
        if (result.backupPath) new Notice(`Settings backup saved to ${result.backupPath}`, 12000);
        resolve(result.settings);
      }).catch(error => {
        busy = false; backupButton.setDisabled(false); deleteButton.setDisabled(false);
        status.setText(`Could not reset settings: ${errorMessage(error)}. Check file permissions and try again.`);
      });
    };
    deleteButton = new ButtonComponent(actions).setButtonText('Delete and reset').setDestructive().onClick(() => apply(false));
    backupButton = new ButtonComponent(actions).setButtonText('Back up and reset').setCta().onClick(() => apply(true));
    modal.open(); backupButton.buttonEl.focus();
  });
}
