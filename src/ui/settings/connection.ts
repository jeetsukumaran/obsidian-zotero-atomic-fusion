import type { SettingDefinition, SettingDefinitionPage } from 'obsidian';
import type { DatabaseReadMode, DeviceSettings } from '../../types';
import type { ConnectionHealth } from '../../zotero-backend';
import { run, toggle, type SettingsContext } from './context';

const READ_MODES = { auto: 'Auto', reflink: 'Reflink clone', copy: 'Full copy', immutable: 'Immutable snapshot (main file only)' };

function describe(health: ConnectionHealth, write = false): string {
  const method = health.method === 'database' ? 'Local database' : health.method === 'http' ? 'Local HTTP API' : 'Auto';
  const states = { unchecked: 'Not checked', checking: 'Checking…', working: write ? 'Reachable' : 'Working', error: 'Failed' };
  return `${method} · ${health.state === 'checking' && health.detail ? health.detail : states[health.state] + (health.detail ? `. ${health.detail}` : '')}`;
}

function fillSummary(element: HTMLElement, ctx: SettingsContext): void {
  const { settings, device, backend, libraries } = ctx.owner;
  const library = `${settings.libraryType === 'user' ? 'Personal' : 'Group'} library (${settings.libraryID})`;
  const scope = settings.databaseLibrary === 'all' ? 'All libraries' : settings.databaseLibrary === 'user' ? 'My library only'
    : libraries.find(value => value.value === settings.databaseLibrary)?.name ?? settings.databaseLibrary;
  element.empty();
  element.createDiv({ cls: 'zaf-connection-setup', text: settings.connectionMethod === 'auto'
    ? `Setup: Auto · ${scope} · Snapshot: ${READ_MODES[device.readMode]}`
    : `Setup: HTTP API · ${library}` });
  element.createDiv({ text: settings.connectionMethod === 'auto' ? `HTTP fallback: ${library} · ${settings.endpoint}` : settings.endpoint });
  element.createDiv({ cls: 'zaf-connection-read', text: `Read: ${describe(backend.readStatus)}` });
  element.createDiv({ cls: 'zaf-connection-write', text: `Write: ${describe(backend.writeStatus, true)}` });
}

function connectionSummary(ctx: SettingsContext): DocumentFragment {
  const fragment = createFragment();
  fillSummary(fragment.createDiv({ cls: 'zaf-connection-summary' }), ctx);
  return fragment;
}

function checking(ctx: SettingsContext): boolean {
  return ctx.owner.connectionRefreshing || ctx.owner.backend.readStatus.state === 'checking' || ctx.owner.backend.writeStatus.state === 'checking';
}

function snapshotDescription(ctx: SettingsContext): string {
  return ctx.owner.connectionStatus || (checking(ctx) ? 'Refreshing library snapshot…' : 'Load once; reused by workbenches and previews until refreshed.');
}

/** Update only connection text and controls; library progress must not rebuild template previews. */
export function updateConnectionStatus(ctx: SettingsContext, root: HTMLElement): void {
  // Declarative sub-pages live outside the tab's container; update our elements in that window.
  const document = root.ownerDocument;
  for (const summary of document.querySelectorAll<HTMLElement>('.zaf-connection-summary')) fillSummary(summary, ctx);
  for (const row of document.querySelectorAll<HTMLElement>('.zaf-connection-refresh')) {
    row.find('.setting-item-description')?.setText(snapshotDescription(ctx));
    const button = row.querySelector<HTMLButtonElement>('button');
    if (button) { button.disabled = checking(ctx); button.setText(checking(ctx) ? 'Refreshing…' : 'Connect / refresh'); }
  }
}

export function connectionStatus(ctx: SettingsContext): SettingDefinition {
  return {
    name: 'Library snapshot', desc: snapshotDescription(ctx),
    render: setting => {
      setting.settingEl.addClass('zaf-connection-refresh');
      setting.setDesc(snapshotDescription(ctx));
      setting.addButton(button => button.setButtonText(checking(ctx) ? 'Refreshing…' : 'Connect / refresh')
        .setDisabled(checking(ctx)).onClick(() => run(ctx, async () => {
          button.setDisabled(true);
          try { await ctx.owner.testConnection(); } finally { ctx.update(); }
        })));
      // Definitions can predate a completed load or be reused when navigating back.
      updateConnectionStatus(ctx, setting.settingEl);
    },
  };
}

