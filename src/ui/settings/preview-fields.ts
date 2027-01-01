import { FuzzySuggestModal, type App, type ButtonComponent, type Setting, type SettingDefinitionRender, type TextComponent } from 'obsidian';
import { errorMessage } from '../../types';
import type { SettingsContext } from './context';
import type { NotePreviewSelection, PreviewNoteKind } from './note-preview';

type PreviewContext = Pick<SettingsContext, 'owner' | 'previews'>;

class PreviewInputPicker extends FuzzySuggestModal<NotePreviewSelection> {
  constructor(app: App, private readonly choices: NotePreviewSelection[], private readonly choose: (id: string) => void) {
    super(app);
    this.setPlaceholder('Find a preview record…');
    this.inputEl.setAttribute('aria-label', 'Find preview record');
    this.emptyStateText = 'No matching library records.';
    this.setInstructions([{ command: '↑↓', purpose: 'to navigate' }, { command: '↵', purpose: 'to choose' }, { command: 'esc', purpose: 'to dismiss' }]);
  }
  override getItems(): NotePreviewSelection[] { return this.choices; }
  override getItemText(choice: NotePreviewSelection): string { return choice.label; }
  override onChooseItem(choice: NotePreviewSelection): void { this.choose(choice.id); }
}

/** All fields on a note page share the selected library record or custom metadata text. */
export function previewInput(ctx: PreviewContext, kind: PreviewNoteKind): SettingDefinitionRender {
  const customKind = kind === 'descriptor' || kind === 'collection' ? kind : undefined;
  return { name: '', desc: customKind
    ? `Choose a library record or enter custom ${kind === 'descriptor' ? 'descriptor tag text' : 'collection text (use / between parent names)'}.`
    : 'Choose a library record to preview the settings below.', render: setting => renderPreviewInput(ctx, kind, setting) };
}

export function renderPreviewInput(ctx: PreviewContext, kind: PreviewNoteKind, setting: Setting): () => void {
  const customKind = kind === 'descriptor' || kind === 'collection' ? kind : undefined;
  setting.settingEl.addClass('zaf-preview-input');
  const summary = setting.infoEl.createDiv({ cls: 'zaf-preview-input-summary' });
  const status = summary.createDiv({ cls: 'zaf-preview-status', attr: { role: 'status' } });
  let active = true, update = (): void => {};
  let custom: TextComponent | undefined, customButton: ButtonComponent | undefined, picker: PreviewInputPicker | undefined;
  setting.addButton(input => {
    input.setButtonText('Find record…').onClick(() => {
      picker = new PreviewInputPicker(ctx.owner.app, [...ctx.previews.options(kind)], id => {
        if (!active) return;
        try { ctx.previews.select(kind, id); }
        catch (error) { status.setText(errorMessage(error)); }
      });
      picker.open();
    });
    update = (): void => {
      if (!active) return;
      const choices = ctx.previews.options(kind), selected = ctx.previews.selection(kind);
      const isCustom = ctx.previews.isCustom(kind);
      const hasSelection = !isCustom && ctx.previews.status !== 'error' && ctx.previews.status !== 'loading' && !!selected;
      summary.toggleClass('is-selected', hasSelection);
      input.setDisabled(ctx.previews.status === 'loading' || !choices.length);
      customButton?.buttonEl.setAttribute('aria-pressed', String(isCustom));
      if (custom) {
        custom.inputEl.hidden = !isCustom;
        custom.inputEl.toggleClass('is-selected', isCustom);
        if (custom.getValue() !== ctx.previews.customText(kind)) custom.setValue(ctx.previews.customText(kind));
      }
      status.setText(isCustom ? 'Custom preview only. Library metadata and members are unavailable.' : ctx.previews.status === 'error' ? ctx.previews.error : ctx.previews.status === 'loading' ? 'Loading library…'
        : choices.length ? selected?.label ?? '' : 'No matching library records are available.');
    };
  });
  if (customKind) setting.addButton(button => {
    customButton = button;
    button.setButtonText('Custom text…').onClick(() => {
      ctx.previews.setCustomText(customKind, ctx.previews.customText(kind));
      custom?.inputEl.focus();
    });
  });
  if (customKind) setting.addText(input => {
    custom = input;
    input.inputEl.addClass('zaf-preview-custom-text');
    input.inputEl.setAttribute('aria-label', kind === 'descriptor' ? 'Custom descriptor tag text' : 'Custom collection path');
    input.setPlaceholder(kind === 'descriptor' ? 'Enter a descriptor tag name' : 'Research/Projects')
      .onChange(value => ctx.previews.setCustomText(customKind, value));
  });
  setting.addButton(button => button.setButtonText('Reload library').onClick(() => {
    void ctx.previews.refresh().catch(error => { status.setText(errorMessage(error)); });
  }));
  const unsubscribe = ctx.previews.subscribe(update);
  update();
  void ctx.previews.ensure(kind).then(update).catch(() => { if (active) update(); });
  return () => { active = false; unsubscribe(); picker?.close(); summary.remove(); setting.settingEl.removeClass('zaf-preview-input'); };
}

/** Bind asynchronous rendering to both draft changes and the shared record selector. */
export function bindPreview(ctx: PreviewContext, container: HTMLElement, render: () => Promise<string>, label = 'Predicted result', kind?: PreviewNoteKind) {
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
