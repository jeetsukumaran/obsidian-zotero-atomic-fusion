import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { loadPluginSettings, type SettingsReset } from '../src/settings-recovery';

const path = '.obsidian/plugins/zotero-atomic-fusion/data.json';
function store(initial: Record<string, string> = {}) {
  const contents = new Map(Object.entries(initial));
  const files = {
    exists: vi.fn(async (name: string) => contents.has(name)),
    read: vi.fn(async (name: string) => { const value = contents.get(name); if (value === undefined) throw new Error('Missing file'); return value; }),
    write: vi.fn(async (name: string, value: string) => { contents.set(name, value); }),
    copy: vi.fn(async (from: string, to: string) => {
      const value = contents.get(from);
      if (value === undefined || contents.has(to)) throw new Error('Cannot copy');
      contents.set(to, value);
    }),
    remove: vi.fn(async (name: string) => { if (!contents.delete(name)) throw new Error('Cannot delete'); }),
  };
  return { files, contents };
}

describe('settings startup recovery', () => {
  it('migrates old paths in data.json once, preserving custom and unrelated settings', async () => {
    const old = { annotationsBase: 'Sources/Notes', commentsBase: 'Sources/Notes/Custom', citationNotesBase: 'Custom',
      filenameTemplate: '{{ sourceKey }}/{{ annotation.key }}', commentFilenameTemplate: 'custom/{{ comment.key }}',
      citationNoteFilenameTemplate: '{{ sourceKey }}/@{{ sourceKey }}', compilationsBase: 'Sources/Compilations',
      descriptorNotes: { baseDirectory: 'Sources/Descriptors' }, collectionNotes: { baseDirectory: 'Elsewhere' },
      properties: [{ name: 'keywords', template: '{{ custom }}', type: 'list', emptyValue: 'keep' }],
      commentProperties: [{ name: 'keywords', template: '{{ comment.note }}', type: 'text' }],
      citationNoteProperties: [{ name: 'keywords', template: '{{ reference.title }}', type: 'text' }], unknown: { value: 3 } };
    const { files, contents } = store({ [path]: JSON.stringify(old) });
    const recover = vi.fn();
    const settings = await loadPluginSettings(files, path, recover);
    expect(settings.annotationsBase).toBe('References/Sources');
    expect(settings.commentsBase).toBe('References/Sources/Custom');
    expect(settings.citationNotesBase).toBe('Custom');
    expect(settings.filenameTemplate).toBe('{{ sourceKey | first | upcase }}/{{ sourceKey }}/{{ annotation.key }}');
    expect(settings.commentFilenameTemplate).toBe('custom/{{ comment.key }}');
    expect(settings.descriptorNotes.baseDirectory).toBe('References/Descriptors');
    expect(settings.collectionNotes.baseDirectory).toBe('Elsewhere');
    expect(settings.properties).toEqual([{ name: 'descriptor-tags', template: '{{ custom }}', type: 'list', emptyValue: 'keep' }]);
    expect(settings.commentProperties[0]).toMatchObject({ name: 'descriptor-tags', template: '{{ comment.note }}' });
    expect(settings.citationNoteProperties[0]).toMatchObject({ name: 'descriptor-tags', template: '{{ reference.title }}' });
    const disk = JSON.parse(contents.get(path)!);
    expect(disk.unknown).toEqual({ value: 3 });
    expect(disk.compilationsBase).toBeUndefined();
    expect(disk.notePathMigrationVersion).toBe(1);
    expect(disk.notePropertyMigrationVersion).toBe(1);
    await loadPluginSettings(files, path, recover);
    expect(files.write).toHaveBeenCalledTimes(1);
    disk.annotationsBase = 'Sources/Notes';
    contents.set(path, JSON.stringify(disk));
    expect((await loadPluginSettings(files, path, recover)).annotationsBase).toBe('Sources/Notes');
    expect(files.write).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
  });

  it('retains both mappings when a descriptor-tags property already exists', async () => {
    const properties = [{ name: 'keywords', template: '{{ old }}', type: 'text' }, { name: 'descriptor-tags', template: '{{ other }}', type: 'text' }];
    const { files, contents } = store({ [path]: JSON.stringify({ properties }) });
    const settings = await loadPluginSettings(files, path, vi.fn());
    expect(settings.properties).toEqual(properties);
    expect(JSON.parse(contents.get(path)!).properties).toEqual(properties);
  });

  it('loads a valid file or defaults when the file is absent without asking for recovery', async () => {
    const { files, contents } = store({ [path]: JSON.stringify({ connectionMethod: 'http' }) });
    const recover = vi.fn();
    expect((await loadPluginSettings(files, path, recover)).connectionMethod).toBe('http');
    contents.delete(path);
    expect(await loadPluginSettings(files, path, recover)).toEqual(defaultSettings());
    expect(recover).not.toHaveBeenCalled();
  });

  it.each(['{ invalid JSON', 'null', '[]', '{"descriptorNotes":{"filenameExpression":{"mode":"regex"}}}'])
  ('explains invalid input and backs up its exact contents before starting fresh: %s', async input => {
    const { files, contents } = store({ [path]: input });
    const settings = await loadPluginSettings(files, path, async (error, reset) => {
      expect(error).toBeInstanceOf(Error);
      expect(contents.get(path)).toBe(input);
      const result = await reset(true);
      expect(result.backupPath).toMatch(/data\.backup-\d+\.json$/);
      expect(contents.get(result.backupPath!)).toBe(input);
      return result.settings;
    });
    expect(settings).toEqual(defaultSettings());
    expect(contents.has(path)).toBe(false);
    expect(files.copy.mock.invocationCallOrder[0]).toBeLessThan(files.remove.mock.invocationCallOrder[0]!);
  });

  it('deletes the failed file without a backup only when that option is chosen', async () => {
    const { files, contents } = store({ [path]: '{' });
    const settings = await loadPluginSettings(files, path, async (_error, reset) => (await reset(false)).settings);
    expect(settings).toEqual(defaultSettings());
    expect(contents.size).toBe(0);
    expect(files.copy).not.toHaveBeenCalled();
  });

  it('can start fresh if the failed file is removed before the user chooses reset', async () => {
    const { files, contents } = store({ [path]: '{' });
    const settings = await loadPluginSettings(files, path, async (_error, reset) => {
      contents.delete(path);
      return (await reset(false)).settings;
    });
    expect(settings).toEqual(defaultSettings());
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('uses the same recovery path when reading the file fails', async () => {
    const { files, contents } = store({ [path]: '{}' });
    files.read.mockRejectedValueOnce(new Error('Read denied'));
    const settings = await loadPluginSettings(files, path, async (error, reset) => {
      expect(error).toEqual(new Error('Read denied'));
      expect(contents.has(path)).toBe(true);
      return (await reset(false)).settings;
    });
    expect(settings).toEqual(defaultSettings());
    expect(contents.has(path)).toBe(false);
  });

  it('retains the original if backup fails, allowing a retry', async () => {
    const { files, contents } = store({ [path]: '{ broken' });
    files.copy.mockRejectedValueOnce(new Error('Permission denied'));
    await loadPluginSettings(files, path, async (_error, reset) => {
      await expect(reset(true)).rejects.toThrow('Permission denied');
      expect(contents.get(path)).toBe('{ broken');
      expect(files.remove).not.toHaveBeenCalled();
      return (await reset(true)).settings;
    });
    expect(contents.has(path)).toBe(false);
    expect([...contents.values()]).toEqual(['{ broken']);
  });

  it('does not overwrite an existing backup and preserves the original if deletion fails', async () => {
    vi.useFakeTimers(); vi.setSystemTime(1234);
    try {
      const { files, contents } = store({ [path]: '{ broken', [path.replace('data.json', 'data.backup-1234.json')]: 'earlier backup' });
      files.remove.mockRejectedValueOnce(new Error('Delete denied'));
      let reset!: SettingsReset;
      await loadPluginSettings(files, path, async (_error, action) => {
        reset = action;
        await expect(reset(true)).rejects.toThrow('Delete denied');
        expect(contents.get(path)).toBe('{ broken');
        expect(contents.get(path.replace('data.json', 'data.backup-1234.json'))).toBe('earlier backup');
        expect(contents.get(path.replace('data.json', 'data.backup-1234-1.json'))).toBe('{ broken');
        return (await reset(false)).settings;
      });
      expect(contents.has(path)).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});
