import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { noteOrigin } from '../src/backlinks';
import { defaultLinkProfile, defaultNoteLinkBinding, LinkProfileStore, linkProfilePreset, parseLinkProfile, resolveLinkProfileDefinition, serializeLinkProfile } from '../src/link-profiles';
import { evaluateProfileMatches } from '../src/link-profile-evaluator';
import { evaluateLinkProfileExpression } from '../src/link-profile-expression';
import { previewLinkProfile } from '../src/link-profile-preview';
import { resolveNoteLinks } from '../src/note-links';
import { PropertyProcessing } from '../src/property-processing';
import { Templates } from '../src/templates';
import { LinkedNotes } from '../src/linked-notes';
import { parseNote } from '../src/note';
import type { NoteLinkBinding } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

function example(tag = '~Concept > foo bar : predicate') {
  const vault = new MemoryVault(), profile = linkProfilePreset('classifier');
  const binding: NoteLinkBinding = { ...defaultNoteLinkBinding(), propertyName: 'classifiers', profileId: profile.id, profilePath: 'Profiles/Classifier.md' };
  const context = fixture().catalog.annotations[0]!;
  context.annotation.tags = { raw: [{ tag }], list: [tag], string: tag };
  context.reference.citationKey = 'author1821foobar';
  context.origin = noteOrigin(context, 'References/Annotations/foo bar.md');
  return { vault, profile, binding, context };
}

const stop = () => new PropertyProcessing('stop');

