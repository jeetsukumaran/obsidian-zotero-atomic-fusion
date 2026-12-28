import type { SettingDefinitionRender } from 'obsidian';
import { errorMessage } from '../../types';
import type { SettingsContext } from './context';
import type { PreviewNoteKind } from './note-preview';

/** All fields on a note page use the session's selected live library record. */
export function previewInput(ctx: SettingsContext, kind: PreviewNoteKind): SettingDefinitionRender {
  return { name: 'Preview input', desc: 'Choose a library record to preview the settings below. Previews do not write notes.', render: setting => {
    setting.settingEl.addClass('zaf-preview-input');
    const status = setting.infoEl.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' } });
    let active = true, update = (): void => {};
    setting.addDropdown(input => {
      input.selectEl.setAttribute('aria-label', 'Preview input');
      update = (): void => {
        if (!active) return;
        const choices = ctx.previews.options(kind), selected = ctx.previews.selection(kind);
        input.selectEl.empty();
        input.addOptions(choices.length ? Object.fromEntries(choices.map(choice => [choice.id, choice.label])) : { '': 'No library record available' });
        input.setValue(selected?.id ?? '').setDisabled(ctx.previews.status === 'loading' || !choices.length);
        status.setText(ctx.previews.status === 'error' ? ctx.previews.error : ctx.previews.status === 'loading' ? 'Loading library…'
          : choices.length ? selected?.label ?? '' : 'No matching library records are available.');
      };
      input.onChange(id => { if (id) ctx.previews.select(kind, id); });
    });
    setting.addButton(button => button.setButtonText('Reload library').onClick(() => {
      void ctx.previews.refresh().catch(error => { status.setText(errorMessage(error)); });
    }));
    const unsubscribe = ctx.previews.subscribe(update);
    update();
    void ctx.previews.ensure().then(update).catch(error => { if (active) status.setText(errorMessage(error)); });
    return () => { active = false; unsubscribe(); status.remove(); setting.settingEl.removeClass('zaf-preview-input'); };
  } };
}

/** Bind asynchronous rendering to both draft changes and the shared record selector. */
export function bindPreview(ctx: SettingsContext, container: HTMLElement, render: () => Promise<string>, label = 'Predicted result') {
  const root = container.createDiv({ cls: 'zaf-inline-preview' });
  const status = root.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' } });
  const output = root.createEl('pre', { cls: 'zaf-preview-result', attr: { 'aria-label': label, 'aria-live': 'polite' } });
  let revision = 0, active = true;
  const refresh = (): void => {
    if (!active) return;
    const current = ++revision;
    status.setText('Rendering library preview…');
    void (async () => {
      try {
        await ctx.previews.ensure();
        if (!active || current !== revision || !root.isConnected) return;
        const value = await render();
        if (!active || current !== revision || !root.isConnected) return;
        output.setText(value || '(empty)'); status.empty();
      } catch (error) {
        if (!active || current !== revision || !root.isConnected) return;
        output.empty(); status.setText(`Preview unavailable: ${errorMessage(error)}`);
      }
    })();
  };
  const unsubscribe = ctx.previews.subscribe(refresh);
  refresh();
  return { refresh, dispose: (): void => { active = false; revision++; unsubscribe(); root.remove(); } };
}
