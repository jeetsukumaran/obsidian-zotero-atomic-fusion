import { updateNoteProperties, updateProperties, type Backlink } from './note';
import { type LinkedNoteInput, type LinkedNoteTarget } from './note-links';
import { PropertyOutput, PropertyProcessing, PropertyProcessingStopped } from './property-processing';
import type { Templates } from './templates';
import { TypedNoteResolver } from './typed-note-resolver';
import { LinkedNoteCreationCancelled, validateTypedNoteSettings, type PreparedTypedNote, type TypedNoteIntegration } from './typed-note-workflows';
import { renderBacklink } from './backlinks';
import { LinkRelationshipStore, type RelationshipTarget } from './link-relationships';
import { errorMessage, propertyName, type Json, type LinkedNoteProperty, type LinkedNoteSettings, type NoteLinkBinding, type NoteLinkMapping, type NoteOrigin, type VaultStore } from './types';

interface PropertyUpdate {
  properties: Record<string, Json>;
  backlink?: Backlink;
  bindingId: string;
  originId: string;
  failed: boolean;
  rules: LinkedNoteProperty[];
}
export interface LinkedNoteWrite {
  path: string;
  create: boolean;
  text: string;
  initialText: string;
  preparedNote?: PreparedTypedNote;
  updates: PropertyUpdate[];
  typeAssignment?: { property: string; value: string };
}

/** Preflight linked files before annotation writes; merge properties against current text at commit. */
export class LinkedNotes {
  private readonly typedResolver: TypedNoteResolver;

  constructor(private readonly vault: VaultStore, private readonly templates: Templates, private readonly typedNotes?: TypedNoteIntegration) {
    this.typedResolver = new TypedNoteResolver(vault, templates, typedNotes);
  }

  /** Check profile and rule syntax before writes; matched targets use the current type list. */
  async validateProfiles(profiles: NoteLinkBinding[], processing: PropertyProcessing): Promise<NoteLinkMapping[]> {
    const valid: NoteLinkMapping[] = [];
    for (const profile of await this.templates.resolveProfileBindings(profiles, processing)) {
      try {
        await this.typedResolver.validate(profile.linkedNote);
        valid.push(profile);
      } catch (error) { await processing.failure(error, `Metadata link profile “${profile.propertyName}”`); }
    }
    return valid;
  }

  /** Typed destinations are prepared by TNW even when no linked files will be written. */
  resolveTypedTarget(input: LinkedNoteInput): Promise<LinkedNoteTarget | undefined> {
    return this.typedResolver.resolve(input);
  }

