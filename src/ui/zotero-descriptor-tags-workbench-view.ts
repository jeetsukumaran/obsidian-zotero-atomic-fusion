import { isZoteroDescriptorTagField, renderZoteroDescriptorTagText } from './zotero-descriptor-tag-text';
import { workbenchActionControls, workbenchSearchControls, workbenchToolbars } from './workbench-controls';
import { ButtonComponent, DropdownComponent, ItemView, Menu, Modal, Notice, Setting, setIcon, type WorkspaceLeaf, type ViewStateResult } from 'obsidian';
import type { ColumnDefinition, RowComponent } from 'tabulator-tables';
import { Tabulator } from './tabulator';
import { workbenchSelectAll } from './workbench-selection';
import type AtomicFusionPlugin from '../main';
import { errorMessage, isObject, libraryKey, type NoteLinkContext, type ZoteroDescriptorTagViewExpression } from '../types';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { RichContentRenderer } from '../rich-content';
import { renderRichContent } from './rich-content';
import { workbenchIndexes } from '../workbench/indexes';
import { buildZoteroDescriptorTagRecords, filterZoteroDescriptorTagAssignments, projectZoteroDescriptorTags, zoteroDescriptorTagMembers, zoteroDescriptorTagRecordIDs, type ZoteroDescriptorTagRow } from '../workbench/zotero-descriptor-tags';
import { zoteroDescriptorTagExpressionActive, zoteroDescriptorTagViewExpression } from '../workbench/zotero-descriptor-tag-expression';
import { editZoteroDescriptorTagExpression, expressionProfilesKey, saveNewExpressionProfile } from './zotero-descriptor-tag-expression-editor';
import { runZoteroDescriptorTagWorker } from './zotero-descriptor-tag-worker';
import { ZOTERO_DESCRIPTOR_TAG_SEARCH_FIELDS, zoteroDescriptorTagSearchRecords } from '../workbench/zotero-descriptor-tag-search';
import { SEARCH_SYNTAX, type SearchSyntax } from '../workbench/reference-search';
import { renderSearchHelp } from './workbench-search-help';
import { itemZoteroDescriptorTagPredicate, qualifyingZoteroDescriptorTagIDs, scopePredicate, sidebarState, type WorkbenchSidebarState } from '../workbench/scope';
import { TARGET_LABELS, WorkbenchFlags, flagVisibility, type FlagVisibility, type ActionTarget, type WorkbenchRow } from '../workbench/model';
import { RECORD_WORKBENCH_DEFINITIONS, WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { ExportTable } from '../workbench/tabular';
import { contextID, projectItemContexts } from '../workbench/items';
import { WorkbenchSidebar } from './workbench-sidebar';
import type { SidebarResizer } from './collection-resizer';
import { workbenchLayout, workbenchPanels } from './workbench-layout';
import { recordPreview, zoteroDescriptorTagPreview } from './workbench-preview';
import { columnText } from '../workbench/columns';
import { flagColumn, workbenchColumns } from './workbench-columns';
import { RecordTabsState } from './record-tabs';
import { ZoteroDescriptorTagDetails } from './zotero-descriptor-tag-details';
import type { AnnotationImages } from './annotation-images';
import { associatedNoteMenus, clipboardValueActions, workbenchMenuActions, workbenchSubmenu } from './workbench-actions';
import { exportTable } from './export-fields';

const ZOTERO_DESCRIPTOR_TAG_ASSIGNMENT_LABELS = { all: 'All', manual: 'Manual', automatic: 'Automatic' };

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];


