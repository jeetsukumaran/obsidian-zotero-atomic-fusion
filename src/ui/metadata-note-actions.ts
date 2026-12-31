import { FuzzySuggestModal, Notice, type App } from 'obsidian';
import type AtomicFusionPlugin from '../main';
import { createAssetLoader } from '../assets';
import { buildMetadataNodes, type MetadataNode } from '../metadata-notes';
import { NoteOperations, type NoteRoot } from '../note-operations';
import { ObsidianStore } from '../obsidian-store';
import { isObject, stringValue, libraryKey, type AttachmentContext, type NoteKind, type NoteLinkContext } from '../types';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { ZoteroDescriptorTagIdentity } from '../workbench/zotero-descriptor-tags';
import { noteGenerationSummary } from './note-generation-summary';
import { propertyErrorDecision } from './property-error-dialog';
import { SettingsEditor } from './settings/editor';

/** All metadata-note actions submit explicit roots to the shared operation planner. */
export class MetadataNoteActions {
  constructor(private readonly owner: AtomicFusionPlugin) {}

  async choose(kind: 'descriptor' | 'collection'): Promise<void> {
    if (!this.owner.session.snapshot || this.owner.session.needsRefresh) await this.owner.session.refresh();
    const snapshot = this.owner.session.snapshot;
    if (!snapshot) throw new Error('Load a Zotero library before creating notes.');
    const nodes = buildMetadataNodes(snapshot.catalog, this.owner.settings)[kind === 'descriptor' ? 'descriptors' : 'collections'];
    new MetadataNodePicker(this.owner.app, nodes, node => this.create([node], snapshot)).open();
  }

  zoteroDescriptorTags(zoteroDescriptorTags: ZoteroDescriptorTagIdentity[], snapshot: WorkbenchSnapshot): void {
    const names = new Set(zoteroDescriptorTags.map(zoteroDescriptorTag => JSON.stringify([libraryKey(zoteroDescriptorTag.library, ''), zoteroDescriptorTag.name])));
    const nodes = buildMetadataNodes(snapshot.catalog, this.owner.settings).descriptors
      .filter(node => names.has(JSON.stringify([libraryKey(node.library, ''), node.name])));
    this.create(nodes, snapshot);
  }

  attachmentZoteroDescriptorTags(contexts: AttachmentContext[], snapshot: WorkbenchSnapshot): void {
    const selected = new Set(contexts.map(context => libraryKey(context.raw.attachment.library, context.raw.attachment.key)));
    const nodes = buildMetadataNodes(snapshot.catalog, this.owner.settings).descriptors
      .filter(node => node.memberIDs.attachments.some(id => selected.has(id)));
    this.create(nodes, snapshot);
  }

  collection(key: string, snapshot: WorkbenchSnapshot): void {
    const nodes = buildMetadataNodes(snapshot.catalog, this.owner.settings).collections.filter(node => libraryKey(node.library, node.key ?? '') === key);
    this.create(nodes, snapshot);
  }

  private create(nodes: MetadataNode[], snapshot: WorkbenchSnapshot): void {
    if (!nodes.length) { new Notice('No matching metadata notes are available.'); return; }
    this.open(`Create ${nodes[0]!.kind === 'descriptor' ? 'Descriptor' : 'Collection'} notes`, nodes.map(node => ({ kind: node.kind, id: node.id })), snapshot);
  }

  link(kind: 'descriptor' | 'collection', contexts: NoteLinkContext[], snapshot: WorkbenchSnapshot): void {
    const roots: NoteRoot[] = contexts.flatMap<NoteRoot>(context => 'annotation' in context ? [{ kind: 'annotation' as const, context }]
      : 'comment' in context ? [{ kind: 'comment' as const, context }]
      : 'attachment' in context ? [] : [{ kind: 'citation' as const, context }]);
    this.open(`Create and link ${kind === 'descriptor' ? 'keyword descriptor tag' : 'collection'} notes`, roots, snapshot, kind);
  }

  private open(title: string, roots: NoteRoot[], snapshot: WorkbenchSnapshot, destination?: 'descriptor' | 'collection'): void {
    if (!roots.length) { new Notice('No notes are available for this action.'); return; }
    const settings = structuredClone(this.owner.settings);
    const relationships = structuredClone(settings.noteRelationships).map(relation => destination && relation.destination !== destination
      ? { ...relation, forwardLink: false, createDestination: false, backlink: false } : relation);
    const operation = new NoteOperations(new ObsidianStore(this.owner.app), settings, snapshot.catalog, {
      loadAssets: createAssetLoader(settings, snapshot.source), source: snapshot.source, decidePropertyError: propertyErrorDecision(this.owner.app),
    });
    const origins = [...new Set(roots.map(root => root.kind))] as NoteKind[];
    new SettingsEditor(this.owner.app, title, { relationships }, {
      saveLabel: 'Create notes', cancellable: true,
      render: (container, draft) => {
        container.createEl('p', { text: `${roots.length} selected notes. Related notes are created only when missing.` });
        const preview = noteGenerationSummary(this.owner.app, settings, snapshot, () => roots, () => ({ linksOnly: !!destination }),
          draft.relationships.filter(row => !destination || row.destination === destination), origins);
        preview.controls(container); preview.summary(container);
        return preview.dispose;
      },
      save: async (draft, signal) => {
        await this.owner.session.run(async () => {
          this.owner.session.assertGlobalFilters(snapshot.settings);
          const result = await operation.execute(roots, { relationships: draft.relationships, linksOnly: !!destination }, undefined, signal);
          new Notice(`${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.errors.length} failed.`, 8000);
          if (result.errors.length || result.warnings.length) this.owner.report(title, [...result.errors, ...result.warnings]);
        });
      },
    }).open();
  }
}

class MetadataNodePicker extends FuzzySuggestModal<MetadataNode> {
  constructor(app: App, private readonly nodes: MetadataNode[], private readonly choose: (node: MetadataNode) => void) {
    super(app); this.setPlaceholder('Choose a descriptor tag or collection…');
  }
  override getItems(): MetadataNode[] { return this.nodes; }
  override getItemText(node: MetadataNode): string { return `${(isObject(node.scope.collection) ? stringValue(node.scope.collection.fullPathName) : '') || node.name} · ${node.library.name ?? node.libraryIdentity}`; }
  override onChooseItem(node: MetadataNode): void { this.choose(node); }
}
