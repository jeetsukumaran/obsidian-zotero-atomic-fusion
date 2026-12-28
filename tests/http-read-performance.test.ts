import { describe, expect, it } from 'vitest';
import { ZoteroClient } from '../src/zotero';
import { largeLibraryFixture } from './large-library-fixture';
import { fixture, schema } from './fixtures';
import { defaultSettings } from '../src/defaults';

const response = (value: unknown) => ({ status: 200, text: JSON.stringify(value), headers: { 'Last-Modified-Version': '1' } });

describe('bounded local HTTP catalog batches', () => {
  it('loads the entire representative library with fourteen requests including citation keys', async () => {
    const { settings, records, collections } = largeLibraryFixture(); settings.betterBibtex = true;
    const pages: number[] = [], keyBatches: number[] = [], calls: string[] = [];
    const client = new ZoteroClient(settings, async (address, options) => {
      calls.push(address);
      const url = new URL(address), start = Number(url.searchParams.get('start')), limit = Number(url.searchParams.get('limit'));
      if (url.pathname.endsWith('/schema')) return response(schema);
      if (url.pathname.endsWith('/json-rpc')) {
        const payload = JSON.parse(options!.body!); expect(payload.method).toBe('item.citationkey');
        const keys = payload.params[0] as string[]; keyBatches.push(keys.length);
        return response({ result: Object.fromEntries(keys.map(key => [key, `cite-${key}`])) });
      }
      expect(limit).toBe(1000);
      const values = url.pathname.endsWith('/items') ? records : collections;
      pages.push(values.slice(start, start + limit).length);
      return response(values.slice(start, start + limit));
    });
    const catalog = await client.loadCatalog();
    expect(catalog.items.map(item => item.key).sort()).toEqual(records.map(item => item.key).sort());
    expect(catalog.collections).toHaveLength(collections.length);
    expect(catalog.annotations).toHaveLength(852);
    expect(catalog.references).toHaveLength(3443);
    expect(catalog.references.every(reference => reference.reference.citationKey === `cite-${reference.zt.referenceKey}`)).toBe(true);
    expect(calls).toHaveLength(14);
    expect(pages).toHaveLength(9); expect(Math.max(...pages)).toBe(1000);
    expect(keyBatches).toEqual([1000, 1000, 1000, 443]);
  });

  it('retains citation key ambiguity checks when indexing batch responses', async () => {
    const { records, collections } = fixture(), settings = defaultSettings(); settings.betterBibtex = true;
    records.push({ key: 'OTHER001', version: 1, library: records[0]!.library, data: { itemType: 'book', title: 'Unique citation key' } });
    const client = new ZoteroClient(settings, async url => response(url.endsWith('/json-rpc')
      ? { result: { PARENT01: 'first', '1:PARENT01': 'ambiguous', '1:OTHER001': 'unique', '2:OTHER001': false } }
      : url.endsWith('/schema') ? schema : url.includes('/collections?') ? collections : records));
    const catalog = await client.loadCatalog();
    expect(catalog.items.find(item => item.key === 'PARENT01')!.citationKey).toBeUndefined();
    expect(catalog.items.find(item => item.key === 'OTHER001')!.citationKey).toBe('unique');
  });

  it('rejects duplicate records across larger page boundaries', async () => {
    const { settings, records } = largeLibraryFixture(); settings.betterBibtex = false;
    const client = new ZoteroClient(settings, async url => response(url.includes('/collections?') ? []
      : new URL(url).searchParams.get('start') === '0' ? records.slice(0, 1000) : [records[999]]));
    await expect(client.loadCatalog()).rejects.toThrow('duplicate records');
  });
});
