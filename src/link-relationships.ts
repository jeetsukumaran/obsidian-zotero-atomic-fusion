import { appendBacklinks, parseNote } from './note';
import { isObject, type Json, type NoteOrigin, type VaultStore } from './types';

export interface RelationshipTarget { path: string; property: string; link: string; }
export interface RecordedOrigin { origin: NoteOrigin; outgoing: Record<string, string[]>; }
interface Claim extends RelationshipTarget { inserted: boolean; }
interface Group { originID: string; bindingID: string; purpose: 'profiles' | 'citation'; links: string[]; }
interface State {
  version: 1;
  origins: Record<string, RecordedOrigin>;
  groups: Record<string, Group>;
  claims: Record<string, Claim>;
  pending?: { next: State; changes: Change[] };
}
interface Change { path: string; property: string; beforePresent: boolean; before: Json; after: string[]; }

const emptyState = (): State => ({ version: 1, origins: {}, groups: {}, claims: {} });
const key = (edge: RelationshipTarget): string => JSON.stringify([edge.path, edge.property, edge.link]);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function parseState(text?: string): State {
  if (text === undefined) return emptyState();
  const state: unknown = JSON.parse(text);
  if (!isObject(state) || state.version !== 1 || !isObject(state.origins) || !isObject(state.groups) || !isObject(state.claims)) {
    throw new Error('The generated link records are invalid. Restore link-relationships.json before applying profiles.');
  }
  for (const claim of Object.values(state.claims)) {
    if (!isObject(claim) || typeof claim.path !== 'string' || typeof claim.property !== 'string' || typeof claim.link !== 'string' || typeof claim.inserted !== 'boolean') throw new Error('Invalid generated link record.');
  }
  for (const group of Object.values(state.groups)) {
    if (!isObject(group) || typeof group.originID !== 'string' || typeof group.bindingID !== 'string' || !['profiles', 'citation'].includes(String(group.purpose)) || !Array.isArray(group.links) || group.links.some(link => typeof link !== 'string')) throw new Error('Invalid generated link group.');
  }
  for (const record of Object.values(state.origins)) {
    if (!isObject(record) || !isObject(record.origin) || typeof record.origin.id !== 'string' || typeof record.origin.vaultNotePath !== 'string'
      || typeof record.origin.recordID !== 'string' || !isObject(record.outgoing)) throw new Error('Invalid generated note record.');
  }
  if (state.pending !== undefined) {
    if (!isObject(state.pending) || !Array.isArray(state.pending.changes)) throw new Error('Invalid pending generated link update.');
    parseState(JSON.stringify(state.pending.next));
    for (const change of state.pending.changes) {
      if (!isObject(change) || typeof change.path !== 'string' || typeof change.property !== 'string' || typeof change.beforePresent !== 'boolean'
        || !Array.isArray(change.after) || change.after.some(value => typeof value !== 'string')) throw new Error('Invalid pending backlink change.');
    }
  }
  return state as unknown as State;
}

/** Persist generated edges separately from display text, preserving unowned frontmatter values. */
export class LinkRelationshipStore {
  constructor(private readonly vault: VaultStore) {}

  private async replace(expected: string | undefined, state: State): Promise<void> {
    await this.vault.processLinkState(current => {
      if (current !== expected) throw new Error('Generated link records changed during this operation. Apply the profiles again.');
      return JSON.stringify(state);
    });
  }

