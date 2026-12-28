import { errorMessage, type Catalog, type DatabaseReadMode, type DeviceSettings, type LibraryChoice, type Settings, type ZoteroSource } from './types';
import { localEndpoint, ZoteroClient, type HttpRequest } from './zotero';
import { ZoteroDatabase } from './zotero-database';
import { resolveZoteroLocation, type ZoteroLocation } from './zotero-profile';
import { searchRunningZotero } from './workbench/zotero-search';
import type { ReferenceMode } from './workbench/reference-search';
import { ZoteroWriteClient } from './workbench/write-client';

export interface ConnectionHealth {
  method: 'database' | 'http' | null;
  state: 'unchecked' | 'checking' | 'working' | 'error';
  detail: string;
}

export const CONNECTION_SETTINGS = ['connectionMethod', 'databaseLibrary', 'endpoint', 'libraryType', 'libraryID', 'betterBibtex', 'betterBibtexLibraryID'] as const;

/** All Zotero adapters are created here; consumers receive a selected reader or the shared HTTP writer. */
export class ZoteroBackend {
  location?: ZoteroLocation;
  locationError = '';
  libraries: LibraryChoice[] = [];
  activeReadMode: Exclude<DatabaseReadMode, 'auto'> | undefined;
  private reads: ConnectionHealth = { method: null, state: 'unchecked', detail: '' };
  private writes: ConnectionHealth = { method: 'http', state: 'unchecked', detail: '' };
  private readonly writers = new Map<string, ZoteroWriteClient>();
  private generation = 0;
  private readOperation = 0;
  private locationGeneration = 0;
  private configuration = '';

  constructor(private readonly http: HttpRequest,
    private readonly current: () => { settings: Settings; device: DeviceSettings },
    private readonly changed: () => void = () => {},
    private readonly locate: typeof resolveZoteroLocation = resolveZoteroLocation) {}

  private signature(settings = this.current().settings, device = this.current().device): string {
    return JSON.stringify([CONNECTION_SETTINGS.map(key => settings[key]), device]);
  }

  private synchronize(): void {
    const signature = this.signature();
    if (signature !== this.configuration) this.reset();
  }

  reset(): void {
    this.configuration = this.signature();
    this.generation++; this.locationGeneration++;
    this.location = undefined; this.locationError = ''; this.libraries = []; this.activeReadMode = undefined;
    this.reads = { method: this.current().settings.connectionMethod === 'http' ? 'http' : null, state: 'unchecked', detail: '' };
    this.writes = { method: 'http', state: 'unchecked', detail: '' };
  }

  get readStatus(): ConnectionHealth { this.synchronize(); return this.reads; }
  get writeStatus(): ConnectionHealth { this.synchronize(); return this.writes; }

  private publish(channel: 'reads' | 'writes', health: ConnectionHealth, generation: number): void {
    this.synchronize();
    if (generation !== this.generation) return;
    this[channel] = health; this.changed();
  }

  async refreshLocation(): Promise<void> {
    this.synchronize();
    const generation = ++this.locationGeneration;
    try {
      const location = await this.locate({ ...this.current().device });
      this.synchronize();
      if (generation === this.locationGeneration) { this.location = location; this.locationError = ''; }
    } catch (error) {
      this.synchronize();
      if (generation === this.locationGeneration) { this.location = undefined; this.locationError = errorMessage(error); }
    }
  }

