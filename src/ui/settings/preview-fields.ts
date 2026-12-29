import type { SettingDefinitionRender, TextComponent } from 'obsidian';
import { errorMessage } from '../../types';
import type { SettingsContext } from './context';
import type { PreviewNoteKind } from './note-preview';

/** All fields on a note page share the selected library record or custom metadata text. */
export function previewInput(ctx: SettingsContext, kind: PreviewNoteKind): SettingDefinitionRender {
  const customKind = kind === 'tag' || kind === 'collection' ? kind : undefined;
  return { name: 'Preview input', desc: customKind
    ? `Choose a library record or enter custom ${kind === 'tag' ? 'tag text' : 'collection text (use / between parent names)'}. Previews do not write notes.`
    : 'Choose a library record to preview the settings below. Previews do not write notes.', render: setting => {
    setting.settingEl.addClass('zaf-preview-input');
    const status = setting.infoEl.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' } });
    let active = true, update = (): void => {};
    let custom: TextComponent | undefined;
    setting.addDropdown(input => {
      input.selectEl.setAttribute('aria-label', 'Preview input');
      update = (): void => {
        if (!active) return;
        const choices = ctx.previews.options(kind), selected = ctx.previews.selection(kind);
        input.selectEl.empty();
        input.addOptions({ ...(choices.length ? Object.fromEntries(choices.map(choice => [choice.id, choice.label])) : { '': 'No library record available' }),
          ...(customKind ? { custom: 'Custom text…' } : {}) });
        if (!choices.length) input.selectEl.options[0]!.disabled = true;
        const isCustom = ctx.previews.isCustom(kind);
        input.setValue(isCustom ? 'custom' : selected?.id ?? '').setDisabled(!customKind && (ctx.previews.status === 'loading' || !choices.length));
        if (custom) {
          custom.inputEl.hidden = !isCustom;
          if (custom.getValue() !== ctx.previews.customText(kind)) custom.setValue(ctx.previews.customText(kind));
        }
        status.setText(isCustom ? 'Custom preview only. Library metadata and members are unavailable.' : ctx.previews.status === 'error' ? ctx.previews.error : ctx.previews.status === 'loading' ? 'Loading library…'
          : choices.length ? selected?.label ?? '' : 'No matching library records are available.');
      };
      input.onChange(id => {
        if (id === 'custom' && customKind) { ctx.previews.setCustomText(customKind, ctx.previews.customText(kind)); custom?.inputEl.focus(); }
        else if (id) ctx.previews.select(kind, id);
      });
    });
    if (customKind) setting.addText(input => {
      custom = input;
      input.inputEl.addClass('zaf-preview-custom-text');
      input.inputEl.setAttribute('aria-label', kind === 'tag' ? 'Custom tag text' : 'Custom collection path');
      input.setPlaceholder(kind === 'tag' ? 'Enter a tag name' : 'Research/Projects')
        .onChange(value => ctx.previews.setCustomText(customKind, value));
    });
    setting.addButton(button => button.setButtonText('Reload library').onClick(() => {
      void ctx.previews.refresh().catch(error => { status.setText(errorMessage(error)); });
    }));
    const unsubscribe = ctx.previews.subscribe(update);
    update();
    void ctx.previews.ensure(kind).then(update).catch(() => { if (active) update(); });
    return () => { active = false; unsubscribe(); status.remove(); setting.settingEl.removeClass('zaf-preview-input'); };
  } };
}

/** Bind asynchronous rendering to both draft changes and the shared record selector. */
export function bindPreview(ctx: SettingsContext, container: HTMLElement, render: () => Promise<string>, label = 'Predicted result', kind?: PreviewNoteKind) {
  const root = container.createDiv({ cls: 'zaf-inline-preview' });
  const status = root.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' } });
  const output = root.createEl('pre', { cls: 'zaf-preview-result', attr: { 'aria-label': label, 'aria-live': 'polite' } });
  let revision = 0, active = true;
  const refresh = (): void => {
    if (!active) return;
    const current = ++revision;
    status.setText('Rendering preview…');
    void (async () => {
      try {
        await ctx.previews.ensure(kind);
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
