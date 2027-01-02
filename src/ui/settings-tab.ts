import { Notice, PluginSettingTab, type App, type SettingDefinitionItem } from 'obsidian';
import { PROPERTY_ERROR_POLICIES } from '../property-processing';
import type AtomicFusionPlugin from '../main';
import { errorMessage, type Settings } from '../types';
import { connectionPage, connectionStatus, updateConnectionStatus } from './settings/connection';
import { CONNECTION_SETTINGS } from '../zotero-backend';
import type { SettingsContext } from './settings/context';
import { NotePreviewSession } from './settings/note-preview';
import { annotationNotesPage, citationNotesPage, commentNotesPage } from './settings/notes';
import { metadataNotesPage } from './settings/metadata-notes';
import { noteRelationshipsPage } from './settings/note-relationships';
import { assetsPage } from './settings/assets';
import { globalFiltersPage } from './settings/global-filters';
import { workbenchPage } from './settings/workbench';
import { referenceSearchEngine } from '../workbench/reference-search';
import { normalizeWorkbenchSort } from '../workbench/sorting';
import { WORKBENCH_TABLE_PREFIXES, type WorkbenchViewKind } from '../workbench/configuration';

export class AtomicFusionSettingsTab extends PluginSettingTab {
  private readonly context: SettingsContext;

  constructor(app: App, private readonly owner: AtomicFusionPlugin) {
    super(app, owner);
    this.containerEl.addClass('zaf-settings');
    const previews = new NotePreviewSession(owner);
    owner.register(() => previews.dispose());
    this.context = { owner, previews, patch: values => this.patch(values), update: () => this.update() };
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const ctx = this.context;
    return [
      { type: 'group', items: [
        connectionPage(ctx),
        connectionStatus(ctx),
        { name: 'Template variables', desc: 'Open the template variables reference in a separate window.', render: setting => {
          setting.addButton(button => button.setButtonText('Template variables').onClick(() => { void this.owner.openTemplateFields(); }));
        } },
      ] },
      { type: 'group', heading: 'Notes', items: [
        citationNotesPage(ctx), commentNotesPage(ctx), annotationNotesPage(ctx),
        metadataNotesPage(ctx, 'descriptor'), metadataNotesPage(ctx, 'collection'),
        noteRelationshipsPage(ctx),
      ] },
      { type: 'group', heading: 'Workbenches', items:
        (['references', 'comments', 'attachments', 'annotations', 'zoteroDescriptorTags'] as const).map(kind => workbenchPage(ctx, kind)),
      },
      { type: 'group', heading: 'Policies', items: [
        globalFiltersPage(ctx),
        { name: 'Error handling', desc: 'Applies to property names, values, metadata mappings, and collisions during note generation. Stop ends the current operation; notes already written are kept.', render: setting => {
          setting.addDropdown(input => input.addOptions(PROPERTY_ERROR_POLICIES).setValue(this.owner.settings.propertyErrorPolicy)
            .onChange(value => { void this.setControlValue('propertyErrorPolicy', value); }));
        } },
        assetsPage(ctx),
      ] },
    ];
  }

  override getControlValue(key: string): unknown {
    return Object.hasOwn(this.owner.settings, key) ? this.owner.settings[key as keyof Settings] : undefined;
  }

  updateConnectionStatus(): void { updateConnectionStatus(this.context, this.containerEl); }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    if (!Object.hasOwn(this.owner.settings, key)) throw new Error(`Unknown setting: ${key}`);
    try {
      const values: Partial<Settings> = { [key]: value };
      for (const prefix of ['annotationWorkbench', 'referenceWorkbench', 'commentWorkbench', 'attachmentWorkbench'] as const) {
        if (key === `${prefix}ReferenceMode`) values[`${prefix}SearchEngine`] = referenceSearchEngine(value as Settings['referenceWorkbenchReferenceMode'], this.owner.settings[`${prefix}SearchEngine`]);
        if (key === `${prefix}SearchEngine` && value === 'snapshot' && this.owner.settings[`${prefix}ReferenceMode`] === 'everything') values[`${prefix}ReferenceMode`] = 'titleCreatorYear';
      }
      const sortPrefix = Object.values(WORKBENCH_TABLE_PREFIXES).find(prefix => key === `${prefix}DefaultSortField`);
      if (sortPrefix && value === 'relevance') values[`${sortPrefix}DefaultSortDirection`] = 'desc';
      await this.patch(values);
      if (sortPrefix || [...CONNECTION_SETTINGS, 'annotationWorkbenchReferenceMode', 'annotationWorkbenchSearchEngine', 'referenceWorkbenchReferenceMode', 'referenceWorkbenchSearchEngine', 'commentWorkbenchReferenceMode', 'commentWorkbenchSearchEngine', 'attachmentWorkbenchReferenceMode', 'attachmentWorkbenchSearchEngine'].includes(key)) this.update();
    } catch (error) {
      new Notice(`Could not save settings: ${errorMessage(error)}`);
      this.update();
    }
  }

  /** Preserve queued writes and roll back only values that have not been edited again. */
  private async patch(values: Partial<Settings>): Promise<void> {
    for (const kind of Object.keys(WORKBENCH_TABLE_PREFIXES) as WorkbenchViewKind[]) {
      const prefix = WORKBENCH_TABLE_PREFIXES[kind];
      const columns = values[`${prefix}Columns`];
      if (!columns) continue;
      const field = `${prefix}DefaultSortField` as const, direction = `${prefix}DefaultSortDirection` as const;
      const sort = normalizeWorkbenchSort(values[field] ?? this.owner.settings[field], values[direction] ?? this.owner.settings[direction], columns, kind);
      values[field] = sort.field; values[direction] = sort.direction;
    }
    const previous = Object.fromEntries(Object.keys(values).map(key => [key, this.owner.settings[key as keyof Settings]]));
    Object.assign(this.owner.settings, values);
    try { await this.owner.saveSettings(); }
    catch (error) {
      for (const key of Object.keys(values) as (keyof Settings)[]) {
        if (this.owner.settings[key] === values[key]) Object.assign(this.owner.settings, { [key]: previous[key] });
      }
      throw error;
    }
    if (CONNECTION_SETTINGS.some(key => key in values)) this.owner.invalidateConnection();
    this.context.previews.invalidate();
  }
}
