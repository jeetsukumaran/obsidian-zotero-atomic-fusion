import { ButtonComponent, Modal, Setting, type App } from 'obsidian';
import { errorMessage } from '../../types';

/** Editors keep a private draft; only an explicit action reaches storage or the active view. */
export class SettingsEditor<T extends object> extends Modal {
  private draft: T;
  private readonly controller = new AbortController();
  private cleanup?: () => void;

  constructor(app: App, title: string, value: T, private readonly options: {
    render: (container: HTMLElement, draft: T, validate: () => void) => void | (() => void);
    save: (draft: T, signal: AbortSignal) => Promise<void>;
    validate?: (draft: T) => void;
    defaults?: () => T;
    clear?: (signal: AbortSignal) => Promise<void>;
    saveLabel?: string;
    cancellable?: boolean;
    action?: { label: string; visible: (draft: T) => boolean; run: (draft: T) => void };
  }) {
    super(app); this.setTitle(title); this.draft = structuredClone(value);
  }

  override onOpen(): void {
    this.modalEl.addClass('zaf-settings-editor');
    const fields = this.contentEl.createDiv({ cls: 'zaf-settings-editor-fields' });
    const error = this.contentEl.createDiv({ cls: 'zaf-error', attr: { role: 'status' } });
    const actions = this.contentEl.createDiv({ cls: 'zaf-dialog-actions' });
    let saving = false;
    const extra = this.options.action ? new ButtonComponent(actions).setButtonText(this.options.action.label)
      .onClick(() => this.options.action?.run(this.draft)) : undefined;
    extra?.buttonEl.addClass('zaf-settings-editor-extra-action');
    const validate = (): boolean => {
      if (extra) extra.buttonEl.hidden = !this.options.action!.visible(this.draft);
      try { this.options.validate?.(this.draft); error.empty(); save.setDisabled(saving); return true; }
      catch (cause) { error.setText(errorMessage(cause)); save.setDisabled(true); return false; }
    };
    const reset = this.options.defaults ? new ButtonComponent(actions).setButtonText('Restore defaults').onClick(() => {
      this.cleanup?.(); this.draft = this.options.defaults!(); fields.empty(); this.cleanup = this.options.render(fields, this.draft, validate) || undefined; validate();
    }) : undefined;
    const clear = this.options.clear ? new ButtonComponent(actions).setButtonText('Clear').onClick(() => apply(() => this.options.clear!(this.controller.signal), false)) : undefined;
    const cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
    const apply = async (action: () => Promise<void>, check = true): Promise<void> => {
      if (saving || check && !validate()) return;
      saving = true; save.setDisabled(true); cancel.setDisabled(!this.options.cancellable);
      if (this.options.cancellable) cancel.setButtonText('Stop');
      reset?.setDisabled(true); clear?.setDisabled(true); extra?.setDisabled(true);
      try { await action(); this.close(); }
      catch (cause) {
        error.setText(`Could not ${(this.options.saveLabel ?? 'Save').toLowerCase()}: ${errorMessage(cause)}`);
        saving = false; save.setDisabled(false); cancel.setDisabled(false); cancel.setButtonText('Cancel'); reset?.setDisabled(false); clear?.setDisabled(false); extra?.setDisabled(false);
      }
    };
    const save = new ButtonComponent(actions).setButtonText(this.options.saveLabel ?? 'Save').setCta().onClick(() => apply(() => this.options.save(structuredClone(this.draft), this.controller.signal)));
    this.cleanup = this.options.render(fields, this.draft, validate) || undefined; validate();
  }

  override onClose(): void { this.controller.abort(); this.cleanup?.(); this.cleanup = undefined; this.contentEl.empty(); }
}

export function textField(container: HTMLElement, name: string, value: string, change: (value: string) => void,
  description = '', rows = 0): Setting {
  const setting = new Setting(container).setName(name).setDesc(description);
  if (rows) setting.setClass('zaf-template-editor').addTextArea(input => {
    input.inputEl.rows = rows; input.inputEl.setAttribute('aria-label', name);
    input.setValue(value).onChange(change);
  });
  else setting.addText(input => { input.inputEl.setAttribute('aria-label', name); input.setValue(value).onChange(change); });
  return setting;
}

export function selectField(container: HTMLElement, name: string, value: string, options: Record<string, string>, change: (value: string) => void): Setting {
  return new Setting(container).setName(name).addDropdown(input => {
    input.selectEl.setAttribute('aria-label', name); input.addOptions(options).setValue(value).onChange(change);
  });
}

export function toggleField(container: HTMLElement, name: string, value: boolean, change: (value: boolean) => void): Setting {
  return new Setting(container).setName(name).addToggle(input => {
    input.toggleEl.setAttribute('aria-label', name); input.setValue(value).onChange(change);
  });
}
