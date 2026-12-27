import { noteOrigin } from './backlinks';
import { LinkRelationshipStore } from './link-relationships';
import { LinkedNotes, type LinkedNoteWrite } from './linked-notes';
import { parseNote } from './note';
import { resolveNoteLinks, type NoteLinks } from './note-links';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, type Catalog, type NoteLinkBinding, type NoteLinkContext, type NoteLinkMapping, type NoteOrigin, type Settings, type VaultStore } from './types';
import { projectItemContexts } from './workbench/items';

export interface ApplyLinkProfilesResult { updated: number; unchanged: number; skipped: number; errors: string[]; warnings: string[]; cancelled: boolean; }
interface ExistingOrigin {
  origin: NoteOrigin;
  outgoing: Record<string, string[]>;
  context?: NoteLinkContext;
  bindings?: NoteLinkBinding[];
}
interface ResolvedOrigin {
  member: ExistingOrigin;
  links: NoteLinks;
  outgoing: Record<string, string[]>;
  writes: LinkedNoteWrite[];
}

function unionProperties(outputs: Array<Record<string, string[]>>): Record<string, string[]> {
  const combined = new Map<string, Set<string>>();
  for (const properties of outputs) for (const [name, values] of Object.entries(properties)) {
    const links = combined.get(name) ?? new Set<string>();
    values.forEach(value => links.add(value)); combined.set(name, links);
  }
  return Object.fromEntries([...combined].map(([name, values]) => [name, [...values]]));
}

/** Replace only the last generated outgoing values, retaining all other current frontmatter. */
function reconcileOutgoing(properties: Record<string, unknown>, previous: Record<string, string[]>, next: Record<string, string[]>): void {
  for (const name of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    const value = Object.hasOwn(properties, name) ? properties[name] : undefined;
    const current = value == null ? [] : Array.isArray(value) ? value : [value];
    if (current.some(link => typeof link !== 'string')) throw new Error(`Outgoing link property “${name}” must contain a string or a list of strings.`);
    const old = new Set(Object.hasOwn(previous, name) ? previous[name] : []);
    const links = [...new Set([...(current as string[]).filter(link => !old.has(link)), ...(Object.hasOwn(next, name) ? next[name]! : [])])];
    if (Object.hasOwn(properties, name) && JSON.stringify(current) === JSON.stringify(links)) continue;
    if (links.length || Object.hasOwn(next, name)) Object.defineProperty(properties, name, { value: links, enumerable: true, configurable: true, writable: true });
    else delete properties[name];
  }
}

/** Refresh shared-profile relationships at recorded paths without regenerating originating bodies. */
export class ApplyLinkProfiles {
  constructor(private readonly vault: VaultStore, private readonly settings: Settings,
    private readonly typed?: TypedNoteIntegration, private readonly decide?: PropertyErrorDecision) {}

