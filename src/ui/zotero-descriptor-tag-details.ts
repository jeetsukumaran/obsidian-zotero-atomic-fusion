import type { RowComponent } from 'tabulator-tables';
import type AtomicFusionPlugin from '../main';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { type NoteLinkContext } from '../types';
import { projectAnnotationCatalog, projectReferenceCatalog, type WorkbenchRow } from '../workbench/model';
import { projectItemCatalog } from '../workbench/items';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { ZoteroDescriptorTagRow } from '../workbench/zotero-descriptor-tags';
import type { WorkbenchSnapshot } from '../workbench/session';
import { workbenchIndexes } from '../workbench/indexes';
import { RecordTabs, type RecordTabsState } from './record-tabs';
import type { AnnotationImages } from './annotation-images';

export async function zoteroDescriptorTagRecordTable(snapshot: WorkbenchSnapshot, kind: WorkbenchKind, ids: string[], templates: Templates): Promise<{ rows: WorkbenchRow[]; contexts: NoteLinkContext[] }> {
  const pool = new Set(ids), catalog = { ...snapshot.catalog }, index = workbenchIndexes(snapshot);
  if (kind === 'references') {
    catalog.references = ids.flatMap(id => index.references.get(id) ?? []);
    return { rows: await projectReferenceCatalog(catalog, snapshot.settings, templates, snapshot.references), contexts: catalog.references };
  }
  if (kind === 'annotations') {
    catalog.annotations = ids.flatMap(id => index.annotations.get(id) ?? []);
    const rows = await projectAnnotationCatalog(catalog, snapshot.settings, templates, snapshot.references);
    return { rows, contexts: catalog.annotations };
  }
  const rows = await projectItemCatalog(catalog, kind, snapshot.settings, templates, snapshot.references, pool, index);
  return { rows, contexts: kind === 'comments' ? catalog.comments ?? [] : catalog.attachments ?? [] };
}

/** Zotero descriptor tag membership selects the exact record pool for each embedded workbench. */
export class ZoteroDescriptorTagDetails {
  private readonly tabs: RecordTabs;
  private disposed = false;
  readonly element: HTMLElement;
  constructor(row: RowComponent, zoteroDescriptorTag: ZoteroDescriptorTagRow, owner: AtomicFusionPlugin, snapshot: WorkbenchSnapshot,
    states: RecordTabsState, filters: string, changed: () => void,
    preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    this.element = row.getElement().createDiv({ cls: 'zaf-reference-details zaf-zotero-descriptor-tag-details' });
    this.element.setAttribute('role', 'region'); this.element.setAttribute('aria-label', `Records assigned to ${zoteroDescriptorTag.name}`);
    for (const name of ['click', 'mousedown', 'dblclick', 'contextmenu', 'keydown']) this.element.addEventListener(name, event => event.stopPropagation());
    const content = this.element.createDiv({ cls: 'zaf-reference-details-content' });
    const templates = new Templates(new ObsidianStore(owner.app, owner.manifest));
    const heightChanged = () => { if (!this.disposed && this.element.isConnected) row.normalizeHeight(); };
    const definitions = (Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[]).map(kind => {
      const ids = zoteroDescriptorTag.records[kind];
      const available = zoteroDescriptorTag.availableRecords[kind].length, title = RECORD_WORKBENCH_DEFINITIONS[kind].title.toLowerCase();
      return { kind, shown: ids.length, available,
        emptyMessage: available ? `No ${title} match the ${filters} (${available} available). Change these filters to show them.`
          : `No ${title} assigned to this Zotero descriptor tag.`,
        load: () => zoteroDescriptorTagRecordTable(snapshot, kind, ids, templates) };
    });
    this.tabs = new RecordTabs(content, definitions, zoteroDescriptorTag.id, states, owner, snapshot, heightChanged, changed, preview);
    heightChanged();
  }
  dispose(): void { this.disposed = true; this.tabs.dispose(); this.element.remove(); }
}
