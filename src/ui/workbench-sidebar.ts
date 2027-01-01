import { scalarText } from '../scalar-text';
import { renderZoteroDescriptorTagText } from './zotero-descriptor-tag-text';
import { ButtonComponent, Menu, Notice, TextComponent, setIcon } from 'obsidian';
import { collectionClosure } from '../selection';
import { errorMessage, libraryKey, type Catalog, type ZoteroRecord } from '../types';
import { buildZoteroDescriptorTagIndex, matchingReferenceInclusions, matchingZoteroDescriptorTagIDs, zoteroDescriptorTagFamilies, zoteroDescriptorTagNames, REFERENCE_INCLUSIONS, ZOTERO_DESCRIPTOR_TAG_SOURCES, FILTER_SCOPES, ZOTERO_DESCRIPTOR_TAG_CONDITIONS, type ReferenceInclusion, type ZoteroDescriptorTagIndex, type ScopeItem, type ZoteroDescriptorTagCondition, type ZoteroDescriptorTagSource, type WorkbenchScope, type WorkbenchSidebarState } from '../workbench/scope';
import { SidebarNameSearch } from './sidebar-name-search';
import { ZoteroDescriptorTagSelection } from '../workbench/zotero-descriptor-tag-selection';
import type { WorkbenchKind } from '../workbench/configuration';
import { writeClipboardValues } from './clipboard-values';
import type AtomicFusionPlugin from '../main';
import type { Settings, ZoteroDescriptorTagViewExpression } from '../types';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { projectSidebarDescriptorTags, sidebarDescriptorTagRowID, type SidebarDescriptorTagRow, type ZoteroDescriptorTagRecord } from '../workbench/zotero-descriptor-tags';
import { runZoteroDescriptorTagWorker } from './zotero-descriptor-tag-worker';
import { expressionSelector } from './zotero-descriptor-tag-expression-selector';
import { zoteroDescriptorTagExpressionActive } from '../workbench/zotero-descriptor-tag-expression';

const ZOTERO_DESCRIPTOR_TAG_PAGE_SIZE = 100;
const CONDITION_STATES = ['neutral', ...ZOTERO_DESCRIPTOR_TAG_CONDITIONS] as const;
const CONDITION_LABELS = {
  neutral: 'Unconstrained: this descriptor tag does not filter rows',
  include: 'Include (+): at least one + descriptor tag must match',
  require: 'Require (=): every = descriptor tag must match',
  exclude: 'Exclude (−): remove matching items; a matching Reference removes its family',
};

/** Shared sidebar for all workbench kinds; persisted state belongs to the containing view. */
export class WorkbenchSidebar {
  private readonly index;
  private readonly search = new SidebarNameSearch();
  private readonly collectionSearch = new SidebarNameSearch();
  private collectionGeneration = 0;
  private collectionTimer?: number;
  private collectionStatus!: HTMLElement;
  private generation = 0;
  private searchTimer?: number;
  private zoteroDescriptorTagList!: HTMLElement;
  private zoteroDescriptorTagStatus!: HTMLElement;
  private zoteroDescriptorTagPagination!: HTMLElement;
  private activeCount!: HTMLElement;
  private zoteroDescriptorTagLimit = ZOTERO_DESCRIPTOR_TAG_PAGE_SIZE;
  private readonly zoteroDescriptorTagSelection = new ZoteroDescriptorTagSelection();
  private visibleZoteroDescriptorTags: string[] = [];
  private readonly zoteroDescriptorTagRows = new Map<string, { row: HTMLElement; control: HTMLButtonElement }>();
  private readonly presentationRows = new Map<string, SidebarDescriptorTagRow>();
  private readonly expressionSelectors: (() => void)[] = [];
  private projectionController?: AbortController;
  private projection?: { key: string; rows: SidebarDescriptorTagRow[] };
  private disposed = false;
  private readonly libraries: Map<string, ZoteroRecord['library']>;
  private collectionTree!: HTMLElement;