  async prepare(targets: LinkedNoteTarget[], sourcePath: string, reservedPaths: ReadonlySet<string>, signal?: AbortSignal, processing = new PropertyProcessing()): Promise<LinkedNoteWrite[]> {
    if (!targets.length) return [];
    const writes = new Map<string, LinkedNoteWrite>();
    const profilePaths = new Set((await this.templates.profileStore.list()).map(entry => entry.path));
    const creationModes = new Map<string, LinkedNoteSettings['creationMode']>();
    for (const target of targets) {
      if (!target.settings.create || this.vault.exists(target.path)) continue;
      const previous = creationModes.get(target.path);
      if (previous && previous !== target.settings.creationMode) throw new Error(`Linked note ${target.path}: Profiles creating the same note must use the same creation method.`);
      creationModes.set(target.path, target.settings.creationMode);
    }
    for (const target of targets) {
      try {
        if (signal?.aborted) throw new LinkedNoteCreationCancelled();
        const settings = target.settings;
        const failures = processing.failures;
        const previous = writes.get(target.path);
        const exists = !!previous || this.vault.exists(target.path);
        if (!exists && !settings.create) continue;
        if (reservedPaths.has(target.path) || profilePaths.has(target.path)) throw new Error('The destination collides with a generated note, asset, or shared profile.');
        let typeAssignment = previous?.typeAssignment;
        if (!exists && settings.creationMode === 'template') {
          const client = this.typedNotes?.client();
          validateTypedNoteSettings(settings, client);
          if (settings.noteType) typeAssignment = { property: propertyName(client!.getNoteTypePropertyName()), value: settings.noteType };
        }
        if (previous?.create && settings.noteType && typeAssignment && settings.noteType !== typeAssignment.value) {
          throw new Error('Profiles creating the same linked note must assign the same type.');
        }
        const client = this.typedNotes?.client();
        const typeProperty = typeAssignment?.property ?? (client && settings.create && (settings.creationMode === 'typed-note-workflows' || settings.noteType)
          ? propertyName(client.getNoteTypePropertyName()) : undefined);
        const configuredRules = structuredClone(settings.properties);
        const output = await this.templates.renderPropertyRows(configuredRules, target.scope, undefined, processing,
          new PropertyOutput(new Set([typeProperty].filter((name): name is string => name !== undefined))), `Linked note ${target.path}, property`);
        const properties = output.values, rules = [...output.rules.values()];
        const backlink = settings.backlinkEnabled ? await renderBacklink(this.templates, settings.backlinkProperty, settings.backlinkDisplayTitle, target.scope,
          sourcePath, [...Object.keys(properties), ...(typeProperty ? [typeProperty] : [])], processing) : undefined;
        if (!exists && settings.creationMode === 'typed-note-workflows') {
          if (!target.preparedNote) throw new Error('Resolve the typed note destination before creating it.');
        }
        const initialText = previous?.initialText ?? (exists ? await this.vault.read(target.path) : settings.creationMode === 'typed-note-workflows' ? ''
          : await this.templates.renderTextSource(settings.source, settings.template, settings.templatePath, target.scope));
        const text = previous?.text ?? initialText;
        let updated = updateNoteProperties(text, properties, backlink, rules);
        if (typeAssignment) updated = updateNoteProperties(updated, { [typeAssignment.property]: typeAssignment.value });
        const update = { properties, backlink, rules, bindingId: target.bindingId, originId: target.scope.origin?.id ?? sourcePath,
          failed: processing.failures !== failures };
        writes.set(target.path, { path: target.path, create: previous?.create ?? !exists, text: updated,
          initialText, preparedNote: previous?.preparedNote ?? target.preparedNote,
          updates: [...(previous?.updates ?? []), update], typeAssignment });
      } catch (error) {
        if (error instanceof LinkedNoteCreationCancelled || error instanceof PropertyProcessingStopped) throw error;
        throw new Error(`Linked note ${target.path}: ${errorMessage(error)}`);
      }
    }
    return [...writes.values()];
  }

  async write(plan: LinkedNoteWrite): Promise<void> {
    try {
      if (plan.create && !this.vault.exists(plan.path)) {
        try {
          if (plan.preparedNote) await plan.preparedNote.create();
          else await this.vault.create(plan.path, plan.initialText);
        }
        catch (error) { if (!this.vault.exists(plan.path)) throw error; }
      }
      // Another writer may have created the destination since preparation. Its body takes precedence.
      const updates = plan.updates;
      const apply = (text: string): string => {
        const updated = updates.reduce((current, update) => updateNoteProperties(current, update.properties, undefined, update.rules), text);
        return plan.typeAssignment ? updateNoteProperties(updated, { [plan.typeAssignment.property]: plan.typeAssignment.value }) : updated;
      };
      const current = await this.vault.read(plan.path);
      if (apply(current) !== current) await this.vault.processFrontMatter(plan.path, properties => {
        for (const update of updates) updateProperties(properties, update.properties, undefined, update.rules);
        if (plan.typeAssignment) updateProperties(properties, { [plan.typeAssignment.property]: plan.typeAssignment.value });
      });
    } catch (error) {
      if (error instanceof LinkedNoteCreationCancelled) throw error;
      throw new Error(`Linked note ${plan.path}: ${errorMessage(error)}`);
    }
  }

  /** Commit targets, then reconcile successful generated relationships for the originating note. */
  async writeAll(plans: LinkedNoteWrite[], origin: NoteOrigin, bindingIds: string[], failedBindings: string[] = []): Promise<void> {
    const failed = new Set([...failedBindings, ...plans.flatMap(plan => plan.updates.filter(update => update.failed).map(update => update.bindingId))]);
    const groups = new Map(bindingIds.filter(id => !failed.has(id)).map(id => [id, [] as RelationshipTarget[]]));
    for (const plan of plans) {
      await this.write(plan);
      for (const update of plan.updates) if (update.backlink && !failed.has(update.bindingId)) {
        const edges = groups.get(update.bindingId) ?? [];
        edges.push({ path: plan.path, ...update.backlink }); groups.set(update.bindingId, edges);
      }
    }
    await new LinkRelationshipStore(this.vault).reconcile(origin, groups, [...failed]);
  }
}
