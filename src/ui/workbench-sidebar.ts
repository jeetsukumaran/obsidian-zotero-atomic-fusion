import { scalarText } from '../scalar-text';
import { renderZoteroDescriptorTagText } from './zotero-descriptor-tag-text';
import { ButtonComponent, Menu, Notice, TextComponent, setIcon } from 'obsidian';
import { collectionClosure } from '../selection';
import { errorMessage, libraryKey, type Catalog, type ZoteroRecord } from '../types';
import { buildZoteroDescriptorTagIndex, matchingReferenceInclusions, matchingZoteroDescriptorTagIDs, zoteroDescriptorTagNames, REFERENCE_INCLUSIONS, ZOTERO_DESCRIPTOR_TAG_SOURCES, FILTER_SCOPES, ZOTERO_DESCRIPTOR_TAG_CONDITIONS, type ReferenceInclusion, type ZoteroDescriptorTagIndex, type ScopeItem, type ZoteroDescriptorTagCondition, type ZoteroDescriptorTagSource, type WorkbenchScope, type WorkbenchSidebarState } from '../workbench/scope';
import { SidebarNameSearch } from './sidebar-name-search';
import { ZoteroDescriptorTagSelection } from '../workbench/zotero-descriptor-tag-selection';
import type { WorkbenchKind } from '../workbench/configuration';
import { writeClipboardValues } from './clipboard-values';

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
  private readonly libraries: Map<string, ZoteroRecord['library']>;
  private collectionTree!: HTMLElement;

  constructor(private readonly container: HTMLElement, private readonly state: WorkbenchSidebarState, private readonly kind: WorkbenchKind,
    private readonly catalog: Catalog, private readonly rows: readonly ScopeItem[], private readonly changed: (filters: boolean) => void,
    private readonly fitWidth: (width: number) => void, private readonly renameZoteroDescriptorTags: (names: string[]) => void, extraLibraries: NonNullable<ZoteroRecord['library']>[] = [], index?: ZoteroDescriptorTagIndex, private readonly createCollectionNote?: (key: string) => void) {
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
    this.search.dispose(); this.collectionSearch.dispose();
  }
  private section(parent: HTMLElement, title: string, key: string, nested = false): HTMLElement {
    const details = parent.createEl('details', { cls: nested ? 'zaf-sidebar-subsection' : 'zaf-sidebar-section' });
    details.open = !this.state.collapsed.includes(key);
    details.createEl('summary', { text: title });
    details.addEventListener('toggle', event => {
      if (event.target !== details || !this.container.contains(details)) return;
      this.state.collapsed = this.state.collapsed.filter(item => item !== key);
      if (!details.open) this.state.collapsed.push(key);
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
      this.state.zoteroDescriptorTagConditions = Object.create(null) as Record<string, ZoteroDescriptorTagCondition>; this.changed(true); void this.renderZoteroDescriptorTags();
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
  private async renderZoteroDescriptorTags(): Promise<void> {
    if (!this.zoteroDescriptorTagList) return;
    const generation = ++this.generation;
    const names = zoteroDescriptorTagNames(this.index, this.rows, this.scope(false), this.state.zoteroDescriptorTagSources);
    const available = new Set(names);
    this.measureZoteroDescriptorTags([...new Set([...names, ...Object.keys(this.state.zoteroDescriptorTagConditions)])]);
    this.updateZoteroDescriptorTagSelection();
    try {
      const matches = await this.search.run(names, this.state.zoteroDescriptorTagSearch);
      if (generation !== this.generation) return;
      this.zoteroDescriptorTagList.empty(); this.zoteroDescriptorTagPagination.empty(); this.zoteroDescriptorTagRows.clear(); this.zoteroDescriptorTagStatus.removeClass('is-error');
      const active = Object.keys(this.state.zoteroDescriptorTagConditions).sort((a, b) => a.localeCompare(b));
      const visible = [...active, ...matches.filter(name => !Object.hasOwn(this.state.zoteroDescriptorTagConditions, name))];
      this.visibleZoteroDescriptorTags = visible.slice(0, Math.max(this.zoteroDescriptorTagLimit, active.length));
      this.zoteroDescriptorTagSelection.retain(this.visibleZoteroDescriptorTags);
      for (const name of this.visibleZoteroDescriptorTags) {
        const row = this.zoteroDescriptorTagList.createDiv({ cls: 'zaf-sidebar-zotero-descriptor-tag-row', attr: { role: 'row', tabindex: '0', 'aria-label': name } });
        row.addEventListener('click', event => {
          this.zoteroDescriptorTagSelection.select(name, this.visibleZoteroDescriptorTags, event.ctrlKey || event.metaKey, event.shiftKey);
          row.focus(); this.updateZoteroDescriptorTagSelection();
        });
        row.addEventListener('contextmenu', event => {
          event.preventDefault(); event.stopPropagation();
          this.zoteroDescriptorTagMenu(name, event.clientX, event.clientY);
        });
        row.addEventListener('keydown', event => this.zoteroDescriptorTagKeydown(name, event));
        const cell = row.createDiv({ attr: { role: 'gridcell' } });
        const control = cell.createEl('button', { cls: 'zaf-zotero-descriptor-tag-condition', attr: { type: 'button', 'aria-label': `Condition for ${name}` } });
        this.zoteroDescriptorTagRows.set(name, { row, control });
        control.addEventListener('click', event => {
          event.stopPropagation();
          this.setZoteroDescriptorTagConditions([name], CONDITION_STATES[(CONDITION_STATES.indexOf(this.state.zoteroDescriptorTagConditions[name] ?? 'neutral') + (event.shiftKey ? CONDITION_STATES.length - 1 : 1)) % CONDITION_STATES.length]!);
        });
        control.addEventListener('keydown', event => {
          if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.setZoteroDescriptorTagConditions([name], 'neutral'); }
        });
        this.paintZoteroDescriptorTagCondition(name);
        renderZoteroDescriptorTagText(row.createSpan({ cls: 'zaf-zotero-descriptor-tag-name', attr: { role: 'gridcell', title: available.has(name) ? name : `${name} (not present in this scope)` } }), name);
        row.toggleClass('is-unavailable', !available.has(name));
      }
      this.updateZoteroDescriptorTagSelection();
      this.zoteroDescriptorTagStatus.setText(`${matches.length} matching descriptor tags${active.length ? ' · active filters stay visible' : ''}`);
      if (visible.length > this.visibleZoteroDescriptorTags.length) new ButtonComponent(this.zoteroDescriptorTagPagination).setButtonText(`Show more (${visible.length - this.visibleZoteroDescriptorTags.length})`).onClick(() => {
        this.zoteroDescriptorTagLimit += ZOTERO_DESCRIPTOR_TAG_PAGE_SIZE; void this.renderZoteroDescriptorTags();
      });
    } catch (error) {
      if (generation !== this.generation) return;
      this.zoteroDescriptorTagList.empty(); this.zoteroDescriptorTagPagination.empty(); this.zoteroDescriptorTagRows.clear(); this.visibleZoteroDescriptorTags = []; this.zoteroDescriptorTagSelection.clear(); this.updateZoteroDescriptorTagSelection();
      this.zoteroDescriptorTagStatus.addClass('is-error'); this.zoteroDescriptorTagStatus.setText(errorMessage(error));
    }
  }
  private updateZoteroDescriptorTagSelection(): void {
    for (const [name, { row }] of this.zoteroDescriptorTagRows) row.setAttribute('aria-selected', String(this.zoteroDescriptorTagSelection.has(name)));
    this.activeCount.setText(`${Object.keys(this.state.zoteroDescriptorTagConditions).length} active · ${this.zoteroDescriptorTagSelection.size} selected`);
  }
  private paintZoteroDescriptorTagCondition(name: string): void {
    const elements = this.zoteroDescriptorTagRows.get(name);
    if (!elements) return;
    const { row, control } = elements, condition = this.state.zoteroDescriptorTagConditions[name] ?? 'neutral';
    row.dataset.condition = condition; control.dataset.condition = condition;
    control.empty();
    if (condition !== 'neutral') setIcon(control, condition === 'include' ? 'plus' : condition === 'require' ? 'equal' : 'minus');
    const description = `${CONDITION_LABELS[condition]}. Click to cycle Unconstrained → Include → Require → Exclude. Shift-click reverses; Delete clears. Exclusion takes precedence.`;
    control.title = description; control.setAttribute('aria-description', description);
  }
  private setZoteroDescriptorTagConditions(names: readonly string[], condition: ZoteroDescriptorTagCondition | 'neutral'): void {
    for (const name of names) {
      if (condition === 'neutral') delete this.state.zoteroDescriptorTagConditions[name]; else this.state.zoteroDescriptorTagConditions[name] = condition;
      this.paintZoteroDescriptorTagCondition(name);
    }
    this.updateZoteroDescriptorTagSelection(); this.changed(true);
  }
  private zoteroDescriptorTagMenu(name: string, x: number, y: number): void {
    const names = this.zoteroDescriptorTagSelection.context(name, this.visibleZoteroDescriptorTags);
    this.updateZoteroDescriptorTagSelection();
    const row = this.zoteroDescriptorTagRows.get(name)!.row;
    row.focus();
    const menu = new Menu();
    for (const [condition, title, icon] of [['neutral', 'Unconstrained', 'square'], ['include', 'Include', 'plus'], ['require', 'Require', 'equal'], ['exclude', 'Exclude', 'minus']] as const) {
      menu.addItem(item => item.setTitle(title).setIcon(icon)
        .setChecked(names.every(name => (this.state.zoteroDescriptorTagConditions[name] ?? 'neutral') === condition))
        .onClick(() => this.setZoteroDescriptorTagConditions(names, condition)));
    }
    menu.addSeparator();
    menu.addItem(item => item.setTitle('Rename').setIcon('pencil').onClick(() => this.renameZoteroDescriptorTags(names)));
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
