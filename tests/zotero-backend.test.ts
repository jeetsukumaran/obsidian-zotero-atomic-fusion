import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { ZoteroBackend } from '../src/zotero-backend';
import { resolveZoteroLocation, type ZoteroLocation } from '../src/zotero-profile';
import type { DeviceSettings, Settings } from '../src/types';
import type { HttpRequest, HttpResponse } from '../src/zotero';
import { createDatabaseFixture } from './database-fixture';
import { fixture, schema } from './fixtures';
import { writeAPI } from './write-api-fixture';
import { ReferenceWriter } from '../src/workbench/writes';

const directories: string[] = [];
afterEach(async () => { vi.useRealTimers(); for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });
async function temporary() { const directory = await mkdtemp(join(tmpdir(), 'zaf-backend-')); directories.push(directory); return directory; }
const missing = async (): Promise<ZoteroLocation> => { throw new Error('No database detected.'); };
const response = (value: unknown): HttpResponse => ({ status: 200, headers: { 'Zotero-Server-ID': 'fixture' }, text: JSON.stringify(value) });

function setup(http?: HttpRequest, locate: typeof resolveZoteroLocation = missing) {
  const settings = defaultSettings(); settings.betterBibtex = false; settings.zoteroWriteIntervalSeconds = 0;
  const device: DeviceSettings = { profileDirectory: '', dataDirectory: '', readMode: 'copy' };
  const { records, collections } = fixture();
  const request = vi.fn<HttpRequest>(http ?? (async url => {
    if (url.endsWith('/api/')) return response({});
    if (url.endsWith('/schema')) return response(schema);
    if (url.includes('/collections?')) return response(collections);
    if (url.endsWith('/fulltext')) return response({ content: 'Full text from HTTP' });
    if (url.endsWith('/file/view/url')) return { ...response({}), text: 'file:///fixture/paper.pdf' };
    if (url.endsWith('/settings/tagColors')) return response({ value: [] });
    return response(records);
  }));
  const backend = new ZoteroBackend(request, () => ({ settings, device }), undefined, locate);
  return { backend, settings, device, request, records };
}

async function databaseSetup(http?: HttpRequest) {
  const directory = await temporary();
  const db = createDatabaseFixture(join(directory, 'zotero.sqlite')); db.close();
  const result = setup(http, device => resolveZoteroLocation(device, { home: directory, profilesRoot: join(directory, 'profiles') }));
  result.device.dataDirectory = directory;
  return { ...result, directory };
}