  async source(settings: Settings): Promise<ZoteroSource> {
    settings = structuredClone(settings);
    this.synchronize();
    const generation = this.generation;
    const device = { ...this.current().device };
    const signature = this.signature(settings, device);
    if (signature !== this.configuration) throw new Error('Zotero connection settings changed. Refresh the workbench before continuing.');
    ++this.readOperation;
    this.publish('reads', { method: settings.connectionMethod === 'http' ? 'http' : null, state: 'checking', detail: 'Resolving the read connection…' }, generation);
    // Resolve independently so concurrent sources never borrow another operation's location.
    let location: ZoteroLocation | undefined;
    let locationError = '';
    try { location = await this.locate(device); }
    catch (error) { locationError = errorMessage(error); }
    this.synchronize();
    const current = () => generation === this.generation && signature === this.signature();
    const assertCurrent = (): void => { if (!current()) throw new Error('Zotero connection settings changed. Refresh the workbench before continuing.'); };
    assertCurrent();
    if (current()) { this.location = location; this.locationError = locationError; this.libraries = []; this.activeReadMode = undefined; }
    const method = settings.connectionMethod === 'auto' && location ? 'database' : 'http';
    const detail = method === 'http' && settings.connectionMethod === 'auto' ? 'No local database detected; using the local HTTP API.' : '';
    const report = (state: ConnectionHealth['state'], message = detail): void => {
      if (current()) this.publish('reads', { method, state, detail: message }, generation);
    };
    let reader: ZoteroDatabase | ZoteroClient;
    try {
      reader = method === 'database' && location ? new ZoteroDatabase(settings, location, device.readMode) : new ZoteroClient(settings, this.http, location?.dataDirectory);
    } catch (error) { report('error', errorMessage(error)); throw error; }
    const read = async <T>(operation: (progress: (message: string) => void) => Promise<T>, checkHealth = true): Promise<T> => {
      assertCurrent();
      const operationID = checkHealth ? ++this.readOperation : this.readOperation;
      let pending = true;
      const progress = (message: string): void => { if (pending && checkHealth && operationID === this.readOperation) report('checking', message); };
      if (checkHealth) report('checking');
      try { const value = await operation(progress); assertCurrent(); if (checkHealth && operationID === this.readOperation) report('working'); return value; }
      catch (error) { if (checkHealth && operationID === this.readOperation) report('error', errorMessage(error)); throw error; }
      finally { pending = false; }
    };
    return {
      dataDirectory: reader.dataDirectory,
      loadCatalog: () => read(async progress => {
        progress(method === 'database' ? 'Loading library snapshot from the local database…' : 'Loading library snapshot over HTTP…');
        const catalog = await (reader instanceof ZoteroClient ? reader.loadCatalog(progress) : reader.loadCatalog());
        if (current() && reader instanceof ZoteroDatabase) { this.libraries = reader.libraries; this.activeReadMode = reader.activeReadMode; }
        return catalog;
      }),
      queryContent: items => read(() => reader.queryContent(items)),
      attachmentFileURL: item => read(() => reader.attachmentFileURL(item), method === 'http'),
      loadTagLibraries: () => read(async () => reader instanceof ZoteroDatabase ? (await reader.loadCatalog()).tagLibraries ?? [] : reader.loadTagLibraries()),
    };
  }

  /** Live search explicitly uses the running Zotero instance, including with database browsing. */
  async search(catalog: Catalog, settings: Settings, text: string, mode: ReferenceMode, library?: string): Promise<string[]> {
    this.synchronize();
    const generation = this.generation, signature = this.signature(settings);
    if (signature !== this.configuration) throw new Error('Zotero connection settings changed. Refresh the workbench before searching.');
    const results = await searchRunningZotero(catalog, settings, (selected, query, queryMode) =>
      new ZoteroClient({ ...settings, libraryType: selected.type, libraryID: String(selected.id) }, this.http).searchItems(query, queryMode), text, mode, library);
    if (generation !== this.generation || signature !== this.signature()) throw new Error('Zotero connection settings changed. Refresh the workbench before searching.');
    return results;
  }

  writeClient(endpoint: string): ZoteroWriteClient {
    const origin = localEndpoint(endpoint);
    let client = this.writers.get(origin);
    if (!client) {
      client = new ZoteroWriteClient(origin, this.http, () => this.current().settings.zoteroWriteIntervalSeconds, () => {
        this.synchronize();
        const generation = this.generation;
        let currentOrigin: string;
        try { currentOrigin = localEndpoint(this.current().settings.endpoint); }
        catch { return () => {}; }
        // An old snapshot can still finish an operation against its captured endpoint.
        return (error, wrote) => {
          if (origin !== currentOrigin) return;
          this.publish('writes', { method: 'http', state: error ? 'error' : 'working', detail: error
            ? errorMessage(error) : wrote ? 'Last write request accepted.' : 'Write permission is checked when applying changes.' }, generation);
        };
      });
      this.writers.set(origin, client);
    }
    return client;
  }

  /** Check availability without requesting authorization or changing any Zotero record. */
  async checkConnection(loadCatalog: () => Promise<Catalog>): Promise<Catalog> {
    this.synchronize();
    const generation = this.generation;
    const [read] = await Promise.allSettled([
      loadCatalog(),
      this.checkWrites(),
    ]);
    this.synchronize();
    if (generation !== this.generation) throw new Error('Zotero connection settings changed. Connect again to check the current settings.');
    if (read.status === 'rejected') throw read.reason;
    return read.value;
  }

  async checkWrites(): Promise<void> {
    this.synchronize();
    const generation = this.generation, endpoint = this.current().settings.endpoint;
    this.publish('writes', { method: 'http', state: 'checking', detail: 'Checking the local HTTP API…' }, generation);
    try {
      const client = this.writeClient(endpoint);
      await client.exclusive(async () => {
        const response = await client.read(`${client.origin}/api/`, undefined, undefined, true);
        if (response.status !== 200) throw new Error(`Zotero returned HTTP ${response.status}.`);
      });
    } catch (error) { this.publish('writes', { method: 'http', state: 'error', detail: errorMessage(error) }, generation); }
  }
}
