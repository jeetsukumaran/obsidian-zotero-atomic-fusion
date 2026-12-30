import type AtomicFusionPlugin from '../../main';
import { buildMetadataNodes, MetadataNotes, type MetadataNode } from '../../metadata-notes';
import { ObsidianStore } from '../../obsidian-store';
import { referenceIdentity } from '../../reference-records';
import { annotationPreviewAssets, previewNoteScope, type TemplatePreviewExample } from '../../template-preview';
import { Templates } from '../../templates';
import { errorMessage, stringValue, type Catalog, type CommentContext, type Settings } from '../../types';
import { projectItemContexts } from '../../workbench/items';
import type { WorkbenchSnapshot } from '../../workbench/session';

export type PreviewNoteKind = 'annotation' | 'citation' | 'comment' | 'descriptor' | 'collection';
export interface NotePreviewSelection { id: string; label: string; }

const kinds: PreviewNoteKind[] = ['annotation', 'citation', 'comment', 'descriptor', 'collection'];
const labels: Record<PreviewNoteKind, string> = { annotation: 'Annotations', citation: 'References', comment: 'Child notes', descriptor: 'Descriptor tags', collection: 'Collections' };

/** One read-only library snapshot and input per note kind, shared by settings field previews. */
export class NotePreviewSession {
  status: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  error = '';
  private snapshot?: WorkbenchSnapshot;
  private comments: CommentContext[] = [];
  private metadata: { descriptors: MetadataNode[]; collections: MetadataNode[] } = { descriptors: [], collections: [] };
  private readonly choices = new Map<PreviewNoteKind, NotePreviewSelection[]>();
  private readonly selected = new Map<PreviewNoteKind, string>();
  private readonly custom = new Map<'descriptor' | 'collection', { text: string; node: MetadataNode }>();
  private readonly scopes = new Map<PreviewNoteKind, { settings: string; promise: Promise<object> }>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: () => void;
  private loading?: Promise<void>;

  constructor(private readonly owner: AtomicFusionPlugin) {
    this.unsubscribe = owner.session.subscribe(() => {
      if (owner.session.snapshot && owner.session.snapshot !== this.snapshot) this.adopt(owner.session.snapshot);
      if (owner.session.refreshing) this.status = 'loading';
      else if (!this.loading && owner.session.needsRefresh) { this.status = 'idle'; this.error = ''; }
      else if (!this.loading && this.snapshot && !owner.session.needsRefresh) { this.status = 'ready'; this.error = ''; }
      this.publish();
    });
    if (owner.session.snapshot) this.adopt(owner.session.snapshot);
  }