export function connectionPage(ctx: SettingsContext): SettingDefinitionPage {
  const plugin = ctx.owner;
  const auto = () => plugin.settings.connectionMethod === 'auto';
  const deviceChange = async <K extends keyof DeviceSettings>(key: K, value: DeviceSettings[K]): Promise<void> => {
    const previous = plugin.device[key]; plugin.device[key] = value;
    try { await plugin.saveDevice(); }
    catch (error) { if (plugin.device[key] === value) plugin.device[key] = previous; throw error; }
    ctx.update();
  };
  const libraries = Object.fromEntries(plugin.libraries.filter(library => library.value !== 'user').map(library => [library.value, library.name]));
  if (!['all', 'user'].includes(plugin.settings.databaseLibrary) && !libraries[plugin.settings.databaseLibrary]) {
    libraries[plugin.settings.databaseLibrary] = plugin.settings.databaseLibrary;
  }
  return {
    type: 'page', name: 'Connection', desc: connectionSummary(ctx), items: [
      { name: 'Connection method', desc: 'Auto reads the local database when detected, otherwise the local HTTP API. HTTP API uses HTTP for all reads. Both methods write through the local HTTP API.',
        control: { type: 'dropdown', key: 'connectionMethod', options: { auto: 'Auto', http: 'HTTP API' } } },
      { name: 'Zotero URL', desc: 'Local HTTP address for all Zotero changes, live search, and HTTP reads.', control: { type: 'text', key: 'endpoint' } },
      { name: 'Seconds between Zotero write batches', desc: 'Default: 25 seconds. Each batch contains up to 50 items in one library. Set 0 to disable this delay; permission prompt limits and server retry delays still apply.',
        control: { type: 'number', key: 'zoteroWriteIntervalSeconds', min: 0, step: 1, validate: value => Number.isFinite(value) && value >= 0 ? undefined : 'Enter zero or a positive number.' } },
      { name: 'Connection status', render: setting => { setting.setDesc(connectionSummary(ctx)); } }, connectionStatus(ctx),
      toggle('Show snapshot progress', 'showSnapshotProgress', 'Show a live notification while loading or refreshing the shared library snapshot. Cached workbenches and previews do not show it.'),
      {
        type: 'group', heading: 'Local database', visible: auto, items: [
          { name: 'Zotero database', desc: plugin.location?.databasePath || plugin.locationError || 'Resolving Zotero profile…',
            render: setting => void setting.addExtraButton(button => button.setIcon('refresh-cw').setTooltip('Refresh Zotero location')
              .onClick(() => run(ctx, async () => { await plugin.refreshLocation(); ctx.update(); }))) },
          { name: 'Library scope', desc: 'Libraries shown after refreshing the workbench.',
            control: { type: 'dropdown', key: 'databaseLibrary', options: { all: 'All libraries', user: 'My library only', ...libraries } } },
          { name: 'Read mode', desc: 'Auto and Reflink include committed WAL changes and use a full copy when cloning is unavailable. Immutable skips the WAL and may show older data.',
            render: setting => void setting.addDropdown(input => {
              input.selectEl.setAttribute('aria-label', 'Read mode');
              input.addOptions(READ_MODES).setValue(plugin.device.readMode).onChange(value => run(ctx, () => deviceChange('readMode', value as DatabaseReadMode)));
            }) },
          { name: 'Active read mode', desc: plugin.activeReadMode ? READ_MODES[plugin.activeReadMode as DatabaseReadMode] : 'Connect to discover the active read mode.' },
        ],
      },
      {
        type: 'group', heading: 'Local HTTP API', items: [
          { name: 'HTTP library', desc: 'Used for reads in HTTP API mode and when Auto cannot detect a database. Database library scope applies only to database reads.' },
          { name: 'Library type', control: { type: 'dropdown', key: 'libraryType', options: { user: 'Personal library', group: 'Group library' } } },
          { name: 'Library ID', desc: 'Use 0 for the local personal library, or the Zotero group ID.', control: { type: 'text', key: 'libraryID' } },
          toggle('Use Better BibTeX citation keys', 'betterBibtex', 'Requires Better BibTeX in the running Zotero instance.'),
          { name: 'Better BibTeX local library ID', desc: 'Required for groups; use Zotero’s local numeric ID, not the group ID.', control: { type: 'text', key: 'betterBibtexLibraryID' } },
        ],
      },
      {
        type: 'group', heading: 'Zotero location', items: [
          { name: 'Data directory', desc: plugin.location?.dataDirectory || plugin.locationError || 'No Zotero location detected.' },
          { name: 'Zotero profile', desc: 'Profile selection and location overrides are stored on this device only.',
            render: setting => void setting.addDropdown(input => {
              input.selectEl.setAttribute('aria-label', 'Zotero profile'); input.addOption('', 'Auto-detect');
              for (const profile of plugin.location?.profiles ?? []) input.addOption(profile.directory, profile.name);
              if (plugin.device.profileDirectory && !plugin.location?.profiles.some(profile => profile.directory === plugin.device.profileDirectory)) input.addOption(plugin.device.profileDirectory, 'Custom profile');
              input.setValue(plugin.device.profileDirectory).onChange(value => run(ctx, () => deviceChange('profileDirectory', value)));
            }) },
          ...([
            ['Profile directory override', 'profileDirectory', 'Absolute folder containing prefs.js; blank restores auto-detection.'],
            ['Data directory override', 'dataDirectory', 'Absolute folder containing zotero.sqlite; blank uses the selected profile.'],
          ] as const).map(([name, key, desc]): SettingDefinition => ({
            name, desc, render: setting => void setting.addText(input => {
              input.inputEl.setAttribute('aria-label', name);
              input.setValue(plugin.device[key]).setPlaceholder('Auto-detect').onChange(value => run(ctx, () => deviceChange(key, value)));
            }),
          })),
          { name: 'Use the profile’s HTTP port', desc: plugin.location?.httpPort ? `http://127.0.0.1:${plugin.location.httpPort}` : '',
            visible: () => !!plugin.location?.httpPort,
            render: setting => void setting.addButton(button => button.setButtonText('Use address').onClick(() => run(ctx, async () => {
              if (!plugin.location?.httpPort) return;
              await ctx.patch({ endpoint: `http://127.0.0.1:${plugin.location.httpPort}` }); ctx.update();
            }))) },
        ],
      },
    ],
  };
}
