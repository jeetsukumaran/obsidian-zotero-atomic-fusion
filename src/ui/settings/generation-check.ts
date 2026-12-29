import type { SettingDefinitionRender } from 'obsidian';
import { errorMessage } from '../../types';
import { noteOperationPreview } from '../note-operation-preview';
import type { SettingsContext } from './context';
import type { PreviewNoteKind } from './note-preview';

export function generationCheck(ctx: SettingsContext, kind: PreviewNoteKind): SettingDefinitionRender {
  return { name: 'Generation check', desc: 'Check the selected input and its enabled related notes using saved settings. Checks destinations, links, and metadata-note content without writing notes. Other records, note bodies, assets, and write permissions may still fail during generation.', render: setting => {
    const output = setting.infoEl.createEl('pre', { cls: 'zaf-preview-result', attr: { 'aria-label': 'Generation check result', 'aria-live': 'polite' } });
    let active = true, revision = 0;
    let controller: AbortController | undefined;
    let updateButton = (): void => {};
    const reset = (): void => {
      revision++; controller?.abort(); updateButton();
      output.setText(ctx.previews.isCustom(kind) ? 'Choose a library record to check related notes. Custom text has no library members.'
        : 'Select Check selected input to test record-dependent settings.');
    };
    setting.addButton(button => {
      updateButton = () => { button.setDisabled(ctx.previews.isCustom(kind)); };
      button.setButtonText('Check selected input').onClick(() => {
        controller?.abort(); controller = new AbortController();
        const signal = controller.signal, current = ++revision;
        output.setText('Checking selected input and related notes…');
        void (async () => {
          try {
            const plan = await noteOperationPreview(ctx.owner, structuredClone(ctx.owner.settings), kind, ctx.previews, signal);
            if (active && current === revision) output.setText(plan.roots.length
              ? `Destination check passed for ${ctx.previews.selection(kind)?.label ?? 'selected input'}. ${plan.preview.roots} primary and ${plan.preview.destinations} related destinations. No notes were written.`
              : 'The selected input is excluded by the note definition. No notes were written.');
          } catch (error) { if (active && current === revision) output.setText(`Destination check failed: ${errorMessage(error)}`); }
        })();
      });
    });
    // Loading publishes updates too; invalidate completed checks without cancelling their own initial load.
    let selection = ctx.previews.selection(kind)?.id, settings = JSON.stringify(ctx.owner.settings), catalog = ctx.previews.catalog;
    const unsubscribe = ctx.previews.subscribe(() => {
      const nextSelection = ctx.previews.selection(kind)?.id, nextSettings = JSON.stringify(ctx.owner.settings), nextCatalog = ctx.previews.catalog;
      if (nextSettings !== settings || (selection || ctx.previews.isCustom(kind)) && nextSelection !== selection || catalog && nextCatalog !== catalog) reset();
      selection = nextSelection; settings = nextSettings; catalog = nextCatalog;
    });
    reset();
    return () => { active = false; controller?.abort(); unsubscribe(); output.remove(); };
  } };
}
