import { describe, expect, it } from 'vitest';
import { resolveVaultFolder, resolveVaultPath, sanitizeFilename, sanitizeFilepath } from '../src/paths';

describe('filepath sanitization', () => {
  it.each([
    ['A~B:C', 'A-B-C'],
    [' .-:~ .- Name  with  spaces . ', 'Name  with  spaces'],
    ['folder / ~. - :name~: title ', 'folder/name- title'],
    ['a///b\\\\c/\\/d', 'a/b/c/d'],
    ['// .Folder // --Child \\ .Note: title ', '/Folder/Child/Note- title'],
    ['folder//child///', 'folder/child/'],
    [' .-- / ~: ', 'untitled/untitled'],
    ['CON/NUL.txt', '_CON/_NUL.txt'],
    ['Cafe\u0301/日本 語', 'Café/日本 語'],
  ])('sanitizes %j to %j', (input, expected) => {
    expect(sanitizeFilepath(input)).toBe(expected);
    expect(sanitizeFilepath(expected)).toBe(expected);
  });

  it('limits each component in UTF-8 bytes and trims newly exposed trailing spaces and dots', () => {
    expect(sanitizeFilepath('abcdef/ghijkl', 3)).toBe('abc/ghi');
    expect(sanitizeFilepath('ééé/界界', 5)).toBe('éé/界');
    expect(sanitizeFilepath('a b/x.y', 2)).toBe('a/x');
    expect(sanitizeFilepath('界/é', 1)).toBe('u/u');
    expect(sanitizeFilepath('CONtext', 3)).toBe('_CO');
  });

  it.each([0, -1, 1.5, NaN, Infinity])('rejects the invalid byte limit %s', limit => {
    expect(() => sanitizeFilepath('folder/name', limit)).toThrow('positive integer');
  });

  it('normalizes separators and cleans components throughout base-relative and vault-rooted paths', () => {
    expect(resolveVaultPath('.Folder//--Child\\~Name: title', ' Base// Nested/ ', 'md'))
      .toBe('Base/Nested/Folder/Child/Name- title.md');
    expect(resolveVaultPath('\\.Folder\\\\--Name  with  spaces ', 'ignored', 'md'))
      .toBe('Folder/Name  with  spaces.md');
    expect(resolveVaultPath('a//b\\\\c', '', 'md', null, false)).toBe('a/b/c.md');
    expect(resolveVaultFolder(' / .Base// --Notes\\\\ ')).toBe('Base/Notes');
    expect(resolveVaultFolder('///')).toBe('');
  });

  it('replaces separators when a single filename is required', () => {
    expect(sanitizeFilename(' .~: A/B\\C  D ')).toBe('A-B-C  D');
    expect(sanitizeFilename('ab/cd', 3)).toBe('ab-');
    expect(sanitizeFilename(`${'é'.repeat(120)}/ratio\\`, null)).toBe(`${'é'.repeat(120)}-ratio-`);
  });

  it.each(['folder/', 'folder\\'])('reports the rendered filename and base for a trailing separator: %j', path => {
    expect(() => resolveVaultPath(path, 'Notes', 'md')).toThrow(`Rendered path: ${JSON.stringify(path)}; base directory: "Notes"`);
  });

  it.each(['~name', '-name', '.name', 'folder/ name ', 'folder/name~value'])('rejects %j when automatic sanitization is disabled', path => {
    expect(() => resolveVaultPath(path, '', 'md', null, false)).toThrow('Enable Auto-sanitize result');
  });

  it.each(['../outside', 'a\\..\\outside', 'a// .. /outside', './name', 'C:\\outside', '\\\\server\\share'])('rejects traversal and operating-system paths: %j', path => {
    for (const sanitize of [true, false]) expect(() => resolveVaultPath(path, '', 'md', null, sanitize)).toThrow();
  });
});