  async apply(catalog: Catalog, signal?: AbortSignal): Promise<ApplyLinkProfilesResult> {
    const result: ApplyLinkProfilesResult = { updated: 0, unchanged: 0, skipped: 0, errors: [], warnings: [], cancelled: false };
    const templates = new Templates(this.vault, this.settings), relationships = new LinkRelationshipStore(this.vault);
    const linked = new LinkedNotes(this.vault, templates, this.typed);
    const processing = new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.decide);
    const origins = await relationships.origins();
    const storedIDs = new Set(origins.filter(entry => entry.origin.kind !== 'compilation').map(entry => entry.origin.id));
    const records = new Map<string, NoteLinkContext>();
    const entries: ExistingOrigin[] = [];
    const comments = projectItemContexts(catalog, this.settings).comments;
    const contexts: NoteLinkContext[] = [...catalog.references, ...catalog.annotations, ...comments];
    for (const context of contexts) {
      if (signal?.aborted) { result.cancelled = true; return result; }
      try {
        const destination = 'annotation' in context ? await templates.annotationDestination(context, this.settings)
          : 'comment' in context ? await templates.commentDestination(context, this.settings) : await templates.citationNoteDestination(context, this.settings);
        const prepared = destination.context;
        const origin = noteOrigin(prepared, destination.path, undefined, destination.title);
        records.set(origin.recordID, prepared);
        if (!storedIDs.has(origin.id) && this.vault.exists(origin.vaultNotePath)) entries.push({ origin, outgoing: {}, context: prepared, bindings: this.bindings(origin, prepared) });
      } catch (error) { result.errors.push(`${context.zt.referenceKey}: ${errorMessage(error)}`); }
    }
    for (const stored of origins) {
      if (!this.vault.exists(stored.origin.vaultNotePath)) { result.skipped++; continue; }
      const record = records.get(stored.origin.recordID);
      const context = record ? this.atOrigin(record, stored.origin) : undefined;
      entries.push({ ...stored, context, bindings: context ? this.bindings(stored.origin, context) : undefined });
    }
    const byPath = new Map<string, ExistingOrigin[]>();
    for (const entry of entries) byPath.set(entry.origin.vaultNotePath, [...byPath.get(entry.origin.vaultNotePath) ?? [], entry]);
    const reserved = new Set(byPath.keys());
    const profiles = new Map<NoteLinkBinding[], NoteLinkMapping[]>();
    for (const [path, members] of byPath) {
      if (signal?.aborted) { result.cancelled = true; break; }
      try {
        if (members.length > 1 && members.some(member => member.origin.kind !== 'compilation')) throw new Error('Multiple originating records resolve to this note. Choose distinct filenames.');
        const resolved: ResolvedOrigin[] = [];
        for (const member of members) {
          if (!member.context || !member.bindings) {
            result.warnings.push(`${path}: Zotero record ${member.origin.recordID} is unavailable; its existing links remain unchanged.`);
            continue;
          }
          let mappings = profiles.get(member.bindings);
          if (!mappings) { mappings = await linked.validateProfiles(member.bindings, processing); profiles.set(member.bindings, mappings); }
          if (mappings.length !== member.bindings.length) throw new Error('A shared profile could not be loaded; this note remains unchanged.');
          const links = await resolveNoteLinks(mappings, { ...member.context, origin: member.origin },
            (text, scope) => templates.renderText(text, scope), target => linked.resolveTypedTarget(target), processing, signal);
          if (links.failedBindings.size) throw new Error('A shared profile could not be resolved; this note remains unchanged.');
          resolved.push({ member, links, outgoing: Object.fromEntries(links.properties), writes: [] });
        }
        if (!resolved.length) { result.skipped++; continue; }
        const writes = await linked.prepare(resolved.flatMap(entry => entry.links.targets), path, reserved, signal, processing);
        if (writes.some(write => write.updates.some(update => update.failed))) throw new Error('A linked property or backlink could not be rendered; this note remains unchanged.');
        for (const entry of resolved) entry.writes = writes.flatMap(write => {
          const updates = write.updates.filter(update => update.originId === entry.member.origin.id);
          return updates.length ? [{ ...write, updates }] : [];
        });
        const previous = unionProperties(resolved.map(entry => entry.member.outgoing));
        const next = unionProperties([...resolved.map(entry => entry.outgoing), ...members.filter(member => !resolved.some(entry => entry.member === member)).map(member => member.outgoing)]);
        const before = parseNote(await this.vault.read(path)).document.toJS({ maxAliasCount: 50 }) as Record<string, unknown> | null;
        const current = before ?? {}, updated = structuredClone(current);
        const owned = unionProperties(members.map(member => member.outgoing));
        let committedBefore = current;
        reconcileOutgoing(updated, previous, next);
        if (signal?.aborted) { result.cancelled = true; break; }
        if (JSON.stringify(current) !== JSON.stringify(updated)) {
          await this.vault.processFrontMatter(path, properties => {
            committedBefore = structuredClone(properties);
            reconcileOutgoing(properties, previous, next);
          }); result.updated++;
        } else result.unchanged++;
        // The file now contains every member's outgoing values, even if a later target write fails.
        for (const entry of resolved) {
          const generated = Object.fromEntries(Object.entries(entry.outgoing).map(([name, values]) => {
            const value = Object.hasOwn(committedBefore, name) ? committedBefore[name] : undefined, existing = Array.isArray(value) ? value : value == null ? [] : [value];
            return [name, values.filter(link => Object.hasOwn(owned, name) && owned[name]!.includes(link) || !existing.includes(link))];
          }));
          await relationships.rememberOrigin(entry.member.origin, generated);
        }
        for (const entry of resolved) {
          await linked.writeAll(entry.writes, entry.member.origin, entry.member.bindings!.map(binding => binding.id));
        }
      } catch (error) {
        result.errors.push(`${path}: ${errorMessage(error)}`);
        if (error instanceof LinkedNoteCreationCancelled || error instanceof PropertyProcessingStopped) { result.cancelled = true; break; }
      }
    }
    return result;
  }

  private bindings(origin: NoteOrigin, context: NoteLinkContext): NoteLinkBinding[] {
    if (origin.kind === 'compilation') return 'annotation' in context ? this.settings.compilationAnnotationNoteLinks : this.settings.compilationCommentNoteLinks;
    if (origin.kind === 'annotation') return this.settings.annotationNoteLinks;
    return origin.kind === 'comment' ? this.settings.commentNoteLinks : this.settings.citationNoteLinks;
  }

  private atOrigin(context: NoteLinkContext, origin: NoteOrigin): NoteLinkContext {
    if (origin.kind === 'annotation' && 'annotation' in context) return { ...context, origin,
      annotation: { ...context.annotation, vaultNotePath: origin.vaultNotePath } };
    if (origin.kind === 'comment' && 'comment' in context) return { ...context, origin,
      comment: { ...context.comment, vaultNotePath: origin.vaultNotePath } };
    if (origin.kind === 'citation') return { ...context, origin, citationNote: { ...context.citationNote, vaultNotePath: origin.vaultNotePath } };
    return { ...context, origin };
  }
}
