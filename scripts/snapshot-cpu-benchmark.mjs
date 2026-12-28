import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = await mkdtemp(join(tmpdir(), 'zaf-snapshot-cpu-'));
try {
  const outfile = join(directory, 'benchmark.cjs');
  await build({
    stdin: { resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts', contents: `
      import { performance } from 'node:perf_hooks';
      import { buildCatalog } from './src/catalog';
      import { Templates } from './src/templates';
      import { projectAnnotationCatalog } from './src/workbench/model';
      import { projectReferences } from './src/workbench/reference-search';
      import { buildMetadataNodes } from './src/metadata-notes';
      import { projectItemContexts } from './src/workbench/items';
      import { MemoryVault } from './tests/fixtures';
      import { largeLibraryFixture } from './tests/large-library-fixture';
      async function run(iteration) {
        const { settings, records, collections } = largeLibraryFixture();
        const stages = []; let start = performance.now();
        const mark = stage => { stages.push({ stage, milliseconds: performance.now() - start }); start = performance.now(); };
        const catalog = buildCatalog(records, collections, settings); mark('buildCatalog');
        const references = projectReferences(catalog); mark('projectReferences');
        const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()), references); mark('projectAnnotationCatalog');
        projectItemContexts(catalog, settings); mark('previewCommentContexts');
        const metadata = buildMetadataNodes(catalog, settings); mark('previewMetadataNodes');
        console.log(JSON.stringify({ iteration, counts: { items: records.length, references: catalog.references.length,
          annotations: rows.length, collections: collections.length, tags: metadata.tags.length }, stages }));
      }
      (async () => { for (let iteration = 1; iteration <= 3; iteration++) await run(iteration); })().catch(error => { console.error(error); process.exitCode = 1; });
    ` },
    bundle: true, platform: 'node', format: 'cjs', outfile,
    plugins: [{ name: 'unused-browser-worker', setup(builder) {
      // This benchmark builds metadata nodes without evaluating note expressions or starting browser workers.
      builder.onResolve({ filter: /\?worker$/ }, args => ({ path: args.path, namespace: 'worker' }));
      builder.onLoad({ filter: /.*/, namespace: 'worker' }, () => ({ contents: 'export default "";', loader: 'js' }));
    } }],
  });
  const result = spawnSync(process.execPath, [outfile], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally { await rm(directory, { recursive: true, force: true }); }