describe('shared vault link profiles', () => {
  it('keeps Template defaults independent of typed note availability and serializes body separately', () => {
    const profile = defaultLinkProfile();
    expect(profile.linkedNote).toMatchObject({ create: true, creationMode: 'template', noteType: '', backlinkEnabled: true, backlinkProperty: '{{ origin.backlinkProperty }}' });
    expect(profile.linkedNote).not.toHaveProperty('update');
    profile.linkedNote.template = '# {{ targetTitle }}\nLiteral {{ content }}\n';
    const text = serializeLinkProfile(profile);
    expect(parseLinkProfile(text)).toEqual(profile);
    expect(parseNote(text).document.getIn(['zaf-link-profile', 'linkedNote', 'template'])).toBeUndefined();
  });

  it('shares one definition across note kinds, resolves moved files by ID, and snapshots each operation', async () => {
    const { vault, profile, binding } = example();
    await new LinkProfileStore(vault).save(binding.profilePath, profile);
    const first = new LinkProfileStore(vault);
    const citation = { ...binding, id: 'citation-binding', source: 'reference-tags' as const };
    expect((await first.resolve(citation)).baseDirectory).toBe('Classifiers');
    profile.baseDirectory = 'Changed';
    vault.files.delete(binding.profilePath);
    vault.files.set('Moved/Profile.md', serializeLinkProfile(profile));
    expect((await first.resolve(binding)).baseDirectory).toBe('Classifiers');
    const next = new LinkProfileStore(vault);
    expect((await next.load(binding)).path).toBe('Moved/Profile.md');
    expect((await next.resolve(citation)).baseDirectory).toBe('Changed');
    expect((await next.resolve(binding)).baseDirectory).toBe('Changed');
  });

  it('diagnoses duplicate IDs, deleted files, malformed YAML, and invalid referenced definitions', async () => {
    const { vault, profile, binding } = example();
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    vault.files.set('Duplicate.md', serializeLinkProfile(profile));
    await expect(new LinkProfileStore(vault).load(binding)).rejects.toThrow('Duplicate link profile identifier');
    vault.files.clear();
    await expect(new LinkProfileStore(vault).load(binding)).rejects.toThrow('missing');
    vault.files.set(binding.profilePath, '---\nzaf-link-profile: [\n---\n');
    const invalid = new LinkProfileStore(vault);
    expect(await invalid.list()).toEqual([]);
    expect(invalid.diagnostics).toHaveLength(1);
    await expect(invalid.load(binding)).rejects.toThrow('Invalid note frontmatter');
    vault.files.set(binding.profilePath, serializeLinkProfile(profile).replace('input: tag', 'input: unsupported'));
    await expect(new LinkProfileStore(vault).load(binding)).rejects.toThrow('input kind');
  });

  it('guards concurrent edits and refuses to replace ordinary body template notes', async () => {
    const { vault, profile, binding } = example();
    const store = new LinkProfileStore(vault);
    await store.save(binding.profilePath, profile);
    await store.load(binding);
    const original = await vault.read(binding.profilePath);
    vault.files.set(binding.profilePath, original + '\nExternal edit');
    profile.name = 'Edited name';
    await expect(store.save(binding.profilePath, profile, original)).rejects.toThrow('changed while editing');
    vault.files.set('Body.md', '# Ordinary template');
    await expect(new LinkProfileStore(vault).save('Body.md', { ...profile, id: crypto.randomUUID() })).rejects.toThrow('does not contain');
    expect(await vault.read('Body.md')).toBe('# Ordinary template');
  });

  it('does not render YAML as Liquid and keeps reserved configuration out of initialized targets', async () => {
    const { vault, profile, binding, context } = example();
    profile.name = '{{ reference.title }}';
    profile.linkedNote.template = '# {{ targetTitle }}';
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const templates = new Templates(vault);
    const loaded = await templates.profileStore.load(binding);
    expect(loaded.profile.name).toBe('{{ reference.title }}');
    const links = await resolveNoteLinks([await templates.profileStore.resolve(binding)], context, (text, scope) => templates.renderText(text, scope), undefined, stop());
    const linked = new LinkedNotes(vault, templates);
    const plans = await linked.prepare(links.targets, context.origin!.vaultNotePath, new Set(), undefined, stop());
    expect(plans[0]!.text).not.toContain('zaf-link-profile');
    expect(plans[0]!.text).toContain('# foo bar');
  });

  it('supports separate existing body files and keeps their source content intact', async () => {
    const { vault, profile, binding, context } = example();
    profile.linkedNote.source = 'file'; profile.linkedNote.templatePath = 'Templates/body.md';
    vault.files.set('Templates/body.md', '# Body {{ targetTitle }}\n{{ reference.key }}');
    const result = await previewLinkProfile(vault, profile, binding, context);
    expect(result.targets[0]!.newTarget).toContain('# Body foo bar\nPARENT01');
    expect(await vault.read('Templates/body.md')).toBe('# Body {{ targetTitle }}\n{{ reference.key }}');
    expect(vault.writes).toBe(0);
  });

  it('keeps unrelated unreadable Markdown out of a selected profile load', async () => {
    const { vault, profile, binding } = example();
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    vault.files.set('Unreadable.md', 'Unavailable');
    const read = vault.read.bind(vault);
    vault.read = async path => { if (path === 'Unreadable.md') throw new Error('Read denied'); return read(path); };
    const store = new LinkProfileStore(vault);
    expect((await store.load(binding)).profile.id).toBe(profile.id);
    expect(store.diagnostics).toEqual([{ path: 'Unreadable.md', message: 'Read denied' }]);
    await expect(store.load({ ...binding, profileId: 'missing', profilePath: 'Unreadable.md' })).rejects.toThrow('Read denied');
  });

  it('rejects duplicate binding identities through generation preflight and direct template rendering', async () => {
    const { vault, profile, binding, context } = example();
    vault.files.set(binding.profilePath, serializeLinkProfile(profile));
    const templates = new Templates(vault), linked = new LinkedNotes(vault, templates);
    const bindings = [binding, { ...binding, propertyName: 'other-links' }];
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(linked.validateProfiles(bindings, stop())).rejects.toThrow('distinct identifiers');
    const settings = defaultSettings(); settings.annotationNoteLinks = bindings;
    await expect(templates.annotationNoteLinks(settings, context, undefined, stop())).rejects.toThrow('distinct identifiers');
    expect(vault.writes).toBe(0); warning.mockRestore();
  });

  it('rejects mismatched input kinds and obsolete saved full mappings', () => {
    const { profile, binding } = example();
    expect(() => resolveLinkProfileDefinition(profile, { ...binding, source: 'reference-collections' })).toThrow('accepts tag inputs');
    expect(() => parseLinkProfile(serializeLinkProfile(profile).replace('create: true', 'create: true\n    update: true'))).toThrow('no longer have an update');
  });
});

