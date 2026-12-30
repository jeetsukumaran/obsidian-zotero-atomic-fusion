import type { App } from 'obsidian';
import type { ZoteroDescriptorTagViewExpression } from '../types';
import { zoteroDescriptorTagViewExpression, validateZoteroDescriptorTagExpression } from '../workbench/zotero-descriptor-tag-expression';
import { SettingsEditor, selectField, textField } from './settings/editor';

export function editZoteroDescriptorTagExpression(app: App, operation: 'Group' | 'Conflate', value: ZoteroDescriptorTagViewExpression,
  apply: (expression: ZoteroDescriptorTagViewExpression, signal: AbortSignal) => Promise<void>): void {
  new SettingsEditor(app, `${operation} Zotero descriptor tags`, value, {
    saveLabel: 'Apply', save: apply, clear: signal => apply(zoteroDescriptorTagViewExpression(), signal),
    validate: validateZoteroDescriptorTagExpression, cancellable: true,
    render: (container, draft, validate) => {
      container.createEl('p', { text: operation === 'Group' ? 'Arrange rows by a virtual label.' : 'Union records under a virtual label within each library. Original Zotero descriptor tags stay unchanged.' });
      const mode = container.createDiv();
      const fields = container.createDiv();
      const render = (): void => {
        fields.empty();
        if (draft.mode === 'template') textField(fields, 'LiquidJS template', draft.template, value => { draft.template = value; validate(); },
          operation === 'Group' ? "Example: {{ zoteroDescriptorTag.name | split: '/' | first }}" : 'Example: {{ zoteroDescriptorTag.name | downcase }}', 4);
        else {
          textField(fields, 'Regex pattern', draft.pattern, value => { draft.pattern = value; validate(); }, 'Match the Zotero descriptor tag name. Example: ^([^/]+).*$');
          textField(fields, 'Replacement label', draft.replacement, value => { draft.replacement = value; }, 'Replace the match with a label. Use $1, $2, or $<name> for captures.');
          textField(fields, 'Regex flags', draft.flags, value => { draft.flags = value; validate(); }, 'For example, i ignores case; g replaces every match.');
        }
        fields.createEl('p', { cls: 'zaf-query-hint', text: operation === 'Group'
          ? 'Unmatched or empty labels appear under Ungrouped. Clear removes grouping.'
          : 'Unmatched or empty labels keep Zotero descriptor tags separate. Clear removes conflation.' });
      };
      selectField(mode, 'Expression type', draft.mode, { template: 'Template', regex: 'Regular expression' }, value => { draft.mode = value as ZoteroDescriptorTagViewExpression['mode']; render(); validate(); });
      render();
    },
  }).open();
}
