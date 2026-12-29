import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TFile, TFolder, type App, normalizePath } from 'obsidian';
import { ObsidianStore } from '../src/obsidian-store';

vi.mock('obsidian', () => ({ TFile: class {}, TFolder: class {}, normalizePath: vi.fn((path: string) => path) }));

const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function diskStore(dir = 'Settings/plugins/research-notes') {
  const root = await mkdtemp(join(tmpdir(), 'zaf-state-')); temporary.push(root);
  const adapter = {
    stat: async (path: string) => {
      try { const info = await stat(join(root, path)); return { type: info.isDirectory() ? 'folder' : 'file' }; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    },
    exists: async (path: string) => await adapter.stat(path) !== null,
    mkdir: vi.fn(async (path: string) => { await mkdir(join(root, path)); }),
    read: async (path: string) => readFile(join(root, path), 'utf8'),
    write: vi.fn(async (path: string, text: string) => writeFile(join(root, path), text)),
    process: vi.fn(async (path: string, update: (text: string) => string) => {
      await writeFile(join(root, path), update(await readFile(join(root, path), 'utf8')));
    }),
  };
  const app = { vault: { configDir: 'Settings', adapter } } as unknown as App;
  return { root, adapter, app, dir, store: new ObsidianStore(app, { dir }) };
}

describe('Obsidian vault file boundary', () => {
  it('delegates metadata edits to the host and propagates its failures', async () => {
    const file = new TFile(), properties = { manual: 'retained' };
    const process = vi.fn();
    const processFrontMatter = vi.fn(async (_file, update) => update(properties));
    const store = new ObsidianStore({ vault: { getAbstractFileByPath: () => file, process }, fileManager: { processFrontMatter } } as unknown as App, { dir: 'Settings/plugins/research-notes' });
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
    const store = new ObsidianStore({ vault: { create, getAbstractFileByPath } } as unknown as App, { dir: 'Settings/plugins/research-notes' });
    await expect(store.create(path, 'Body')).rejects.toThrow();
    expect(normalizePath).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(getAbstractFileByPath).not.toHaveBeenCalled();
  });

  it('normalizes validated paths and refuses to read a folder as a template', async () => {
    const file = new TFile(), folder = new TFolder(), read = vi.fn().mockResolvedValue('Template');
    const getAbstractFileByPath = vi.fn((path: string) => path.endsWith('.md') ? file : folder);
    const store = new ObsidianStore({ vault: { read, getAbstractFileByPath } } as unknown as App, { dir: 'Settings/plugins/research-notes' });
    await expect(store.read('/Notes/../Templates/Note.md')).resolves.toBe('Template');
    expect(normalizePath).toHaveBeenCalledWith('Templates/Note.md');
    expect(read).toHaveBeenCalledWith(file);
    await expect(store.read('Templates')).rejects.toThrow('File not found');
  });

  it('persists generated relationship state under the configured plugin directory and processes existing state atomically', async () => {
    const { store, adapter, root, dir } = await diskStore();
    expect(await store.readLinkState()).toBeUndefined();
    expect(await adapter.stat('Settings')).toBeNull();
    await store.processLinkState(current => { expect(current).toBeUndefined(); return '{"version":1}'; });
    expect(await readFile(join(root, dir, 'note-relationships.json'), 'utf8')).toBe('{"version":1}');
    expect(await store.readLinkState()).toBe('{"version":1}');
    await store.processLinkState(current => { expect(current).toBe('{"version":1}'); return '{"version":2}'; });
    expect(adapter.process).toHaveBeenCalledWith(`${dir}/note-relationships.json`, expect.any(Function));
    expect(await store.readLinkState()).toBe('{"version":2}');
  });

  it('keeps relationship records in the actual symlinked plugin installation', async () => {
    const { root, dir, store } = await diskStore('Settings/plugins/obsidian-zotero-atomic-fusion');
    await mkdir(join(root, 'Settings/plugins'), { recursive: true });
    await mkdir(join(root, 'installed-plugin'));
    await symlink(join(root, 'installed-plugin'), join(root, dir), 'dir');
    await writeFile(join(root, 'installed-plugin/note-relationships.json'), 'existing');
    expect(await store.readLinkState()).toBe('existing');
    await store.processLinkState(current => `${current} updated`);
    expect(await readFile(join(root, 'installed-plugin/note-relationships.json'), 'utf8')).toBe('existing updated');
  });

  it('serializes initial writes from separate stores and preserves both updates', async () => {
    const { app, dir, store } = await diskStore();
    const other = new ObsidianStore(app, { dir });
    await Promise.all([store.processLinkState(current => `${current ?? ''}first`), other.processLinkState(current => `${current ?? ''} second`)]);
    expect(await store.readLinkState()).toBe('first second');
  });

  it('reports the state path on directory failures and permits a corrected retry', async () => {
    const { root, dir, store } = await diskStore();
    await writeFile(join(root, 'Settings'), 'occupied');
    await expect(store.processLinkState(() => 'state')).rejects.toThrow(`Cannot save generated link records at "${dir}/note-relationships.json"`);
    expect(await readFile(join(root, 'Settings'), 'utf8')).toBe('occupied');
    await rm(join(root, 'Settings'));
    await store.processLinkState(() => 'retried');
    expect(await store.readLinkState()).toBe('retried');
  });

  it('propagates denied directory creation without attempting to write state', async () => {
    const { adapter, store } = await diskStore();
    adapter.mkdir.mockRejectedValue(new Error('Permission denied'));
    await expect(store.processLinkState(() => 'state')).rejects.toThrow('Permission denied');
    expect(adapter.write).not.toHaveBeenCalled();
  });
});
