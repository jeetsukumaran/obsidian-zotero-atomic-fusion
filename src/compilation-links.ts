import { noteOrigin } from './backlinks';
import { LinkRelationshipStore } from './link-relationships';
import { LinkedNotes, type LinkedNoteWrite } from './linked-notes';
import { resolveNoteLinks } from './note-links';
import type { PropertyProcessing } from './property-processing';
import type { Templates } from './templates';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, type AnnotationContext, type CommentContext, type NoteLinkBinding, type NoteOrigin, type VaultStore } from './types';

interface CompilationMemberLinks {
  origin: NoteOrigin;
  outgoing: Record<string, string[]>;
  writes: LinkedNoteWrite[];
  bindings: string[];
  failedBindings: string[];
}
export interface CompilationLinkPlan {
  properties: Record<string, string[]>;
  members: CompilationMemberLinks[];
}

/** Resolve each included record against the actual compilation, then merge outgoing properties. */
export class CompilationLinks {
  private readonly linked: LinkedNotes;
  private readonly relationships: LinkRelationshipStore;
  constructor(vault: VaultStore, private readonly templates: Templates, private readonly bindings: NoteLinkBinding[],
    private readonly processing: PropertyProcessing, typedNotes?: TypedNoteIntegration) {
    this.linked = new LinkedNotes(vault, templates, typedNotes);
    this.relationships = new LinkRelationshipStore(vault);
  }

  async prepare(contexts: Array<AnnotationContext | CommentContext>, path: string, title: string,
    reserved: ReadonlySet<string>, signal?: AbortSignal): Promise<CompilationLinkPlan> {
    const profiles = await this.linked.validateProfiles(this.bindings, this.processing);
    const properties = new Map<string, Set<string>>(), members: CompilationMemberLinks[] = [];
    const resolved = [];
    for (const context of new Map(contexts.map(context => [context.zt.stableID, context])).values()) {
      const origin = noteOrigin(context, path, 'compilation', title);
      const links = await resolveNoteLinks(profiles, { ...context, origin }, (text, scope) => this.templates.renderText(text, scope),
        target => this.linked.resolveTypedTarget(target), this.processing, signal);
      for (const [property, values] of links.properties) {
        const combined = properties.get(property) ?? new Set<string>();
        values.forEach(value => combined.add(value)); properties.set(property, combined);
      }
      resolved.push({ origin, links });
    }
    const combinedWrites = await this.linked.prepare(resolved.flatMap(entry => entry.links.targets), path, reserved, signal, this.processing);
    for (const { origin, links } of resolved) {
      const writes = combinedWrites.flatMap(write => {
        const updates = write.updates.filter(update => update.originId === origin.id);
        return updates.length ? [{ ...write, updates }] : [];
      });
      members.push({ origin, writes, outgoing: Object.fromEntries(links.properties),
        bindings: profiles.map(profile => profile.id).filter(id => !links.failedBindings.has(id)),
        failedBindings: this.bindings.map(binding => binding.id).filter(id => !profiles.some(profile => profile.id === id) || links.failedBindings.has(id)) });
    }
    return { properties: Object.fromEntries([...properties].map(([name, values]) => [name, [...values]])), members };
  }

  /** Call only after the compilation file has been created successfully. */
  async write(plan: CompilationLinkPlan): Promise<string[]> {
    // Record every included item before target writes so a failed target remains retryable.
    for (const member of plan.members) await this.relationships.rememberOrigin(member.origin, member.outgoing);
    const errors: string[] = [];
    for (const member of plan.members) try {
      await this.linked.writeAll(member.writes, member.origin, member.bindings, member.failedBindings);
    } catch (error) {
      if (error instanceof LinkedNoteCreationCancelled) throw error;
      errors.push(`${member.origin.recordID}: ${errorMessage(error)}`);
    }
    return errors;
  }
}