  get catalog(): Catalog | undefined { return this.snapshot?.catalog; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  dispose(): void { this.unsubscribe(); this.listeners.clear(); }
  /** Re-render fields after settings change while retaining the library snapshot and selection. */
  invalidate(): void { this.scopes.clear(); this.publish(); }
  options(kind: PreviewNoteKind): readonly NotePreviewSelection[] { return this.choices.get(kind) ?? []; }
  selection(kind: PreviewNoteKind): NotePreviewSelection | undefined {
    if (this.isCustom(kind)) return { id: `custom:${kind}:${JSON.stringify(this.customText(kind))}`, label: this.customText(kind) || 'Custom text' };
    return this.options(kind).find(option => option.id === this.selected.get(kind));
  }
  isCustom(kind: PreviewNoteKind): boolean { return this.selected.get(kind) === 'custom'; }
  customText(kind: PreviewNoteKind): string { return kind === 'descriptor' || kind === 'collection' ? this.custom.get(kind)?.text ?? '' : ''; }
  setCustomText(kind: 'descriptor' | 'collection', text: string): void {
    const name = kind === 'collection' ? text.split('/').at(-1)! : text;
    const members = { references: [], comments: [], annotations: [], attachments: [] };
    // Custom text has no Zotero identity or members; only name/path fields enter templates.
    const node: MetadataNode = { id: `custom:${kind}:${JSON.stringify(text)}`, kind, name,
      library: { type: 'user', id: 0 }, libraryIdentity: 'custom preview', memberIDs: members, ownerIDs: [],
      scope: { [kind === 'descriptor' ? 'zoteroDescriptorTag' : kind]: { name, ...(kind === 'collection' ? { fullPathName: text } : {}) }, members, zt: {} } };
    this.custom.set(kind, { text, node }); this.selected.set(kind, 'custom'); this.scopes.delete(kind); this.publish();
  }
  requireLibraryInput(kind: PreviewNoteKind): void {
    if (this.isCustom(kind)) throw new Error('Choose a library record to check related notes. Custom text has no library members.');
  }
  select(kind: PreviewNoteKind, id: string): void {
    if (!this.options(kind).some(option => option.id === id)) throw new Error(`The selected ${labels[kind]} record is no longer in the loaded library.`);
    this.selected.set(kind, id); this.scopes.delete(kind); this.publish();
  }

  async ensure(kind?: PreviewNoteKind): Promise<void> {
    if (kind && this.isCustom(kind)) return;
    if (this.loading) return this.loading;
    if (this.status === 'error') throw new Error(this.error);
    if (this.owner.session.refreshing) return this.refresh();
    if (this.owner.session.snapshot && !this.owner.session.needsRefresh) {
      if (this.owner.session.snapshot !== this.snapshot) this.adopt(this.owner.session.snapshot);
      return;
    }
    return this.refresh();
  }

  refresh(): Promise<void> {
    if (this.loading) return this.loading;
    this.status = 'loading'; this.error = '';
    this.loading = Promise.resolve().then(() => this.owner.session.refresh()).then(() => {
      const snapshot = this.owner.session.snapshot;
      if (!snapshot) throw new Error('The Zotero library did not return a catalog.');
      if (snapshot !== this.snapshot) this.adopt(snapshot);
      this.status = 'ready';
    }).catch(error => { this.status = 'error'; this.error = errorMessage(error); throw error; })
      .finally(() => { this.loading = undefined; this.publish(); });
    this.publish();
    return this.loading;
  }

  metadataNode(kind: 'descriptor' | 'collection'): MetadataNode | undefined {
    if (this.isCustom(kind)) {
      const custom = this.custom.get(kind)!;
      if (!custom.text.trim()) throw new Error(`Enter a custom ${kind === 'descriptor' ? 'descriptor tag name' : 'collection path'} to preview.`);
      return custom.node;
    }
    return this.metadata[kind === 'descriptor' ? 'descriptors' : 'collections'].find(node => node.id === this.selected.get(kind));
  }

  metadataNodes(kind: 'descriptor' | 'collection'): readonly MetadataNode[] {
    return this.metadata[kind === 'descriptor' ? 'descriptors' : 'collections'];
  }

  templateExample(): TemplatePreviewExample {
    const annotation = this.catalog?.annotations.find(context => context.zt.stableID === this.selected.get('annotation'));
    return { annotation, reference: this.catalog?.references.find(context => referenceIdentity(context) === this.selected.get('citation')),
      comment: this.comments.find(context => context.zt.stableID === this.selected.get('comment')),
      asset: annotation ? annotationPreviewAssets(annotation)[0] : undefined, catalog: this.catalog };
  }

  async scope(kind: PreviewNoteKind, settings: Settings = this.owner.settings): Promise<object> {
    await this.ensure(kind);
    if (!this.selection(kind)) throw new Error(`No ${labels[kind]} are available in the loaded Zotero library. Refresh the library or choose another note kind.`);
    const key = JSON.stringify(settings), pending = this.scopes.get(kind);
    if (pending?.settings === key) return pending.promise;
    // Fields share in-flight preparation, then release it so later renders reread vault templates.
    const promise = this.prepareScope(kind, structuredClone(settings)).finally(() => {
      if (this.scopes.get(kind)?.promise === promise) this.scopes.delete(kind);
    });
    this.scopes.set(kind, { settings: key, promise });
    return promise;
  }

  private async prepareScope(kind: PreviewNoteKind, settings: Settings): Promise<object> {
    const vault = new ObsidianStore(this.owner.app);
    if (kind === 'descriptor' || kind === 'collection') {
      const notes = new MetadataNotes(vault, new Templates(vault, settings), settings);
      const plan = await notes.plan(this.metadataNode(kind)!, undefined, undefined, { content: false });
      if (!plan) throw new Error('The selected input is excluded by the filters or skipped by a regular expression.');
      return plan.scope;
    }
    return previewNoteScope(kind, settings, vault, this.templateExample());
  }

  private adopt(snapshot: WorkbenchSnapshot): void {
    this.scopes.clear();
    const catalog = snapshot.catalog;
    this.comments = catalog.comments ?? projectItemContexts(catalog, snapshot.settings).comments;
    this.metadata = buildMetadataNodes(catalog, snapshot.settings);
    this.snapshot = snapshot;
    const referenceLabel = (title: unknown, key: string) => `${stringValue(title) || key} · ${key}`;
    this.choices.set('citation', catalog.references.map(context => ({ id: referenceIdentity(context),
      label: referenceLabel(context.reference.title, stringValue(context.reference.citationKey) || context.zt.referenceKey) })));
    this.choices.set('annotation', catalog.annotations.map(context => ({ id: context.zt.stableID,
      label: `${referenceLabel(context.reference.title, context.zt.referenceKey)} · ${context.annotation.page ?? ''} · ${context.annotation.highlight || context.annotation.comment || context.zt.itemKey}` })));
    this.choices.set('comment', this.comments.map(context => ({ id: context.zt.stableID,
      label: `${referenceLabel(context.reference.title, context.zt.referenceKey)} · ${context.comment.title || context.zt.itemKey}` })));
    for (const kind of ['descriptor', 'collection'] as const) this.choices.set(kind, this.metadata[kind === 'descriptor' ? 'descriptors' : 'collections'].map(node => {
      const name = kind === 'collection' ? stringValue((node.scope.collection as Record<string, unknown>).fullPathName) : node.name;
      return { id: node.id, label: node.library.type === 'group' ? `${name} · ${node.library.name || node.libraryIdentity}` : name };
    }));
    for (const kind of kinds) if (!this.selection(kind)) {
      const first = this.options(kind)[0];
      if (first) this.selected.set(kind, first.id); else this.selected.delete(kind);
    }
    this.error = ''; this.status = 'ready';
  }

  private publish(): void { for (const listener of this.listeners) listener(); }
}
