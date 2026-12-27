import { Document } from 'yaml';
import { noteOrigin } from './backlinks';
import { resolveLinkProfileDefinition } from './link-profiles';
import { LinkedNotes, type LinkedNoteWrite } from './linked-notes';
import { LinkRelationshipStore } from './link-relationships';
import { parseNote } from './note';
import { resolveNoteLinks, type NoteLinks } from './note-links';
import { PropertyProcessing } from './property-processing';
import { Templates } from './templates';
import type { TypedNoteIntegration } from './typed-note-workflows';
import type { Json, LinkProfileDefinition, NoteLinkBinding, NoteLinkContext, NoteOrigin, Settings, VaultStore } from './types';

export interface LinkProfilePreviewTarget {
  path: string;
  title: string;
  forwardLinks: string[];
  properties: Record<string, Json>;
  aliases: Json[];
  backlinkProperty?: string;
  backlinkDisplayTitle: string;
  backlink?: string;
  newTarget: string;
  existingTarget?: string;
}
export interface LinkProfilePreview {
  links: NoteLinks;
  targets: LinkProfilePreviewTarget[];
  collisions: string[];
  retiredTargets: { path: string; before: string; after: string }[];
}

/** Keep production property writes and relationship reconciliation inside a memory overlay. */
class PreviewVault implements VaultStore {
  private readonly files = new Map<string, string>();
  readonly changedPaths = new Set<string>();
  constructor(private readonly vault: VaultStore, private state: string | undefined, private readonly missing = new Set<string>()) {}
  markdownFiles(): string[] { return [...new Set([...this.vault.markdownFiles(), ...this.files.keys()])]; }
  exists(path: string): boolean { return this.files.has(path) || !this.missing.has(path) && this.vault.exists(path); }
  async read(path: string): Promise<string> {
    if (this.files.has(path)) return this.files.get(path)!;
    if (this.missing.has(path)) throw new Error(`Preview file is missing: ${path}`);
    return this.vault.read(path);
  }
  readBinary(path: string): Promise<Uint8Array> { return this.vault.readBinary(path); }
  async create(path: string, text: string): Promise<void> {
    if (this.exists(path)) throw new Error(`Preview file already exists: ${path}`);
    this.files.set(path, text); this.changedPaths.add(path);
  }
  async createBinary(): Promise<void> { throw new Error('Profile previews cannot create binary files.'); }
  async writeBinary(): Promise<void> { throw new Error('Profile previews cannot write binary files.'); }
  async process(path: string, update: (text: string) => string): Promise<void> {
    this.files.set(path, update(await this.read(path))); this.changedPaths.add(path);
  }
  async processFrontMatter(path: string, update: (properties: Record<string, unknown>) => void): Promise<void> {
    const { document, body, hasFrontmatter } = parseNote(await this.read(path));
    const properties = (document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, unknown>;
    update(properties);
    this.files.set(path, `---\n${new Document(properties).toString({ lineWidth: 0 })}---\n${hasFrontmatter ? body : `\n${body}`}`);
    this.changedPaths.add(path);
  }
  async readLinkState(): Promise<string | undefined> { return this.state; }
  async processLinkState(update: (text: string | undefined) => string): Promise<void> { this.state = update(this.state); }
}

async function projectWrites(vault: PreviewVault, plans: LinkedNoteWrite[], origin: NoteOrigin, bindingId: string, settings?: Settings): Promise<void> {
  const relationships = new LinkRelationshipStore(vault);
  const otherBindings = (await relationships.bindingIds(origin)).filter(id => id !== bindingId);
  const linked = new LinkedNotes(vault, new Templates(vault, settings));
  // Native bodies are unavailable before creation; never invoke a native create callback in a preview.
  await linked.writeAll(plans.map(plan => ({ ...plan, preparedNote: undefined })), origin, [bindingId], otherBindings);
}

/** Evaluate unsaved drafts through generation's resolver and mutation-free preparation. */
export async function previewLinkProfile(vault: VaultStore, profile: LinkProfileDefinition, binding: NoteLinkBinding,
  context: NoteLinkContext, typedIntegration?: TypedNoteIntegration, settings?: Settings, signal?: AbortSignal): Promise<LinkProfilePreview> {
  const templates = new Templates(vault, settings), linked = new LinkedNotes(vault, templates, typedIntegration);
  context = { ...context, origin: context.origin ?? noteOrigin(context) };
  const processing = new PropertyProcessing('stop');
  const links = await resolveNoteLinks([resolveLinkProfileDefinition(profile, binding)], context,
    (text, scope) => templates.renderText(text, scope), input => linked.resolveTypedTarget(input), processing, signal);
  const reserved = new Set([context.origin!.vaultNotePath]);
  const plans = await linked.prepare(links.targets, context.origin!.vaultNotePath, reserved, signal, processing);
  const paths = new Set(links.targets.map(target => target.path));
  const state = await vault.readLinkState();
  const projected = new PreviewVault(vault, state), absent = new PreviewVault(vault, state, paths);
  await projectWrites(projected, plans, context.origin!, binding.id, settings);
  const missing = new LinkedNotes(absent, templates, typedIntegration);
  const newPlans = await missing.prepare(links.targets, context.origin!.vaultNotePath, reserved, signal, processing);
  await projectWrites(absent, newPlans, context.origin!, binding.id, settings);
  const collisions = [...paths].filter(path => new Set(links.targets.filter(target => target.path === path).map(target => target.sourceName)).size > 1);
  const targets: LinkProfilePreviewTarget[] = [];
  for (const path of paths) {
    const target = links.targets.find(candidate => candidate.path === path)!;
    const plan = plans.find(candidate => candidate.path === path), newPlan = newPlans.find(candidate => candidate.path === path);
    const projectedText = projected.exists(path) ? await projected.read(path) : undefined;
    const properties = projectedText === undefined ? {} : (parseNote(projectedText).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json>;
    const backlink = plan?.updates.find(update => update.backlink)?.backlink;
    const prefix = `[[${path.replace(/\.md$/i, '')}`;
    targets.push({ path, title: target.scope.targetTitle, forwardLinks: [...links.properties.values()].flat().filter(link => link === `${prefix}]]` || link.startsWith(`${prefix}|`)),
      properties, aliases: Array.isArray(properties.aliases) ? properties.aliases : properties.aliases == null ? [] : [properties.aliases],
      backlinkProperty: backlink?.property, backlink: backlink?.link,
      backlinkDisplayTitle: backlink?.link.includes('|') ? backlink.link.slice(backlink.link.lastIndexOf('|') + 1, -2) : '',
      newTarget: newPlan ? await absent.read(path) : 'Create missing notes is disabled. This destination remains an outgoing link.',
      existingTarget: vault.exists(path) ? projectedText : undefined });
  }
  const retiredTargets = [];
  for (const path of projected.changedPaths) if (!paths.has(path) && vault.exists(path)) {
    retiredTargets.push({ path, before: await vault.read(path), after: await projected.read(path) });
  }
  return { links, targets, collisions, retiredTargets };
}