describe('shared Zotero backend', () => {
  it('defaults to Auto and accepts only the two current connection methods', () => {
    expect(defaultSettings().connectionMethod).toBe('auto');
    expect(loadSettings(null).connectionMethod).toBe('auto');
    expect(loadSettings({ connectionMethod: 'http' }).connectionMethod).toBe('http');
    expect(loadSettings({ connectionMethod: 'invalid' as Settings['connectionMethod'] }).connectionMethod).toBe('auto');
  });

  it('uses a detected database for catalog, full text, attachment paths, and tag libraries without HTTP', async () => {
    const { backend, settings, request, directory } = await databaseSetup();
    const before = await readFile(join(directory, 'zotero.sqlite'));
    const source = await backend.source(settings);
    const catalog = await source.loadCatalog();
    expect(catalog.references).toHaveLength(2);
    expect(catalog.items.every(item => !!item.local)).toBe(true);
    expect(backend.readStatus).toMatchObject({ method: 'database', state: 'working' });
    expect(backend.activeReadMode).toBe('copy');
    expect(backend.libraries.map(library => library.value)).toContain('group-77');
    const attachment = catalog.items.find(item => item.data.itemType === 'attachment')!;
    expect(await source.attachmentFileURL(attachment)).toContain(directory);
    expect(await source.queryContent!([attachment])).toHaveLength(1);
    expect(await source.loadZoteroDescriptorTagLibraries!()).toEqual(catalog.zoteroDescriptorTagLibraries);
    expect(request).not.toHaveBeenCalled();
    expect(await readFile(join(directory, 'zotero.sqlite'))).toEqual(before);
    expect(backend.writeStatus.state).toBe('unchecked');
  });

  it.each(['auto', 'http'] as const)('uses HTTP for all ordinary reads in %s mode with no database', async method => {
    const { backend, settings, request } = setup(); settings.connectionMethod = method;
    const source = await backend.source(settings), catalog = await source.loadCatalog();
    const attachment = catalog.items.find(item => item.data.itemType === 'attachment')!;
    expect(await source.attachmentFileURL(attachment)).toBe('file:///fixture/paper.pdf');
    expect((await source.queryContent!([attachment]))[0]!.content).toBe('Full text from HTTP');
    expect(await source.loadZoteroDescriptorTagLibraries!()).toHaveLength(1);
    expect(request.mock.calls.map(([url]) => url).some(url => url.endsWith('/schema'))).toBe(true);
    expect(backend.readStatus).toMatchObject({ method: 'http', state: 'working' });
    expect(backend.readStatus.detail).toBe(method === 'auto' ? 'No local database detected; using the local HTTP API.' : '');
  });

  it('honors forced HTTP when a database is detected and retains local assets location', async () => {
    const { backend, settings, directory, request } = await databaseSetup(); settings.connectionMethod = 'http';
    const source = await backend.source(settings);
    expect((await source.loadCatalog()).items.every(item => !item.local)).toBe(true);
    expect(source.dataDirectory).toBe(directory);
    expect(request).toHaveBeenCalled();
    expect(backend.readStatus).toMatchObject({ method: 'http', state: 'working' });
    expect(backend.libraries).toEqual([]); expect(backend.activeReadMode).toBeUndefined();
  });

  it('reports a detected but invalid database without silently loading a different HTTP library', async () => {
    const { backend, settings, directory, request } = await databaseSetup();
    await writeFile(join(directory, 'zotero.sqlite'), 'invalid SQLite file');
    await expect((await backend.source(settings)).loadCatalog()).rejects.toThrow();
    expect(backend.readStatus).toMatchObject({ method: 'database', state: 'error' });
    expect(request).not.toHaveBeenCalled();
  });

  it('checks HTTP write availability independently without authorizing or mutating records', async () => {
    const { backend, settings, request } = await databaseSetup(async () => { throw new Error('Offline'); });
    await (await backend.source(settings)).loadCatalog();
    await backend.checkWrites();
    expect(backend.readStatus).toMatchObject({ method: 'database', state: 'working' });
    expect(backend.writeStatus).toMatchObject({ method: 'http', state: 'error' });
    request.mockResolvedValue(response({}));
    await backend.checkWrites();
    expect(backend.writeStatus).toMatchObject({ state: 'working', detail: expect.stringContaining('permission is checked') });
    expect(request.mock.calls.every(([url, options]) => url.endsWith('/api/') && options?.method === 'GET')).toBe(true);
  });

  it('rejects an HTTP service without Zotero identity and reports read failure without stale success', async () => {
    const { backend, settings, request } = setup();
    await (await backend.source(settings)).loadCatalog();
    request.mockResolvedValue({ status: 200, headers: {}, text: '{}' });
    await backend.checkWrites();
    expect(backend.writeStatus).toMatchObject({ state: 'error', detail: expect.stringContaining('identity') });
    request.mockRejectedValue(new Error('Offline'));
    await expect((await backend.source(settings)).loadCatalog()).rejects.toThrow('Offline');
    expect(backend.readStatus).toMatchObject({ method: 'http', state: 'error' });
  });

  it.each(['auto', 'http'] as const)('routes reviewed mutations through the shared HTTP writer in %s mode', async method => {
    const { records, catalog } = fixture(), api = writeAPI(records);
    const { backend, settings, directory } = await databaseSetup(api.request); settings.connectionMethod = method;
    const before = await readFile(join(directory, 'zotero.sqlite'));
    expect(backend.writeClient(settings.endpoint)).toBe(backend.writeClient(`${settings.endpoint}/api/`));
    const writer = new ReferenceWriter(backend.writeClient(settings.endpoint));
    const review = await writer.review(catalog.references.slice(0, 1), { kind: 'add-zotero-descriptor-tags', zoteroDescriptorTags: ['backend-test'] });
    await writer.apply(review);
    expect(api.authorizations).toHaveLength(1);
    expect(api.calls.some(call => call.options?.method === 'POST' && !call.url.endsWith('/authorize'))).toBe(true);
    expect(backend.writeStatus).toMatchObject({ method: 'http', state: 'working' });
    expect(backend.readStatus.state).toBe('unchecked');
    expect(await readFile(join(directory, 'zotero.sqlite'))).toEqual(before);
  });

  it('discards pending reads and old sources after connection settings change', async () => {
    const { backend, settings, request } = setup();
    const source = await backend.source(settings);
    let finish!: (response: HttpResponse) => void;
    request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const read = source.queryContent!([{ key: 'ATTACH01', version: 1, data: { itemType: 'attachment' } }]);
    const rejected = expect(read).rejects.toThrow('settings changed');
    settings.endpoint = 'http://127.0.0.1:23120'; backend.reset();
    finish(response({ content: 'old endpoint' }));
    await rejected;
    expect(backend.readStatus.state).toBe('unchecked');
    await expect(source.loadCatalog()).rejects.toThrow('settings changed');
  });

  it('does not apply stale HTTP probe status after device or endpoint changes', async () => {
    let finish!: (response: HttpResponse) => void;
    const { backend, device } = setup(() => new Promise(resolve => { finish = resolve; }));
    const pending = backend.checkWrites();
    await vi.waitFor(() => expect(finish).toBeDefined());
    device.profileDirectory = '/different/profile'; backend.reset();
    finish(response({})); await pending;
    expect(backend.writeStatus.state).toBe('unchecked');
  });

  it('rejects the complete connection check if settings change after reads finish but before the HTTP probe finishes', async () => {
    let finish!: (response: HttpResponse) => void;
    const { backend, settings } = await databaseSetup(() => new Promise(resolve => { finish = resolve; }));
    const pending = backend.checkConnection(async () => (await backend.source(settings)).loadCatalog());
    const rejected = expect(pending).rejects.toThrow('settings changed');
    await vi.waitFor(() => expect(backend.readStatus.state).toBe('working'));
    settings.connectionMethod = 'http'; backend.reset();
    finish(response({})); await rejected;
    expect(backend.readStatus.state).toBe('unchecked');
    expect(backend.writeStatus.state).toBe('unchecked');
  });

  it('records authorization rejection and subsequent transport recovery', async () => {
    const { backend, settings, request } = setup(async () => ({ status: 403, headers: { 'Zotero-Server-ID': 'fixture' }, text: '' }));
    await expect(backend.writeClient(settings.endpoint).beginBatch()).rejects.toThrow('denied');
    expect(backend.writeStatus).toMatchObject({ state: 'error', detail: expect.stringContaining('403') });
    request.mockResolvedValue(response({})); await backend.checkWrites();
    expect(backend.writeStatus.detail).toContain('permission is checked');
  });

  it('reports an HTTP timeout without leaving write availability stuck on Checking', async () => {
    vi.useFakeTimers();
    const { backend } = setup(() => new Promise(() => {}));
    const pending = backend.checkWrites();
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    expect(backend.writeStatus).toMatchObject({ state: 'error', detail: expect.stringContaining('did not respond') });
  });

  it('keeps application adapter construction in ZoteroBackend', async () => {
    const files = (await readdir('src', { recursive: true })).filter(file => file.endsWith('.ts'));
    const constructors: string[] = [], sqlite: string[] = [];
    for (const file of files) {
      const text = await readFile(join('src', file), 'utf8');
      if (/new Zotero(?:Client|Database|WriteClient)\(/.test(text)) constructors.push(file);
      if (text.includes("'node:sqlite'")) sqlite.push(file);
    }
    expect(constructors).toEqual(['zotero-backend.ts']);
    expect(sqlite.sort()).toEqual(['database-snapshot.ts', 'zotero-database.ts']);
  });
});
