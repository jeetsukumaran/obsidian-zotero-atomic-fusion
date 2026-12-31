import { expect, it } from 'vitest';
import { noteDefinitionLocation } from '../src/note-errors';

it('points note-generation errors to the current settings pages', () => {
  expect(noteDefinitionLocation('descriptor')).toBe('Settings → Notes → Descriptor tag notes');
  expect(noteDefinitionLocation('collection')).toBe('Settings → Notes → Collection notes');
  expect(noteDefinitionLocation('annotation')).toBe('Settings → Notes → Annotation notes');
  expect(noteDefinitionLocation('compilation')).toBe('aggregate note generation dialog');
});
