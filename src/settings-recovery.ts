import type { DataAdapter } from 'obsidian';
import { defaultSettings, loadSettings } from './defaults';
import { isObject, type Settings } from './types';

type SettingsFiles = Pick<DataAdapter, 'exists' | 'read' | 'copy' | 'remove'>;
export type SettingsReset = (backup: boolean) => Promise<{ settings: Settings; backupPath?: string }>;

/** All startup settings failures use the same recovery action and data path. */
export async function loadPluginSettings(files: SettingsFiles, path: string,
  recover: (error: unknown, reset: SettingsReset) => Promise<Settings>): Promise<Settings> {
  try {
    if (!await files.exists(path)) return defaultSettings();
    const saved: unknown = JSON.parse(await files.read(path));
    if (!isObject(saved)) throw new Error('The settings file must contain a JSON object.');
    return loadSettings(saved);
  } catch (error) {
    return recover(error, async backup => {
      let backupPath: string | undefined;
      if (backup) {
        const stem = path.replace(/\.json$/, '') + `.backup-${Date.now()}`;
        backupPath = `${stem}.json`;
        let counter = 0;
        while (await files.exists(backupPath)) backupPath = `${stem}-${++counter}.json`;
        await files.copy(path, backupPath);
      }
      if (await files.exists(path)) await files.remove(path);
      return { settings: defaultSettings(), backupPath };
    });
  }
}