  constructor(private readonly container: HTMLElement, private readonly state: WorkbenchSidebarState, private readonly kind: WorkbenchKind,
    private readonly catalog: Catalog, private readonly rows: readonly ScopeItem[], private readonly changed: (filters: boolean) => void,
    private readonly fitWidth: (width: number) => void, private readonly renameZoteroDescriptorTags: (names: string[]) => void, extraLibraries: NonNullable<ZoteroRecord['library']>[] = [], index?: ZoteroDescriptorTagIndex, private readonly createCollectionNote?: (key: string) => void,
    private readonly presentation?: { owner: AtomicFusionPlugin; records: (owners: ReadonlySet<string>) => ZoteroDescriptorTagRecord[]; settings: Settings }) {
    this.index = index ?? buildZoteroDescriptorTagIndex(catalog);
    this.libraries = new Map([...extraLibraries.map(library => [libraryKey(library, ''), library] as const), ...[...catalog.items, ...catalog.collections].map(item => [libraryKey(item.library, ''), item.library] as const)]);
    this.render();
  }
  scope(zoteroDescriptorTags = true): WorkbenchScope {
    return { libraries: this.state.libraries,
      collections: this.state.collection ? this.state.descendants ? [...collectionClosure(new Set([this.state.collection]), this.catalog.collections)] : [this.state.collection] : undefined,
      ...(this.kind === 'references' ? { inclusionReferenceIDs: matchingReferenceInclusions(this.index, this.state.inclusions) } : {}),
      ...(zoteroDescriptorTags ? { zoteroDescriptorTagIDs: matchingZoteroDescriptorTagIDs(this.index, this.state, this.kind) } : {}) };
  }
  dispose(): void {
    this.generation++; this.collectionGeneration++; window.clearTimeout(this.searchTimer); window.clearTimeout(this.collectionTimer);
    this.disposed = true; this.projectionController?.abort(); this.expressionSelectors.forEach(dispose => dispose()); this.search.dispose(); this.collectionSearch.dispose();
  }
  private section(parent: HTMLElement, title: string, key: string, nested = false, defaultOpen = true): HTMLElement {
    const details = parent.createEl('details', { cls: nested ? 'zaf-sidebar-subsection' : 'zaf-sidebar-section' });
    details.open = defaultOpen ? !this.state.collapsed.includes(key) : this.state.expandedSections.includes(key);
    details.createEl('summary', { text: title });
    details.addEventListener('toggle', event => {
      if (event.target !== details || !this.container.contains(details)) return;
      if (defaultOpen) {
        this.state.collapsed = this.state.collapsed.filter(item => item !== key);
        if (!details.open) this.state.collapsed.push(key);
      } else {
        this.state.expandedSections = this.state.expandedSections.filter(item => item !== key);
        if (details.open) this.state.expandedSections.push(key);
      }
      this.changed(false);
    });
    return details.createDiv({ cls: 'zaf-sidebar-section-body' });
  }
  private checkbox(parent: HTMLElement, text: string, checked: boolean, changed: (checked: boolean) => void): HTMLInputElement {
    const label = parent.createEl('label', { cls: 'zaf-sidebar-option' });
    const input = label.createEl('input', { type: 'checkbox' }); input.checked = checked;
    label.createSpan({ text }); input.addEventListener('change', () => changed(input.checked)); return input;
  }
  private render(): void {
    this.container.empty();
    this.renderLibraries(this.section(this.container, 'Libraries', 'libraries'));
    const collections = this.section(this.container, 'Collections', 'collections');
    const collectionSearch = new TextComponent(collections).setPlaceholder('Find collection or /regex/…').setValue(this.state.collectionSearch).onChange(value => {
      this.state.collectionSearch = value; this.changed(false);
      window.clearTimeout(this.collectionTimer); this.collectionGeneration++; this.collectionSearch.dispose();
      this.collectionTimer = window.setTimeout(() => { void this.renderCollections(); }, 150);
    });
    collectionSearch.inputEl.setAttribute('aria-label', 'Find collections'); collectionSearch.inputEl.addClass('zaf-sidebar-search');
    collectionSearch.inputEl.title = 'Search collection names with plain text or /pattern/i. Matching collections keep their ancestor path.';
    this.checkbox(collections, 'Include subcollections', this.state.descendants, value => {
      this.state.descendants = value; this.changed(true); void this.renderZoteroDescriptorTags();
    });
    const controls = collections.createDiv({ cls: 'zaf-library-controls' });
    for (const [title, expanded] of [['Collapse all', false], ['Expand all', true]] as const) {
      new ButtonComponent(controls).setButtonText(title).onClick(() => {
        this.collectionTree.querySelectorAll<HTMLDetailsElement>('details').forEach(details => {
          this.state.collectionExpansion[details.dataset.key!] = expanded; details.open = expanded;
        });
        this.changed(false);
      }).buttonEl.setAttribute('aria-label', `${title} libraries and collections`);
    }
    this.collectionStatus = collections.createDiv({ cls: 'zaf-sidebar-hint', attr: { role: 'status', 'aria-live': 'polite' } });
    this.collectionTree = collections.createDiv({ cls: 'zaf-collection-tree' }); void this.renderCollections();
    if (this.kind === 'references') {
      const inclusions = this.section(this.container, 'Inclusions', 'inclusions');
      for (const [key, title] of Object.entries(REFERENCE_INCLUSIONS) as [ReferenceInclusion, string][]) this.checkbox(inclusions, title, this.state.inclusions.includes(key), checked => {
        this.state.inclusions = this.state.inclusions.filter(item => item !== key);
        if (checked) this.state.inclusions.push(key);
        this.changed(true); void this.renderZoteroDescriptorTags();
      });
    }
    const zoteroDescriptorTags = this.section(this.container, 'Descriptor tags', 'zotero-descriptor-tags');
    const sources = this.section(zoteroDescriptorTags, 'Sources', 'zotero-descriptor-tag-sources', true);
    sources.title = 'Choose which record types supply descriptor tag names. References includes each item’s parent Reference. Notes includes standalone Zotero notes.';
    for (const [key, title] of Object.entries(ZOTERO_DESCRIPTOR_TAG_SOURCES) as [ZoteroDescriptorTagSource, string][]) this.checkbox(sources, title, this.state.zoteroDescriptorTagSources.includes(key), checked => {
      this.state.zoteroDescriptorTagSources = this.state.zoteroDescriptorTagSources.filter(item => item !== key);
      if (checked) this.state.zoteroDescriptorTagSources.push(key);
      this.changed(false); void this.renderZoteroDescriptorTags();
    });
    const scope = this.section(zoteroDescriptorTags, 'Scope', 'filter-scope', true);
    scope.title = 'Selected types match their own descriptor tags. A Reference appears when it or a selected child matches. An excluded Reference removes its family; an excluded child removes only that child. Unselected child types remain visible in matching families.';
    for (const [key, title] of Object.entries(FILTER_SCOPES) as [ZoteroDescriptorTagSource, string][]) this.checkbox(scope, title, this.state.filterScope.includes(key), checked => {
      this.state.filterScope = this.state.filterScope.filter(item => item !== key);
      if (checked) this.state.filterScope.push(key);
      this.changed(true);
    });
    if (this.presentation) for (const [operation, key] of [['Group', 'zoteroDescriptorTagGrouping'], ['Conflate', 'zoteroDescriptorTagConflation']] as const) {
      const body = this.section(zoteroDescriptorTags, operation, `zotero-descriptor-tag-${operation.toLowerCase()}`, true, false);
      this.expressionSelectors.push(expressionSelector(body, this.presentation.owner, operation, () => this.state[key],
        (expression, signal) => this.applyExpression(key, expression, signal), `${operation} sidebar descriptor tags`, undefined,
        operation === 'Group' ? 'Arrange sidebar descriptor tags by a virtual label.' : 'Combine descriptor tag names under a virtual label across the selected libraries. Original descriptor tags stay unchanged.'));
    }
    const filters = this.section(zoteroDescriptorTags, 'Filters', 'zotero-descriptor-tag-filters', true);
    const search = new TextComponent(filters).setPlaceholder('Find descriptor tag or /regex/…').setValue(this.state.zoteroDescriptorTagSearch).onChange(value => {
      this.state.zoteroDescriptorTagSearch = value; this.changed(false); this.zoteroDescriptorTagLimit = ZOTERO_DESCRIPTOR_TAG_PAGE_SIZE;
      window.clearTimeout(this.searchTimer); this.generation++; this.search.dispose();
      this.zoteroDescriptorTagList.empty(); this.zoteroDescriptorTagPagination.empty(); this.zoteroDescriptorTagStatus.setText('Searching descriptor tags…');
      this.searchTimer = window.setTimeout(() => { void this.renderZoteroDescriptorTags(); }, 150);
    });
    search.inputEl.setAttribute('aria-label', 'Find descriptor tags'); search.inputEl.addClass('zaf-sidebar-search');
    search.inputEl.title = 'Fuzzy text search, or /pattern/i. This searches descriptor tag names; choose + (any), = (required), or − (exclude) to filter rows.';
    const actions = filters.createDiv({ cls: 'zaf-zotero-descriptor-tag-actions' });
    this.activeCount = actions.createSpan();
    new ButtonComponent(actions).setButtonText('Clear').setTooltip('Clear descriptor tag conditions').onClick(() => {
      this.state.zoteroDescriptorTagConditions = Object.create(null) as Record<string, ZoteroDescriptorTagCondition>; this.state.zoteroDescriptorTagConditionGroups = []; this.changed(true); void this.renderZoteroDescriptorTags();
    }).buttonEl.setAttribute('aria-label', 'Clear descriptor tag conditions');
    this.zoteroDescriptorTagList = filters.createDiv({ cls: 'zaf-sidebar-zotero-descriptor-tag-list', attr: { role: 'grid', 'aria-label': 'Descriptor tag filters', 'aria-multiselectable': 'true' } });
    this.zoteroDescriptorTagList.title = 'Click a descriptor tag name to select it. Ctrl/Cmd-click toggles selection; Shift-click selects a range. Right-click to set conditions or rename selected descriptor tags.';
    this.zoteroDescriptorTagPagination = filters.createDiv();
    this.zoteroDescriptorTagStatus = filters.createDiv({ cls: 'zaf-sidebar-hint', attr: { role: 'status', 'aria-live': 'polite' } });
    void this.renderZoteroDescriptorTags();
  }
  private renderLibraries(parent: HTMLElement): void {
    for (const [key, library] of this.libraries) {
      this.checkbox(parent, libraryName(library), !this.state.libraries || this.state.libraries.includes(key), checked => {
        const selected = new Set(this.state.libraries ?? this.libraries.keys());
        if (checked) selected.add(key); else selected.delete(key);
        this.state.libraries = [...selected];
        // A collection outside the library scope must not leave an invisible restriction.
        if (this.state.collection && !selected.has(this.state.collection.slice(0, this.state.collection.indexOf(':') + 1))) this.state.collection = '';
        void this.renderCollections(); this.changed(true); void this.renderZoteroDescriptorTags();
      });
    }
  }
  private collectionOption(parent: HTMLElement, text: string, key: string): void {
    const button = parent.createEl('button', { cls: 'zaf-collection-option', text, attr: { type: 'button', 'data-key': key, 'aria-pressed': String(this.state.collection === key), title: text } });
    if (key && this.createCollectionNote) button.addEventListener('contextmenu', event => {
      event.preventDefault(); event.stopPropagation();
      const record = this.catalog.collections.find(collection => libraryKey(collection.library, collection.key) === key);
      if (!record) return;
      const menu = new Menu();
      menu.addItem(item => item.setTitle('Collection notes').setSubmenu().addItem(child => child.setTitle('Create Collection note').onClick(() => this.createCollectionNote!(key))));
      menu.addSeparator();
      const copy = (append: boolean): void => { void writeClipboardValues([record.key], append).catch(error => new Notice(errorMessage(error))); };
      menu.addItem(item => item.setTitle('Copy collection keys to clipboard').onClick(() => copy(false)));
      menu.addItem(item => item.setTitle('Append collection keys to clipboard').onClick(() => copy(true)));
      menu.showAtMouseEvent(event);
    });
    button.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      this.state.collection = key;
      this.collectionTree.querySelectorAll<HTMLButtonElement>('.zaf-collection-option').forEach(option => {
        option.setAttribute('aria-pressed', String(option.dataset.key === key));
      });
      this.changed(true); void this.renderZoteroDescriptorTags();
    });
  }
  private async renderCollections(): Promise<void> {
    if (!this.collectionTree) return;
    const generation = ++this.collectionGeneration;
    const collections = this.catalog.collections.filter(record => !this.state.libraries || this.state.libraries.includes(libraryKey(record.library, '')));
    const searching = !!this.state.collectionSearch.trim();
    let matching: Set<string>;
    try {
      matching = new Set(await this.collectionSearch.run(collections.map(record => scalarText(record.data.name ?? record.key)), this.state.collectionSearch, 'text'));
    } catch (error) {
      if (generation !== this.collectionGeneration) return;
      this.collectionTree.empty(); this.collectionOption(this.collectionTree, 'All collections', '');
      this.collectionStatus.setText(errorMessage(error)); this.collectionStatus.addClass('is-error'); return;
    }
    if (generation !== this.collectionGeneration) return;
    this.collectionStatus.removeClass('is-error'); this.collectionStatus.setText('');
    this.collectionTree.empty();
    this.collectionOption(this.collectionTree, 'All collections', '');
    const byID = new Map(collections.map(record => [libraryKey(record.library, record.key), record]));
    const visible = new Set<string>();
    for (const record of collections) {
      if (!matching.has(scalarText(record.data.name ?? record.key)) && libraryKey(record.library, record.key) !== this.state.collection) continue;
      let item: ZoteroRecord | undefined = record;
      while (item) {
        const id = libraryKey(item.library, item.key); if (visible.has(id)) break; visible.add(id);
        item = byID.get(libraryKey(item.library, scalarText(item.data.parentCollection)));
      }
    }
    if (searching && !matching.size) this.collectionStatus.setText(this.state.collection ? 'No matches · selected collection stays visible' : 'No matching collections');
    const byParent = new Map<string, ZoteroRecord[]>(), keys = new Set(collections.map(record => libraryKey(record.library, record.key)));
    for (const record of collections) {
      const parent = libraryKey(record.library, scalarText(record.data.parentCollection));
      const key = keys.has(parent) ? parent : libraryKey(record.library, '');
      const children = byParent.get(key) ?? []; children.push(record); byParent.set(key, children);
    }
    for (const children of byParent.values()) children.sort((a, b) => scalarText(a.data.name).localeCompare(scalarText(b.data.name)));
    const visited = new Set<string>();
    const branch = (parent: HTMLElement, key: string, title: string, initial: boolean): [HTMLDetailsElement, HTMLElement] => {
      const details = parent.createEl('details', { cls: 'zaf-collection-branch', attr: { 'data-key': key } });
      details.open = searching || (this.state.collectionExpansion[key] ?? initial);
      details.addEventListener('toggle', event => {
        if (event.target !== details || !this.container.contains(details) || searching) return;
        this.state.collectionExpansion[key] = details.open; this.changed(false);
      });
      const summary = details.createEl('summary'); summary.title = title;
      return [details, summary];
    };
    const add = (record: ZoteroRecord, parent: HTMLElement): void => {
      const key = libraryKey(record.library, record.key); if (visited.has(key) || !visible.has(key)) return; visited.add(key);
      const children = (byParent.get(key) ?? []).filter(child => visible.has(libraryKey(child.library, child.key)));
      const [details, summary] = branch(parent, key, scalarText(record.data.name ?? record.key), !record.data.parentCollection || this.state.collection === key);
      this.collectionOption(summary, scalarText(record.data.name ?? record.key), key);
      if (children.length) { const group = details.createDiv({ cls: 'zaf-collection-children' }); for (const child of children) add(child, group); }
      else details.addClass('zaf-collection-leaf');
    };
    for (const [key, library] of this.libraries) {
      if (this.state.libraries && !this.state.libraries.includes(key)) continue;
      const records = collections.filter(record => libraryKey(record.library, '') === key && visible.has(libraryKey(record.library, record.key)));
      if (searching && !records.length) continue;
      const [details, summary] = branch(this.collectionTree, key, `${libraryName(library)} collections`, true);
      details.addClass('zaf-library-group'); summary.createSpan({ text: libraryName(library) });
      const children = details.createDiv({ cls: 'zaf-collection-children' });
      for (const record of byParent.get(key) ?? []) add(record, children);
      // Retain orphaned or cyclic collections without recursing forever.
      for (const record of records) if (!visited.has(libraryKey(record.library, record.key))) add(record, children);
      if (!records.length) children.createDiv({ cls: 'zaf-sidebar-hint', text: 'No collections' });
    }
  }
  private async projectDescriptorTags(names: string[], grouping: ZoteroDescriptorTagViewExpression, conflation: ZoteroDescriptorTagViewExpression, signal: AbortSignal): Promise<SidebarDescriptorTagRow[]> {
    if (!this.presentation || !zoteroDescriptorTagExpressionActive(grouping) && !zoteroDescriptorTagExpressionActive(conflation)) {
      return names.map(name => ({ id: sidebarDescriptorTagRowID([name]), name, names: [name], group: '' }));
    }
    signal.throwIfAborted();
    const owners = zoteroDescriptorTagFamilies(this.index, this.rows, this.scope(false));
    const key = JSON.stringify([names, grouping, conflation, this.state.libraries, [...owners].sort()]);
    if (this.projection?.key === key) return this.projection.rows;
    const { owner, settings } = this.presentation;
    const records = this.presentation.records(owners).filter(record => !this.state.libraries || this.state.libraries.includes(libraryKey(record.library, '')));
    const rows = await projectSidebarDescriptorTags(names, records, new Templates(new ObsidianStore(owner.app)), settings, {
      group: grouping, conflate: conflation, signal,
      regex: (input, expression) => runZoteroDescriptorTagWorker({ operation: 'labels', names: input, expression }, signal),
    });
    signal.throwIfAborted(); this.projection = { key, rows }; return rows;
  }
  private async applyExpression(key: 'zoteroDescriptorTagGrouping' | 'zoteroDescriptorTagConflation', expression: ZoteroDescriptorTagViewExpression, signal: AbortSignal): Promise<void> {
    const names = zoteroDescriptorTagNames(this.index, this.rows, this.scope(false), this.state.zoteroDescriptorTagSources);
    await this.projectDescriptorTags(names, key === 'zoteroDescriptorTagGrouping' ? expression : this.state.zoteroDescriptorTagGrouping,
      key === 'zoteroDescriptorTagConflation' ? expression : this.state.zoteroDescriptorTagConflation, signal);
    signal.throwIfAborted();
    if (this.disposed) throw new Error('The sidebar changed. Reopen the expression editor.');
    this.state[key] = structuredClone(expression); this.changed(false); await this.renderZoteroDescriptorTags();
  }
  private condition(row: SidebarDescriptorTagRow): ZoteroDescriptorTagCondition | 'neutral' {
    return row.names.length === 1 ? this.state.zoteroDescriptorTagConditions[row.names[0]!] ?? 'neutral'
      : this.state.zoteroDescriptorTagConditionGroups.find(group => group.id === row.id)?.condition ?? 'neutral';
  }
  private async renderZoteroDescriptorTags(): Promise<void> {
    if (!this.zoteroDescriptorTagList) return;
    const generation = ++this.generation;
    this.projectionController?.abort(); const controller = this.projectionController = new AbortController();
    const names = zoteroDescriptorTagNames(this.index, this.rows, this.scope(false), this.state.zoteroDescriptorTagSources);
    const available = new Set(names);
    try {
      const projected = await this.projectDescriptorTags(names, this.state.zoteroDescriptorTagGrouping, this.state.zoteroDescriptorTagConflation, controller.signal);
      const searchNames = [...new Set(projected.flatMap(row => [row.name, ...row.names]))];
      const matchedNames = new Set(await this.search.run(searchNames, this.state.zoteroDescriptorTagSearch));
      if (generation !== this.generation || this.disposed) return;
      const byID = new Map(projected.map(row => [row.id, row]));
      for (const name of Object.keys(this.state.zoteroDescriptorTagConditions)) {
        const id = sidebarDescriptorTagRowID([name]);
        if (!byID.has(id)) byID.set(id, { id, name, names: [name], group: '' });
      }
      for (const group of this.state.zoteroDescriptorTagConditionGroups) if (!byID.has(group.id)) byID.set(group.id, { id: group.id, name: group.label, names: group.names, group: '' });
      const all = [...byID.values()], active = all.filter(row => this.condition(row) !== 'neutral');
      const matches = projected.filter(row => [row.name, ...row.names].some(name => matchedNames.has(name)));
      const visible = [...active, ...matches.filter(row => this.condition(row) === 'neutral')];
      this.measureZoteroDescriptorTags(visible.map(row => row.name));
      this.zoteroDescriptorTagList.empty(); this.zoteroDescriptorTagPagination.empty(); this.zoteroDescriptorTagRows.clear(); this.presentationRows.clear(); this.zoteroDescriptorTagStatus.removeClass('is-error');
      const displayed = visible.slice(0, Math.max(this.zoteroDescriptorTagLimit, active.length));
      if (zoteroDescriptorTagExpressionActive(this.state.zoteroDescriptorTagGrouping)) displayed.sort((a, b) => (a.group || 'Ungrouped').localeCompare(b.group || 'Ungrouped') || a.name.localeCompare(b.name));
      this.visibleZoteroDescriptorTags = displayed.map(row => row.id);
      this.zoteroDescriptorTagSelection.retain(this.visibleZoteroDescriptorTags);
      let currentGroup: string | undefined;
      for (const item of displayed) {
        this.presentationRows.set(item.id, item);
        if (zoteroDescriptorTagExpressionActive(this.state.zoteroDescriptorTagGrouping) && (item.group || 'Ungrouped') !== currentGroup) {
          currentGroup = item.group || 'Ungrouped';
          const header = this.zoteroDescriptorTagList.createDiv({ cls: 'zaf-sidebar-zotero-descriptor-tag-group', attr: { role: 'row' } });
          header.createSpan({ text: currentGroup, attr: { role: 'gridcell' } });
        }
        const row = this.zoteroDescriptorTagList.createDiv({ cls: 'zaf-sidebar-zotero-descriptor-tag-row', attr: { role: 'row', tabindex: '0', 'aria-label': item.name } });
        row.addEventListener('click', event => {
          this.zoteroDescriptorTagSelection.select(item.id, this.visibleZoteroDescriptorTags, event.ctrlKey || event.metaKey, event.shiftKey);
          row.focus(); this.updateZoteroDescriptorTagSelection();
        });
        row.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); this.zoteroDescriptorTagMenu(item.id, event.clientX, event.clientY); });
        row.addEventListener('keydown', event => this.zoteroDescriptorTagKeydown(item.id, event));
        const cell = row.createDiv({ attr: { role: 'gridcell' } });
        const control = cell.createEl('button', { cls: 'zaf-zotero-descriptor-tag-condition', attr: { type: 'button', 'aria-label': `Condition for ${item.name}` } });
        this.zoteroDescriptorTagRows.set(item.id, { row, control });
        control.addEventListener('click', event => {
          event.stopPropagation();
          this.setZoteroDescriptorTagConditions([item.id], CONDITION_STATES[(CONDITION_STATES.indexOf(this.condition(item)) + (event.shiftKey ? CONDITION_STATES.length - 1 : 1)) % CONDITION_STATES.length]!);
        });
        control.addEventListener('keydown', event => {
          if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.setZoteroDescriptorTagConditions([item.id], 'neutral'); }
        });
        this.paintZoteroDescriptorTagCondition(item.id);
        const inScope = item.names.some(name => available.has(name));
        const title = !inScope ? `${item.name} (not present in this scope)` : item.names.length > 1 || item.name !== item.names[0] ? item.names.join('\n') : item.name;
        renderZoteroDescriptorTagText(row.createSpan({ cls: 'zaf-zotero-descriptor-tag-name', attr: { role: 'gridcell', title } }), item.name);
        row.toggleClass('is-unavailable', !inScope);
      }
      this.updateZoteroDescriptorTagSelection();
      this.zoteroDescriptorTagStatus.setText(`${matches.length} matching descriptor tags${active.length ? ' · active filters stay visible' : ''}`);
      if (visible.length > displayed.length) new ButtonComponent(this.zoteroDescriptorTagPagination).setButtonText(`Show more (${visible.length - displayed.length})`).onClick(() => {
        this.zoteroDescriptorTagLimit += ZOTERO_DESCRIPTOR_TAG_PAGE_SIZE; void this.renderZoteroDescriptorTags();
      });
    } catch (error) {
      if (generation !== this.generation || this.disposed || controller.signal.aborted) return;
      this.zoteroDescriptorTagList.empty(); this.zoteroDescriptorTagPagination.empty(); this.zoteroDescriptorTagRows.clear(); this.presentationRows.clear(); this.visibleZoteroDescriptorTags = []; this.zoteroDescriptorTagSelection.clear(); this.updateZoteroDescriptorTagSelection();
      this.zoteroDescriptorTagStatus.addClass('is-error'); this.zoteroDescriptorTagStatus.setText(errorMessage(error));
    }
  }
  private updateZoteroDescriptorTagSelection(): void {
    for (const [id, { row }] of this.zoteroDescriptorTagRows) row.setAttribute('aria-selected', String(this.zoteroDescriptorTagSelection.has(id)));
    this.activeCount.setText(`${Object.keys(this.state.zoteroDescriptorTagConditions).length + this.state.zoteroDescriptorTagConditionGroups.length} active · ${this.zoteroDescriptorTagSelection.size} selected`);
  }
  private paintZoteroDescriptorTagCondition(id: string): void {
    const elements = this.zoteroDescriptorTagRows.get(id), item = this.presentationRows.get(id);
    if (!elements || !item) return;
    const { row, control } = elements, condition = this.condition(item);
    row.dataset.condition = condition; control.dataset.condition = condition;
    control.empty();
    if (condition !== 'neutral') setIcon(control, condition === 'include' ? 'plus' : condition === 'require' ? 'equal' : 'minus');
    const description = `${CONDITION_LABELS[condition]}.${item.names.length > 1 ? ` Matches any of: ${item.names.join(', ')}.` : ''} Click to cycle Unconstrained → Include → Require → Exclude. Shift-click reverses; Delete clears. Exclusion takes precedence.`;
    control.title = description; control.setAttribute('aria-description', description);
  }
  private setZoteroDescriptorTagConditions(ids: readonly string[], condition: ZoteroDescriptorTagCondition | 'neutral'): void {
    for (const id of ids) {
      const item = this.presentationRows.get(id); if (!item) continue;
      if (item.names.length === 1) {
        const name = item.names[0]!;
        if (condition === 'neutral') delete this.state.zoteroDescriptorTagConditions[name]; else this.state.zoteroDescriptorTagConditions[name] = condition;
      } else {
        this.state.zoteroDescriptorTagConditionGroups = this.state.zoteroDescriptorTagConditionGroups.filter(group => group.id !== id);
        if (condition !== 'neutral') this.state.zoteroDescriptorTagConditionGroups.push({ id, label: item.name, names: [...item.names], condition });
      }
      this.paintZoteroDescriptorTagCondition(id);
    }
    this.updateZoteroDescriptorTagSelection(); this.changed(true);
  }
  private zoteroDescriptorTagMenu(id: string, x: number, y: number): void {
    const ids = this.zoteroDescriptorTagSelection.context(id, this.visibleZoteroDescriptorTags);
    this.updateZoteroDescriptorTagSelection();
    const row = this.zoteroDescriptorTagRows.get(id)!.row;
    row.focus();
    const menu = new Menu();
    for (const [condition, title, icon] of [['neutral', 'Unconstrained', 'square'], ['include', 'Include', 'plus'], ['require', 'Require', 'equal'], ['exclude', 'Exclude', 'minus']] as const) {
      menu.addItem(item => item.setTitle(title).setIcon(icon)
        .setChecked(ids.every(id => this.condition(this.presentationRows.get(id)!) === condition))
        .onClick(() => this.setZoteroDescriptorTagConditions(ids, condition)));
    }
    menu.addSeparator();
    menu.addItem(item => item.setTitle('Rename').setIcon('pencil').onClick(() => this.renameZoteroDescriptorTags([...new Set(ids.flatMap(id => this.presentationRows.get(id)?.names ?? []))])));
    menu.setParentElement(row); menu.showAtPosition({ x, y }, row.ownerDocument);
  }
  private zoteroDescriptorTagKeydown(name: string, event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return;
    const additive = event.ctrlKey || event.metaKey, index = this.visibleZoteroDescriptorTags.indexOf(name);
    const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? this.visibleZoteroDescriptorTags.length - 1 : undefined;
    if (next !== undefined) {
      const target = this.visibleZoteroDescriptorTags[Math.max(0, Math.min(next, this.visibleZoteroDescriptorTags.length - 1))]!;
      if (!additive || event.shiftKey) this.zoteroDescriptorTagSelection.select(target, this.visibleZoteroDescriptorTags, additive, event.shiftKey);
      this.zoteroDescriptorTagRows.get(target)!.row.focus();
    } else if (additive && event.key.toLowerCase() === 'a') this.zoteroDescriptorTagSelection.all(this.visibleZoteroDescriptorTags);
    else if (event.key === 'Escape') this.zoteroDescriptorTagSelection.clear();
    else if (event.key === ' ' || event.key === 'Enter') this.zoteroDescriptorTagSelection.select(name, this.visibleZoteroDescriptorTags, additive || event.key === ' ', event.shiftKey);
    else if (event.key === 'Delete' || event.key === 'Backspace') this.setZoteroDescriptorTagConditions(this.zoteroDescriptorTagSelection.names(this.visibleZoteroDescriptorTags), 'neutral');
    else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const rect = this.zoteroDescriptorTagRows.get(name)!.row.getBoundingClientRect(); this.zoteroDescriptorTagMenu(name, rect.left, rect.bottom);
    } else return;
    event.preventDefault(); event.stopPropagation(); this.updateZoteroDescriptorTagSelection();
  }
  private measureZoteroDescriptorTags(names: string[]): void {
    const context = createEl('canvas').getContext('2d');
    if (!context) return;
    const style = this.container.ownerDocument.defaultView!.getComputedStyle(this.zoteroDescriptorTagList);
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // Section insets, condition icon, gap, hanging indent, and scrollbar space.
    const chrome = 76;
    this.fitWidth(Math.ceil(names.reduce((width, name) => Math.max(width, context.measureText(name).width), 0) + chrome));
  }
}
function libraryName(library: ZoteroRecord['library']): string {
  return library?.name || (library?.type === 'group' ? `Group ${library.id}` : 'My library');
}