describe('profile expressions and presets', () => {
  it.each([
    ['~Concept > foo bar : predicate', 'author1821foobar', 'predicate (author1821foobar)'],
    ['~Concept > foo bar', 'author1821foobar', '(author1821foobar)'],
    ['~Concept > foo bar : first : second', '', 'first : second (PARENT01)'],
  ])('renders classifier %s through the production preview and preserves existing prose', async (input, citationKey, label) => {
    const { vault, profile, binding, context } = example(input);
    context.reference.citationKey = citationKey;
    vault.files.set('Classifiers/Concept/foo bar.md', '---\naliases: [Earlier]\nprivate: keep\n---\nUser prose  \n');
    const result = await previewLinkProfile(vault, profile, binding, context);
    expect(result.targets).toHaveLength(1);
    expect(result.targets[0]).toMatchObject({ path: 'Classifiers/Concept/foo bar.md', title: 'foo bar', aliases: ['Earlier', 'foo bar'],
      backlinkProperty: 'reference-annotations', backlink: `[[References/Annotations/foo bar|${label}]]`, backlinkDisplayTitle: label });
    expect(parseNote(result.targets[0]!.newTarget).document.toJS()).toMatchObject({ title: 'foo bar', aliases: ['foo bar'] });
    expect(result.targets[0]!.existingTarget).toContain('User prose  \n');
    expect(vault.writes).toBe(0);
  });

  it('treats replacements and captures as literal data with native numeric and named replacement syntax', async () => {
    const { vault, profile, binding, context } = example('~Concept > {{ reference.title }} : predicate');
    profile.expression.replacements = [{ name: 'replacement', replacement: '$<name> ($1)' }];
    profile.linkedNote.properties.push({ name: 'replacement', type: 'text', template: '{{ match.values.replacement }}' });
    const result = await previewLinkProfile(vault, profile, binding, context);
    expect(result.targets[0]!.title).toBe('{{ reference.title }}');
    expect(result.targets[0]!.properties.replacement).toBe('{{ reference.title }} (Concept)');
    expect(result.targets[0]!.newTarget).not.toContain('The evolution of island diversity');
  });

  it('uses matches only, filters before evaluating, and rejects blank classifier components', async () => {
    for (const input of ['ordinary', '~ > name', '~Concept >   ']) {
      const { vault, profile, binding, context } = example(input);
      expect((await previewLinkProfile(vault, profile, binding, context)).targets).toEqual([]);
    }
    const profile = linkProfilePreset('classifier');
    expect(evaluateLinkProfileExpression({ values: [{ name: '~Concept > keep' }, { name: '~Concept > omit' }],
      expression: profile.expression, inclusionPatterns: ['~Concept'], exclusionPatterns: ['omit'] }).map(value => value?.groups.name)).toEqual(['keep', undefined]);
  });

  it('distinguishes component sanitization from explicit hierarchical paths and reports collisions', async () => {
    const { vault, binding, context } = example('a/b');
    const plain = linkProfilePreset('plain-tag'), hierarchy = linkProfilePreset('hierarchical-tag');
    expect((await previewLinkProfile(vault, plain, binding, context)).targets[0]!.path).toBe('Topics/a-b.md');
    expect((await previewLinkProfile(vault, hierarchy, binding, context)).targets[0]!.path).toBe('Topics/a/b.md');
    context.annotation.tags.raw = [{ tag: 'a/b' }, { tag: 'a:b' }];
    expect((await previewLinkProfile(vault, plain, binding, context)).collisions).toEqual(['Topics/a-b.md']);
  });

  it('preserves repeated collection leaf names in distinct hierarchy destinations', async () => {
    const { vault, binding, context } = example();
    context.collections = [{ name: 'Leaf', fullPathName: 'One/Leaf' }, { name: 'Leaf', fullPathName: 'Two/Leaf' }];
    const profile = linkProfilePreset('collection');
    const result = await previewLinkProfile(vault, profile, { ...binding, source: 'reference-collections' }, context);
    expect(result.targets.map(target => target.path)).toEqual(['Collections/One/Leaf.md', 'Collections/Two/Leaf.md']);
  });

  it('stores an edited preset target title in the title, aliases, and initial body while preserving the forward display', async () => {
    const { vault, profile, binding, context } = example('~Method > Event-study analysis : tests parallel trends');
    profile.linkedNote.titleTemplate = 'Event studies for policy evaluation';
    const templates = new Templates(vault), linked = new LinkedNotes(vault, templates);
    const links = await resolveNoteLinks([resolveLinkProfileDefinition(profile, binding)], context,
      (text, scope) => templates.renderText(text, scope), undefined, stop());
    const plans = await linked.prepare(links.targets, context.origin!.vaultNotePath, new Set(), undefined, stop());
    await linked.writeAll(plans, context.origin!, [binding.id]);
    const target = parseNote(await vault.read('Classifiers/Method/Event-study analysis.md'));
    expect(target.document.toJS()).toMatchObject({ title: 'Event studies for policy evaluation', aliases: ['Event studies for policy evaluation'] });
    expect(target.body.trim()).toBe('# Event studies for policy evaluation');
    expect(links.properties.get('classifiers')).toEqual(['[[Classifiers/Method/Event-study analysis|Event-study analysis]]']);
  });

  it('keeps target title and forward display independent in Template and Typed Note modes', async () => {
    const { vault, profile, binding, context } = example();
    profile.titleTemplate = 'Forward label'; profile.linkedNote.titleTemplate = 'Target title';
    const template = await previewLinkProfile(vault, profile, binding, context);
    expect(template.targets[0]!.title).toBe('Target title');
    expect(template.targets[0]!.properties).toMatchObject({ title: 'Target title', aliases: ['Target title'] });
    expect(template.targets[0]!.forwardLinks).toEqual(['[[Classifiers/Concept/foo bar|Forward label]]']);
    profile.linkedNote.creationMode = 'typed-note-workflows'; profile.linkedNote.noteType = 'Concept';
    const create = vi.fn(async () => ({ path: 'Native/Target title.md' }));
    const typed = await previewLinkProfile(vault, profile, binding, context, {
      client: () => ({ getNoteTypes: () => ['Concept'], getNoteTypePropertyName: () => 'type', prepareNote: async () => ({ path: 'Native/Target title.md', create }) }),
      chooseUnmatched: async () => undefined,
    });
    expect(typed.targets[0]).toMatchObject({ path: 'Native/Target title.md', title: 'Target title', forwardLinks: ['[[Native/Target title|Forward label]]'],
      properties: { title: 'Target title', aliases: ['Target title'] } });
    expect(create).not.toHaveBeenCalled(); expect(vault.writes).toBe(0);
  });

  it('uses the native mapping title for preset title and aliases when a rule replaces the title template', async () => {
    const { vault, profile, binding, context } = example();
    profile.linkedNote.creationMode = 'typed-note-workflows'; profile.linkedNote.typeSource = 'inline';
    profile.linkedNote.titleTemplate = 'Unused title';
    profile.linkedNote.typeMappings = "- pattern: '^~Concept > (.+) : predicate$'\n  type: Concept\n  title: 'Mapped $1'";
    const create = vi.fn(async () => ({ path: 'Native/Mapped foo bar.md' }));
    const result = await previewLinkProfile(vault, profile, binding, context, {
      client: () => ({ getNoteTypes: () => ['Concept'], getNoteTypePropertyName: () => 'type',
        prepareNote: async () => ({ path: 'Native/Mapped foo bar.md', create }) }),
      chooseUnmatched: async () => undefined,
    });
    expect(result.targets[0]).toMatchObject({ title: 'Mapped foo bar', properties: { title: 'Mapped foo bar', aliases: ['Mapped foo bar'] },
      forwardLinks: ['[[Native/Mapped foo bar|foo bar]]'] });
    expect(create).not.toHaveBeenCalled(); expect(vault.writes).toBe(0);
  });

  it('previews generated label replacement and retired destinations with the same ledger rules as generation', async () => {
    const { vault, profile, binding, context } = example();
    const templates = new Templates(vault), linked = new LinkedNotes(vault, templates);
    const apply = async () => {
      const links = await resolveNoteLinks([resolveLinkProfileDefinition(profile, binding)], context,
        (text, scope) => templates.renderText(text, scope), undefined, stop());
      const plans = await linked.prepare(links.targets, context.origin!.vaultNotePath, new Set(), undefined, stop());
      await linked.writeAll(plans, context.origin!, [binding.id]);
    };
    profile.linkedNote.backlinkDisplayTitle = 'Old label'; await apply();
    const target = 'Classifiers/Concept/foo bar.md';
    const before = await vault.read(target), state = await vault.readLinkState(), writes = vault.writes;
    profile.linkedNote.backlinkDisplayTitle = 'New label';
    const preview = await previewLinkProfile(vault, profile, binding, context);
    expect(preview.targets[0]!.properties['reference-annotations']).toEqual(['[[References/Annotations/foo bar|New label]]']);
    expect(await vault.read(target)).toBe(before); expect(await vault.readLinkState()).toBe(state); expect(vault.writes).toBe(writes);
    await apply();
    expect(parseNote(await vault.read(target)).document.toJS()).toEqual(preview.targets[0]!.properties);
    profile.pathTemplate = 'New destination';
    const moved = await previewLinkProfile(vault, profile, binding, context);
    expect(moved.retiredTargets).toHaveLength(1);
    expect(moved.retiredTargets[0]!.path).toBe(target);
    expect(parseNote(moved.retiredTargets[0]!.after).document.toJS()).toMatchObject({ 'reference-annotations': [] });
  });

  it('keeps disabled backlink expressions unevaluated in preview and keeps blank typed forward labels empty', async () => {
    const { vault, profile, binding, context } = example();
    profile.linkedNote.backlinkEnabled = false; profile.linkedNote.backlinkDisplayTitle = '{{ invalid | no_such_filter }}';
    expect((await previewLinkProfile(vault, profile, binding, context)).targets[0]!.backlink).toBeUndefined();
    profile.linkedNote.creationMode = 'typed-note-workflows'; profile.linkedNote.noteType = 'Concept'; profile.titleTemplate = '';
    const typed = await previewLinkProfile(vault, profile, binding, context, {
      client: () => ({ getNoteTypes: () => ['Concept'], getNoteTypePropertyName: () => 'type', prepareNote: async () => ({ path: 'Native/123.md', create: async () => ({ path: 'Native/123.md' }) }) }),
      chooseUnmatched: async () => undefined,
    });
    expect(typed.targets[0]!.forwardLinks).toEqual(['[[Native/123]]']);
  });

  it('reports invalid labels and properties through production preview, and cancellation writes nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { vault, profile, binding, context } = example();
    profile.linkedNote.backlinkDisplayTitle = 'invalid|label';
    await expect(previewLinkProfile(vault, profile, binding, context)).rejects.toThrow('Backlink display title');
    profile.linkedNote.backlinkDisplayTitle = '';
    profile.linkedNote.properties.push({ name: '{{ origin.backlinkProperty }}', type: 'text', template: 'collision' });
    await expect(previewLinkProfile(vault, profile, binding, context)).rejects.toThrow('already configured');
    profile.linkedNote.properties.pop();
    const controller = new AbortController(); controller.abort();
    await expect(previewLinkProfile(vault, profile, binding, context, undefined, defaultSettings(), controller.signal)).rejects.toThrow('cancelled');
    expect(vault.writes).toBe(0);
    vi.restoreAllMocks();
  });
});


