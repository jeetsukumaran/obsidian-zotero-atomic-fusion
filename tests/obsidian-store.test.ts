import { describe, expect, it, vi } from 'vitest';
import { TFile, TFolder, type App, normalizePath } from 'obsidian';
import { ObsidianStore } from '../src/obsidian-store';

vi.mock('obsidian', () => ({ TFile: class {}, TFolder: class {}, normalizePath: vi.fn((path: string) => path) }));

describe('Obsidian vault file boundary', () => {
  it('delegates metadata edits to the host and propagates its failures', async () => {
    const file = new TFile(), properties = { manual: 'retained' };
    const process = vi.fn();
    const processFrontMatter = vi.fn(async (_file, update) => update(properties));
    const store = new ObsidianStore({ vault: { getAbstractFileByPath: () => file, process }, fileManager: { processFrontMatter } } as unknown as App);
    await store.processFrontMatter('Notes/Topic.md', current => { current.backlinks = ['[[Annotation]]']; });
    expect(processFrontMatter).toHaveBeenCalledWith(file, expect.any(Function));
    expect(properties).toEqual({ manual: 'retained', backlinks: ['[[Annotation]]'] });
    expect(process).not.toHaveBeenCalled();
    processFrontMatter.mockRejectedValueOnce(new Error('Host write failed'));
    await expect(store.processFrontMatter('Notes/Topic.md', () => {})).rejects.toThrow('Host write failed');
  });

  it.each(['../outside.md', '.obsidian/config', 'C:/outside.md', '\\outside.md', 'A/../../outside.md', 'A/\0.md'])('rejects %s before calling the host', async path => {
    vi.mocked(normalizePath).mockClear();
    const create = vi.fn(), getAbstractFileByPath = vi.fn();
    const store = new ObsidianStore({ vault: { create, getAbstractFileByPath } } as unknown as App);
    await expect(store.create(path, 'Body')).rejects.toThrow();
    expect(normalizePath).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(getAbstractFileByPath).not.toHaveBeenCalled();
  });

  it('normalizes validated paths and refuses to read a folder as a template', async () => {
    const file = new TFile(), folder = new TFolder(), read = vi.fn().mockResolvedValue('Template');
    const getAbstractFileByPath = vi.fn((path: string) => path.endsWith('.md') ? file : folder);
    const store = new ObsidianStore({ vault: { read, getAbstractFileByPath } } as unknown as App);
    await expect(store.read('/Notes/../Templates/Note.md')).resolves.toBe('Template');
    expect(normalizePath).toHaveBeenCalledWith('Templates/Note.md');
    expect(read).toHaveBeenCalledWith(file);
    await expect(store.read('Templates')).rejects.toThrow('File not found');
  });

  it('persists generated relationship state under the configured plugin directory and processes existing state atomically', async () => {
    let saved: string | undefined;
    const adapter = {
      exists: vi.fn(async () => saved !== undefined),
      read: vi.fn(async () => saved),
      write: vi.fn(async (_path: string, value: string) => { saved = value; }),
      process: vi.fn(async (_path: string, update: (text: string) => string) => { saved = update(saved!); }),
    };
    const store = new ObsidianStore({ vault: { configDir: 'Settings', adapter } } as unknown as App);
    expect(await store.readLinkState()).toBeUndefined();
    await store.processLinkState(current => { expect(current).toBeUndefined(); return '{"version":1}'; });
    expect(adapter.write).toHaveBeenCalledWith('Settings/plugins/zotero-atomic-fusion/note-relationships.json', '{"version":1}');
    expect(await store.readLinkState()).toBe('{"version":1}');
    await store.processLinkState(current => { expect(current).toBe('{"version":1}'); return '{"version":2}'; });
    expect(adapter.process).toHaveBeenCalledWith('Settings/plugins/zotero-atomic-fusion/note-relationships.json', expect.any(Function));
    expect(await store.readLinkState()).toBe('{"version":2}');
  });
});
