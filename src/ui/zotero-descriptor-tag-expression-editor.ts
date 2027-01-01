import { Setting } from 'obsidian';
import type AtomicFusionPlugin from '../main';
import type { ZoteroDescriptorTagExpressionProfile, ZoteroDescriptorTagViewExpression } from '../types';
import { zoteroDescriptorTagExpressionActive, zoteroDescriptorTagViewExpression, validateZoteroDescriptorTagExpression } from '../workbench/zotero-descriptor-tag-expression';
import { buildZoteroDescriptorTagRecords, zoteroDescriptorTagExpressionLabels, zoteroDescriptorTagID, zoteroDescriptorTagPreviewRow, type ZoteroDescriptorTagRecord } from '../workbench/zotero-descriptor-tags';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { runZoteroDescriptorTagWorker } from './zotero-descriptor-tag-worker';
import { SettingsEditor, selectField, textField } from './settings/editor';
import { NotePreviewSession } from './settings/note-preview';
import { bindPreview, renderPreviewInput } from './settings/preview-fields';

export type ExpressionOperation = 'Group' | 'Conflate';
export const expressionProfilesKey = (operation: ExpressionOperation) => operation === 'Group' ? 'zoteroDescriptorTagWorkbenchSavedGroups' as const : 'zoteroDescriptorTagWorkbenchSavedConflations' as const;

export async function saveNewExpressionProfile(owner: AtomicFusionPlugin, operation: ExpressionOperation, profile: ZoteroDescriptorTagExpressionProfile): Promise<void> {
  const key = expressionProfilesKey(operation), previous = owner.settings[key];
  if (previous.some(entry => entry.name.toLocaleLowerCase() === profile.name.toLocaleLowerCase())) throw new Error('A profile with this name already exists.');
  const next = [...previous, profile];
  owner.settings[key] = next;
  try { await owner.saveSettings(); }
  catch (error) { if (owner.settings[key] === next) owner.settings[key] = previous; throw error; }
}

/** Both settings and workbenches use the same draft, profile selector, and preview. */
export function editZoteroDescriptorTagExpression(owner: AtomicFusionPlugin, operation: ExpressionOperation, value: ZoteroDescriptorTagExpressionProfile,
  save: (profile: ZoteroDescriptorTagExpressionProfile) => Promise<void>, apply?: (expression: ZoteroDescriptorTagViewExpression, signal: AbortSignal) => Promise<void>, description?: string): void {
  const key = expressionProfilesKey(operation);
  new SettingsEditor(owner.app, `${operation} descriptor tags`, value, {
    save: async draft => {
      if (!draft.name.trim()) throw new Error('Enter a profile name.');
      if (!zoteroDescriptorTagExpressionActive(draft.expression)) throw new Error('Enter a template or regular expression.');
      await save({ name: draft.name.trim(), expression: draft.expression });
    },
    secondarySave: apply ? { label: 'Apply', run: (draft, signal) => apply(draft.expression, signal) } : undefined,
    defaults: () => ({ name: '', expression: zoteroDescriptorTagViewExpression() }), defaultsLabel: 'Clear',
    validate: draft => validateZoteroDescriptorTagExpression(draft.expression), cancellable: true,
    render: (container, draft, validate) => {
      const previews = new NotePreviewSession(owner);
      const ctx = { owner, previews };
      container.createEl('p', { text: description ?? (operation === 'Group' ? 'Arrange rows by a virtual label.' : 'Union records under a virtual label within each library. Original descriptor tags stay unchanged.') });
      const controls = container.createDiv();
      const renderControls = (): void => {
        controls.empty();
        const options = Object.fromEntries(owner.settings[key].map((profile, index) => [String(index), profile.name]));
        selectField(controls, 'Load saved profile', '', { '': 'Select a profile…', ...options }, selected => {
          const profile = owner.settings[key][Number(selected)];
          if (selected && profile) { draft.name = profile.name; draft.expression = structuredClone(profile.expression); renderControls(); refresh(); validate(); }
        });
        textField(controls, 'Profile name', draft.name, name => { draft.name = name; validate(); });
        selectField(controls, 'Expression type', draft.expression.mode, { template: 'Template', regex: 'Regular expression' }, mode => {
          draft.expression.mode = mode as ZoteroDescriptorTagViewExpression['mode']; renderControls(); refresh(); validate();
        });
        const changed = (): void => { refresh(); validate(); };
        if (draft.expression.mode === 'template') textField(controls, 'LiquidJS template', draft.expression.template, text => { draft.expression.template = text; changed(); },
          operation === 'Group' ? "Example: {{ zoteroDescriptorTag.name | split: '/' | first }}" : 'Example: {{ zoteroDescriptorTag.name | downcase }}', 4);
        else {
          textField(controls, 'Regex pattern', draft.expression.pattern, text => { draft.expression.pattern = text; changed(); }, 'Match the descriptor tag name. Example: ^([^/]+).*$');
          textField(controls, 'Replacement label', draft.expression.replacement, text => { draft.expression.replacement = text; changed(); }, 'Use $1, $2, or $<name> for captures.');
          textField(controls, 'Regex flags', draft.expression.flags, text => { draft.expression.flags = text; changed(); }, 'For example, i ignores case; g replaces every match.');
        }
      };
      let refresh = (): void => {};
      renderControls();
      const input = new Setting(container).setName('Preview input').setDesc('Choose a library record or enter custom descriptor tag text.');
      const disposeInput = renderPreviewInput(ctx, 'descriptor', input);
      let controller = new AbortController();
      const result = bindPreview(ctx, container, async () => {
        controller.abort(); controller = new AbortController();
        const signal = controller.signal;
        const node = previews.metadataNode('descriptor');
        if (!node) throw new Error('Choose a descriptor tag or enter custom text.');
        const records = previews.catalog ? buildZoteroDescriptorTagRecords(previews.catalog, owner.settings) : [];
        const empty = { references: [], comments: [], attachments: [], annotations: [] };
        const record: ZoteroDescriptorTagRecord = (!previews.isCustom('descriptor') ? records.find(entry => entry.id === zoteroDescriptorTagID(node)) : undefined) ?? {
          id: node.id, name: node.name, library: node.library, color: '', records: empty, availableRecords: empty, owners: [],
        };
        const [label] = await zoteroDescriptorTagExpressionLabels([zoteroDescriptorTagPreviewRow(record)], draft.expression,
          new Templates(new ObsidianStore(owner.app)), owner.settings, { signal,
            regex: (names, expression) => runZoteroDescriptorTagWorker({ operation: 'labels', names, expression }, signal) });
        return label || (operation === 'Group' ? 'Ungrouped' : '(remains separate)');
      }, 'Preview label', 'descriptor');
      refresh = result.refresh;
      return () => { controller.abort(); result.dispose(); disposeInput(); input.settingEl.remove(); previews.dispose(); };
    },
  }).open();
}