describe('profile worker execution', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('dispatches browser matching to a worker and terminates it after cancellation', async () => {
    vi.useFakeTimers(); vi.stubGlobal('window', globalThis);
    const terminate = vi.fn(), postMessage = vi.fn();
    class Worker { onmessage = undefined; onerror = undefined; terminate = terminate; postMessage = postMessage; }
    vi.stubGlobal('Worker', Worker);
    const controller = new AbortController();
    const pending = evaluateProfileMatches({ values: [{ name: 'example' }], expression: defaultLinkProfile().expression,
      inclusionPatterns: [], exclusionPatterns: [] }, controller.signal);
    const failure = expect(pending).rejects.toThrow('cancelled');
    expect(postMessage).toHaveBeenCalledOnce();
    controller.abort(); await failure;
    expect(terminate).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it('terminates unresponsive matching at the production deadline', async () => {
    vi.useFakeTimers(); vi.stubGlobal('window', globalThis);
    const terminate = vi.fn();
    class Worker { onmessage = undefined; onerror = undefined; terminate = terminate; postMessage() {} }
    vi.stubGlobal('Worker', Worker);
    const pending = evaluateProfileMatches({ values: [{ name: 'example' }], expression: defaultLinkProfile().expression,
      inclusionPatterns: [], exclusionPatterns: [] });
    const failure = expect(pending).rejects.toThrow('exceeded 3 seconds');
    await vi.advanceTimersByTimeAsync(3000); await failure;
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('refuses a browser main-thread fallback when Worker is unavailable', async () => {
    vi.stubGlobal('window', globalThis); vi.stubGlobal('Worker', undefined);
    await expect(evaluateProfileMatches({ values: [{ name: 'example' }], expression: defaultLinkProfile().expression,
      inclusionPatterns: [], exclusionPatterns: [] })).rejects.toThrow();
  });
});