  private async recover(text: string | undefined, state: State): Promise<State> {
    if (!state.pending) return state;
    for (const change of state.pending.changes) {
      if (!this.vault.exists(change.path)) continue;
      const apply = (properties: Record<string, unknown>): void => {
        const present = Object.hasOwn(properties, change.property), value = present ? properties[change.property] : undefined;
        const before = appendBacklinks(change.before, [], change.property);
        const removed = new Set(before.filter(link => !change.after.includes(link)));
        const added = change.after.filter(link => !before.includes(link));
        const current = appendBacklinks(value, [], change.property);
        // Concurrent/manual changes remain untouched except exact generated values being retired.
        if (present !== change.beforePresent || present && !same(value, change.before)) {
          for (const claim of Object.values(state.pending!.next.claims)) {
            if (claim.path === change.path && claim.property === change.property && added.includes(claim.link) && current.includes(claim.link)) claim.inserted = false;
          }
        }
        const result = [...new Set([...current.filter(link => !removed.has(link)), ...added])];
        if (present && same(value, result)) return;
        Object.defineProperty(properties, change.property, { value: result, enumerable: true, writable: true, configurable: true });
      };
      const current = (parseNote(await this.vault.read(change.path)).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, unknown>;
      const projected = structuredClone(current);
      apply(projected);
      if (same(current, projected)) continue;
      await this.vault.processFrontMatter(change.path, apply);
    }
    const next = state.pending.next;
    await this.replace(text, next);
    return next;
  }

  private async read(): Promise<{ text: string | undefined; state: State }> {
    let text = await this.vault.readLinkState();
    let state = parseState(text);
    if (state.pending) { state = await this.recover(text, state); text = JSON.stringify(state); }
    return { text, state };
  }

  async origins(): Promise<RecordedOrigin[]> { return Object.values((await this.read()).state.origins); }

  async bindingIds(origin: NoteOrigin): Promise<string[]> {
    return Object.values((await this.read()).state.groups).filter(group => group.originID === origin.id).map(group => group.bindingID);
  }

  async rememberOrigin(origin: NoteOrigin, outgoing: Record<string, string[]>): Promise<void> {
    const { text, state } = await this.read();
    const record = { origin, outgoing };
    if (same(state.origins[origin.id], record)) return;
    Object.defineProperty(state.origins, origin.id, { value: record, enumerable: true, writable: true, configurable: true });
    await this.replace(text, state);
  }

  /** Replace only successful binding results; failures retain their previously generated edges. */
  async reconcile(origin: NoteOrigin, incoming: Map<string, RelationshipTarget[]>, failedBindings: string[] = [], purpose: Group['purpose'] = 'profiles'): Promise<void> {
    const { text, state } = await this.read();
    const next = structuredClone(state), failed = new Set(failedBindings);
    for (const [id, group] of Object.entries(next.groups)) {
      if (group.originID === origin.id && group.purpose === purpose && !failed.has(group.bindingID)) delete next.groups[id];
    }
    const newEdges = new Map<string, RelationshipTarget>();
    for (const [bindingID, edges] of incoming) {
      if (failed.has(bindingID)) continue;
      const links = [...new Set(edges.map(edge => { const id = key(edge); newEdges.set(id, edge); return id; }))];
      next.groups[JSON.stringify([purpose, origin.id, bindingID])] = { originID: origin.id, bindingID, purpose, links };
    }
    if (!Object.hasOwn(next.origins, origin.id)) next.origins[origin.id] = { origin, outgoing: {} };
    const retained = new Set(Object.values(next.groups).flatMap(group => group.links));
    const changes = new Map<string, Change>();
    const changeFor = async (edge: RelationshipTarget): Promise<Change> => {
      const id = JSON.stringify([edge.path, edge.property]);
      let change = changes.get(id);
      if (!change) {
        const properties = (parseNote(await this.vault.read(edge.path)).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json>;
        const beforePresent = Object.hasOwn(properties, edge.property), before = beforePresent ? properties[edge.property]! : null;
        change = { path: edge.path, property: edge.property, beforePresent, before, after: appendBacklinks(before, [], edge.property) };
        changes.set(id, change);
      }
      return change;
    };
    for (const [id, claim] of Object.entries(state.claims)) {
      if (retained.has(id)) continue;
      delete next.claims[id];
      if (!claim.inserted || !this.vault.exists(claim.path)) continue;
      const change = await changeFor(claim);
      change.after = change.after.filter(link => link !== claim.link);
    }
    for (const [id, edge] of newEdges) {
      if (!this.vault.exists(edge.path)) continue;
      const change = await changeFor(edge);
      const present = change.after.includes(edge.link);
      next.claims[id] = { ...edge, inserted: state.claims[id]?.inserted ?? !present };
      if (!present) change.after.push(edge.link);
    }
    const mutations = [...changes.values()].filter(change => !same(appendBacklinks(change.before, [], change.property), change.after));
    if (!mutations.length) { if (!same(state, next)) await this.replace(text, next); return; }
    // A durable journal lets a retry finish the same property changes after interruption.
    const staged = { ...state, pending: { next, changes: mutations } };
    await this.replace(text, staged);
    await this.recover(JSON.stringify(staged), staged);
  }
}
