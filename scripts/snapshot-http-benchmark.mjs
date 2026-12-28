import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Measures the complete reader with deterministic per-request latency and synthetic records.
// Optional ZAF_HTTP_BENCHMARK_CLIENT points to a previously bundled { ZoteroClient } for comparisons.
const latency = Number(process.env.ZAF_BENCHMARK_LATENCY_MS ?? 25);
if (!Number.isFinite(latency) || latency < 0) throw new Error('Benchmark latency must be a nonnegative number.');
const directory = await mkdtemp(join(tmpdir(), 'zaf-snapshot-http-'));
try {
  const outfile = join(directory, 'fixture.cjs');
  await build({ stdin: { resolveDir: fileURLToPath(new URL('..', import.meta.url)), contents: `
    export { ZoteroClient } from './src/zotero';
    export { largeLibraryFixture } from './tests/large-library-fixture';
    export { schema } from './tests/fixtures';
  ` }, bundle: true, platform: 'node', format: 'cjs', outfile });
  const require = createRequire(import.meta.url);
  const { ZoteroClient, largeLibraryFixture, schema } = require(outfile);
  const Client = process.env.ZAF_HTTP_BENCHMARK_CLIENT ? require(process.env.ZAF_HTTP_BENCHMARK_CLIENT).ZoteroClient : ZoteroClient;
  const results = [];
  for (const betterBibtex of [false, true]) {
    const { settings, records, collections } = largeLibraryFixture(); settings.betterBibtex = betterBibtex;
    const requests = { items: 0, collections: 0, schema: 0, citationKeys: 0 };
    const client = new Client(settings, async (address, options) => {
      await delay(latency);
      const url = new URL(address), start = Number(url.searchParams.get('start')), limit = Number(url.searchParams.get('limit'));
      let value;
      if (url.pathname.endsWith('/items')) { requests.items++; value = records.slice(start, start + limit); }
      else if (url.pathname.endsWith('/collections')) { requests.collections++; value = collections.slice(start, start + limit); }
      else if (url.pathname.endsWith('/schema')) { requests.schema++; value = schema; }
      else if (url.pathname.endsWith('/json-rpc')) {
        requests.citationKeys++;
        const [keys] = JSON.parse(options.body).params;
        value = { result: Object.fromEntries(keys.map(key => [key, `benchmark-${key}`])) };
      } else throw new Error(`Unexpected benchmark request: ${address}`);
      return { status: 200, text: JSON.stringify(value), headers: { 'Last-Modified-Version': '1', 'Zotero-Server-ID': 'benchmark' } };
    });
    const started = performance.now(), catalog = await client.loadCatalog();
    results.push({ betterBibtex, milliseconds: Math.round(performance.now() - started), requests,
      counts: { items: catalog.items.length, references: catalog.references.length, annotations: catalog.annotations.length, collections: catalog.collections.length } });
  }
  console.log(JSON.stringify({ transport: 'Simulated HTTP; no real Zotero library accessed', latencyPerRequestMs: latency, results }, null, 2));
} finally { await rm(directory, { recursive: true, force: true }); }
