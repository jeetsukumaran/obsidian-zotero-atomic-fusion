import { TFile, TFolder, normalizePath, type App, type PluginManifest } from 'obsidian';
import { errorMessage, isObject, type VaultStore } from './types';
import { templatePath } from './paths';

/** Validate vault boundaries before the host normalizes separators and spelling. */
function vaultPath(path: string): string { return normalizePath(templatePath(path)); }
const stateWrites = new WeakMap<object, Promise<void>>();

export class ObsidianStore implements VaultStore {
  constructor(private readonly app: App, private readonly manifest: Pick<PluginManifest, 'dir'>) {}

  private get linkStatePath(): string {
    if (!this.manifest.dir) throw new Error('Obsidian has not provided the plugin directory for generated link records. Reload the plugin.');
    return normalizePath(`${this.manifest.dir}/note-relationships.json`);
  }

  async readLinkState(): Promise<string | undefined> {
    const adapter = this.app.vault.adapter, path = this.linkStatePath;
    try { return await adapter.exists(path) ? await adapter.read(path) : undefined; }
    catch (error) { throw new Error(`Cannot read generated link records at "${path}": ${errorMessage(error)}`, { cause: error }); }
  }

  /** Plugin data lives outside the Vault file index, so its folders use the adapter. */
  private async stateFolders(path: string): Promise<void> {
    const adapter = this.app.vault.adapter, parts = path.split('/').slice(0, -1);
    for (let length = 1; length <= parts.length; length++) {
      const folder = parts.slice(0, length).join('/'), existing = await adapter.stat(folder);
      if (existing && existing.type !== 'folder') throw new Error(`A file occupies the required folder: ${folder}`);
      if (!existing) {
        try { await adapter.mkdir(folder); }
        catch (error) { if ((await adapter.stat(folder))?.type !== 'folder') throw error; }
      }
    }
  }

  async processLinkState(update: (text: string | undefined) => string): Promise<void> {
    const adapter = this.app.vault.adapter, path = this.linkStatePath;
    const previous = stateWrites.get(adapter) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      if (!await adapter.exists(path)) {
        const text = update(undefined);
        await this.stateFolders(path);
        await adapter.write(path, text);
      }
      else await adapter.process(path, update);
    });
    stateWrites.set(adapter, next);
    try { await next; }
    catch (error) { throw new Error(`Cannot save generated link records at "${path}": ${errorMessage(error)}`, { cause: error }); }
    finally { if (stateWrites.get(adapter) === next) stateWrites.delete(adapter); }
  }

  markdownFiles(): string[] { return this.app.vault.getMarkdownFiles().map(file => file.path); }

  exists(path: string): boolean { return this.app.vault.getAbstractFileByPath(vaultPath(path)) !== null; }

  private file(path: string): TFile {
    const file = this.app.vault.getAbstractFileByPath(vaultPath(path));
    if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
    return file;
  }

  async read(path: string): Promise<string> { return this.app.vault.read(this.file(path)); }
  async readBinary(path: string): Promise<Uint8Array> { return new Uint8Array(await this.app.vault.readBinary(this.file(path))); }

  private async folders(path: string): Promise<void> {
    const parts = path.split('/').slice(0, -1);
    for (let length = 1; length <= parts.length; length++) {
      const folder = parts.slice(0, length).join('/');
      const existing = this.app.vault.getAbstractFileByPath(folder);
      if (existing && !(existing instanceof TFolder)) throw new Error(`A file occupies the required folder: ${folder}`);
      if (!existing) {
        try { await this.app.vault.createFolder(folder); }
        catch (error) { if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) throw error; }
      }
    }
  }

  async create(path: string, text: string): Promise<void> {
    path = vaultPath(path);
    await this.folders(path);
    await this.app.vault.create(path, text);
  }

  async createBinary(path: string, bytes: Uint8Array): Promise<void> {
    path = vaultPath(path);
    await this.folders(path);
    await this.app.vault.createBinary(path, Uint8Array.from(bytes).buffer);
  }

  async writeBinary(path: string, bytes: Uint8Array): Promise<void> {
    await this.app.vault.modifyBinary(this.file(path), Uint8Array.from(bytes).buffer);
  }

  async process(path: string, update: (text: string) => string): Promise<void> {
    await this.app.vault.process(this.file(path), update);
  }

  async processFrontMatter(path: string, update: (properties: Record<string, unknown>) => void): Promise<void> {
    await this.app.fileManager.processFrontMatter(this.file(path), (properties: unknown) => {
      if (!isObject(properties)) throw new Error('Note frontmatter must be a property map.');
      update(properties);
    });
  }
}
