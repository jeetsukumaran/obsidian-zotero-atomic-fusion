import { DropdownComponent, Notice } from 'obsidian';
import type AtomicFusionPlugin from '../main';
import { errorMessage, type ZoteroDescriptorTagViewExpression } from '../types';
import { zoteroDescriptorTagExpressionActive, zoteroDescriptorTagViewExpression } from '../workbench/zotero-descriptor-tag-expression';
import { editZoteroDescriptorTagExpression, expressionProfilesKey, saveNewExpressionProfile, type ExpressionOperation } from './zotero-descriptor-tag-expression-editor';

/** Keep profile selection and editing consistent in the toolbar and sidebar. */
export function expressionSelector(container: HTMLElement, owner: AtomicFusionPlugin, operation: ExpressionOperation,
  value: () => ZoteroDescriptorTagViewExpression, apply: (expression: ZoteroDescriptorTagViewExpression, signal: AbortSignal) => Promise<void>,
  label: string, saved?: () => void, description?: string): () => void {
  let profiles = owner.settings[expressionProfilesKey(operation)], current = 'none', controller: AbortController | undefined;
  const dropdown = new DropdownComponent(container);
  dropdown.selectEl.addClass('zaf-zotero-descriptor-tag-profile-select');
  const updateOptions = (): void => {
    profiles = owner.settings[expressionProfilesKey(operation)];
    const selected = profiles.findIndex(profile => JSON.stringify(profile.expression) === JSON.stringify(value()));
    current = zoteroDescriptorTagExpressionActive(value()) ? selected < 0 ? 'current' : `profile:${selected}` : 'none';
    dropdown.selectEl.empty();
    dropdown.addOptions({ none: `${operation}: None`, ...(current === 'current' ? { current: `${operation}: Custom` } : {}),
      ...Object.fromEntries(profiles.map((profile, index) => [`profile:${index}`, `${operation}: ${profile.name}`])), edit: `${operation}: Create or edit…` }).setValue(current);
    dropdown.selectEl.title = dropdown.selectEl.selectedOptions[0]?.textContent ?? '';
  };
  updateOptions();
  dropdown.selectEl.addEventListener('focus', updateOptions);
  dropdown.selectEl.setAttribute('aria-label', label);
  const applyAndUpdate = async (expression: ZoteroDescriptorTagViewExpression, signal: AbortSignal): Promise<void> => {
    await apply(expression, signal);
    if (!signal.aborted) updateOptions();
  };
  dropdown.onChange(choice => {
    controller?.abort();
    if (choice === 'edit') {
      dropdown.setValue(current);
      editZoteroDescriptorTagExpression(owner, operation, { name: '', expression: value() }, async profile => {
        await saveNewExpressionProfile(owner, operation, profile); updateOptions(); saved?.();
      }, applyAndUpdate, description);
      return;
    }
    if (choice === 'current') return;
    const expression = choice === 'none' ? zoteroDescriptorTagViewExpression() : profiles[Number(choice.slice(8))]?.expression;
    if (!expression) { dropdown.setValue(current); return; }
    const pending = controller = new AbortController();
    void applyAndUpdate(expression, pending.signal).catch(error => {
      if (!pending.signal.aborted) { dropdown.setValue(current); new Notice(`Could not apply expression: ${errorMessage(error)}`); }
    });
  });
  return () => controller?.abort();
}
