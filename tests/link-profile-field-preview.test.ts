import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { noteOrigin } from '../src/backlinks';
import { previewLinkProfile } from '../src/link-profile-preview';
import { defaultNoteLinkBinding, linkProfilePreset } from '../src/link-profiles';
import { parseNote } from '../src/note';
import { formatProfileFieldPreview, type ProfilePreviewField } from '../src/ui/link-profile-field-preview';
import type { LinkProfilePreviewState } from '../src/ui/link-profile-preview-pane';
import { fixture, MemoryVault } from './fixtures';

function example() {
  const vault = new MemoryVault(), profile = linkProfilePreset('classifier');
  const binding = { ...defaultNoteLinkBinding(), propertyName: 'concepts', profileId: profile.id };
  const context = fixture().catalog.annotations[0]!;
  const input = '~Concept > island biogeography : supports';
  context.annotation.tags = { raw: [{ tag: input, type: 0 }], list: [input], string: input };
  context.reference.citationKey = 'macarthur1967';
  context.origin = noteOrigin(context, 'Sources/Notes/macarthur1967/Island area.md');
  const render = async (): Promise<Extract<LinkProfilePreviewState, { status: 'ready' }>> => ({
    status: 'ready', result: await previewLinkProfile(vault, profile, binding, context), context, profile,
  });
  return { vault, profile, binding, context, render };
}

describe('profile field previews', () => {
  it('shows the production destination, labels, body, captures, and properties beside fields', async () => {
    const { profile, render } = example();
    profile.linkedNote.titleTemplate = '{{ match.groups.name }} concept';
    profile.linkedNote.template = '# {{ targetTitle }}\n\n{{ annotation.highlight }}';
    const state = await render(), target = state.result.targets[0]!;
    expect(formatProfileFieldPreview('path', state)).toBe(target.path);
    expect(formatProfileFieldPreview('folder', state)).toBe('Classifiers/Concept');
    expect(formatProfileFieldPreview('title', state)).toBe('island biogeography concept');
    expect(formatProfileFieldPreview('forward', state)).toBe(target.forwardLinks.join('\n'));
    expect(formatProfileFieldPreview('body', state)).toBe(parseNote(target.newTarget).body.trim());
    expect(parse(formatProfileFieldPreview('properties', state))).toEqual(target.properties);
    expect(formatProfileFieldPreview('backlinkProperty', state)).toBe(target.backlinkProperty);
    expect(formatProfileFieldPreview('backlinkDisplay', state)).toBe(target.backlinkDisplayTitle);
    expect(parse(formatProfileFieldPreview('matching', state))).toMatchObject({
      status: 'Matched', input: '~Concept > island biogeography : supports', kind: 'Manual tag', mode: 'regex',
      groups: { class: 'Concept', name: 'island biogeography', predicate: 'supports' },
    });
    expect(formatProfileFieldPreview('input', state)).toBe('Manual tag: ~Concept > island biogeography : supports');
  });

  it('formats literal replacement results and collection input without evaluating expressions again', async () => {
    const { profile, binding, context, vault } = example();
    profile.expression.replacements.push({ name: 'literal', replacement: '{{ reference.title }} $<name>' });
    let state: LinkProfilePreviewState = { status: 'ready', result: await previewLinkProfile(vault, profile, binding, context), profile, context };
    expect(parse(formatProfileFieldPreview('matching', state)).replacements.literal).toBe('{{ reference.title }} island biogeography');
    const collection = linkProfilePreset('collection');
    context.collections = [{ name: 'Island biogeography', fullPathName: 'Ecology/Island biogeography' }];
    state = { status: 'ready', result: await previewLinkProfile(vault, collection, { ...binding, source: 'reference-collections' }, context), profile: collection, context };
    expect(formatProfileFieldPreview('input', state)).toBe('Collection: Ecology/Island biogeography');
    expect(formatProfileFieldPreview('folder', state)).toBe('Collections/Ecology');
  });

  it('distinguishes disabled creation and backlinks from an empty body or display title', async () => {
    const { profile, render } = example();
    profile.linkedNote.backlinkDisplayTitle = '';
    let state = await render();
    expect(formatProfileFieldPreview('backlinkDisplay', state)).toBe('(Path only; no display title)');
    profile.linkedNote.create = false; profile.linkedNote.backlinkEnabled = false;
    state = await render();
    expect(formatProfileFieldPreview('creation', state)).toContain('Create missing notes is disabled');
    expect(formatProfileFieldPreview('body', state)).toContain('Existing note bodies are preserved');
    expect(formatProfileFieldPreview('backlinkEnabled', state)).toBe('Disabled. No backlink is written.');
    expect(formatProfileFieldPreview('backlinkProperty', state)).toBe('Backlinks are disabled.');
    expect(formatProfileFieldPreview('backlinkDisplay', state)).toBe('Backlinks are disabled.');
    expect(formatProfileFieldPreview('forward', state)).toContain('[[Classifiers/Concept/island biogeography');
  });

  it('uses the native Typed Note destination and explains why its body is unavailable before creation', async () => {
    const { profile, binding, context, vault } = example();
    profile.linkedNote.creationMode = 'typed-note-workflows'; profile.linkedNote.noteType = 'Concept';
    const create = vi.fn(async () => ({ path: 'Native/Concepts/Island biogeography.md' }));
    const result = await previewLinkProfile(vault, profile, binding, context, {
      client: () => ({ getNoteTypes: () => ['Concept'], getNoteTypePropertyName: () => 'type',
        prepareNote: async () => ({ path: 'Native/Concepts/Island biogeography.md', create }) }),
      chooseUnmatched: async () => undefined,
    });
    const state: LinkProfilePreviewState = { status: 'ready', result, context, profile };
    expect(formatProfileFieldPreview('folder', state)).toBe('Native/Concepts');
    expect(formatProfileFieldPreview('path', state)).toBe('Native/Concepts/Island biogeography.md');
    expect(formatProfileFieldPreview('body', state)).toContain('when the note is created');
    expect(formatProfileFieldPreview('noteType', state)).toBe('Concept');
    expect(create).not.toHaveBeenCalled(); expect(vault.writes).toBe(0);
  });

  it('replaces every local value with pending, invalid, or no-target state instead of retaining a previous result', async () => {
    const fields: ProfilePreviewField[] = ['creation', 'folder', 'path', 'title', 'body', 'forward', 'backlinkEnabled',
      'backlinkProperty', 'backlinkDisplay', 'properties', 'matching', 'input', 'noteType'];
    const { profile, render } = example();
    profile.inclusionPatterns = ['^unmatched$'];
    const empty = await render();
    for (const field of fields) {
      expect(formatProfileFieldPreview(field, { status: 'loading' })).toBe('Updating example…');
      expect(formatProfileFieldPreview(field, { status: 'error', message: 'Invalid regex' })).toBe('Preview unavailable: Invalid regex');
      expect(formatProfileFieldPreview(field, empty)).toContain('No target for this example');
    }
  });
});