export class ZoteroDescriptorTagsWorkbenchView extends ItemView {
  private snapshot?: WorkbenchSnapshot;
  private unsubscribe?: () => void;
  private release?: () => void;
  private initializing = true;
  private projection?: { snapshot: WorkbenchSnapshot; key: string; rows: ZoteroDescriptorTagRow[] };
  private table?: Tabulator;
  private ready = false;
  private closed = false;
  private generation = 0;
  private timer?: number;
  private rows: ZoteroDescriptorTagRow[] = [];
  private pool?: Set<string>;
  private flags = new WorkbenchFlags();
  private selected = new Set<string>();
  private expanded = new Set<string>();
  private details = new Map<string, ZoteroDescriptorTagDetails>();
  private readonly embedded = new RecordTabsState();
  private sidebar?: WorkbenchSidebar;
  private scopeState: WorkbenchSidebarState = sidebarState();
  private resizer?: SidebarResizer;
  private resize?: ResizeObserver;
  private searchSyntax: SearchSyntax = 'filters';
  private searchDialog?: Modal;
  private toolbarControls?: ReturnType<typeof workbenchActionControls>;
  private renderer = new RichContentRenderer();
  private text = '';
  private grouping: ZoteroDescriptorTagViewExpression;
  private conflation: ZoteroDescriptorTagViewExpression;
  private expressionController?: AbortController;
  private expressionSelectionController?: AbortController;
  private target: ActionTarget = 'all-filtered';
  private assignment: 'all' | 'manual' | 'automatic' = 'all';
  private flagVisibility: FlagVisibility = 'all';
  private width?: number;
  private collapsedPanels = workbenchPanels();
  private sort: { column: string; dir: 'asc' | 'desc' }[] = [];
  private columnWidths = new Map<string, number>();
  private collapsedGroups = new Set<string>();
  private valid = false;
  private grid!: HTMLElement;
  private pane!: HTMLElement;
  private preview!: HTMLElement;
  private previewZoteroDescriptorTagID?: string;
  private status!: HTMLElement;
  constructor(leaf: WorkspaceLeaf, private readonly owner: AtomicFusionPlugin) {
    super(leaf); this.grouping = zoteroDescriptorTagViewExpression(owner.settings.zoteroDescriptorTagWorkbenchGrouping); this.conflation = zoteroDescriptorTagViewExpression(owner.settings.zoteroDescriptorTagWorkbenchConflation);
  }
  override getViewType(): string { return WORKBENCH_DEFINITIONS.zoteroDescriptorTags.view; }
  override getDisplayText(): string { return `Zotero Atomic Fusion: Descriptor tags${this.pool ? ' (subset)' : ''}`; }
  override getIcon(): string { return 'tags'; }
  override getState(): Record<string, unknown> {
    return { text: this.text, searchSyntax: this.searchSyntax, grouping: this.grouping, conflation: this.conflation, target: this.target, assignment: this.assignment,
      pool: this.pool && [...this.pool], flags: [...this.flags.flaggedIDs], selected: [...this.selected], expanded: [...this.expanded], childTabs: this.embedded.save(), sidebar: this.scopeState,
      width: this.width, collapsedPanels: { ...this.collapsedPanels }, flagVisibility: this.flagVisibility, sort: this.sort, columnWidths: Object.fromEntries(this.columnWidths), collapsedGroups: [...this.collapsedGroups] };
  }
  override async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
    this.text = typeof state.text === 'string' ? state.text : '';
    this.searchSyntax = state.searchSyntax === 'text' ? 'text' : 'filters';
    if (state.grouping !== undefined) this.grouping = zoteroDescriptorTagViewExpression(state.grouping);
    if (state.conflation !== undefined) this.conflation = zoteroDescriptorTagViewExpression(state.conflation);
    this.pool = Array.isArray(state.pool) ? new Set(strings(state.pool)) : undefined;
    this.flags = new WorkbenchFlags(); this.flags.flag(strings(state.flags), true);
    this.selected = new Set(strings(state.selected)); this.expanded = new Set(strings(state.expanded)); this.scopeState = sidebarState(state.sidebar);
    this.embedded.restore(state.childTabs);
    this.target = Object.hasOwn(TARGET_LABELS, String(state.target)) ? state.target as ActionTarget : 'all-filtered';
    this.assignment = state.assignment === 'manual' || state.assignment === 'automatic' ? state.assignment : 'all';
    this.flagVisibility = flagVisibility(state.flagVisibility);
    this.collapsedPanels = workbenchPanels(state.collapsedPanels);
    this.width = typeof state.width === 'number' && Number.isFinite(state.width) ? state.width : undefined;
    this.sort = Array.isArray(state.sort) ? state.sort.filter((value): value is { column: string; dir: 'asc' | 'desc' } => isObject(value) && typeof value.column === 'string' && (value.dir === 'asc' || value.dir === 'desc')) : [];
    this.columnWidths = new Map(Object.entries(isObject(state.columnWidths) ? state.columnWidths : {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 36));
    this.collapsedGroups = new Set(strings(state.collapsedGroups));
    await super.setState(state, result);
    this.initializing = true; this.shell();
    try { await this.owner.session.ensure('zoteroDescriptorTags'); if (this.closed) return; this.snapshot = this.owner.session.snapshot; this.initializing = false; this.renderSidebar(); await this.project(); }
    catch (error) { this.initializing = false; if (!this.closed) this.fail(error); }
  }
  override async onOpen(): Promise<void> {
    this.closed = false; this.release = this.owner.session.retain('zoteroDescriptorTags');
    this.unsubscribe = this.owner.session.subscribe(() => {
      if (this.initializing || this.closed) return;
      const snapshot = this.owner.session.snapshot;
      if (snapshot && snapshot !== this.snapshot && snapshot.catalog.zoteroDescriptorTagLibraries !== undefined) {
        this.snapshot = snapshot; if (!this.previewZoteroDescriptorTagID) this.resetPreview(); this.renderSidebar(); void this.project();
      } else this.updateStatus();
    });
  }
  override async onClose(): Promise<void> {
    this.closed = true; this.generation++; this.searchDialog?.close(); this.expressionController?.abort(); this.expressionSelectionController?.abort(); window.clearTimeout(this.timer); this.unsubscribe?.(); this.release?.(); this.disposeTable(); this.sidebar?.dispose(); this.resizer?.dispose(); this.resize?.disconnect(); this.renderer.clear();
  }
  private save(): void { this.app.workspace.requestSaveLayout(); }
  private available(): boolean { return this.valid && this.ready && !this.closed && this.snapshot === this.owner.session.snapshot && !this.owner.session.busy && !this.owner.session.refreshing && !this.owner.session.needsRefresh; }
  private shell(): void {
    this.disposeTable(); this.sidebar?.dispose(); this.resizer?.dispose(); this.resize?.disconnect();
    this.searchDialog?.close();
    this.contentEl.empty(); this.contentEl.addClass('zaf-workbench', 'zaf-zotero-descriptor-tags-workbench');
    const { search: toolbar, left, right } = workbenchToolbars(this.contentEl);
    toolbar.addClass('zaf-zotero-descriptor-tags-browse-toolbar');
    let assignment: DropdownComponent;
    const clearFilters = (): void => {
      controls.setText(''); this.scopeState = sidebarState(); this.assignment = 'all'; assignment.setValue('all');
      this.flagVisibility = 'all';
      actionControls.setVisibility('all');
      this.renderSidebar(); this.schedule();
    };
    const controls = workbenchSearchControls(toolbar, this.contentEl, {
      text: this.text, syntax: this.searchSyntax, placeholder: 'Search descriptor tags…', fields: () => ZOTERO_DESCRIPTOR_TAG_SEARCH_FIELDS,
      textChanged: text => { this.text = text; }, syntaxChanged: syntax => { this.searchSyntax = syntax; },
      schedule: () => this.schedule(), apply: () => { window.clearTimeout(this.timer); void this.project(); this.save(); },
      clearFilters,
      settings: controls => {
        this.searchDialog?.close();
        const dialog = this.searchDialog = new Modal(this.app); dialog.setTitle('Search settings'); dialog.modalEl.addClass('zaf-search-dialog', 'zaf-search-settings');
        dialog.contentEl.createEl('p', { text: 'Changes apply to this tab and are saved with it.' });
        new Setting(dialog.contentEl).setName('Search mode').addDropdown(dropdown => { dropdown.addOptions(SEARCH_SYNTAX).setValue(this.searchSyntax).onChange(value => { controls.setSyntax(value as SearchSyntax); this.schedule(); }); dropdown.selectEl.setAttribute('aria-label', 'Search mode'); });
        new Setting(dialog.contentEl).setName('Descriptor tag assignment types').setDesc('Include all assignments, only manual assignments, or only automatic assignments.').addDropdown(dropdown => {
          dropdown.addOptions(ZOTERO_DESCRIPTOR_TAG_ASSIGNMENT_LABELS).setValue(this.assignment).onChange(value => {
            this.assignment = value as typeof this.assignment; assignment.setValue(value); this.schedule();
          });
          dropdown.selectEl.setAttribute('aria-label', 'Descriptor tag assignment types');
        });
        const actions = dialog.modalEl.createDiv({ cls: 'zaf-dialog-actions' });
        new ButtonComponent(actions).setButtonText('Clear filters').onClick(() => { clearFilters(); dialog.close(); });
        new ButtonComponent(actions).setButtonText('Done').setCta().onClick(() => dialog.close());
        dialog.open();
      },
      afterMode: container => {
        assignment = new DropdownComponent(container).addOptions(ZOTERO_DESCRIPTOR_TAG_ASSIGNMENT_LABELS).setValue(this.assignment).onChange(value => { this.assignment = value as typeof this.assignment; this.schedule(); });
        assignment.selectEl.setAttribute('aria-label', 'Descriptor tag assignment types');
      },
      afterSettings: container => {
        for (const [operation, key] of [['Group', 'grouping'], ['Conflate', 'conflation']] as const) {
          let profiles = this.owner.settings[expressionProfilesKey(operation)], current = 'none';
          const dropdown = new DropdownComponent(container);
          dropdown.selectEl.addClass('zaf-zotero-descriptor-tag-profile-select');
          const updateOptions = (): void => {
            profiles = this.owner.settings[expressionProfilesKey(operation)];
            const selected = profiles.findIndex(profile => JSON.stringify(profile.expression) === JSON.stringify(this[key]));
            current = zoteroDescriptorTagExpressionActive(this[key]) ? selected < 0 ? 'current' : `profile:${selected}` : 'none';
            dropdown.selectEl.empty();
            dropdown.addOptions({ none: `${operation}: None`, ...(current === 'current' ? { current: `${operation}: Custom` } : {}),
              ...Object.fromEntries(profiles.map((profile, index) => [`profile:${index}`, `${operation}: ${profile.name}`])), edit: `${operation}: Create or edit…` }).setValue(current);
            dropdown.selectEl.title = dropdown.selectEl.selectedOptions[0]?.textContent ?? '';
          };
          updateOptions();
          dropdown.selectEl.addEventListener('focus', updateOptions);
          dropdown.selectEl.setAttribute('aria-label', `${operation} descriptor tags`);
          dropdown.onChange(value => {
            this.expressionSelectionController?.abort();
            if (value === 'edit') { dropdown.setValue(current); this.expression(key); return; }
            if (value === 'current') return;
            const expression = value === 'none' ? zoteroDescriptorTagViewExpression() : profiles[Number(value.slice(8))]?.expression;
            if (!expression) { dropdown.setValue(current); return; }
            const controller = this.expressionSelectionController = new AbortController();
            void this.applyExpression(key, expression, controller.signal).catch(error => { if (!controller.signal.aborted) { dropdown.setValue(current); new Notice(`Could not apply expression: ${errorMessage(error)}`); } });
          });
        }
      },
      help: () => {
        this.searchDialog?.close();
        const dialog = this.searchDialog = new Modal(this.app); dialog.setTitle('Search help'); dialog.modalEl.addClass('zaf-search-dialog');
        renderSearchHelp(dialog.contentEl, { kind: 'zoteroDescriptorTags', syntax: this.searchSyntax, target: 'items', engine: 'snapshot', fields: ZOTERO_DESCRIPTOR_TAG_SEARCH_FIELDS,
        }); dialog.open();
      },
    });
    const actionControls = workbenchActionControls(left, right, {
      visibility: this.flagVisibility,
      visibilityChanged: visibility => { this.flagVisibility = visibility; this.schedule(); },
      flagIDs: () => this.activeRows().map(row => row.id), available: () => this.available(),
      flag: (ids, value) => { for (const id of ids) this.flags.flag([id], value ?? !this.flags.flagged(id)); this.schedule(); },
      expansionState: () => this.expansionState(), expand: open => this.expandAll(open), target: this.target,
      targetChanged: target => { this.target = target; this.updateStatus(); this.save(); },
      actions: event => this.actions(event),
      refresh: () => { void this.owner.session.refresh().catch(error => this.fail(error)); },
    });
    this.toolbarControls = actionControls;
    const layout = workbenchLayout(this.contentEl, { filters: left, details: right }, 'Descriptor tags', this.collapsedPanels, this.width,
      () => this.owner.settings.maximumDefaultSidebarWidth, width => { this.width = width; this.save(); },
      () => this.save(), () => { if (this.ready && this.grid?.clientWidth && this.grid.clientHeight) this.table?.redraw(); });
    this.pane = layout.filters; this.grid = layout.grid; this.preview = layout.preview; this.resizer = layout.resizer;
    workbenchSelectAll(this.grid, () => this.ready && this.valid ? this.table : undefined);
    this.resetPreview();
    this.resize = new ResizeObserver(() => { this.grid.style.setProperty('--zaf-reference-detail-width', `${Math.max(0, this.grid.clientWidth - 2)}px`); if (this.ready) this.table?.redraw(); }); this.resize.observe(this.grid);
    this.status = this.contentEl.createDiv({ cls: 'zaf-workbench-status', attr: { role: 'status', 'aria-live': 'polite' } });
  }
  private renderSidebar(): void {
    if (!this.snapshot) return;
    this.sidebar?.dispose(); this.pane.empty();
    const allZoteroDescriptorTags = workbenchIndexes(this.snapshot).zoteroDescriptorTagRecords(this.snapshot.settings);
    this.sidebar = new WorkbenchSidebar(this.pane, this.scopeState, 'references', this.snapshot.catalog, this.snapshot.references,
      filters => { if (filters) this.schedule(); else this.save(); }, width => this.resizer?.fit(width), names => {
        const zoteroDescriptorTags = allZoteroDescriptorTags.filter(zoteroDescriptorTag => names.includes(zoteroDescriptorTag.name)
          && (!this.scopeState.libraries || this.scopeState.libraries.includes(libraryKey(zoteroDescriptorTag.library, ''))));
        this.owner.zoteroDescriptorTagOperations.rename(zoteroDescriptorTags);
      }, allZoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.library), workbenchIndexes(this.snapshot).zoteroDescriptorTags, key => this.owner.metadataNoteActions.collection(key, this.snapshot!));
  }
  private schedule(): void { this.valid = false; this.generation++; this.expressionController?.abort(); window.clearTimeout(this.timer); this.timer = window.setTimeout(() => { void this.project(); }, 150); this.save(); }
  private async project(): Promise<void> {
    const snapshot = this.snapshot; if (!snapshot || this.closed) return;
    const generation = ++this.generation; this.valid = false; this.status.setText('Preparing descriptor tags…');
    this.expressionController?.abort(); this.expressionController = new AbortController();
    const signal = this.expressionController.signal;
    try {
      const scope = this.sidebar?.scope(), matches = scopePredicate(scope ?? {}, 'references');
      const scoped = !!scope?.collections || Object.keys(this.scopeState.zoteroDescriptorTagConditions).length > 0;
      const owners = scoped ? new Set(snapshot.references.filter(matches).map(reference => reference.id)) : undefined;
      const key = JSON.stringify([scope, this.scopeState.filterScope, this.scopeState.zoteroDescriptorTagConditions,
        this.pool && [...this.pool], this.assignment, this.conflation, this.grouping]);
      let rows = this.projection?.snapshot === snapshot && this.projection.key === key ? this.projection.rows : undefined;
      if (!rows) {
        const index = workbenchIndexes(snapshot);
        let zoteroDescriptorTags = index.zoteroDescriptorTagRecords(snapshot.settings, owners, this.assignment).filter(zoteroDescriptorTag => (!this.pool || this.pool.has(zoteroDescriptorTag.id))
          && (!scope?.libraries || scope.libraries.includes(libraryKey(zoteroDescriptorTag.library, ''))));
        if (Object.keys(this.scopeState.zoteroDescriptorTagConditions).length) {
          zoteroDescriptorTags = filterZoteroDescriptorTagAssignments(zoteroDescriptorTags, qualifyingZoteroDescriptorTagIDs(index.zoteroDescriptorTags, this.scopeState),
            itemZoteroDescriptorTagPredicate(index.zoteroDescriptorTags, this.scopeState), index.owners);
        }
        rows = await projectZoteroDescriptorTags(zoteroDescriptorTags, new Templates(new ObsidianStore(this.app)), snapshot.settings, {
          conflate: this.conflation, group: this.grouping, signal, regex: (names, expression) => runZoteroDescriptorTagWorker({ operation: 'labels', names, expression }, signal),
        });
        if (!signal.aborted) this.projection = { snapshot, key, rows };
      }
      if (this.closed || generation !== this.generation || snapshot !== this.snapshot) return;
      const matching = new Set(this.text.trim() ? await runZoteroDescriptorTagWorker({ operation: 'search', records: zoteroDescriptorTagSearchRecords(rows), text: this.text, syntax: this.searchSyntax }, signal) : rows.map(row => row.id));
      if (this.closed || generation !== this.generation || snapshot !== this.snapshot) return;
      const visible = new Set(this.flags.visible(matching, this.flagVisibility));
      this.rows = rows.filter(row => visible.has(row.id));
      if (this.previewZoteroDescriptorTagID) {
        const previewed = this.rows.find(row => row.id === this.previewZoteroDescriptorTagID);
        if (previewed) this.zoteroDescriptorTagPreview(previewed); else this.resetPreview();
      }
      this.renderTable(); this.valid = true;
    } catch (error) { if (generation === this.generation) this.fail(error); }
  }
  private disposeTable(): void {
    this.details.forEach(detail => detail.dispose()); this.details.clear();
    if (this.ready) this.table?.destroy();
    // Tabulator builds asynchronously. A superseded table destroys its detached host when ready.
    this.ready = false; this.table = undefined;
  }
  private renderTable(): void {
    this.disposeTable(); this.grid.empty();
    const configured = this.snapshot!.settings.zoteroDescriptorTagWorkbenchColumns;
    const columns: ColumnDefinition[] = [
      { title: '', field: 'expand', width: 36, frozen: true, headerSort: false, formatter: cell => {
        const id = String(cell.getRow().getIndex()), button = createEl('button'); button.className = 'zaf-reference-toggle';
        button.setAttribute('aria-label', this.expanded.has(id) ? 'Collapse assigned records' : 'Expand assigned records'); button.setAttribute('aria-expanded', String(this.expanded.has(id))); setIcon(button, this.expanded.has(id) ? 'chevron-down' : 'chevron-right');
        button.addEventListener('click', event => { event.stopPropagation(); this.toggle(cell.getRow()); });
        for (const name of ['mousedown', 'dblclick', 'contextmenu']) button.addEventListener(name, event => event.stopPropagation()); return button;
      } },
      flagColumn(id => this.flags.flagged(id), id => { if (this.available()) { this.flags.flag([id], !this.flags.flagged(id)); this.schedule(); } }),
      ...workbenchColumns({ configured, kind: 'zoteroDescriptorTags', grid: this.grid, renderMarkdown: this.snapshot!.settings.renderMarkdown,
        renderer: this.renderer, observe: () => {} }),
      { title: 'Library', field: 'library', width: 180, visible: new Set(this.rows.flatMap(row => row.members.map(zoteroDescriptorTag => libraryKey(zoteroDescriptorTag.library, '')))).size > 1, formatter: 'plaintext' },
    ];
    for (const column of columns) if (column.field && this.columnWidths.has(column.field)) column.width = this.columnWidths.get(column.field);
    const host = this.grid.createDiv({ cls: 'zaf-zotero-descriptor-tags-table' });
    const table = new Tabulator(host, { index: 'id', layout: 'fitData', height: '100%', selectableRows: true, selectableRowsRangeMode: 'click',
      data: this.rows.map(row => ({ ...row, ...Object.fromEntries(row.columns.map((value, index) => [`c${index}`, value])) })), columns,
      initialSort: this.sort.filter(sort => columns.some(column => column.field === sort.column)),
      groupBy: zoteroDescriptorTagExpressionActive(this.grouping) ? 'group' : '', groupStartOpen: value => !this.collapsedGroups.has(String(value)), groupToggleElement: 'header',
      groupHeader: (value, count) => { const element = createEl('button'); element.type = 'button'; element.className = 'zaf-group-title'; element.textContent = `${value} (${count} ${count === 1 ? 'row' : 'rows'})`; return element.outerHTML; },
      rowFormatter: row => { if (this.table === table && !this.closed) this.format(row); }, placeholder: 'No matching descriptor tags',
    }); this.table = table;
    table.on('tableBuilt', () => { if (this.table !== table || this.closed) { table.destroy(); return; } this.ready = true; table.selectRow([...this.selected].filter(id => this.rows.some(row => row.id === id))); this.updateStatus(); });
    table.on('dataSorted', sorters => { if (this.ready) { this.sort = sorters.map(sort => ({ column: sort.field, dir: sort.dir })); this.save(); } });
    table.on('columnResized', column => { this.columnWidths.set(column.getField(), column.getWidth()); this.save(); });
    table.on('groupVisibilityChanged', (group, visible) => { const key = String(group.getKey()); if (visible) this.collapsedGroups.delete(key); else this.collapsedGroups.add(key); this.save(); this.toolbarControls?.updateExpansion(); });
    table.on('rowSelectionChanged', data => { if (this.ready) { this.selected = new Set((data as ZoteroDescriptorTagRow[]).map(row => row.id)); this.updateStatus(); this.save(); } });
    const nested = (event: Event) => (event.target as Element).closest('.zaf-reference-details, button');
    table.on('rowClick', (event, row) => { if (!nested(event)) this.zoteroDescriptorTagPreview(row.getData() as ZoteroDescriptorTagRow); });
    table.on('rowDblClick', (event, row) => { if (!nested(event)) this.toggle(row); });
    table.on('rowContext', (event, row) => { if (nested(event)) return; event.preventDefault(); const id = String(row.getIndex()); if (!this.selected.has(id)) { table.deselectRow(); table.selectRow(id); } this.actions(event as MouseEvent, 'mouse-selected'); });
  }
  private toggle(row: RowComponent): void {
    const id = String(row.getIndex()); if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id);
    row.reformat(); row.normalizeHeight(); this.save(); this.toolbarControls?.updateExpansion();
  }
  private format(row: RowComponent): void {
    const zoteroDescriptorTag = row.getData() as ZoteroDescriptorTagRow;
    row.getElement().onkeydown = event => { if (event.target === row.getElement() && event.key === 'Enter') { event.preventDefault(); this.toggle(row); } };
    row.getElement().dataset.zoteroDescriptorTag = zoteroDescriptorTag.id; row.getElement().tabIndex = 0;
    row.getElement().setAttribute('aria-expanded', String(this.expanded.has(zoteroDescriptorTag.id)));
    if (!this.expanded.has(zoteroDescriptorTag.id)) { this.details.get(zoteroDescriptorTag.id)?.dispose(); this.details.delete(zoteroDescriptorTag.id); return; }
    const existing = this.details.get(zoteroDescriptorTag.id);
    if (existing) { row.getElement().append(existing.element); return; }
    const filters = [this.scopeState.collection ? 'collection filter' : '',
      Object.keys(this.scopeState.zoteroDescriptorTagConditions).length ? 'sidebar descriptor tag filters' : ''].filter(Boolean).join(' and ');
    this.details.set(zoteroDescriptorTag.id, new ZoteroDescriptorTagDetails(row, zoteroDescriptorTag, this.owner, this.snapshot!, this.embedded, filters, () => this.save(),
      (context, data, images) => this.recordPreview(context, data, images)));
  }
  private activeRows(): ZoteroDescriptorTagRow[] { return this.ready ? this.table?.getRows('active').map(row => row.getData() as ZoteroDescriptorTagRow) ?? [] : []; }
  private targets(target = this.target): ZoteroDescriptorTagRow[] { return this.available() ? this.activeRows().filter(row => target === 'all-filtered' || (target === 'mouse-selected' ? this.selected.has(row.id) : this.flags.flagged(row.id) === (target === 'flagged'))) : []; }
  private updateStatus(): void {
    this.toolbarControls?.refresh.setDisabled(this.owner.session.busy || this.owner.session.refreshing);
    this.toolbarControls?.updateExpansion();
    if (!this.status) return;
    if (this.owner.session.refreshing) { this.status.setText('Refreshing Zotero…'); return; }
    if (this.owner.session.busy) { this.status.setText('A Zotero workbench operation is running…'); return; }
    if (this.owner.session.needsRefresh) { this.status.setText('Refresh required before using descriptor tag actions.'); return; }
    if (!this.valid) return;
    const rows = this.rows;
    const actionCount = this.available() ? rows.reduce((count, row) => count + Number(this.target === 'all-filtered' || (this.target === 'mouse-selected' ? this.selected.has(row.id) : this.flags.flagged(row.id) === (this.target === 'flagged'))), 0) : 0;
    this.status.setText(`${rows.length} descriptor tag ${rows.length === 1 ? 'row' : 'rows'} · ${zoteroDescriptorTagMembers(rows).length} descriptor tags · ${this.selected.size} mouse-selected · Actions: ${actionCount} ${TARGET_LABELS[this.target].toLowerCase()}${this.pool ? ' · bounded descriptor tag subset' : ''}`);
  }
  private fail(error: unknown): void { this.valid = false; this.status?.setText(errorMessage(error)); }
  private expression(key: 'grouping' | 'conflation'): void {
    const operation = key === 'grouping' ? 'Group' : 'Conflate';
    editZoteroDescriptorTagExpression(this.owner, operation, { name: '', expression: this[key] },
      async profile => { await saveNewExpressionProfile(this.owner, operation, profile); this.shell(); this.renderSidebar(); this.schedule(); },
      (expression, signal) => this.applyExpression(key, expression, signal));
  }
  private async applyExpression(key: 'grouping' | 'conflation', expression: ZoteroDescriptorTagViewExpression, signal: AbortSignal): Promise<void> {
    const snapshot = this.snapshot; if (!snapshot) return;
    await projectZoteroDescriptorTags(buildZoteroDescriptorTagRecords(snapshot.catalog, snapshot.settings), new Templates(new ObsidianStore(this.app)), snapshot.settings, {
      conflate: key === 'conflation' ? expression : this.conflation, group: key === 'grouping' ? expression : this.grouping,
      signal, regex: (names, input) => runZoteroDescriptorTagWorker({ operation: 'labels', names, expression: input }, signal),
    });
    signal.throwIfAborted();
    if (this.closed || this.snapshot !== snapshot) throw new Error('Descriptor tags changed while applying. Reopen the expression editor.');
    this[key] = structuredClone(expression); this.collapsedGroups.clear(); this.shell(); this.renderSidebar(); this.schedule();
  }
  private expansionState(): { available: boolean; expanded: boolean } {
    const rows = this.activeRows(), groups = zoteroDescriptorTagExpressionActive(this.grouping) ? this.table?.getGroups() ?? [] : [];
    return { available: this.available() && rows.length > 0,
      expanded: rows.length > 0 && rows.every(row => this.expanded.has(row.id)) && groups.every(group => group.isVisible()) };
  }
  private expandAll(open: boolean): void {
    if (!this.available()) return;
    for (const row of this.activeRows()) { if (open) this.expanded.add(row.id); else this.expanded.delete(row.id); }
    this.table?.getRows('active').forEach(row => { row.reformat(); row.normalizeHeight(); });
    if (zoteroDescriptorTagExpressionActive(this.grouping)) this.table?.getGroups().forEach(group => open ? group.show() : group.hide());
    this.save();
  }
  private resetPreview(): void {
    this.previewZoteroDescriptorTagID = undefined; this.renderer.clear(); this.preview.empty();
    this.preview.createEl('p', { text: 'Click a descriptor tag to preview it. Double-click or use its chevron to show directly assigned records.' });
  }
  private zoteroDescriptorTagPreview(row: ZoteroDescriptorTagRow): void {
    this.previewZoteroDescriptorTagID = row.id; this.renderer.clear(); this.preview.empty();
    zoteroDescriptorTagPreview(this.preview, row, this.owner, this.snapshot!);
  }
  private recordPreview(context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages): void {
    this.previewZoteroDescriptorTagID = undefined; this.preview.empty(); this.renderer.clear();
    const render = (element: HTMLElement, name: string, value: string) => {
      if (isZoteroDescriptorTagField(name)) renderZoteroDescriptorTagText(element, value);
      else renderRichContent(element, value, this.renderer, this.snapshot!.settings.renderMarkdown);
    };
    recordPreview(this.preview, context, this.owner, this.snapshot!, row, render, images);
  }
  private actions(event: MouseEvent, target = this.target): void {
    const rows = this.targets(target), zoteroDescriptorTags = zoteroDescriptorTagMembers(rows), snapshot = this.snapshot;
    const available = () => this.available() && snapshot === this.snapshot;
    const menu = new Menu(), add = workbenchMenuActions(this.owner, !!zoteroDescriptorTags.length, available);
    menu.addItem(item => item.setTitle(`${rows.length} rows · ${zoteroDescriptorTags.length} descriptor tags · ${TARGET_LABELS[target]}`).setIsLabel(true));
    for (const [label, flag] of [['Flag', true], ['Unflag', false]] as const) add(menu, label, () => { this.flags.flag(rows.map(row => row.id), flag); this.schedule(); });
    menu.addSeparator();
    workbenchSubmenu(menu, 'Descriptor notes', !!zoteroDescriptorTags.length && available(), child => {
      add(child, 'Create descriptor notes', () => this.owner.metadataNoteActions.zoteroDescriptorTags(zoteroDescriptorTags, snapshot!));
      child.addSeparator();
      clipboardValueActions(child, this.owner, [['descriptor tag names', [...new Set(zoteroDescriptorTags.map(tag => tag.name))]]], available);
    });
    if (snapshot) {
      const owners = new Set(rows.flatMap(row => row.owners));
      const references = snapshot.catalog.references.filter(context => owners.has(contextID(context)));
      const commentIDs = new Set(zoteroDescriptorTagRecordIDs(rows, 'comments')), annotationIDs = new Set(zoteroDescriptorTagRecordIDs(rows, 'annotations'));
      const comments = projectItemContexts(snapshot.catalog, snapshot.settings).comments.filter(context => commentIDs.has(contextID(context)));
      const annotations = snapshot.catalog.annotations.filter(context => annotationIDs.has(libraryKey(context.raw.annotation.library, context.raw.annotation.key)));
      associatedNoteMenus(menu, this.owner, { references, comments, annotations, attachments: [] }, 'zoteroDescriptorTags', snapshot, TARGET_LABELS[target], available);
    }
    workbenchSubmenu(menu, 'Export to file', !!rows.length && available(), child => { for (const format of ['csv', 'json'] as const) add(child, format.toUpperCase(), () => this.export(rows, format)); });
    menu.addSeparator();
    workbenchSubmenu(menu, 'Open workbench for', !!zoteroDescriptorTags.length && available(), child => {
      add(child, 'Selected descriptor tags', () => this.owner.openWorkbench({ pool: zoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.id) }, 'tab', 'zoteroDescriptorTags'));
      for (const kind of Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[]) {
        const ids = new Set(zoteroDescriptorTagRecordIDs(rows, kind));
        const pool = kind === 'annotations' ? snapshot?.catalog.annotations.filter(context => ids.has(libraryKey(context.raw.annotation.library, context.raw.annotation.key))).map(contextID) ?? [] : [...ids];
        add(child, `Assigned ${RECORD_WORKBENCH_DEFINITIONS[kind].title}`, () => this.owner.openWorkbench({ pool }, 'tab', kind), !pool.length);
      }
      const owners = [...new Set(rows.flatMap(row => row.owners))];
      add(child, 'Associated owning References', () => this.owner.openWorkbench({ pool: owners }, 'tab', 'references'), !owners.length);
      add(child, 'Reopen this workbench with selection', async () => { await this.setState({ pool: zoteroDescriptorTags.map(zoteroDescriptorTag => zoteroDescriptorTag.id) }, { history: true }); });
    });
    menu.addSeparator();
    workbenchSubmenu(menu, 'Zotero', !!zoteroDescriptorTags.length && available(), child => {
      add(child, 'Rename descriptor tags…', () => this.owner.zoteroDescriptorTagOperations.rename(zoteroDescriptorTags));
      add(child, 'Find and replace descriptor tags…', () => this.owner.zoteroDescriptorTagOperations.rename(zoteroDescriptorTags, true));
      add(child, 'Set color…', () => this.owner.zoteroDescriptorTagOperations.setColor(zoteroDescriptorTags));
      add(child, 'Clear color…', () => this.owner.zoteroDescriptorTagOperations.clearColor(zoteroDescriptorTags));
      child.addSeparator();
      add(child, 'Delete descriptor tags…', () => this.owner.zoteroDescriptorTagOperations.delete(zoteroDescriptorTags));
    });
    menu.addSeparator(); menu.addItem(item => item.setTitle('Close workbench').onClick(() => this.leaf.detach())); menu.showAtMouseEvent(event);
  }
  private export(rows: ZoteroDescriptorTagRow[], format: 'csv' | 'json'): void {
    const names = this.snapshot!.settings.zoteroDescriptorTagWorkbenchColumns.map(column => `column.${column.name}`);
    const data = rows.map(row => ({ 'zoteroDescriptorTag.name': row.name, 'zoteroDescriptorTag.names': row.names.join(', '), 'zoteroDescriptorTag.color': row.color, 'zoteroDescriptorTag.library': row.library,
      ...Object.fromEntries(Object.entries(row.counts).map(([kind, count]) => [`zoteroDescriptorTag.counts.${kind}`, String(count)])),
      ...Object.fromEntries(names.map((name, index) => [name, columnText(row.columns[index]!)])) }));
    const table: ExportTable = { rows: data, availableFields: Object.keys(data[0] ?? {}), displayedFields: names };
    exportTable(this.app, 'Descriptor tags', format, table, operation => this.owner.session.run(operation));
  }
}
