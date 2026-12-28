import { describe, expect, it } from 'vitest';
import { LinkRelationshipStore, type RelationshipTarget } from '../src/link-relationships';
import { parseNote } from '../src/note';
import type { NoteOrigin } from '../src/types';
import { MemoryVault } from './fixtures';

const origin: NoteOrigin = { id: 'annotation:one', recordID: 'one', kind: 'annotation', vaultNotePath: 'Annotations/one.md', title: 'One', backlinkProperty: 'reference-annotations' };
const edge = (link = '[[Annotations/one|supports (key)]]', path = 'Classifiers/Concept/foo.md', property = 'reference-annotations'): RelationshipTarget => ({ path, property, link });
function setup(text = '# My body') {
  const vault = new MemoryVault(), relationships = new LinkRelationshipStore(vault);
  vault.files.set(edge().path, text);
  const apply = (edges: RelationshipTarget[], id = 'relationship', from = origin) => relationships.reconcile(from, new Map([[id, edges]]));
  const properties = async (path = edge().path) => parseNote(await vault.read(path)).document.toJS() as Record<string, unknown>;
  return { vault, relationships, apply, properties };
}

describe('generated relationship ownership', () => {
  it('replaces a generated predicate and retains unrelated manual backlinks and body', async () => {
    const { vault, apply, properties } = setup('---\nreference-annotations: ["[[Manual]]"]\ncustom: mine\n---\n# My body');
    await apply([edge()]);
    await apply([edge('[[Annotations/one|contradicts (key)]]')]);
    expect(await properties()).toEqual({ custom: 'mine', 'reference-annotations': ['[[Manual]]', '[[Annotations/one|contradicts (key)]]'] });
    expect(parseNote(await vault.read(edge().path)).body).toBe('# My body');
    const writes = vault.writes;
    await apply([edge('[[Annotations/one|contradicts (key)]]')]);
    expect(vault.writes).toBe(writes);
  });

  it('does not claim or remove an identical preexisting manual backlink', async () => {
    const { apply, properties } = setup(`---\nreference-annotations: '${edge().link}'\n---\n# Body`);
    await apply([edge()]); await apply([]);
    expect((await properties())['reference-annotations']).toBe(edge().link);
  });

  it('retains a shared edge until all originating records release it', async () => {
    const { apply, properties } = setup();
    const other = { ...origin, id: 'annotation:two', recordID: 'two' };
    await apply([edge()]); await apply([edge()], 'relationship', other);
    await apply([]);
    expect((await properties())['reference-annotations']).toEqual([edge().link]);
    await apply([], 'relationship', other);
    expect((await properties())['reference-annotations']).toEqual([]);
  });

  it('retains distinct predicates and deduplicates coincident relationships', async () => {
    const { relationships, properties } = setup();
    const contradicts = edge('[[Annotations/one|contradicts (key)]]');
    await relationships.reconcile(origin, new Map([['one', [edge(), edge()]], ['two', [edge(), contradicts]]]));
    expect((await properties())['reference-annotations']).toEqual([edge().link, contradicts.link]);
    await relationships.reconcile(origin, new Map([['two', [edge(), contradicts]]]));
    expect((await properties())['reference-annotations']).toEqual([edge().link, contradicts.link]);
  });

  it('cleans the old target and property after a destination change', async () => {
    const { vault, apply, properties } = setup();
    const next = edge('[[Annotations/renamed|supports (key)]]', 'Classifiers/Concept/bar.md', 'related');
    vault.files.set(next.path, '# Another body');
    await apply([edge()]); await apply([next]);
    expect((await properties())['reference-annotations']).toEqual([]);
    expect(await properties(next.path)).toEqual({ related: [next.link] });
  });

  it('keeps prior edges when a relationship failed and removes them when it is deleted', async () => {
    const { relationships, apply, properties } = setup();
    await apply([edge()]);
    await relationships.reconcile(origin, new Map([['relationship', []]]), ['relationship']);
    expect((await properties())['reference-annotations']).toEqual([edge().link]);
    await relationships.reconcile(origin, new Map());
    expect((await properties())['reference-annotations']).toEqual([]);
  });

  it('does not rewrite a manually replaced scalar when retiring an absent edge', async () => {
    const { vault, apply, properties } = setup();
    await apply([edge()]);
    vault.files.set(edge().path, '---\nreference-annotations: manual replacement\n---\nManual body');
    const writes = vault.writes;
    await apply([]);
    expect((await properties())['reference-annotations']).toBe('manual replacement');
    expect(vault.writes).toBe(writes);
  });

  it('keeps classification and corresponding citation relationships independent', async () => {
    const { relationships, apply, properties } = setup();
    await apply([edge()]);
    const citationEdge = edge('[[Annotations/one]]', edge().path, 'related');
    await relationships.reconcile(origin, new Map([['corresponding', [citationEdge]]]), [], 'citation');
    await apply([]);
    expect(await properties()).toEqual({ 'reference-annotations': [], related: [citationEdge.link] });
  });

  it('recovers a durable pending write after interruption without duplicating links', async () => {
    const { vault, apply, relationships, properties } = setup();
    const original = vault.processFrontMatter.bind(vault);
    vault.processFrontMatter = async () => { throw new Error('Interrupted'); };
    await expect(apply([edge()])).rejects.toThrow('Interrupted');
    expect(JSON.parse(vault.linkState!).pending).toBeDefined();
    vault.processFrontMatter = original;
    await relationships.origins();
    expect((await properties())['reference-annotations']).toEqual([edge().link]);
    expect(JSON.parse(vault.linkState!).pending).toBeUndefined();
    const writes = vault.writes;
    await apply([edge()]);
    expect(vault.writes).toBe(writes);
  });

  it('retains generated ownership after note changes succeed but the final journal commit fails', async () => {
    const { vault, apply, relationships, properties } = setup();
    const save = vault.processLinkState.bind(vault);
    let commits = 0;
    vault.processLinkState = async update => {
      if (++commits === 2) throw new Error('Final journal commit interrupted');
      await save(update);
    };
    await expect(apply([edge()])).rejects.toThrow('Final journal commit interrupted');
    expect((await properties())['reference-annotations']).toEqual([edge().link]);
    expect(JSON.parse(vault.linkState!).pending).toBeDefined();
    vault.processLinkState = save;
    // Another edit after interruption must not turn the journal's generated addition into a manual claim.
    await vault.processFrontMatter(edge().path, frontmatter => { frontmatter['reference-annotations'] = [edge().link, '[[Manual]]']; });
    await relationships.origins();
    await apply([]);
    expect((await properties())['reference-annotations']).toEqual(['[[Manual]]']);
    expect(JSON.parse(vault.linkState!).pending).toBeUndefined();
  });

  it('preserves concurrent manual changes while recovering a pending replacement', async () => {
    const { vault, apply, relationships, properties } = setup();
    await apply([edge()]);
    const replacement = edge('[[Annotations/one|new label]]');
    const original = vault.processFrontMatter.bind(vault);
    vault.processFrontMatter = async () => { throw new Error('Interrupted'); };
    await expect(apply([replacement])).rejects.toThrow('Interrupted');
    vault.files.set(edge().path, `---\nreference-annotations: ['${edge().link}', '[[Concurrent]]']\n---\nNew body`);
    vault.processFrontMatter = original;
    await relationships.origins();
    expect((await properties())['reference-annotations']).toEqual(['[[Concurrent]]', replacement.link]);
    expect(parseNote(await vault.read(edge().path)).body).toBe('New body');
  });

  it('stores the actual originating path and outgoing properties independently of display labels', async () => {
    const { relationships } = setup();
    const moved = { ...origin, vaultNotePath: 'Overrides/one.md' };
    await relationships.rememberOrigin(moved, { concepts: ['[[Classifiers/Concept/foo|foo]]'] });
    expect(await relationships.origins()).toEqual([{ origin: moved, outgoing: { concepts: ['[[Classifiers/Concept/foo|foo]]'] } }]);
  });

  it('does not claim an identical manual addition made after journaling but before committing', async () => {
    const { vault, apply, properties } = setup();
    const save = vault.processLinkState.bind(vault);
    vault.processLinkState = async update => {
      await save(update);
      if (JSON.parse(vault.linkState!).pending) vault.files.set(edge().path, `---\nreference-annotations: ['${edge().link}']\n---\nManual body`);
    };
    await apply([edge()]);
    vault.processLinkState = save;
    await apply([]);
    expect((await properties())['reference-annotations']).toEqual([edge().link]);
    expect(vault.writes).toBe(0);
  });

  it('does not mutate target files when its persistent records are corrupt', async () => {
    const { vault, apply } = setup();
    vault.linkState = '{"version":0}';
    await expect(apply([edge()])).rejects.toThrow('invalid');
    expect(vault.writes).toBe(0);
  });
});
