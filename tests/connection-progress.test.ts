import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { ZoteroBackend, type ConnectionHealth } from '../src/zotero-backend';
import type { DeviceSettings, ZoteroRecord } from '../src/types';
import type { HttpRequest, HttpResponse } from '../src/zotero';
import { WorkbenchSession } from '../src/workbench/session';
import { fixture, schema } from './fixtures';

const response = (value: unknown, status = 200): HttpResponse => ({ status, text: JSON.stringify(value), headers: { 'Zotero-Server-ID': 'fixture' } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

function setup(http: HttpRequest) {
  const settings = defaultSettings(); settings.connectionMethod = 'http'; settings.betterBibtex = false;
  const device: DeviceSettings = { profileDirectory: '', dataDirectory: '', readMode: 'auto' };
  const request = vi.fn(http), progress: ConnectionHealth[] = [];
  const backend = new ZoteroBackend(request, () => ({ settings, device }), () => { progress.push({ ...backend.readStatus }); },
    async () => { throw new Error('No local database.'); });
  return { settings, request, progress, backend };
}

describe('connection progress and shared library refresh', () => {
  it('reports pagination and citation-key progress while later HTTP responses are still pending', async () => {
    const secondPage = deferred<HttpResponse>(), firstKeys = deferred<HttpResponse>(), secondKeys = deferred<HttpResponse>();
    const { collections } = fixture();
    const records: ZoteroRecord[] = Array.from({ length: 1001 }, (_, index) => ({
      key: `ITEM${String(index).padStart(4, '0')}`, version: 1, library: { type: 'user', id: 0 },
      data: { itemType: 'book', title: `Reference ${index}` },
    }));
    let keyBatches = 0;
    const state = setup(async url => {
      if (url.includes('/items?')) return new URL(url).searchParams.get('start') === '0' ? response(records.slice(0, 1000)) : secondPage.promise;
      if (url.includes('/collections?')) return response(collections);
      if (url.endsWith('/schema')) return response(schema);
      if (url.endsWith('/better-bibtex/json-rpc')) return ++keyBatches === 1 ? firstKeys.promise : secondKeys.promise;
      throw new Error(`Unexpected request: ${url}`);
    });
    state.settings.betterBibtex = true;
    const source = await state.backend.source(state.settings);
    let completed = false;
    const catalog = source.loadCatalog().then(value => { completed = true; return value; });
    await vi.waitFor(() => expect(state.backend.readStatus).toMatchObject({ state: 'checking', detail: 'Loading library: 1000 Zotero items, 2 collections received…' }));
    expect(completed).toBe(false); expect(keyBatches).toBe(0);
    secondPage.resolve(response(records.slice(1000)));
    await vi.waitFor(() => expect(state.backend.readStatus.detail).toBe('Loading citation keys: 0 / 1001…'));
    expect(completed).toBe(false);
    firstKeys.resolve(response({ result: Object.fromEntries(records.slice(0, 1000).map(record => [record.key, `cite-${record.key}`])) }));
    await vi.waitFor(() => expect(state.backend.readStatus.detail).toBe('Loading citation keys: 1000 / 1001…'));
    expect(completed).toBe(false);
    secondKeys.resolve(response({ result: { ITEM1000: 'cite-ITEM1000' } }));
    expect((await catalog).references).toHaveLength(1001);
    expect(state.backend.readStatus).toMatchObject({ method: 'http', state: 'working' });
    expect(state.progress.map(status => status.detail)).toEqual(expect.arrayContaining([
      'Loading item-type metadata…', 'Loading citation keys: 1001 / 1001…', 'Preparing library snapshot…',
    ]));
  });

  it('keeps a failed read visible when a parallel collections request finishes later', async () => {
    const collections = deferred<HttpResponse>();
    const state = setup(async url => {
      if (url.includes('/items?')) return response({}, 503);
      if (url.includes('/collections?')) return collections.promise;
      throw new Error(`Unexpected request: ${url}`);
    });
    const source = await state.backend.source(state.settings);
    await expect(source.loadCatalog()).rejects.toThrow('HTTP 503');
    const failed = state.backend.readStatus, reports = state.progress.length;
    expect(failed).toMatchObject({ state: 'error', detail: expect.stringContaining('HTTP 503') });
    collections.resolve(response(fixture().collections));
    await setImmediate();
    expect(state.backend.readStatus).toEqual(failed);
    expect(state.progress).toHaveLength(reports);
  });

  it('ignores pagination progress and completion from settings that were replaced during loading', async () => {
    const items = deferred<HttpResponse>();
    const state = setup(async url => {
      if (url.includes('/items?')) return items.promise;
      if (url.includes('/collections?')) return response([]);
      if (url.endsWith('/schema')) return response(schema);
      throw new Error(`Unexpected request: ${url}`);
    });
    const source = await state.backend.source(state.settings), pending = source.loadCatalog();
    const rejected = expect(pending).rejects.toThrow('settings changed');
    await vi.waitFor(() => expect(state.backend.readStatus.detail).toContain('collections received'));
    state.settings.libraryID = '42'; state.backend.reset();
    const reports = state.progress.length;
    items.resolve(response(fixture().records));
    await rejected;
    expect(state.backend.readStatus).toMatchObject({ method: 'http', state: 'unchecked', detail: '' });
    expect(state.progress).toHaveLength(reports);
  });

  it.each([200, 503])('reuses the connection-check catalog across workbench tabs when the write probe returns HTTP %i', async probeStatus => {
    const data = fixture();
    const state = setup(async url => {
      if (url.endsWith('/api/')) return response({}, probeStatus);
      if (url.includes('/items?')) return response(data.records);
      if (url.includes('/collections?')) return response(data.collections);
      if (url.endsWith('/schema')) return response(schema);
      throw new Error(`Unexpected request: ${url}`);
    });
    const load = vi.fn(async () => {
      const settings = structuredClone(state.settings), source = await state.backend.source(settings);
      return { catalog: await source.loadCatalog(), source, settings, references: [] };
    });
    const project = vi.fn(async () => []), session = new WorkbenchSession(load, project);
    const catalog = await state.backend.checkConnection(async () => {
      await session.refresh();
      return session.snapshot!.catalog;
    });
    expect(session.snapshot?.catalog).toBe(catalog);
    const requests = state.request.mock.calls.length;
    await session.ensure('references'); await session.ensure('annotations'); await session.ensure('references');
    expect(load).toHaveBeenCalledOnce(); expect(project).toHaveBeenCalledTimes(2);
    expect(session.snapshot?.catalog).toBe(catalog); expect(state.request).toHaveBeenCalledTimes(requests);
    expect(state.backend.readStatus.state).toBe('working');
    expect(state.backend.writeStatus.state).toBe(probeStatus === 200 ? 'working' : 'error');
    expect(state.request.mock.calls.filter(([url]) => url.endsWith('/api/'))).toHaveLength(1);
    expect(state.request.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
  });

  it.each(['refresh', 'ensure'] as const)('does not publish an invalidated catalog when %s finishes projecting rows after settings change', async operation => {
    const data = fixture(), projection = deferred<void>();
    const state = setup(async url => {
      if (url.endsWith('/api/')) return response({});
      if (url.includes('/items?')) return response(data.records);
      if (url.includes('/collections?')) return response(data.collections);
      if (url.endsWith('/schema')) return response(schema);
      throw new Error(`Unexpected request: ${url}`);
    });
    const load = vi.fn(async () => {
      const settings = structuredClone(state.settings), source = await state.backend.source(settings);
      return { catalog: await source.loadCatalog(), source, settings, references: [] };
    });
    const project = vi.fn(async () => { await projection.promise; return []; });
    const session = new WorkbenchSession(load, project);
    await session.refresh();
    const previous = session.snapshot, release = session.retain('references');
    const pending = operation === 'refresh' ? state.backend.checkConnection(async () => {
      await session.refresh(); return session.snapshot!.catalog;
    }) : session.ensure('references');
    const rejected = expect(pending).rejects.toThrow('settings changed');
    await vi.waitFor(() => expect(project).toHaveBeenCalledOnce());
    state.settings.libraryID = '42'; state.backend.reset(); session.invalidate();
    projection.resolve();
    await rejected;
    expect(session.snapshot).toBe(previous); expect(session.needsRefresh).toBe(true);
    await session.ensure('references');
    expect(session.needsRefresh).toBe(false); expect(session.snapshot).not.toBe(previous);
    expect(session.snapshot?.settings.libraryID).toBe('42');
    expect(load).toHaveBeenCalledTimes(operation === 'refresh' ? 3 : 2);
    expect(state.request.mock.calls.some(([url]) => url.includes('/users/42/items?'))).toBe(true);
    release();
  });
});
