import { revealWorkbenchAction } from './workbench-menu-helper.mjs';
import { searchSettings } from './search-settings-smoke.mjs';
import { verifyReferencesWorkbench } from './references-workbench-smoke.mjs';
import { verifySettings } from './settings-smoke.mjs';
import { verifyCitationNotes } from './citation-notes-smoke.mjs';
import { verifyWorkbenchSorting } from './workbench-sorting-smoke.mjs';
import { verifyWorkbenchLists } from './workbench-lists-smoke.mjs';
import { verifyAnnotationImages } from './annotation-images-smoke.mjs';
import { verifyAnnotationContent } from './annotation-content-smoke.mjs';
import { verifyRichContent } from './rich-content-smoke.mjs';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { parse } from 'yaml';

const executable = process.env.OBSIDIAN_EXECUTABLE;
if (!executable) throw new Error('Set OBSIDIAN_EXECUTABLE to the unpacked Obsidian executable.');
const temporary = await mkdtemp(join(tmpdir(), 'zaf-obsidian-smoke-'));
const vault = join(temporary, 'vault');
const profile = join(temporary, 'profile');
const data = join(temporary, 'zotero');
const artifacts = join(temporary, 'artifacts');
const pluginID = 'zotero-atomic-fusion';
const fixtureWorkers = { name: 'fixture-workers', setup(builder) {
  builder.onResolve({ filter: /\?worker$/ }, args => ({ path: resolve(args.resolveDir, args.path.slice(0, -7)), namespace: 'worker' }));
  builder.onLoad({ filter: /.*/, namespace: 'worker' }, async args => {
    const result = await build({ entryPoints: [args.path], bundle: true, write: false, platform: 'browser', format: 'iife', target: 'es2022' });
    return { contents: result.outputFiles[0].text, loader: 'text' };
  });
} };
await Promise.all([mkdir(join(vault, '.obsidian/plugins'), { recursive: true }), mkdir(profile), mkdir(join(data, 'cache/library'), { recursive: true }), mkdir(artifacts, { recursive: true })]);
await build({ entryPoints: ['tests/fixtures.ts'], outfile: join(temporary, 'fixtures.cjs'), bundle: true, platform: 'node', format: 'cjs', plugins: [fixtureWorkers] });
const { fixture, png, schema } = createRequire(import.meta.url)(join(temporary, 'fixtures.cjs'));
const { records, collections } = fixture();
if (process.env.OBSIDIAN_CITATION_PATHS_ONLY === '1') {
  records.find(record => record.key === 'ANNOT001').data.annotationText = `${'a'.repeat(119)}\\lambda = 1`;
}
records.push({ ...structuredClone(records[0]), key: 'NOANNOT1', data: { itemType: 'book', title: 'Lewis without annotations', creators: [{ name: 'Lewis', creatorType: 'author' }], tags: [], collections: [] } });
if (process.env.OBSIDIAN_RELATIONSHIPS_ONLY === '1') {
  records.push({ key: 'COMMENT1', version: 1, library: records[0].library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Research note</p>', tags: [] } });
}
if (process.env.OBSIDIAN_AGGREGATE_ONLY === '1') {
  records.push(
    { key: 'COMMENT1', version: 1, library: records[0].library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>First child note</p>', tags: [{ tag: 'first-note-tag' }] } },
    { key: 'COMMENT2', version: 1, library: records[0].library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Second child note</p>', tags: [{ tag: 'second-note-tag' }] } },
  );
}
if (process.env.OBSIDIAN_SELECTION_ONLY === '1') {
  const library = records[0].library;
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>First child note</p>', tags: [{ tag: 'first-note-tag' }] } },
    { key: 'COMMENT2', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Second child note</p>', tags: [{ tag: 'second-note-tag' }] } },
    { key: 'ATTACH02', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', title: 'Second attachment', linkMode: 'linked_url', url: 'https://example.org' } },
  );
  for (let index = 0; index < 70; index++) records.push({ key: `SEL${String(index).padStart(5, '0')}`, version: 1, library,
    data: { itemType: 'book', title: `Selection fixture ${index}`, tags: [], collections: [] } });
}
if (process.env.OBSIDIAN_ZOTERO_DESCRIPTOR_TAGS_ONLY === '1') {
  for (const record of records.slice(0, 4)) record.data.tags = [{ tag: 'Topic/A' }, { tag: 'topic/a', type: 1 }];
  const library = records[0].library;
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Tagged research note</p>', tags: [{ tag: 'Topic/A' }] } },
    { key: 'HIDDEN01', version: 1, library, data: { itemType: 'book', title: 'Outside the collection', tags: [{ tag: 'Topic/A' }], collections: [] } },
    { key: 'TRASH001', version: 1, library, data: { itemType: 'book', title: 'In trash', deleted: true, tags: [{ tag: 'Topic/A' }] } },
  );
}
if (process.env.OBSIDIAN_METADATA_NOTES_ONLY === '1') {
  records.find(record => record.key === 'ANNOT001').data.tags = [{ tag: '~Concept > islands : supports' }];
}
if (process.env.OBSIDIAN_QUERY_FILTERS_ONLY === '1') {
  records[0].data.title = 'Café ecology';
  records.push(
    { key: 'SOLOPDF1', version: 1, library: records[0].library, data: { itemType: 'attachment', title: 'Standalone report', tags: [], collections: [] } },
    { key: 'SOLONOTE', version: 1, library: records[0].library, data: { itemType: 'note', note: '<p>Independent notebook</p>', tags: [], collections: [] } },
  );
}
if (process.env.OBSIDIAN_REFERENCE_MODEL_ONLY === '1') {
  const library = records[0].library;
  records.push(
    { key: 'STAND001', version: 1, library, data: { itemType: 'attachment', title: 'Standalone field notes PDF', contentType: 'application/pdf', tags: [{ tag: 'fieldwork' }], collections: ['COLLECT2'] } },
    { key: 'NOTE0001', version: 1, library, data: { itemType: 'note', note: '<p>Independent notebook</p>', tags: [], collections: [] } },
    { ...structuredClone(records[2]), key: 'STANN001', data: { ...records[2].data, key: 'STANN001', parentItem: 'STAND001', annotationText: 'Standalone observation' } },
    { key: 'CHILD001', version: 1, library, data: { itemType: 'note', parentItem: 'STAND001', note: '<p>Fieldtrip memorandum</p>' } },
  );
}
collections.push({ key: 'COLLECT3', version: 1, library: collections[0].library, data: { key: 'COLLECT3', name: 'Nested collection', parentCollection: 'COLLECT2' } });
const longCollectionName = 'Evolutionary ecology and complex systems: long-collection-names-with-unbroken-sequences-that-must-wrap';
collections.push({ key: 'LONGCOL1', version: 1, library: { type: 'group', id: 9876, name: 'Multihierarchical Structuring of Selection in Coevolutionary Systems' }, data: { key: 'LONGCOL1', name: longCollectionName, parentCollection: false } });
records[0].data.unexpectedField = 'Available to templates without adding a property';
records.find(record => record.key === 'ANNOT001').data.dateAdded = '2024-05-01T10:00:00Z';
records.find(record => record.key === 'ANNOT002').data.dateAdded = '2024-05-03T10:00:00Z';
if (process.env.OBSIDIAN_SNAPSHOT_ONLY === '1') {
  await build({ entryPoints: ['tests/large-library-fixture.ts'], outfile: join(temporary, 'large-library-fixture.cjs'), bundle: true, platform: 'node', format: 'cjs', plugins: [fixtureWorkers] });
  const large = createRequire(import.meta.url)(join(temporary, 'large-library-fixture.cjs')).largeLibraryFixture();
  records.splice(0, records.length, ...large.records);
  collections.splice(0, collections.length, ...large.collections);
}
await build({ entryPoints: ['tests/database-fixture.ts'], outfile: join(temporary, 'database-fixture.cjs'), bundle: true, platform: 'node', format: 'cjs', plugins: [fixtureWorkers] });
const { createDatabaseFixture, addTrashedReferenceFixture } = createRequire(import.meta.url)(join(temporary, 'database-fixture.cjs'));
await writeFile(join(data, 'cache/library/ANNOT002.png'), png);
const mutations = [];
const writeControls = { remember: true, grant: false, authorizationRequests: 0, rejectAuthorizations: 0, retryAfter: 2, batches: [] };
let writeVersion = 1;
const zoteroDescriptorTagColors = { value: [{ name: 'Topic/A', color: '#ff0000' }], version: 1 };
let dropAPIConnections = false;
let holdAPIReview;
let releaseSearch;
let nativeSearchRecords;
const searches = [];
const editorReads = [];
let holdZoteroDescriptorTagLoad;
let holdCatalog;
let holdSnapshotPage;
const server = createServer(async (request, response) => {
  // Match Zotero's server.js: browser-style requests without the application header are closed.
  const browserRequest = request.headers['user-agent']?.startsWith('Mozilla/') || 'origin' in request.headers;
  if (dropAPIConnections || (browserRequest && !request.headers['zotero-allowed-request'] && !request.headers['x-zotero-connector-api-version'])) {
    request.socket.destroy(); return;
  }
  const url = new URL(request.url, 'http://localhost');
  if (request.method === 'GET') editorReads.push(url.toString());
  if (url.pathname.endsWith('/tags') && holdZoteroDescriptorTagLoad) await holdZoteroDescriptorTagLoad;
  if (url.pathname === '/api/' && holdAPIReview) await holdAPIReview;
  if (url.pathname === '/api/schema' && holdCatalog) await holdCatalog;
  const start = Number(url.searchParams.get('start'));
  if (url.pathname.endsWith('/items') && start === 1000 && holdSnapshotPage) await holdSnapshotPage;
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Last-Modified-Version', '1');
  response.setHeader('Zotero-Server-ID', 'smoke-instance');
  if (url.pathname === '/api/') response.end('{}');
  else if (url.pathname === '/api/local/authorize') {
    writeControls.authorizationRequests++;
    if (writeControls.rejectAuthorizations > 0) {
      writeControls.rejectAuthorizations--; response.statusCode = 429;
      response.setHeader('Retry-After', String(writeControls.retryAfter)); response.end('Too many authorization requests'); return;
    }
    writeControls.grant = true; response.end(JSON.stringify({ key: 'A'.repeat(32), remember: writeControls.remember }));
  }
  else if (url.pathname === '/api/schema') response.end(JSON.stringify(schema));
  else if (url.pathname.endsWith('/settings/tagColors')) {
    if (writeControls.colorsUnsupported) { response.statusCode = 404; response.removeHeader('Zotero-Server-ID'); response.end('No endpoint found'); return; }
    if (request.method === 'GET') { response.end(JSON.stringify(zoteroDescriptorTagColors)); return; }
    if (request.headers['zotero-api-key'] !== 'A'.repeat(32) || !writeControls.grant) { response.statusCode = 401; response.end('{}'); return; }
    if (!writeControls.remember) writeControls.grant = false;
    let body = ''; for await (const chunk of request) body += chunk;
    const input = body ? JSON.parse(body) : undefined;
    if ((request.method === 'DELETE' ? Number(request.headers['if-unmodified-since-version']) : input.version) !== zoteroDescriptorTagColors.version) { response.statusCode = 412; response.end('{}'); return; }
    zoteroDescriptorTagColors.value = request.method === 'DELETE' ? [] : input.value; zoteroDescriptorTagColors.version = ++writeVersion;
    mutations.push({ method: request.method, key: 'tagColors', body }); response.setHeader('Last-Modified-Version', String(writeVersion)); response.statusCode = 204; response.end();
  }
  else if (url.pathname.endsWith('/items') && ['POST', 'DELETE'].includes(request.method)) {
    if (request.headers['zotero-server-id'] !== 'smoke-instance' || request.headers['zotero-api-key'] !== 'A'.repeat(32) || !writeControls.grant) { response.statusCode = 401; response.end('{}'); return; }
    if (!writeControls.remember) writeControls.grant = false;
    const libraryType = url.pathname.includes('/groups/') ? 'group' : 'user';
    const libraryID = Number(url.pathname.split('/')[3]);
    const library = records.filter(record => record.library.type === libraryType && (record.library.id === libraryID || libraryType === 'user' && libraryID === 0));
    if (request.method === 'DELETE') {
      if (Number(request.headers['if-unmodified-since-version']) !== writeVersion) { response.statusCode = 412; response.end('{}'); return; }
      const keys = url.searchParams.get('itemKey').split(',');
      if (keys.length > 50) { response.statusCode = 400; response.end('{}'); return; }
      writeControls.batches.push({ method: request.method, keys });
      for (const key of keys) {
        const record = library.find(record => record.key === key);
        if (record) { mutations.push({ method: 'DELETE', key, body: '' }); records.splice(records.indexOf(record), 1); }
      }
      writeVersion++; response.statusCode = 204; response.end(); return;
    }
    if (request.headers['if-unmodified-since-version'] && Number(request.headers['if-unmodified-since-version']) !== writeVersion) { response.statusCode = 412; response.end('{}'); return; }
    let body = ''; for await (const chunk of request) body += chunk;
    const entries = JSON.parse(body);
    if (!Array.isArray(entries) || entries.length > 50) { response.statusCode = 413; response.end('{}'); return; }
    writeControls.batches.push({ method: request.method, keys: entries.map(entry => entry.key) });
    const result = { successful: {}, success: {}, unchanged: {}, failed: {} };
    for (const [index, entry] of entries.entries()) {
      const record = library.find(record => record.key === entry.key);
      if (!record || entry.version !== record.version) { result.failed[index] = { key: entry.key, code: record ? 412 : 404, message: 'Item changed' }; continue; }
      const { key, version, ...patch } = entry;
      mutations.push({ method: 'POST', key, body: JSON.stringify(entry) }); Object.assign(record.data, patch); record.version++;
      result.successful[index] = record; result.success[index] = key;
    }
    writeVersion++; response.setHeader('Last-Modified-Version', String(writeVersion)); response.end(JSON.stringify(result));
  }
  else if (url.pathname.endsWith('/tags')) {
    const library = records.filter(record => record.library.type === (url.pathname.includes('/groups/') ? 'group' : 'user') && (url.pathname.split('/')[3] === '0' || record.library.id === Number(url.pathname.split('/')[3])));
    const tags = [...new Set(library.flatMap(record => (record.data.tags ?? []).map(tag => tag.tag)))].map(tag => ({ tag }));
    response.setHeader('Total-Results', String(tags.length)); response.end(JSON.stringify(tags));
  }
  else if (url.pathname.endsWith('/items')) {
    response.setHeader('Last-Modified-Version', String(writeVersion));
    if (url.searchParams.get('format') === 'versions') { response.end('{}'); return; }
    let matches = records.filter(record => process.env.OBSIDIAN_SCOPE_ONLY === '1'
      || record.library.type === (url.pathname.includes('/groups/') ? 'group' : 'user') && (url.pathname.split('/')[3] === '0' || record.library.id === Number(url.pathname.split('/')[3])));
    if (url.searchParams.has('q')) {
      const query = url.searchParams.get('q');
      searches.push({ query, mode: url.searchParams.get('qmode') });
      if (query === 'slow') await new Promise(resolve => { releaseSearch = resolve; });
      const keys = query === 'lovelace' || query === 'slow' ? ['PARENT01'] : query === 'fulltext-only' ? ['ATTACH01'] : query === 'lewis' ? ['NOANNOT1'] : [];
      const libraryType = url.pathname.includes('/groups/') ? 'group' : 'user';
      matches = url.searchParams.get('qmode') === 'fields'
        ? matches.filter(record => record.data.tags?.some(tag => tag.tag.includes(query.slice(1, -1))))
        : (nativeSearchRecords ?? records).filter(record => keys.includes(record.key) && record.library.type === libraryType);
    }
    if (url.searchParams.has('itemKey')) matches = matches.filter(record => url.searchParams.get('itemKey').split(',').includes(record.key));
    if (url.searchParams.has('tag')) {
      const tags = url.searchParams.get('tag').replace(/^\\-/, '-').split('||').map(tag => tag.trim());
      matches = matches.filter(record => record.data.tags?.some(value => tags.includes(value.tag)));
    }
    response.setHeader('Total-Results', String(matches.length));
    if (url.searchParams.get('format') === 'keys') { response.end(matches.map(record => record.key).join('\n')); return; }
    const limit = Number(url.searchParams.get('limit')) || matches.length;
    response.end(JSON.stringify(matches.slice(start, start + limit)));
  }
  else if (url.pathname.endsWith('/collections')) response.end(JSON.stringify(collections.slice(start, start + (Number(url.searchParams.get('limit')) || collections.length))));
  else {
    const record = records.find(record => url.pathname.endsWith(`/items/${record.key}`));
    if (!record) { response.statusCode = 404; response.end('{}'); return; }
    if (request.method === 'GET') { response.end(JSON.stringify(record)); return; }
    response.statusCode = 405; response.end('{}');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const endpoint = `http://127.0.0.1:${server.address().port}`;
const pluginDirectory = join(vault, '.obsidian/plugins', process.env.OBSIDIAN_CITATION_PATHS_ONLY === '1' ? `obsidian-${pluginID}` : pluginID);
if (process.env.OBSIDIAN_CITATION_PATHS_ONLY === '1') {
  const installation = join(temporary, 'installed-plugin');
  await mkdir(installation);
  await symlink(installation, pluginDirectory, 'dir');
} else await mkdir(pluginDirectory, { recursive: true });
for (const asset of ['main.js', 'manifest.json', 'styles.css', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await cp(join(process.env.OBSIDIAN_PLUGIN_DIRECTORY || 'dist/zotero-atomic-fusion', asset), join(pluginDirectory, asset));
}
await writeFile(join(pluginDirectory, 'data.json'), process.env.OBSIDIAN_SETTINGS_RECOVERY_ONLY === '1' ? '{ invalid settings: 🐙'
  : JSON.stringify({ connectionMethod: 'http', endpoint, zoteroWriteIntervalSeconds: 0, zoteroDataDirectory: data, ...(process.env.OBSIDIAN_QUERY_FILTERS_ONLY === '1' ? {} : { annotationWorkbenchSearchSyntax: 'text', referenceWorkbenchSearchSyntax: 'text' }) }));
await writeFile(join(vault, '.obsidian/community-plugins.json'), JSON.stringify([pluginID]));
await writeFile(join(vault, '.obsidian/app.json'), JSON.stringify({ showInlineTitle: false, propertiesInDocument: 'hidden', alwaysUpdateLinks: true }));
await writeFile(join(profile, 'obsidian.json'), JSON.stringify({ vaults: { smoke: { path: vault, ts: Date.now(), open: true } } }));

const child = spawn(executable, ['--no-sandbox', '--disable-gpu', '--ozone-platform=headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`]);
const electronLogs = [];
child.stderr.on('data', chunk => electronLogs.push(String(chunk)));
let browser;
let page;
let databaseWriter;
const errors = [];
const exportLogs = [];
const checks = [];
try {
  const debugEndpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Obsidian did not expose its debugging endpoint.')), 20000);
    child.stderr.on('data', chunk => { const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(chunk)); if (match) { clearTimeout(timer); resolve(match[1]); } });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Obsidian exited with ${code}`)); });
  });
  browser = await chromium.connectOverCDP(debugEndpoint);
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? await context.waitForEvent('page');
  await page.setViewportSize({ width: 1400, height: 1000 });
  page.on('pageerror', error => errors.push(error.stack || error.message));
  page.on('console', message => { if (message.text().includes('[Zotero Atomic Fusion]')) exportLogs.push({ type: message.type(), text: message.text() }); });
  await page.waitForFunction(() => !!window.app?.plugins, { timeout: 20000 });
  const runtime = await page.evaluate(() => ({ installer: require('@electron/remote').app.getVersion(), versions: process.versions,
    platform: process.platform, architecture: process.arch }));
  await writeFile(join(artifacts, 'runtime.json'), JSON.stringify(runtime, null, 2));
  const trustButton = page.getByText('Trust author and enable plugins', { exact: true });
  await trustButton.click({ timeout: 15000 });
  if (process.env.OBSIDIAN_SETTINGS_RECOVERY_ONLY === '1') {
    const { verifySettingsRecovery } = await import('./settings-recovery-smoke.mjs');
    await verifySettingsRecovery({ page, pluginID, pluginDirectory, artifacts, checks });
  }
  await page.waitForFunction(id => !!window.app.plugins.plugins[id] && Object.keys(window.app.commands.commands).filter(command => command.startsWith(`${id}:`)).length === 15, pluginID);
  await page.waitForTimeout(500);
  for (const candidate of context.pages()) if (candidate !== page) await candidate.close();
  const execute = command => page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  const commands = await page.evaluate(id => Object.keys(window.app.commands.commands).filter(command => command.startsWith(`${id}:`)), pluginID);
  expect(commands.sort()).toEqual(['open-zotero-descriptor-tags-workbench', 'open-annotations-workbench', 'open-references-workbench', 'open-comments-workbench', 'open-attachments-workbench', 'browse-template-fields', 'create-citation-note', 'create-comment-note', 'create-annotation-note', 'create-descriptor-note', 'create-collection-note', 'find-and-replace-zotero-descriptor-tags', ...['enable', 'disable', 'toggle'].map(action => `${action}-all-filters`)].map(command => `${pluginID}:${command}`).sort());
  const descriptorCommandNames = await page.evaluate(id => ['open-zotero-descriptor-tags-workbench', 'create-descriptor-note', 'find-and-replace-zotero-descriptor-tags']
    .map(command => window.app.commands.commands[`${id}:${command}`].name), pluginID);
  expect(descriptorCommandNames).toEqual([
    'Zotero Atomic Fusion: Descriptor tags: Open workbench', 'Zotero Atomic Fusion: Descriptor tags: Create descriptor note',
    'Zotero Atomic Fusion: Descriptor tags: Find and replace in Zotero',
  ]);
  checks.push('The command palette registers the requested workbenches, note actions, global filters, and template variables.');
  if (process.env.OBSIDIAN_SETTINGS_RECOVERY_ONLY === '1') {
    expect(errors).toEqual([]);
    await writeFile(join(artifacts, 'settings-recovery-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_CITATION_PATHS_ONLY === '1') {
    const { verifyCitationPaths } = await import('./citation-paths-smoke.mjs');
    await verifyCitationPaths({ page, context, pluginID, vault, artifacts, checks });
    expect(errors).toEqual([]);
    await writeFile(join(artifacts, 'citation-paths-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_RELATIONSHIPS_ONLY === '1') {
    const { verifyNoteRelationshipControls } = await import('./note-relationship-controls-smoke.mjs');
    await verifyNoteRelationshipControls({ page, context, pluginID, vault, artifacts, checks });
    expect(errors).toEqual([]);
    await writeFile(join(artifacts, 'note-relationship-controls-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_SNAPSHOT_ONLY === '1') {
    const { verifySnapshotProgress } = await import('./snapshot-progress-smoke.mjs');
    await verifySnapshotProgress({ page, context, pluginID, artifacts, checks, editorReads, writeControls, mutations,
      holdPage: () => {
        let release; holdSnapshotPage = new Promise(resolve => { release = resolve; });
        return () => { holdSnapshotPage = undefined; release(); };
      },
      holdCatalog: () => {
        let release; holdCatalog = new Promise(resolve => { release = resolve; });
        return () => { holdCatalog = undefined; release(); };
      } });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'snapshot-progress-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_CONNECTION_ONLY === '1') {
    const database = createDatabaseFixture(join(data, 'zotero.sqlite'));
    addTrashedReferenceFixture(database); database.close();
    const { verifyConnections } = await import('./connection-smoke.mjs');
    await verifyConnections({ page, context, pluginID, data, artifacts, checks, offline: value => { dropAPIConnections = value; }, writeControls, mutations, editorReads,
      holdCatalog: () => {
        let release; holdCatalog = new Promise(resolve => { release = resolve; });
        return () => { holdCatalog = undefined; release(); };
      } });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'connection-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_METADATA_NOTES_ONLY === '1') {
    const { verifyMetadataNotes } = await import('./metadata-notes-smoke.mjs');
    await verifyMetadataNotes({ page, context, pluginID, vault, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'metadata-notes-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_LIFECYCLE_ONLY === '1') {
    const { verifyReleaseLifecycle } = await import('./release-lifecycle-smoke.mjs');
    await verifyReleaseLifecycle({ page, pluginID, data, artifacts, checks });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'release-lifecycle-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_SELECTION_ONLY === '1') {
    const { verifyWorkbenchSelection } = await import('./workbench-selection-smoke.mjs');
    await verifyWorkbenchSelection({ page, pluginID, artifacts, checks });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-selection-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_TOOLBARS_ONLY === '1') {
    const { verifyWorkbenchToolbars } = await import('./workbench-toolbars-smoke.mjs');
    await verifyWorkbenchToolbars({ page, context, pluginID, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-toolbars-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_SIDEBARS_ONLY === '1') {
    const { verifyWorkbenchSidebars } = await import('./workbench-sidebars-smoke.mjs');
    await verifyWorkbenchSidebars({ page, context, pluginID, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-sidebars-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_PRESENTATION_ONLY === '1') {
    const { verifyWorkbenchPresentation } = await import('./workbench-presentation-smoke.mjs');
    await verifyWorkbenchPresentation({ page, context, pluginID, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-presentation-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_ZOTERO_DESCRIPTOR_TAGS_ONLY === '1') {
    const { verifyZoteroDescriptorTagsWorkbench } = await import('./zotero-descriptor-tags-workbench-smoke.mjs');
    await verifyZoteroDescriptorTagsWorkbench({ page, pluginID, artifacts, checks, records, mutations, zoteroDescriptorTagColors, writeControls });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'zotero-descriptor-tags-workbench-smoke.json'), JSON.stringify({ checks, errors, mutations }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_GLOBAL_FILTERS_ONLY === '1') {
    const { verifyGlobalFilters } = await import('./global-filters-smoke.mjs');
    await verifyGlobalFilters({ page, context, pluginID, vault, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'global-filters-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_ZOTERO_DESCRIPTOR_TAG_SIDEBAR_ONLY === '1') {
    const { verifyZoteroDescriptorTagSidebar } = await import('./zotero-descriptor-tag-sidebar-smoke.mjs');
    await verifyZoteroDescriptorTagSidebar({ page, context, pluginID, artifacts, checks, records, mutations });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'zotero-descriptor-tag-sidebar-smoke.json'), JSON.stringify({ checks, errors, mutations }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_ZOTERO_DESCRIPTOR_TAG_REPLACEMENT_ONLY === '1') {
    const { verifyZoteroDescriptorTagReplacement } = await import('./zotero-descriptor-tag-replacement-smoke.mjs');
    await verifyZoteroDescriptorTagReplacement({ page, context, pluginID, artifacts, checks, records, mutations, writeControls });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'zotero-descriptor-tag-replacement-smoke.json'), JSON.stringify({ checks, errors, mutations }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_CHILDREN_ONLY === '1') {
    const { verifyReferenceChildFilters } = await import('./reference-child-filters-smoke.mjs');
    await verifyReferenceChildFilters({ page, context, pluginID, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'reference-child-filters-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_SCOPE_ONLY === '1') {
    const { verifyWorkbenchScope } = await import('./workbench-scope-smoke.mjs');
    await verifyWorkbenchScope({ page, context, pluginID, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-scope-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_MENUS_ONLY === '1') {
    const { verifyWorkbenchMenus } = await import('./workbench-menus-smoke.mjs');
    await verifyWorkbenchMenus({ page, pluginID, artifacts, checks, records, mutations, editorReads, holdZoteroDescriptorTags: () => {
      let release; holdZoteroDescriptorTagLoad = new Promise(resolve => { release = resolve; });
      return () => { holdZoteroDescriptorTagLoad = undefined; release(); };
    } });
    expect(errors).toEqual([]);
    await writeFile(join(artifacts, 'workbench-menus-smoke.json'), JSON.stringify({ checks, errors, mutations }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_EXPORT_ONLY === '1') {
    await execute('open-annotations-workbench');
    const workbench = page.locator('.zaf-workbench:visible').last();
    await expect(workbench.locator('.zaf-workbench-status')).toContainText('2 filtered');
    await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
    await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
    await page.getByText('Export annotations to file…', { exact: true }).click();
    const modal = page.locator('.modal:visible').last();
    await expect(modal.getByLabel('Format', { exact: true })).toHaveValue('markdown');
    await modal.getByLabel('Title', { exact: true }).fill('Selected annotations');
    await modal.getByLabel('Directory', { exact: true }).fill(artifacts);
    await page.screenshot({ path: join(artifacts, 'export-annotations-markdown.png') });
    await modal.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.locator('.modal:visible')).toHaveCount(0);
    const content = await readFile(join(artifacts, 'Selected annotations.md'), 'utf8');
    expect(content).toContain('Diversity depends on isolation.');
    expect(content).toContain('Species richness across islands');
    expect(content).toContain('data:image/png;base64,');
    checks.push('Selected annotations export together as Markdown with embedded images.');
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_ITEMS_ONLY === '1') {
    const { verifyItemWorkbenches } = await import('./item-workbenches-smoke.mjs');
    await verifyItemWorkbenches({ page, context, pluginID, vault, artifacts, checks, records, data, mutations });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'item-workbenches-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_QUERY_FILTERS_ONLY === '1') {
    const { verifyQueryFilters } = await import('./query-filters-smoke.mjs');
    await verifyQueryFilters({ page, pluginID, artifacts, checks });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'query-filters-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_REFERENCE_MODEL_ONLY === '1') {
    const { verifyReferenceModel } = await import('./reference-model-smoke.mjs');
    await verifyReferenceModel({ page, pluginID, vault, artifacts, checks });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'reference-model-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_MARKDOWN_ONLY === '1') {
    await verifyRichContent({ page, context, pluginID, vault, artifacts, checks, records, data });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'rich-content-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_CONTENT_ONLY === '1') {
    await verifyAnnotationContent({ page, context, pluginID, vault, data, artifacts, checks, records, png });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'annotation-content-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_IMAGES_ONLY === '1') {
    await verifyAnnotationImages({ page, context, pluginID, vault, data, artifacts, checks, png });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'annotation-images-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_LISTS_ONLY === '1') {
    await verifyWorkbenchLists({ page, context, pluginID, vault, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-lists-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_RELEVANCE_ONLY === '1') {
    const { verifyWorkbenchRelevance } = await import('./workbench-relevance-smoke.mjs');
    await verifyWorkbenchRelevance({ page, context, pluginID, vault, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-relevance-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_SORTING_ONLY === '1') {
    await verifyWorkbenchSorting({ page, context, pluginID, vault, artifacts, checks, records });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'workbench-sorting-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_REFERENCES_ONLY === '1') {
    await verifyReferencesWorkbench({ page, context, pluginID, vault, artifacts, checks, records, mutations });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'references-workbench-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_AGGREGATE_ONLY === '1') {
    await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      Object.assign(plugin.settings, { annotationNoteModality: 'aggregate', commentNoteModality: 'aggregate',
        autoCreateAnnotationNote: true, autoCreateCommentNote: false, importImages: false });
      await plugin.session.ensure('comments');
      const snapshot = plugin.session.snapshot;
      await plugin.openAnnotationNotes(snapshot.catalog.annotations, snapshot);
      void plugin.itemOperations.openComments(snapshot.catalog.comments, snapshot);
    }, pluginID);
    const missingComments = page.locator('.modal:visible').last();
    await expect(missingComments).toContainText('Create 1 missing Comment note.');
    await expect(missingComments.locator('.zaf-note-generation-summary')).toContainText('1 note to generate: 1 comment note.');
    await missingComments.getByRole('button', { name: 'Create and open', exact: true }).click();
    await expect(missingComments).toBeHidden();
    const base = join(vault, 'References/Sources/L/lovelace2024');
    await expect.poll(async () => readFile(join(base, 'lovelace2024--Comments.md'), 'utf8').then(() => true, () => false)).toBe(true);
    const annotations = await readFile(join(base, 'lovelace2024--Annotations--ATTACH01.md'), 'utf8');
    const comments = await readFile(join(base, 'lovelace2024--Comments.md'), 'utf8');
    expect(annotations).toContain('# [lovelace2024] Article PDF');
    expect(annotations).toContain('Diversity depends on isolation.');
    expect(annotations).toContain('Species richness across islands');
    expect(comments).toContain('## First child note');
    expect(comments).toContain('## Second child note');
    const frontmatter = text => parse(/^---\n([\s\S]*?)\n---/u.exec(text)[1]);
    expect(frontmatter(annotations)['descriptor-tags']).toEqual(['islands', 'evolution', 'theory']);
    expect(frontmatter(annotations)['zotero-key']).toEqual(['ANNOT001', 'ANNOT002']);
    expect(frontmatter(annotations)['zotero-link']).toEqual(['zotero://open/library/items/ATTACH01?annotation=ANNOT001&page=12', 'zotero://open/library/items/ATTACH01?annotation=ANNOT002&page=14']);
    expect(frontmatter(annotations)).toMatchObject({ 'reference-attachment-key': 'ATTACH01', 'reference-attachment-title': 'Article PDF' });
    expect(frontmatter(comments)['descriptor-tags']).toEqual(['first-note-tag', 'islands', 'evolution', 'second-note-tag']);
    expect(frontmatter(comments)['zotero-key']).toEqual(['COMMENT1', 'COMMENT2']);
    expect(frontmatter(comments)['zotero-link']).toEqual(['zotero://select/library/items/COMMENT1', 'zotero://select/library/items/COMMENT2']);
    await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      for (const path of ['References/Sources/L/lovelace2024/lovelace2024--Annotations--ATTACH01.md', 'References/Sources/L/lovelace2024/lovelace2024--Comments.md']) {
        await window.app.vault.modify(window.app.vault.getAbstractFileByPath(path), '---\npersonal: keep\n---\nOld body');
      }
      plugin.referenceOperations.generate([snapshot.catalog.references.find(reference => reference.zt.referenceKey === 'PARENT01')], 'Selected');
    }, pluginID);
    const aggregateDialog = page.locator('.modal:visible').last();
    await expect(aggregateDialog.getByRole('rowheader', { name: 'Annotation notes (1)' })).toBeVisible();
    await expect(aggregateDialog.getByRole('rowheader', { name: 'Comment notes (1)' })).toBeVisible();
    await expect(aggregateDialog.locator('.zaf-note-generation-summary')).toContainText('1 note to generate: 1 citation note.');
    await expect(aggregateDialog.locator('.zaf-note-generation-summary')).toContainText('2 existing notes may receive property or backlink updates: 1 annotation note, 1 comment note.');
    await page.screenshot({ path: join(artifacts, 'aggregate-link-updates-dialog.png') });
    await aggregateDialog.getByRole('checkbox', { name: 'Citation notes → Annotation notes: Generate' }).check();
    await aggregateDialog.getByRole('checkbox', { name: 'Citation notes → Comment notes: Generate' }).check();
    await expect(aggregateDialog.locator('.zaf-note-generation-summary')).toContainText('3 notes to generate: 1 citation note, 1 annotation note, 1 comment note.');
    await expect(aggregateDialog.locator('.zaf-note-generation-summary')).not.toContainText('existing notes may receive');
    await page.screenshot({ path: join(artifacts, 'aggregate-generation-dialog.png') });
    await aggregateDialog.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(aggregateDialog).toBeHidden();
    const updatedAnnotations = await readFile(join(base, 'lovelace2024--Annotations--ATTACH01.md'), 'utf8');
    const updatedComments = await readFile(join(base, 'lovelace2024--Comments.md'), 'utf8');
    expect(updatedAnnotations).toContain('Diversity depends on isolation.');
    expect(updatedComments).toContain('Second child note');
    expect(frontmatter(updatedAnnotations).personal).toBe('keep');
    expect(frontmatter(updatedComments).personal).toBe('keep');
    expect(frontmatter(await readFile(join(base, '@lovelace2024.md'), 'utf8')).type).toBe('Reference--Citation');
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await page.screenshot({ path: join(artifacts, 'aggregate-comment-note.png') });
    checks.push('Aggregate counts distinguish existing link targets from selected content updates; generation updates existing related bodies and combines descriptor tags.');
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else if (process.env.OBSIDIAN_SETTINGS_ONLY === '1') {
    // Settings scenarios address fixture annotations in oldest-first order.
    await page.evaluate(id => { Object.assign(window.app.plugins.plugins[id].settings,
      { annotationWorkbenchDefaultSortField: 'dateAdded', annotationWorkbenchDefaultSortDirection: 'asc' }); }, pluginID);
    await execute('open-annotations-workbench');
    await expect(page.locator('.zaf-workbench-status')).toContainText('2 filtered');
    await verifyCitationNotes({ page, pluginID, vault, artifacts, checks });
    await verifySettings({ page, context, pluginID, vault, artifacts, checks });
    expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
    await writeFile(join(artifacts, 'settings-smoke.json'), JSON.stringify({ checks, errors }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  } else {
  // These interaction scenarios address fixture rows in oldest-first order.
  // OBSIDIAN_SORTING_ONLY verifies the document-position default and other choices.
  await page.evaluate(id => { Object.assign(window.app.plugins.plugins[id].settings,
    { annotationWorkbenchDefaultSortField: 'dateAdded', annotationWorkbenchDefaultSortDirection: 'asc' }); }, pluginID);
  await execute('open-annotations-workbench');
  const workbench = page.locator('.zaf-workbench:visible').last();
  const status = workbench.locator('.zaf-workbench-status');
  const summary = workbench.locator('.zaf-workbench-summary');
  const zoteroLabels = ['Edit fields…', 'Edit descriptor tags…', 'Open annotations in Zotero', 'Open references in Zotero', 'Delete annotations in Zotero…'];
  const openZoteroMenu = async () => {
    await page.locator('.menu-item').filter({ has: page.getByText('Zotero', { exact: true }) }).hover();
    await expect(page.locator('.menu-item').filter({ has: page.getByText(zoteroLabels[0], { exact: true }) })).toBeVisible();
  };
  const action = async label => {
    const menu = ['Flag all', 'Unflag all', 'Invert flags'].includes(label) ? 'Flags…' : ['Collapse all', 'Expand all', 'Invert collapsed groups'].includes(label) ? 'Groups…' : 'Actions…';
    await workbench.getByRole('button', { name: menu, exact: true }).click();
    if (zoteroLabels.includes(label)) await openZoteroMenu();
    await revealWorkbenchAction(page, label);
    await page.locator('.menu-item').filter({ hasText: label }).filter({ has: page.getByText(label, { exact: true }) }).click();
  };

  const modal = page.locator('.modal:visible').last();
  await expect(status).toContainText('2 filtered · 0 flagged · 2 unflagged');
  await verifyCitationNotes({ page, pluginID, vault, artifacts, checks });
  await expect(summary).toHaveText('2 annotations from 1 reference shown out of 2 annotations from 1 reference available');
  await expect(summary.locator('strong')).toHaveText('2 annotations from 1 reference');
  await searchSettings(workbench, dialog => expect(dialog.getByLabel('Search target', { exact: true })).toHaveValue('references'));
  const searchInput = workbench.getByLabel('Search Zotero', { exact: true });
  await searchInput.fill('lovelace');
  await expect(status).toContainText('2 baseline matches');
  await expect(workbench.locator('.tabulator-row').first()).toContainText('Reference creator 1');
  await searchInput.fill('informationssasasasastheory');
  await expect(status).toContainText('0 filtered');
  await searchInput.fill('lovelce');
  await expect(status).toContainText('0 filtered');
  await searchSettings(workbench, dialog => dialog.getByLabel('Include similar spellings').check());
  await expect(status).toContainText('2 similar-spelling additions');
  await workbench.locator('.tabulator-row .tabulator-cell').nth(1).click();
  await expect(workbench.locator('.zaf-match-reason')).toContainText('Similar spelling');
  await workbench.screenshot({ path: join(artifacts, 'search-similar.png') });
  await searchSettings(workbench, dialog => dialog.getByLabel('Include similar spellings').uncheck());
  await searchInput.fill('lewis');
  await expect(status).toContainText('1 reference matches before annotation filters · 1 without annotations');
  await status.getByText('Matching references without annotations', { exact: true }).click();
  await expect(status.getByRole('link', { name: /Lewis without annotations/ })).toBeVisible();
  await workbench.screenshot({ path: join(artifacts, 'search-without-annotations.png') });
  await searchSettings(workbench, dialog => dialog.getByLabel('Search engine', { exact: true }).selectOption('zotero'));
  await searchInput.fill('lovelace');
  await expect(status).toContainText('2 baseline matches');
  await expect(workbench.locator('.tabulator-row').first()).toContainText('Zotero · Title, creator, year');
  await searchSettings(workbench, dialog => dialog.getByLabel('Reference search fields', { exact: true }).selectOption('everything'));
  await searchInput.fill('fulltext-only');
  await expect(status).toContainText('2 filtered');
  expect(searches.at(-1)).toEqual({ query: 'fulltext-only', mode: 'everything' });
  await searchInput.fill('slow');
  await expect.poll(() => typeof releaseSearch).toBe('function');
  await searchInput.fill('unmatched');
  await expect(status).toContainText('0 filtered');
  releaseSearch();
  await page.waitForTimeout(300);
  await expect(status).toContainText('0 filtered');
  await searchSettings(workbench, dialog => dialog.getByLabel('Search engine', { exact: true }).selectOption('snapshot'));
  await searchSettings(workbench, dialog => expect(dialog.getByLabel('Reference search fields', { exact: true })).toHaveValue('titleCreatorYear'));
  await searchInput.fill('');
  await expect(status).toContainText('2 filtered');
  checks.push('Reference search uses literal metadata by default, labels opt-in spelling additions, lists references without annotations, delegates full-text searches to the local Zotero API, and discards superseded responses.');
  const workbenchWindowOpened = context.waitForEvent('page');
  await page.evaluate(id => window.app.plugins.plugins[id].openWorkbench({}, 'window', 'annotations'), pluginID);
  const workbenchWindow = await workbenchWindowOpened;
  workbenchWindow.on('pageerror', error => errors.push(error.stack || error.message));
  await workbenchWindow.setViewportSize({ width: 1400, height: 850 });
  await expect(workbenchWindow.locator('.zaf-workbench-status')).toContainText('2 filtered · 0 flagged · 2 unflagged');
  const windowImage = workbenchWindow.locator('.zaf-image-thumbnail img').first();
  await expect(windowImage).toBeVisible();
  await expect.poll(() => windowImage.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await searchSettings(workbenchWindow, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbenchWindow.getByLabel('Search Zotero', { exact: true }).fill('dispersal');
  await expect(workbenchWindow.locator('.zaf-workbench-status')).toContainText('1 filtered');
  await expect(workbenchWindow.locator('.zaf-workbench-summary')).toHaveText('1 annotation from 1 reference shown out of 2 annotations from 1 reference available');
  await expect(status).toContainText('2 filtered');
  await workbenchWindow.screenshot({ path: join(artifacts, 'workbench-new-window.png') });
  const secondWorkbenchWindowOpened = context.waitForEvent('page');
  await page.evaluate(id => window.app.plugins.plugins[id].openWorkbench({}, 'window', 'annotations'), pluginID);
  const secondWorkbenchWindow = await secondWorkbenchWindowOpened;
  secondWorkbenchWindow.on('pageerror', error => errors.push(error.stack || error.message));
  await expect(secondWorkbenchWindow.locator('.zaf-workbench-status')).toContainText('2 filtered');
  expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-annotation-workbench').length)).toBe(3);
  // Close the views through Obsidian so browser-target cleanup cannot leave stale leaves.
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-fusion-annotation-workbench')) {
      if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
    }
  });
  if (!secondWorkbenchWindow.isClosed()) await secondWorkbenchWindow.close();
  if (!workbenchWindow.isClosed()) await workbenchWindow.close();
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-annotation-workbench').length)).toBe(1);
  checks.push('The new-window command creates a fresh native workbench on each invocation, renders images, and keeps window filters independent of existing tabs.');
  const fieldsWindow = context.waitForEvent('page');
  await execute('browse-template-fields');
  const fieldsPage = await fieldsWindow;
  fieldsPage.on('pageerror', error => errors.push(error.stack || error.message));
  await fieldsPage.setViewportSize({ width: 1000, height: 760 });
  await expect(fieldsPage.locator('.zaf-template-fields')).toBeVisible();
  await expect(fieldsPage.getByRole('status')).toContainText('5 items inspected');
  await fieldsPage.getByLabel('Filter template variables').fill('reference.title');
  await expect(fieldsPage.locator('tbody tr').filter({ has: fieldsPage.getByText('reference.title', { exact: true }) })).toContainText('Title of the top-level reference.');
  await fieldsPage.screenshot({ path: join(artifacts, 'liquid-variables.png') });
  await fieldsPage.getByLabel('Filter template variables').fill('annotation.zoteroDescriptorTagsCombined');
  await expect(fieldsPage.getByText('annotation.zoteroDescriptorTagsCombined.list', { exact: true })).toBeVisible();
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('dispersal');
  await expect(status).toContainText('1 filtered');
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await expect(status).toContainText('2 filtered');
  await execute('browse-template-fields');
  expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-fusion-template-fields').length)).toBe(1);
  // A failed refresh keeps the glossary usable, including built-in fields.
  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    plugin.templateContextsBeforeSmoke = plugin.templateContexts;
    plugin.templateContexts = async () => { throw new Error('Offline glossary check'); };
  }, pluginID);
  await fieldsPage.getByRole('button', { name: 'Refresh template variables', exact: true }).click();
  await expect(fieldsPage.getByRole('status')).toContainText('Offline glossary check');
  await expect(fieldsPage.getByText('annotation.zoteroDescriptorTagsCombined.list', { exact: true })).toBeVisible();
  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    plugin.templateContexts = plugin.templateContextsBeforeSmoke; delete plugin.templateContextsBeforeSmoke;
  }, pluginID);
  const fieldsClosed = fieldsPage.waitForEvent('close');
  await fieldsPage.evaluate(() => window.close());
  await fieldsClosed;
  checks.push('The Template variables command opens a searchable non-modal window, reuses it, preserves the glossary after a failed refresh, and leaves workbench search usable.');
  await expect(workbench.getByLabel('Action target', { exact: true })).toHaveValue('all-filtered');
  expect(await workbench.getByLabel('Action target', { exact: true }).locator('option').allTextContents()).toEqual(['All filtered', 'Mouse-selected', 'Flagged', 'Unflagged']);
  await action('Generate annotation notes');
  await expect(modal).toContainText('2 annotations · All filtered');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  const rows = workbench.locator('.tabulator-row:not(.tabulator-group)');
  await expect(rows).toHaveCount(2);
  await expect(workbench.getByLabel('Group annotations')).toHaveValue('none');
  await expect(workbench.locator('.tabulator-group')).toHaveCount(0);
  await expect(workbench.locator('.zaf-workbench-footer button')).toHaveCount(0);
  await expect(workbench.getByRole('button', { name: 'Groups…', exact: true })).toBeHidden();
  expect(await workbench.locator('.tabulator-col:visible .tabulator-col-title').allTextContents()).toEqual(['Flag', 'Reference', 'Annotation', 'Annotation descriptor tags', 'Reference descriptor tags', 'Created', 'Modified', 'Order']);
  const imageCell = rows.last().locator('.tabulator-cell[tabulator-field=c1]');
  const highlightCell = rows.first().locator('.tabulator-cell[tabulator-field=c1]');
  const thumbnail = imageCell.locator('img');
  await imageCell.scrollIntoViewIfNeeded();
  await expect(thumbnail).toBeVisible();
  await expect.poll(() => thumbnail.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  expect((await imageCell.locator('.zaf-image-thumbnail').boundingBox()).height).toBe(96);
  expect((await imageCell.boundingBox()).height).toBeGreaterThanOrEqual(96);
  await expect(highlightCell.locator('blockquote')).toHaveText('Diversity depends on isolation.\nColonization provides a second influence.');
  await expect(highlightCell.locator('img')).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'image-column.png') });
  await unlink(join(data, 'cache/library/ANNOT002.png'));
  await rows.last().locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect.poll(() => workbench.locator('.zaf-workbench-preview img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
  await imageCell.scrollIntoViewIfNeeded();
  await expect(imageCell).toContainText('Image unavailable');
  await expect(highlightCell.locator('blockquote')).toHaveText('Diversity depends on isolation.\nColonization provides a second influence.');
  await expect(highlightCell.locator('img')).toHaveCount(0);
  await writeFile(join(data, 'cache/library/ANNOT002.png'), png);
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id]; plugin.settings.importImages = false;
    await plugin.session.refresh();
  }, pluginID);
  await imageCell.scrollIntoViewIfNeeded();
  await expect(thumbnail).toBeVisible();
  await rows.last().locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(workbench.locator('.zaf-workbench-preview img')).toBeVisible();
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.importImages = true; }, pluginID);
  checks.push('The default Annotation column displays highlight and comment sections with only a Comment subtitle alongside a decoded 96 px thumbnail, reports missing images, retries on refresh, and works with image importing disabled.');
  const highlightRecord = records.find(record => record.key === 'ANNOT001');
  const originalHighlight = highlightRecord.data.annotationText;
  highlightRecord.data.annotationText = '<b>Literal highlight</b>\nA second line that wraps in a narrow column.';
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    plugin.settings.annotationWorkbenchColumns[1].content = 'highlight-or-image';
    plugin.settings.annotationWorkbenchColumns[1].textFormat = 'plain';
    plugin.settings.annotationWorkbenchColumns[1].wrap = true; plugin.settings.annotationWorkbenchColumns[1].widthPreference = 'short';
    await plugin.session.refresh();
  }, pluginID);
  await expect(highlightCell).toHaveText(highlightRecord.data.annotationText);
  await expect(highlightCell.locator('b, img')).toHaveCount(0);
  await expect(highlightCell).toHaveCSS('white-space', 'pre-wrap');
  expect((await highlightCell.boundingBox()).height).toBeGreaterThan(36);
  await expect(thumbnail).toBeVisible();
  await page.screenshot({ path: join(artifacts, 'highlight-or-image-wrapped.png') });
  highlightRecord.data.annotationText = '';
  await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
  await expect(highlightCell).toHaveText('');
  await expect(highlightCell.locator('img')).toHaveCount(0);
  highlightRecord.data.annotationText = originalHighlight;
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    plugin.settings.annotationWorkbenchColumns[1].content = 'text-or-image';
    plugin.settings.annotationWorkbenchColumns[1].textFormat = 'auto';
    plugin.settings.annotationWorkbenchColumns[1].wrap = false; plugin.settings.annotationWorkbenchColumns[1].widthPreference = 'long';
    await plugin.session.refresh();
  }, pluginID);
  checks.push('Highlight or image preserves literal highlight text, supports wrapping beside image rows, and leaves annotations without either content empty.');
  // Buffered rows may be detached before their horizontally hidden image becomes visible.
  const beforeImageScroll = [...records];
  for (let index = 0; index < 80; index++) {
    const item = structuredClone(beforeImageScroll.find(item => item.key === 'ANNOT002'));
    item.key = item.data.key = `LAZY${String(index).padStart(4, '0')}`;
    item.data.annotationSortIndex = `10000|${String(index).padStart(6, '0')}`;
    records.push(item);
  }
  await writeFile(join(data, 'cache/library/LAZY0030.png'), png);
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    // Put Annotation after tags so its images start outside the viewport.
    const [highlight] = plugin.settings.annotationWorkbenchColumns.splice(1, 1);
    plugin.settings.annotationWorkbenchColumns.splice(2, 0, highlight);
    plugin.settings.annotationWorkbenchColumns[1].widthPreference = 'extra-long';
    await plugin.session.refresh();
  }, pluginID);
  await expect(status).toContainText('82 filtered');
  const scrollToImage = key => page.evaluate(key => window.app.workspace.getMostRecentLeaf().view.table.scrollToRow(`zotero-user-12345-${key}`, 'top', false), key);
  await scrollToImage('LAZY0030');
  const recycledImage = rows.filter({ has: page.locator('.zaf-flag-toggle[aria-label$="LAZY0030"]') }).locator('.tabulator-cell[tabulator-field=c2]');
  await expect(recycledImage).toContainText('Loading image');
  await expect(recycledImage.locator('img')).toHaveCount(0);
  await scrollToImage('ANNOT001');
  await expect(recycledImage).toHaveCount(0);
  await scrollToImage('LAZY0030');
  await recycledImage.scrollIntoViewIfNeeded();
  await expect.poll(() => recycledImage.locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: join(artifacts, 'image-virtual-scroll.png') });
  records.splice(0, records.length, ...beforeImageScroll);
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    const [highlight] = plugin.settings.annotationWorkbenchColumns.splice(2, 1);
    plugin.settings.annotationWorkbenchColumns.splice(1, 0, highlight);
    plugin.settings.annotationWorkbenchColumns[2].widthPreference = 'default';
    await plugin.session.refresh();
  }, pluginID);
  await expect(status).toContainText('2 filtered');
  checks.push('Images remain lazy while outside the horizontal viewport and load after their rows are detached and reused by virtual scrolling. The detail pane reuses a loaded image without another disk read.');
  const orderHeader = workbench.locator('.tabulator-col').filter({ has: page.getByText('Order', { exact: true }) });
  expect((await orderHeader.boundingBox()).width).toBeLessThan(100);

  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Add rule', exact: true }).click());
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter field', { exact: true }).selectOption('annotation.highlight'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Match mode', { exact: true }).selectOption('empty'));
  await expect(status).toContainText('1 filtered');
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT002$/);
  await searchSettings(workbench, dialog => expect(dialog.getByLabel('Filter value', { exact: true })).toHaveCount(0));
  await searchSettings(workbench, dialog => dialog.getByLabel('Match mode', { exact: true }).selectOption('not-empty'));
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT001$/);
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter field', { exact: true }).selectOption('annotation.hasImage'));
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT002$/);
  await searchSettings(workbench, dialog => dialog.getByLabel('Match mode', { exact: true }).selectOption('is-false'));
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT001$/);
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf();
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: leaf.view.getState() });
  });
  await expect(status).toContainText('1 filtered');
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT001$/);

  await searchSettings(workbench, dialog => expect(dialog.getByLabel('Match mode', { exact: true })).toHaveValue('is-false'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter field', { exact: true }).selectOption('annotation.dateAdded'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Match mode', { exact: true }).selectOption('before'));
  await searchSettings(workbench, dialog => expect(dialog.getByLabel('Filter value', { exact: true })).toHaveAttribute('type', 'date'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter value', { exact: true }).fill('2024-05-02'));
  await expect(status).toContainText('1 filtered');
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT001$/);
  await searchSettings(workbench, dialog => dialog.getByLabel('Match mode', { exact: true }).selectOption('after'));
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT002$/);
  await searchSettings(workbench, dialog => dialog.getByLabel('Exclude', { exact: true }).check());
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-label', /ANNOT001$/);
  await page.screenshot({ path: join(artifacts, 'field-filter-date.png') });
  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Clear filters', exact: true }).click());
  await expect(status).toContainText('2 filtered');

  checks.push('Empty/nonempty, image/no-image and Before/After filters work in the UI; unary rules survive layout restoration and Exclude inverts the rule. Order is narrow and follows Modified.');
  await workbench.locator('.zaf-sidebar-section').filter({ has: page.locator(':scope > summary').getByText('Collections', { exact: true }) }).locator(':scope > summary').click();
  const librarySections = workbench.locator('.zaf-library-group');
  await expect(librarySections).toHaveCount(2);
  await librarySections.first().locator(':scope > summary').click({ position: { x: 10, y: 10 } });
  await expect(librarySections.first()).not.toHaveAttribute('open');
  await expect(librarySections.last()).toHaveAttribute('open');
  await expect(status).toContainText('2 filtered · 0 flagged');
  await librarySections.first().locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  await expect(librarySections.first()).toHaveAttribute('open');
  await librarySections.last().locator(':scope > summary').click({ position: { x: 10, y: 10 } });
  await workbench.getByRole('button', { name: 'Ecology', exact: true }).click();
  await expect(status).toContainText('2 filtered');
  await expect(librarySections.last()).not.toHaveAttribute('open');
  await page.screenshot({ path: join(artifacts, 'libraries-mixed.png') });
  await workbench.getByRole('button', { name: 'Collapse all libraries and collections', exact: true }).click();
  await expect(workbench.locator('.zaf-library-group[open]')).toHaveCount(0);
  await expect(workbench.locator('.zaf-collection-branch:not(.zaf-library-group)[open]')).toHaveCount(0);
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf();
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: leaf.view.getState() });
  });
  await expect(workbench.locator('.zaf-library-group[open]')).toHaveCount(0);
  await expect(workbench.locator('.zaf-collection-branch:not(.zaf-library-group)[open]')).toHaveCount(0);
  await workbench.getByRole('button', { name: 'All collections', exact: true }).click();
  await expect(status).toContainText('2 filtered');
  await expect(workbench.locator('.zaf-library-group[open]')).toHaveCount(0);
  await expect(workbench.locator('.zaf-collection-branch:not(.zaf-library-group)[open]')).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'libraries-collapsed.png') });
  await workbench.getByRole('button', { name: 'Expand all libraries and collections', exact: true }).click();
  await expect(workbench.locator('.zaf-library-group[open]')).toHaveCount(2);
  await expect(workbench.locator('.zaf-collection-branch:not(.zaf-library-group)[open]')).toHaveCount(collections.length);
  await expect(workbench.getByRole('button', { name: 'Nested collection', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf();
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: leaf.view.getState() });
  });
  await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(workbench.locator('.zaf-collection-branch:not(.zaf-library-group)[open]')).toHaveCount(collections.length);
  await expect(workbench.getByRole('button', { name: 'Nested collection', exact: true })).toBeVisible();
  const nestedSummary = workbench.locator('.zaf-collection-branch > summary').filter({ has: page.getByRole('button', { name: 'Island biogeography', exact: true }) });
  await nestedSummary.click({ position: { x: 5, y: 10 } });
  await expect(workbench.getByRole('button', { name: 'Nested collection', exact: true })).toBeHidden();
  await workbench.getByRole('button', { name: 'Ecology', exact: true }).click();
  await expect(status).toContainText('2 filtered · 0 flagged');
  await expect(workbench.getByRole('button', { name: 'Nested collection', exact: true })).toBeHidden();
  await workbench.getByRole('button', { name: 'All collections', exact: true }).click();
  await workbench.getByRole('button', { name: 'Expand all libraries and collections', exact: true }).click();
  await expect(workbench.getByRole('button', { name: 'Nested collection', exact: true })).toBeVisible();
  await page.screenshot({ path: join(artifacts, 'collections-expanded.png') });
  checks.push('Collapse all / Expand all affect library sections and every nested collection branch. Expansion and manual branch changes survive navigation, refresh, and layout restoration without changing annotation targets.');
  const resizeCollections = async (window, amount) => {
    const pane = window.locator('.zaf-workbench:visible').last().getByRole('navigation', { name: 'Zotero scope filters' });
    const divider = window.locator('.zaf-workbench:visible').last().getByRole('separator', { name: 'Resize filters pane' });
    const before = (await pane.boundingBox()).width, box = await divider.boundingBox();
    await window.mouse.move(box.x + box.width / 2, box.y + 40);
    await window.mouse.down(); await window.mouse.move(box.x + box.width / 2 + amount, box.y + 40, { steps: 8 }); await window.mouse.up();
    await expect.poll(async () => (await pane.boundingBox()).width).toBeCloseTo(before + amount, 0);
    return before + amount;
  };
  const paneWidth = await resizeCollections(page, 100);
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf();
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: leaf.view.getState() });
  });
  await expect.poll(async () => (await workbench.getByRole('navigation', { name: 'Zotero scope filters' }).boundingBox()).width).toBeCloseTo(paneWidth, 0);
  const divider = workbench.getByRole('separator', { name: 'Resize filters pane' });
  await divider.focus(); await page.keyboard.press('Home');
  await expect(divider).toHaveAttribute('aria-valuenow', '180');
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '190');
  const longCollection = workbench.getByText(longCollectionName, { exact: true });
  expect(await longCollection.evaluate(element => {
    const range = element.ownerDocument.createRange(); range.selectNodeContents(element);
    return range.getClientRects().length > 1 && element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1;
  })).toBe(true);
  await page.screenshot({ path: join(artifacts, 'collections-wrapped.png') });
  await resizeCollections(page, 150);
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect.poll(() => workbench.locator('.zaf-workbench-body').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await expect(workbench.getByText(longCollectionName, { exact: true })).toBeVisible();
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect.poll(() => workbench.locator('.zaf-workbench-preview').evaluate(element => {
    const preview = element.getBoundingClientRect(), body = element.parentElement.getBoundingClientRect();
    const grid = element.parentElement.querySelector('.zaf-workbench-grid').getBoundingClientRect();
    return preview.height > 100 && preview.bottom <= body.bottom + 1 && preview.top >= grid.bottom;
  })).toBe(true);
  await page.screenshot({ path: join(artifacts, 'collections-narrow-pane.png') });
  await page.setViewportSize({ width: 1400, height: 1000 });
  checks.push('Collection names wrap, library labels stay compact, and the draggable divider supports keyboard resizing and saved widths in narrow panes.');
  // Migrate a saved layout from the previous checkbox terminology, then round-trip flags.
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf(), view = leaf.view;
    const firstID = view.rows.keys().next().value;
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: { excluded: [firstID] } });
  });
  await expect(status).toContainText('2 filtered · 1 flagged · 1 unflagged');
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-pressed', 'false');
  const showFlagVisibility = async value => {
    const toggle = workbench.locator('.zaf-flag-visibility');
    for (let step = 0; step < 3 && await toggle.getAttribute('data-visibility') !== value; step++) await toggle.click();
    await expect(toggle).toHaveAttribute('data-visibility', value);
  };
  await workbench.getByLabel('Action target', { exact: true }).selectOption('unflagged');
  await showFlagVisibility('unflagged');
  await expect(status).toContainText('1 filtered');
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf(), state = leaf.view.getState();
    if ('excluded' in state || 'unflagged' in state || state.flagged.length !== 1) throw new Error('Flags were not migrated');
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state });
    const unflagged = [...leaf.view.rows.keys()].filter(id => !state.flagged.includes(id));
    const legacy = { ...state, unflagged }; delete legacy.flagged;
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: legacy });
    if (JSON.stringify(leaf.view.getState().flagged) !== JSON.stringify(state.flagged)) throw new Error('Legacy flags were not preserved');
  });
  await expect(status).toContainText('1 filtered · 0 flagged · 1 unflagged');
  await expect(workbench.getByLabel('Action target', { exact: true })).toHaveValue('unflagged');
  await expect(workbench.locator('.zaf-flag-visibility')).toHaveAttribute('data-visibility', 'unflagged');
  await showFlagVisibility('all');
  await expect(status).toContainText('2 filtered');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('flagged');
  await action('Flag all');
  checks.push('Prior checkbox layouts migrate to flags; flags, visibility filters, and the action target survive layout restoration.');
  // Flags and mouse selection remain independent, including visibility filtering.
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await rows.last().locator('.tabulator-cell[tabulator-field=c0]').click({ modifiers: ['Control'] });
  await expect(status).toContainText('2 mouse selected');
  await rows.first().locator('.zaf-flag-toggle').click();
  await expect(status).toContainText('1 flagged · 1 unflagged · 2 mouse selected');
  await showFlagVisibility('unflagged');
  await expect(status).toContainText('1 filtered · 0 flagged · 1 unflagged · 1 mouse selected');
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-pressed', 'false');
  await showFlagVisibility('flagged');
  await expect(status).toContainText('1 filtered · 1 flagged');
  await showFlagVisibility('all');
  await expect(status).toContainText('2 filtered · 1 flagged');
  await action('Invert flags');
  await expect(rows.first().locator('.zaf-flag-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.last().locator('.zaf-flag-toggle')).toHaveAttribute('aria-pressed', 'false');
  await action('Flag all');
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await rows.last().locator('.tabulator-cell[tabulator-field=c0]').click({ modifiers: ['Shift'] });
  await expect(status).toContainText('2 mouse selected');
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.bulkOpenWarningThreshold = 1; }, pluginID);
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await expect(modal).toContainText('Open 2 annotation notes in Obsidian tabs');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(0);
  expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('markdown').length)).toBe(0);
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await modal.getByRole('button', { name: 'Proceed', exact: true }).click();
  await expect(modal).toContainText('2 annotation notes do not exist');
  await expect(modal.locator('.zaf-note-path')).toHaveCount(2);
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.bulkOpenWarningThreshold = 50; }, pluginID);
  await expect(status).toContainText('2 mouse selected');
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(status).toContainText('1 mouse selected');
  checks.push('Flag icons, visibility toggles, inversion, Ctrl/Shift click selection, and batch missing-note double-click remain independent.');
  await action('Unflag all'); await expect(status).toContainText('0 flagged');
  await expect(workbench.getByRole('button', { name: 'Workbench…', exact: true })).toHaveCount(0);
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  const menuLabels = [
    'Flag', 'Unflag',
    'Annotation notes', 'Associated citation notes', 'Create and link descriptor notes', 'Create and link collection notes', 'Export annotations to file…', 'Open workbench for', 'Zotero', 'Close workbench',
  ];
  expect(await page.locator('.menu-item-title').allTextContents()).toEqual(['0 annotations · Flagged', ...menuLabels]);
  expect(await page.locator('.menu-item').filter({ hasText: 'Associated citation notes' }).evaluate(element => element.closest('.menu-group')?.querySelectorAll('.menu-item').length)).toBe(2);
  await expect(page.locator('.menu-item').filter({ has: page.getByText('Open workbench for', { exact: true }) })).toHaveClass(/is-disabled/);
  await expect(page.locator('.menu-item').filter({ hasText: 'Close workbench' })).not.toHaveClass(/is-disabled/);
  await expect(page.locator('.menu-item').filter({ has: page.getByText('Annotation notes', { exact: true }) })).toHaveClass(/is-disabled/);
  await page.screenshot({ path: join(artifacts, 'actions-menu.png') });
  await openZoteroMenu();
  expect(await page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(zoteroLabels);
  expect(await page.locator('.menu-item').filter({ hasText: 'Delete annotations in Zotero…' }).evaluate(element => element.closest('.menu-group')?.querySelectorAll('.menu-item').length)).toBe(1);
  for (const label of zoteroLabels) await expect(page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) })).toHaveClass(/is-disabled/);
  await page.screenshot({ path: join(artifacts, 'actions-zotero-submenu.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape'); await action('Flag all');
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.getDisplayText())).toBe('Zotero Atomic Fusion: Annotations');
  expect(await workbench.locator('.tabulator-col:visible .tabulator-col-title').allTextContents()).not.toContain('Heading');
  const rowAction = async (label, index = 0) => {
    await rows.nth(index).locator('.tabulator-cell[tabulator-field=c0]').click({ button: 'right' });
    if (zoteroLabels.includes(label)) await openZoteroMenu();
    await revealWorkbenchAction(page, label);
    await page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) }).click();
  };
  const closeOpenedAnnotationNote = async () => {
    await page.evaluate(() => { window.app.workspace.getMostRecentLeaf().detach(); });
    await expect(workbench).toBeVisible();
  };
  await action('Unflag all'); await expect(status).toContainText('0 flagged');
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click({ button: 'right' });
  expect(await page.locator('.menu-item-title').allTextContents()).toEqual(['1 annotation · Mouse-selected', ...menuLabels]);
  await expect(workbench.getByLabel('Action target', { exact: true })).toHaveValue('flagged');
  await page.screenshot({ path: join(artifacts, 'row-context-menu.png') });
  expect(await page.locator('.menu-item').filter({ hasText: 'Associated citation notes' }).evaluate(element => element.closest('.menu-group')?.querySelectorAll('.menu-item').length)).toBe(2);
  await openZoteroMenu();
  expect(await page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(zoteroLabels);
  await page.screenshot({ path: join(artifacts, 'row-zotero-submenu.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await rowAction('Copy annotation notes to clipboard');
  await expect.poll(() => page.evaluate(async () => await require('@electron/remote').clipboard.readText())).toContain('annotation-key: ANNOT001');
  expect(await page.evaluate(() => window.app.vault.getFiles().length)).toBe(0);
  await expect(status).toContainText('0 flagged');
  for (const label of ['Export annotations to file…', 'Edit descriptor tags…']) {
    await rowAction(label); await expect(modal).toContainText(/mouse-selected/i);
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  let releaseReview;
  holdAPIReview = new Promise(resolve => { releaseReview = resolve; });
  await rowAction('Delete annotations in Zotero…');
  await expect(modal.getByRole('button', { name: 'Permanently delete', exact: true })).toBeDisabled();
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  releaseReview(); holdAPIReview = undefined;
  await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].session.busy, pluginID)).toBe(false);
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(mutations).toHaveLength(0);
  dropAPIConnections = true;
  await rowAction('Delete annotations in Zotero…');
  await expect(page.locator('.modal:visible')).toHaveCount(1);
  await expect(modal).toContainText(/mouse-selected/i);
  await expect(modal.getByRole('button', { name: 'Review deletion', exact: true })).toHaveCount(0);
  await expect(modal).toContainText(`Could not communicate with Zotero at ${endpoint}`);
  await expect(modal).toContainText('Zotero Settings → Advanced');
  await expect(modal).toContainText('net::ERR_EMPTY_RESPONSE');
  expect(mutations).toHaveLength(0);
  await page.screenshot({ path: join(artifacts, 'delete-connection-error.png') });
  dropAPIConnections = false;
  await modal.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(modal.locator('.zaf-review-table tbody tr')).toHaveCount(1);
  await expect(modal.locator('.zaf-review-table')).toContainText('My library');
  await expect(modal.locator('.zaf-review-table')).toContainText('The evolution of island diversity');
  await expect(modal.locator('.zaf-review-table')).not.toContainText('ANNOT001');
  await expect(modal.locator('.zaf-review-table')).not.toContainText('user-12345');
  await expect(modal.getByRole('button', { name: 'Permanently delete', exact: true })).toBeEnabled();
  await expect(modal.locator('.checkbox-container')).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'delete-review.png') });
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(mutations).toHaveLength(0);
  checks.push('Deletion opens one table review with readable item details and no extra checkbox; failed reads can retry, cancellation during loading cannot reopen or write, and Zotero browser-request protection accepts the application header.');
  await page.evaluate(() => {
    const shell = require('electron').shell; window.zafOriginalOpenExternal = shell.openExternal;
    window.zafOpenedURLs = []; shell.openExternal = async uri => { window.zafOpenedURLs.push(uri); };
  });
  await rowAction('Open annotations in Zotero'); await rowAction('Open references in Zotero');
  const card = workbench.locator('.zaf-preview-card');
  await expect(card.locator('.zaf-preview-reference-title')).toHaveText('The evolution of island diversity');
  await expect(card.locator('.zaf-preview-citation')).toHaveText('Ada Lovelace · 2024');
  await expect(card).toContainText('user-12345:PARENT01');
  await expect(card.getByRole('button', { name: 'Open Annotation note', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Open Reference in Zotero', exact: true }).click();
  const openedURLs = await page.evaluate(() => {
    require('electron').shell.openExternal = window.zafOriginalOpenExternal;
    return window.zafOpenedURLs;
  });
  expect(openedURLs).toHaveLength(3); expect(openedURLs[0]).toContain('ANNOT001'); expect(openedURLs[1]).toContain('PARENT01'); expect(openedURLs[2]).toContain('PARENT01');
  await page.screenshot({ path: join(artifacts, 'reference-citation-preview.png') });
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await expect(modal).toContainText('Annotation note does not exist');
  const autoCreate = 'Always automatically create an annotation note if it does not exist';
  await modal.getByLabel(autoCreate).check();
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(id => window.app.plugins.plugins[id].settings.autoCreateAnnotationNote, pluginID)).toBe(false);
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(0);
  await rowAction('Open annotation notes');
  const firstRowPath = await modal.locator('.zaf-note-path').innerText();
  await modal.getByLabel(autoCreate).check();
  await page.screenshot({ path: join(artifacts, 'missing-note.png') });
  await modal.getByRole('button', { name: 'Create and open', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.file?.path)).toBe(firstRowPath);
  expect(JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8')).autoCreateAnnotationNote).toBe(true);
  await closeOpenedAnnotationNote();
  await page.evaluate(async path => { const file = window.app.vault.getAbstractFileByPath(path); await window.app.vault.process(file, text => text + '\nManual addition preserved when opening.\n'); }, firstRowPath);
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.file?.path)).toBe(firstRowPath);
  expect(await readFile(join(vault, firstRowPath), 'utf8')).toContain('Manual addition preserved when opening.');
  await closeOpenedAnnotationNote();
  await rows.last().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await expect.poll(() => page.evaluate(() => window.app.vault.getMarkdownFiles().length)).toBe(2);
  await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.file?.path)).toContain('00014');
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  await closeOpenedAnnotationNote();
  await rowAction('Generate annotation notes');
  await expect(modal).toContainText(/mouse-selected/i);
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(await readFile(join(vault, firstRowPath), 'utf8')).not.toContain('Manual addition preserved when opening.');
  await expect(status).toContainText('0 flagged');
  await action('Flag all');
  // Row actions capture the mouse selection even when toolbar targeting differs.
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await rows.last().locator('.tabulator-cell[tabulator-field=c0]').click({ modifiers: ['Control'] });
  await expect(status).toContainText('2 mouse selected');
  await rowAction('Copy annotation notes to clipboard');
  await expect.poll(() => page.evaluate(async () => await require('@electron/remote').clipboard.readText())).toContain('annotation-key: ANNOT002');
  expect(await page.evaluate(async () => await require('@electron/remote').clipboard.readText())).toContain('annotation-key: ANNOT001');
  for (const label of ['Generate annotation notes', 'Export annotations to file…', 'Edit descriptor tags…']) {
    await rowAction(label); await expect(modal).toContainText(label === 'Edit descriptor tags…' ? /2 selected items · mouse-selected/i : /2 annotations · mouse-selected/i);
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  await rowAction('Delete annotations in Zotero…');
  await expect(modal.locator('.zaf-review-table tbody tr')).toHaveCount(2);
  for (const theme of ['theme-dark', 'theme-light']) {
    await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);
    await page.screenshot({ path: join(artifacts, `review-${theme}.png`) });
  }
  await page.evaluate(() => { document.body.classList.remove('theme-light'); document.body.classList.add('theme-dark'); });
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(mutations).toHaveLength(0);
  // Verify selected text stays readable in both Obsidian theme families.
  for (const theme of ['theme-dark', 'theme-light']) {
    await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);
    const contrast = await rows.first().evaluate(row => {
      const color = value => value.match(/[\d.]+/g).map(Number);
      const style = getComputedStyle(row);
      const foreground = color(style.color), base = color(style.backgroundColor);
      const probe = document.createElement('span'); probe.style.color = 'var(--background-modifier-active-hover)'; row.append(probe);
      const overlay = color(getComputedStyle(probe).color); probe.remove();
      const background = base.map((channel, index) => index < 3 ? channel * (1 - (overlay[3] ?? 1)) + overlay[index] * (overlay[3] ?? 1) : channel);
      const light = rgb => rgb.slice(0, 3).map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const a = light(foreground), b = light(background);
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    });
    expect(contrast).toBeGreaterThan(4.5);
    await page.screenshot({ path: join(artifacts, `mouse-selection-${theme}.png`) });
  }
  await page.evaluate(() => { document.body.classList.remove('theme-light'); document.body.classList.add('theme-dark'); });
  await page.screenshot({ path: join(artifacts, 'mouse-selection.png') });
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.bulkOpenWarningThreshold = 1; }, pluginID);
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await expect(modal).toContainText('Open 2 annotation notes');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('markdown').length)).toBe(0);
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').dblclick();
  await modal.getByRole('button', { name: 'Proceed', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.app.workspace.getLeavesOfType('markdown').length)).toBe(2);
  await page.evaluate(() => { for (const leaf of window.app.workspace.getLeavesOfType('markdown')) leaf.detach(); });
  await expect(status).toContainText('2 mouse selected');
  await page.evaluate(() => {
    const shell = require('electron').shell; window.zafOriginalOpenExternal = shell.openExternal;
    window.zafOpenedURLs = []; shell.openExternal = async uri => { window.zafOpenedURLs.push(uri); };
  });
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click({ button: 'right' });
  await openZoteroMenu();
  await expect(page.locator('.menu-item').filter({ has: page.getByText('Open annotations in Zotero', { exact: true }) })).toHaveClass(/is-disabled/);
  await expect(page.locator('.menu:visible').last()).toContainText('Choose at most one annotation per attachment');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // Two rows share one reference, exactly at the threshold: one link and no warning.
  await rowAction('Open references in Zotero');
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(await page.evaluate(() => window.zafOpenedURLs)).toHaveLength(1);
  for (const kind of ['annotations', 'references']) {
    const openDifferentTargets = async () => page.evaluate(({ id, kind }) => {
      const plugin = window.app.plugins.plugins[id];
      const contexts = structuredClone(plugin.session.snapshot.catalog.annotations);
      contexts[1].zt.annotationURI = contexts[1].zt.annotationURI.replace(`/items/${contexts[1].zt.attachmentKey}`, '/items/OTHERPDF');
      contexts[1].zt.referenceURI = 'zotero://select/library/items/OTHER001';
      window.zafOpenedURLs = [];
      void plugin.openZoteroTargets(contexts, kind);
    }, { id: pluginID, kind });
    await openDifferentTargets();
    await expect(modal).toContainText(kind === 'annotations' ? 'Open 2 annotations in 2 Zotero attachment readers' : 'Select 2 distinct references together');
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(() => window.zafOpenedURLs)).toEqual([]);
    await openDifferentTargets();
    await modal.getByRole('button', { name: 'Proceed', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.zafOpenedURLs.length)).toBe(kind === 'annotations' ? 2 : 1);
    if (kind === 'references') expect(await page.evaluate(() => window.zafOpenedURLs[0])).toBe('zotero://select/library/items?itemKey=PARENT01,OTHER001');
  }
  await page.evaluate(id => {
    require('electron').shell.openExternal = window.zafOriginalOpenExternal;
    window.app.plugins.plugins[id].settings.bulkOpenWarningThreshold = 50;
  }, pluginID);
  checks.push('Unified menus show their captured scope; bulk-opening Cancel/Escape has no side effects, Proceed uses exact counts, and unsupported Zotero annotation combinations are disabled.');
  checks.push('Multi-row context actions and double-click open the captured set; clipboard contains both notes and shared Zotero reference links open once.');
  checks.push('Row menus target unflagged rows independently, copy Markdown without files, route Zotero links, review one-row writes, and open/create notes by double-click with a persisted preference. Existing note edits survive opening.');
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(workbench.locator('.zaf-workbench-preview')).toContainText('Colonization provides a second influence.');
  await expect(status).toContainText('2 flagged');
  await rows.first().locator('.zaf-flag-toggle').click();
  await expect(status).toContainText('1 flagged');
  await action('Flag all');
  await workbench.getByRole('button', { name: 'Ecology', exact: true }).click();
  await expect(status).toContainText('2 filtered');
  await workbench.getByLabel('Include subcollections').uncheck();
  await expect(status).toContainText('0 filtered');
  await expect(summary).toHaveText('0 annotations from 0 references shown out of 2 annotations from 1 reference available');
  await workbench.getByLabel('Include subcollections').check();
  await expect(status).toContainText('2 filtered');
  await workbench.getByRole('button', { name: 'All collections', exact: true }).click();
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('dispersal');
  await expect(status).toContainText('1 filtered · 1 flagged');
  await action('Selected Annotations');
  await expect(status).toContainText('pool limited to 1 annotations');
  await expect(status).toContainText('1 filtered · 0 flagged · 1 unflagged');
  await expect(summary).toHaveText('1 annotation from 1 reference shown out of 1 annotation from 1 reference available');
  await expect(workbench.getByLabel('Action target', { exact: true })).toHaveValue('all-filtered');
  const currentLeafID = await page.evaluate(() => window.app.workspace.getMostRecentLeaf().id);
  await action('Reopen this workbench with selection');
  await expect(status).toContainText('pool limited to 1 annotations');
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().id)).toBe(currentLeafID);
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('richness');
  await expect(status).toContainText('0 filtered');
  await expect(summary).toHaveText('0 annotations from 0 references shown out of 1 annotation from 1 reference available');
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await expect(status).toContainText('1 filtered · 0 flagged · 1 unflagged');
  await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(status).toContainText('1 filtered · 0 flagged · 1 unflagged');
  await action('Close workbench');
  await expect(status).toContainText('1 filtered · 1 flagged');
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await expect(status).toContainText('2 filtered');
  await page.screenshot({ path: join(artifacts, 'workbench.png') });
  checks.push('Virtual table, full preview, independent flags, collection descendants, search, and bounded child tabs work.');
  // Keep a bounded child in a separate native window through the later writes.
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('dispersal');
  await expect(status).toContainText('1 filtered');
  await action('Selected Annotations');
  await expect(status).toContainText('pool limited to 1 annotations');
  const popoutOpened = context.waitForEvent('page');
  await page.evaluate(() => { window.app.workspace.moveLeafToPopout(window.app.workspace.getMostRecentLeaf()); });
  const popout = await popoutOpened;
  await popout.setViewportSize({ width: 1100, height: 750 });
  const popoutStatus = popout.locator('.zaf-workbench-status');
  await expect(popoutStatus).toContainText('1 filtered · 0 flagged · 1 unflagged');
  await expect(popout.locator('.tabulator-row .zaf-flag-toggle')).toHaveCount(1);
  await resizeCollections(popout, 40);
  await searchSettings(popout, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await popout.getByLabel('Search Zotero', { exact: true }).fill('richness');
  await expect(popoutStatus).toContainText('0 filtered');
  await expect(popout.locator('.zaf-workbench-summary')).toHaveText('0 annotations from 0 references shown out of 1 annotation from 1 reference available');
  await popout.getByLabel('Search Zotero', { exact: true }).fill('');
  await expect(popoutStatus).toContainText('1 filtered');
  await expect(popout.locator('.tabulator-row .zaf-flag-toggle')).toHaveCount(1);
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await expect(status).toContainText('2 filtered');
  const popoutRow = popout.locator('.tabulator-row:not(.tabulator-group)').first();
  await popoutRow.locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(popoutStatus).toContainText('1 mouse selected');
  await popoutRow.locator('.zaf-flag-toggle').click();
  await expect(popoutStatus).toContainText('1 flagged · 0 unflagged · 1 mouse selected');
  await popoutRow.locator('.tabulator-cell[tabulator-field=c0]').click({ button: 'right' });
  await revealWorkbenchAction(popout, 'Copy annotation notes to clipboard');
  await popout.locator('.menu-item').filter({ has: popout.getByText('Copy annotation notes to clipboard', { exact: true }) }).click();
  await expect.poll(() => page.evaluate(async () => await require('@electron/remote').clipboard.readText())).toContain('annotation-key: ANNOT001');
  await expect(popoutStatus).toContainText('1 mouse selected');
  await popoutRow.locator('.zaf-flag-toggle').click();
  await expect(popoutStatus).toContainText('0 flagged');
  checks.push('A bounded workbench moves to a native popout window and continues filtering independently.');
  await action('Generate annotation notes');
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  const generated = await page.evaluate(() => window.app.vault.getMarkdownFiles().map(file => file.path));
  expect(generated).toHaveLength(2);
  const annotationNotePath = generated.find(path => path.includes('00012'));
  const first = await readFile(join(vault, annotationNotePath), 'utf8');
  expect(first).toContain('reference-authors:'); expect(first).toContain('Ada Lovelace'); expect(first).toContain('^zotero-12345-ANNOT001');
  expect(await readFile(join(vault, 'References/Sources/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png'))).toEqual(Buffer.from(png));
  await action('Generate annotation notes'); await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  await expect(page.locator('.notice').filter({ hasText: '2 unchanged' }).last()).toBeVisible();
  await action('Generate annotation notes');
  await modal.getByLabel('Base directory', { exact: true }).fill('Batches/Reading');
  await page.screenshot({ path: join(artifacts, 'atomic-note-generation.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  const batch = await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('Batches/Reading/')).map(file => file.path));
  expect(batch).toHaveLength(2);
  expect(await readFile(join(vault, 'Batches/Reading/L/lovelace2024/_assets/lovelace2024-ANNOT002-image.png'))).toEqual(Buffer.from(png));
  checks.push('Atomic generation writes the selected notes and assets to the chosen base folder and completes without another save prompt.');

  const exportDirectory = join(temporary, 'exports');
  await action('Export annotations to file…');
  await expect(modal.getByLabel('Format', { exact: true })).toHaveValue('markdown');
  await modal.getByLabel('Title', { exact: true }).fill('Selected annotations');
  await modal.getByLabel('Directory', { exact: true }).fill(exportDirectory);
  await page.screenshot({ path: join(artifacts, 'export-markdown.png') });
  await modal.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(await readFile(join(exportDirectory, 'Selected annotations.md'), 'utf8')).toContain('Diversity depends on isolation.');
  for (const [format, title, extension] of [['html', 'Web', 'html'], ['slides', 'Slides', 'html'], ['pdf', 'Printed', 'pdf'], ['pdf-slides', 'PDF Slides', 'pdf']]) {
    await action('Export annotations to file…');
    await expect(modal.getByLabel('Filename', { exact: true })).toHaveValue('lovelace2024 annotations.md');
    if (format !== 'html') await expect(modal.getByLabel('Directory', { exact: true })).toHaveValue(exportDirectory);
    await modal.getByLabel('Title', { exact: true }).fill(title);
    await modal.getByLabel('Format', { exact: true }).selectOption(format);
    await expect(modal.getByLabel('Filename', { exact: true })).toHaveValue(`${title}.${extension}`);
    await modal.getByLabel('Filename', { exact: true }).fill(`${title}.${extension}`);
    await modal.getByLabel('Title', { exact: true }).fill(`${title} presentation`);
    await expect(modal.getByLabel('Filename', { exact: true })).toHaveValue(`${title}.${extension}`);
    await modal.getByLabel('Directory', { exact: true }).fill(exportDirectory);
    await modal.locator('summary', { hasText: 'Formatting options' }).click();
    await modal.getByLabel('Font size', { exact: true }).fill('24');
    if (format === 'html') await modal.getByLabel('Include comments', { exact: true }).click();
    await page.screenshot({ path: join(artifacts, `export-${format}.png`) });
    await modal.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.locator('.modal:visible')).toHaveCount(0, { timeout: 20000 });
    const bytes = await readFile(join(exportDirectory, `${title}.${extension}`));
    if (extension === 'pdf') expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
    else {
      expect(bytes.toString()).toContain('Diversity depends on isolation.');
      expect(bytes.toString()).toContain('data:image/png;base64,');
      if (format === 'html') expect(bytes.toString()).not.toContain('Connect this to dispersal models.');
    }
  }
  // Every toolbar target mode must produce exactly its captured rows, in view order.
  await rows.first().locator('.zaf-flag-toggle').click();
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(status).toContainText('1 flagged · 1 unflagged · 1 mouse selected');
  for (const [target, expectedKeys] of [['flagged', ['ANNOT002']], ['unflagged', ['ANNOT001']], ['mouse-selected', ['ANNOT001']], ['all-filtered', ['ANNOT001', 'ANNOT002']]]) {
    await workbench.getByLabel('Action target', { exact: true }).selectOption(target);
    await action('Export annotations to file…');
    await modal.getByLabel('Format', { exact: true }).selectOption('json');
    expect(await modal.locator('.zaf-export-fields input:checked').evaluateAll(inputs => inputs.map(input => input.getAttribute('aria-label')))).toEqual(['column.Reference', 'column.Annotation', 'column.Annotation tags', 'column.Reference tags', 'column.Created', 'column.Modified', 'column.Order']);
    await modal.getByRole('button', { name: 'No fields', exact: true }).click();
    await modal.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(modal).toContainText('Include at least one field');
    await modal.getByLabel('Find export fields', { exact: true }).fill('zt.itemKey');
    await modal.getByLabel('zt.itemKey', { exact: true }).check();
    await modal.getByLabel('Find export fields', { exact: true }).fill('annotation.comment');
    await modal.getByLabel('annotation.comment', { exact: true }).check();
    await modal.getByLabel('Filename', { exact: true }).fill(`${target}.json`);
    await modal.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.locator('.modal:visible')).toHaveCount(0);
    const exported = JSON.parse(await readFile(join(exportDirectory, `${target}.json`), 'utf8'));
    expect(exported.map(row => row['zt.itemKey'])).toEqual(expectedKeys);
    expect(Object.keys(exported[0]).sort()).toEqual(['annotation.comment', 'zt.itemKey']);
  }
  // Sort descending in the UI; CSV and JSON must follow the same order.
  await orderHeader.locator('.tabulator-col-content').click();
  await orderHeader.locator('.tabulator-col-content').click();
  await action('Export annotations to file…');
  await modal.getByLabel('Format', { exact: true }).selectOption('csv');
  await modal.getByRole('button', { name: 'No fields', exact: true }).click();
  await modal.getByLabel('zt.itemKey', { exact: true }).check();
  await modal.getByLabel('column.Order', { exact: true }).check();
  await modal.getByLabel('Format', { exact: true }).selectOption('json');
  await modal.getByLabel('Format', { exact: true }).selectOption('csv');
  await expect(modal.locator('.zaf-export-fields input:checked')).toHaveCount(2);
  await modal.getByLabel('Filename', { exact: true }).fill('view-order.csv');
  await page.screenshot({ path: join(artifacts, 'export-csv-fields.png') });
  await modal.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  const csv = await readFile(join(exportDirectory, 'view-order.csv'), 'utf8');
  expect(csv.indexOf('ANNOT002')).toBeLessThan(csv.indexOf('ANNOT001'));
  expect(csv.split('\r\n')[0]).toBe('"column.Order","zt.itemKey"');
  await action('Export annotations to file…');
  await modal.getByLabel('Format', { exact: true }).selectOption('json');
  await modal.getByRole('button', { name: 'All fields', exact: true }).click();
  await modal.getByLabel('Filename', { exact: true }).fill('all-fields.json');
  await modal.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  const allFields = JSON.parse(await readFile(join(exportDirectory, 'all-fields.json'), 'utf8'));
  expect(allFields.map(row => row['zt.itemKey'])).toEqual(['ANNOT002', 'ANNOT001']);
  expect(allFields[0]['reference.unexpectedField']).toContain('Available to templates');
  expect(allFields[0]['column.Reference']).toBe('lovelace2024');
  await orderHeader.locator('.tabulator-col-content').click();
  await workbench.getByLabel('Action target', { exact: true }).selectOption('flagged');
  await action('Flag all');
  checks.push('All four action targets export exact rows. CSV/JSON retain field choices and current sort order, include hidden native fields on request, and reject empty field sets.');
  expect(await page.evaluate(() => window.app.loadLocalStorage('zotero-atomic-fusion-export-directory'))).toBe(exportDirectory);
  const slideOpened = context.waitForEvent('page');
  await page.evaluate(path => {
    const { BrowserWindow } = require('@electron/remote');
    window.zafSlidePreview = new BrowserWindow({ show: true, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } });
    void window.zafSlidePreview.loadFile(path);
  }, join(exportDirectory, 'Slides.html'));
  const slidePage = await slideOpened;
  await slidePage.waitForFunction(() => window.Reveal?.isReady());
  expect(await slidePage.locator('.slides section').count()).toBe(2);
  await slidePage.close();
  checks.push('Atomic notes plus HTML, RevealJS, PDF and PDF slides render; custom filenames, formatting and remembered external directories work.');
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('dispersal');
  await expect(status).toContainText('1 filtered');
  await action('Edit descriptor tags…');
  await expect(modal.getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
  await modal.getByLabel('New descriptor tag name', { exact: true }).fill('workbench-test');
  await modal.getByRole('button', { name: 'Create and assign', exact: true }).click();
  await modal.getByLabel('Filter existing tags', { exact: true }).fill('theory');
  await expect(modal).toContainText('1 item with staged changes');
  await modal.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal).toContainText('Review descriptor tag changes');
  await expect(page.locator('.modal:visible')).toHaveCount(1);
  await expect(modal).toContainText('theory, workbench-test');
  await page.screenshot({ path: join(artifacts, 'tag-change-review.png') });
  expect(mutations).toHaveLength(0);
  await modal.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal).toContainText('1 changed');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText('1 filtered');
  expect(mutations.map(write => write.key)).toEqual(['ANNOT001']);
  expect(records.find(record => record.key === 'ANNOT001').data.tags).toEqual([{ tag: 'theory' }, { tag: 'workbench-test' }]);
  await action('Edit descriptor tags…');
  await expect(modal.getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
  await modal.getByLabel('Filter assigned tags', { exact: true }).fill('wbt');
  await modal.getByRole('list', { name: 'Assigned descriptor tag list', exact: true }).getByRole('button', { name: 'workbench-test', exact: true }).dblclick();
  await page.screenshot({ path: join(artifacts, 'delete-tags.png') });
  await modal.getByRole('button', { name: 'Review changes', exact: true }).click();
  await modal.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal).toContainText('1 changed'); await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText('1 filtered');
  expect(records.find(record => record.key === 'ANNOT001').data.tags).toEqual([{ tag: 'theory' }]);
  await action('Delete annotations in Zotero…');
  await expect(modal.getByRole('button', { name: 'Permanently delete', exact: true })).toBeEnabled();
  await modal.evaluate(element => { element.dataset.reviewInstance = 'same'; });
  await modal.getByRole('button', { name: 'Permanently delete', exact: true }).click();
  await expect(modal).toContainText('Deletion results');
  await expect(modal).toHaveAttribute('data-review-instance', 'same');
  await expect(modal).toContainText('1 annotation deleted.');
  await expect(modal.locator('.zaf-review-table')).toContainText('Deleted');
  await expect(modal.locator('.zaf-review-table')).not.toContainText('zotero-user');
  await expect(modal.locator('.zaf-review-table')).not.toContainText('ANNOT001');
  await page.screenshot({ path: join(artifacts, 'deletion-results.png') });
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText('0 filtered');
  expect(records.map(record => record.key)).toEqual(['PARENT01', 'ATTACH01', 'ANNOT002', 'NOANNOT1']);
  await expect(popoutStatus).toContainText('0 filtered');
  await expect(popout.locator('.zaf-workbench-summary')).toHaveText('0 annotations from 0 references shown out of 0 annotations from 0 references available');
  await popout.evaluate(() => require('@electron/remote').getCurrentWindow().close());
  await expect.poll(() => popout.isClosed()).toBe(true);
  expect(await readFile(join(vault, annotationNotePath), 'utf8')).toBe(first);
  checks.push('Reviewed descriptor tag/untag/delete affect only the captured filtered selection, preserve other descriptor tags and parent records, refresh tabs, and leave generated notes intact.');

  // Exercise database reads in the actual host with the HTTP service unavailable.
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const databaseDirectory = join(temporary, 'database');
  const zoteroProfile = join(temporary, 'zotero-profile');
  await mkdir(join(databaseDirectory, 'cache/library'), { recursive: true }); await mkdir(zoteroProfile);
  await writeFile(join(databaseDirectory, 'cache/library/ANNOT002.png'), png);
  await writeFile(join(zoteroProfile, 'prefs.js'), `user_pref("extensions.zotero.useDataDir", true);\nuser_pref("extensions.zotero.dataDir", ${JSON.stringify(databaseDirectory)});`);
  databaseWriter = createDatabaseFixture(join(databaseDirectory, 'zotero.sqlite'));
  // A library remains selectable when it has no collections.
  databaseWriter.exec('DELETE FROM collectionItems WHERE collectionID = 11; DELETE FROM collections WHERE collectionID = 11');
  await page.evaluate(async ({ id, zoteroProfile }) => {
    const plugin = window.app.plugins.plugins[id]; plugin.settings.connectionMethod = 'auto';
    plugin.settings.annotationsBase = 'database-annotations'; plugin.settings.zoteroDataDirectory = '';
    plugin.device.profileDirectory = zoteroProfile; await plugin.saveDevice(); await plugin.saveSettings();
    await plugin.session.refresh();
  }, { id: pluginID, zoteroProfile });
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  // Personal-library IDs retain their flags; the newly encountered group annotation starts unflagged.
  await expect(status).toContainText('3 filtered · 2 flagged · 1 unflagged');
  await expect(summary).toHaveText('3 annotations from 2 references shown out of 3 annotations from 2 references available');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  const groupLibrary = workbench.getByRole('checkbox', { name: 'Group research', exact: true });
  const personalLibrary = workbench.getByRole('checkbox', { name: 'My library', exact: true });
  await personalLibrary.uncheck();
  await expect(status).toContainText('1 filtered');
  await expect(summary).toHaveText('1 annotation from 1 reference shown out of 3 annotations from 2 references available');
  await expect(status).toContainText('Actions: 1 all filtered');
  await expect(groupLibrary).toBeChecked();
  const groupSection = librarySections.filter({ has: page.locator(':scope > summary').getByText('Group research', { exact: true }) });
  await expect(groupSection).toHaveAttribute('open');
  await expect(groupSection.locator('.zaf-collection-branch')).toHaveCount(0);
  await workbench.getByRole('button', { name: 'Collapse all libraries and collections', exact: true }).click();
  await expect(status).toContainText('1 filtered');
  await personalLibrary.check(); await groupLibrary.uncheck();
  await expect(status).toContainText('2 filtered');
  await personalLibrary.uncheck(); await groupLibrary.focus(); await page.keyboard.press('Space');
  await expect(status).toContainText('1 filtered');
  await page.evaluate(async () => {
    const leaf = window.app.workspace.getMostRecentLeaf();
    await leaf.setViewState({ type: 'zotero-atomic-fusion-annotation-workbench', state: leaf.view.getState() });
  });
  await expect(status).toContainText('1 filtered');
  await expect(groupLibrary).toBeChecked();
  await expect(workbench.locator('.zaf-library-group[open]')).toHaveCount(0);
  await action('Export annotations to file…');
  await expect(modal).toContainText(/1 annotation · all filtered/i);
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.screenshot({ path: join(artifacts, 'library-selected.png') });
  await workbench.getByRole('button', { name: 'All collections', exact: true }).click();
  await expect(status).toContainText('1 filtered');
  await personalLibrary.check(); await expect(status).toContainText('3 filtered');
  await workbench.getByRole('button', { name: 'Expand all libraries and collections', exact: true }).click();
  await workbench.getByRole('button', { name: 'Ecology', exact: true }).click();
  await expect(status).toContainText('2 filtered');
  await personalLibrary.uncheck(); await expect(status).toContainText('1 filtered');
  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Clear filters', exact: true }).click());
  await expect(status).toContainText('3 filtered');
  checks.push('Library checkboxes include libraries without collections, survive restoration, scope actions, combine with collection selection, and reset with Clear filters.');
  await action('Generate annotation notes'); await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(await readFile(join(vault, 'database-annotations/native2024/native2024__ATTACH01__00012-00001__Committed in WAL.md'), 'utf8')).toContain('Committed in WAL');
  expect(await readFile(join(vault, 'database-annotations/group2024/group2024__ATTACH01__00002-00001__Group text.md'), 'utf8')).toContain('zotero-77-ANNOT001');
  expect(await readFile(join(vault, 'database-annotations/N/native2024/_assets/native2024-ANNOT002-image.png'))).toEqual(Buffer.from(png));
  await page.screenshot({ path: join(artifacts, 'database-workbench.png') });
  checks.push('Offline database workbenches read committed WAL edits, preserve group-library identity, and export notes and images.');
  await verifySettings({ page, context, pluginID, vault, artifacts, checks, keywordZoteroDescriptorTags: ['theory'] });
  await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(status).toContainText('3 filtered');
  const configuredWidths = await workbench.locator('.tabulator-col[tabulator-field^=c]').evaluateAll(columns => columns.map(column => column.getBoundingClientRect().width));
  const shortWidth = configuredWidths[4];
  expect(shortWidth).toBeGreaterThan(40);
  expect(shortWidth).toBeLessThan(240);
  expect(configuredWidths).toEqual([64, shortWidth, 240, 240, shortWidth, shortWidth, 360]);
  const wrappedCell = rows.filter({ has: page.locator('.zaf-flag-toggle[aria-label$="zotero-user-12345-ANNOT001"]') }).locator('.tabulator-cell[tabulator-field=c1]');
  const wrappingFits = cell => cell.evaluate(element => {
    const range = element.ownerDocument.createRange(); range.selectNodeContents(element);
    const cell = element.getBoundingClientRect();
    const lines = [...range.getClientRects()];
    return new Set(lines.map(line => line.y)).size > 1 && lines.every(line => line.right <= cell.right + 1 && line.bottom <= cell.bottom + 1)
      && element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1;
  });
  await expect.poll(() => wrappingFits(wrappedCell)).toBe(true);
  const originalWrapHeight = (await wrappedCell.boundingBox()).height;
  const originalWrapWidth = (await wrappedCell.boundingBox()).width;
  expect(originalWrapHeight).toBeGreaterThan(36);
  const resizeWrappedColumn = async amount => {
    const handle = workbench.locator('.tabulator-col[tabulator-field=c1] + .tabulator-col-resize-handle');
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + amount, box.y + box.height / 2, { steps: 8 }); await page.mouse.up();
  };
  await resizeWrappedColumn(-80);
  await expect.poll(async () => (await wrappedCell.boundingBox()).width).toBeCloseTo(originalWrapWidth - 80, 0);
  await expect.poll(async () => (await wrappedCell.boundingBox()).height).toBeGreaterThan(originalWrapHeight);
  await expect.poll(() => wrappingFits(wrappedCell)).toBe(true);
  await resizeWrappedColumn(80);
  await expect.poll(async () => (await wrappedCell.boundingBox()).height).toBeCloseTo(originalWrapHeight, 0);
  await expect(rows.first().locator('.tabulator-cell[tabulator-field=c2]')).toHaveCSS('white-space', 'nowrap');
  await wrappedCell.click();
  await page.screenshot({ path: join(artifacts, 'wrapped-columns.png') });
  checks.push('Display-column width preferences and wrapping save, copy and reorder correctly; all four widths render independently of templates, including Long for Order. Wrapped text fits variable-height rows and reflows after header resizing.');
  await execute('open-annotations-workbench');
  await expect(status).toContainText('3 filtered');
  await expect(workbench.getByLabel('Group annotations')).toHaveValue('reference');
  await expect(workbench.locator('.tabulator-group')).toHaveCount(2);
  await action('Close workbench');
  await expect(workbench.getByLabel('Group annotations')).toHaveValue('none');
  checks.push('Workbench Liquid field settings save correctly alongside the existing annotation property editor.');
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  nativeSearchRecords = await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.catalog.items.map(({ local, ...item }) => ({ ...item, version: item.version + 1000 })), pluginID);
  await workbench.getByRole('checkbox', { name: 'Group research', exact: true }).uncheck();
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('references'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Search engine', { exact: true }).selectOption('zotero'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('lovelace');
  await expect(status).toContainText('2 baseline matches');
  await expect(workbench.locator('.tabulator-row').first()).toContainText('Zotero · Title, creator, year');
  await searchSettings(workbench, dialog => dialog.getByLabel('Search engine', { exact: true }).selectOption('snapshot'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await workbench.getByRole('checkbox', { name: 'Group research', exact: true }).check();
  await expect(status).toContainText('3 filtered');
  nativeSearchRecords = undefined;
  checks.push('Running Zotero searches map into a database-backed catalog even when local API client versions differ from SQLite sync versions.');

  await page.evaluate(async ({ id, data }) => {
    const plugin = window.app.plugins.plugins[id]; plugin.settings.connectionMethod = 'http';
    plugin.settings.annotationsBase = 'References/Sources'; plugin.settings.zoteroDataDirectory = data;
    await plugin.saveSettings();
  }, { id: pluginID, data });

  // Representative large catalog: long searchable text, wrapped rows, grouped and ungrouped tables.
  const [parentTemplate, attachmentTemplate, annotationTemplate] = fixture().records;
  const stressCount = Number(process.env.WORKBENCH_STRESS_COUNT || 20000);
  const stressRecords = [];
  for (let reference = 0; reference < Math.ceil(stressCount / 50); reference++) {
    const parentKey = `R${String(reference).padStart(7, '0')}`, attachmentKey = `T${String(reference).padStart(7, '0')}`;
    stressRecords.push({ ...structuredClone(parentTemplate), key: parentKey, data: { ...parentTemplate.data, key: parentKey, extra: `Citation Key: source${reference}` } });
    stressRecords.push({ ...structuredClone(attachmentTemplate), key: attachmentKey, data: { ...attachmentTemplate.data, key: attachmentKey, parentItem: parentKey } });
    for (let offset = 0; offset < 50 && reference * 50 + offset < stressCount; offset++) {
      const index = reference * 50 + offset, key = `A${String(index).padStart(7, '0')}`;
      stressRecords.push({ ...structuredClone(annotationTemplate), key, data: { ...annotationTemplate.data, key, parentItem: attachmentKey,
        annotationText: `Evidence ${index}. ${'Full searchable context. '.repeat(20)}`, annotationComment: index === stressCount - 1 ? 'needle-final' : index === 0 ? 'a'.repeat(2000) + '!' : 'comment' } });
    }
  }
  records.splice(0, records.length, ...stressRecords);
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  const started = Date.now();
  await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(status).toContainText(`${stressCount} filtered`, { timeout: 90000 });
  const loadMilliseconds = Date.now() - started;
  await expect.poll(() => wrappingFits(rows.first().locator('.tabulator-cell[tabulator-field=c1]'))).toBe(true);
  await workbench.getByLabel('Group annotations').selectOption('reference');
  await workbench.locator('.tabulator-group').first().click();
  await action('Invert collapsed groups');
  const groupVisibility = () => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.getGroups().map(group => group.isVisible()));
  expect(await groupVisibility()).toEqual(Array.from({ length: Math.ceil(stressCount / 50) }, (_, index) => index === 0));
  await action('Collapse all');
  expect((await groupVisibility()).every(visible => !visible)).toBe(true);
  await expect(rows).toHaveCount(0);
  await expect(status).toContainText(`Actions: ${stressCount} all filtered`);
  const formattedCount = await page.evaluate(count => count.toLocaleString(), stressCount);
  const formattedReferences = await page.evaluate(count => Math.ceil(count / 50).toLocaleString(), stressCount);
  await expect(summary).toHaveText(`${formattedCount} annotations from ${formattedReferences} references shown out of ${formattedCount} annotations from ${formattedReferences} references available`);
  await page.screenshot({ path: join(artifacts, 'groups-collapsed.png') });
  await page.setViewportSize({ width: 700, height: 850 });
  await expect(summary).toBeVisible();
  expect(await summary.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight && element.scrollWidth <= element.clientWidth;
  })).toBe(true);
  await page.screenshot({ path: join(artifacts, 'annotation-summary-narrow.png') });
  await page.setViewportSize({ width: 1400, height: 1000 });
  checks.push('The footer counts filtered annotations and distinct references against available totals, respects subsets and refreshed deletions, preserves totals across library filters and collapsed groups, and wraps in a narrow window.');
  await action('Expand all');
  expect((await groupVisibility()).every(Boolean)).toBe(true);
  await rows.first().locator('.tabulator-cell[tabulator-field=c0]').click();
  await page.evaluate(() => { window.app.workspace.getMostRecentLeaf().view.table.scrollToRow('zotero-user-12345-A0000051', 'center'); });
  const rangeEnd = workbench.locator('.tabulator-row').filter({ has: page.locator('.zaf-flag-toggle[aria-label$="A0000051"]') });
  await rangeEnd.locator('.tabulator-cell[tabulator-field=c0]').click({ modifiers: ['Shift'] });
  await expect(status).toContainText('52 mouse selected');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('mouse-selected');
  await action('Collapse all');
  await expect(status).toContainText('Actions: 52 mouse-selected');
  await action('Export annotations to file…');
  await expect(modal).toContainText(/52 annotations · mouse-selected/i);
  await modal.getByLabel('Format', { exact: true }).selectOption('json');
  await modal.getByRole('button', { name: 'No fields', exact: true }).click();
  await modal.getByLabel('zt.itemKey', { exact: true }).check();
  await modal.getByLabel('Filename', { exact: true }).fill('grouped-range.json');
  await modal.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(JSON.parse(await readFile(join(exportDirectory, 'grouped-range.json'), 'utf8')).map(row => row['zt.itemKey'])).toEqual(Array.from({ length: 52 }, (_, index) => `A${String(index).padStart(7, '0')}`));
  await action('Expand all');
  await expect(status).toContainText('52 mouse selected');
  checks.push('Collapse all, Expand all and Invert collapsed groups cover every reference group, preserving filtered targets, mouse selection and exports from collapsed groups.');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  checks.push('Mouse range selection crosses group headers and virtual scrolling; grouped exports retain the displayed row order.');
  expect(await rows.count()).toBeLessThan(300);
  const queryStarted = Date.now();
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('needle-final');
  await expect(status).toContainText('1 filtered');
  const searchMilliseconds = Date.now() - queryStarted;
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await expect(status).toContainText(`${stressCount} filtered`);
  await workbench.getByLabel('Group annotations').selectOption('none');
  expect(await rows.count()).toBeLessThan(300);

  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Add rule', exact: true }).click());
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter field', { exact: true }).selectOption('annotation.comment'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Match mode', { exact: true }).selectOption('regex'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter value', { exact: true }).fill('(a+)+$'));
  await expect(status).toContainText('Search exceeded 3 seconds', { timeout: 6000 });
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await expect(page.locator('.menu-item').filter({ has: page.getByText('Annotation notes', { exact: true }) })).toHaveClass(/is-disabled/);
  await page.keyboard.press('Escape');
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter value', { exact: true }).fill('needle-final'));
  await expect(status).toContainText('1 filtered');
  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Clear filters', exact: true }).click());
  await expect(status).toContainText(`${stressCount} filtered`);

  checks.push('A pathological regular expression is terminated after three seconds; actions are disabled until a valid search recovers.');
  await page.screenshot({ path: join(artifacts, 'large-workbench.png') });
  checks.push(`${stressCount.toLocaleString()} annotation catalog with wrapped rows: ${loadMilliseconds} ms load/projection; ${searchMilliseconds} ms debounced search; fewer than 300 mounted rows.`);
  // The review and its results page the display without changing the full action target.
  const batchSize = 52;
  await page.evaluate(count => {
    const view = window.app.workspace.getMostRecentLeaf().view;
    view.table.deselectRow();
    view.table.selectRow(view.table.getData('active').slice(-count).map(row => row.id));
  }, batchSize);
  await workbench.getByLabel('Action target', { exact: true }).selectOption('mouse-selected');
  await expect(status).toContainText(`Actions: ${batchSize} mouse-selected`);
  const writesBeforeBatch = mutations.length;
  await action('Delete annotations in Zotero…');
  await expect(modal.locator('.zaf-review-table tbody tr')).toHaveCount(50);
  await expect(modal.locator('.zaf-review-pagination')).toContainText('1–50 of 52');
  await modal.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(modal.locator('.zaf-review-table tbody tr')).toHaveCount(2);
  await expect(modal.locator('.zaf-review-pagination')).toContainText('51–52 of 52');
  await expect(modal.locator('.zaf-review-summary')).toContainText('52 annotations');
  expect(mutations).toHaveLength(writesBeforeBatch);
  await page.setViewportSize({ width: 780, height: 720 });
  await page.screenshot({ path: join(artifacts, 'review-paged-narrow.png') });
  const confirmBox = await modal.getByRole('button', { name: 'Permanently delete', exact: true }).boundingBox();
  expect(confirmBox.y + confirmBox.height).toBeLessThan(720);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await modal.getByRole('button', { name: 'Permanently delete', exact: true }).click();
  await expect(modal).toContainText('52 annotations deleted.');
  await expect(modal.locator('.zaf-review-table tbody tr')).toHaveCount(50);
  expect(mutations).toHaveLength(writesBeforeBatch + batchSize);
  await modal.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(modal.locator('.zaf-review-table tbody tr')).toHaveCount(2);
  await expect(modal.locator('.zaf-review-pagination')).toContainText('51–52 of 52');
  await page.screenshot({ path: join(artifacts, 'results-paged.png') });
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText(`${stressCount - batchSize} filtered`, { timeout: 90000 });
  checks.push('The shared review/results dialog wraps readable details, pages at 50 rows, keeps confirmation visible in a narrow window, and applies the entire 52-item batch while viewing the last page.');
  for (const folder of ['Sources', 'Batches', 'database-annotations']) await cp(join(vault, folder), join(artifacts, 'sample-vault', folder), { recursive: true });
  expect(errors.filter(message => !message.includes('ResizeObserver loop'))).toEqual([]);
  await writeFile(join(artifacts, 'obsidian-smoke.json'), JSON.stringify({ checks, errors, exportLogs, mutations, stressCount, loadMilliseconds, searchMilliseconds, fixture: 'Controlled local HTTP API and SQLite WAL fixture; no live Zotero library.', temporaryVault: vault }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2));
  }
} catch (error) {
  console.error('Test artifacts:', artifacts);
  console.error('Renderer errors:', errors);
  console.error('Electron logs:', electronLogs.join(''));
  if (page) { await page.screenshot({ path: join(artifacts, 'failure.png') }).catch(() => {}); console.error(await page.locator('body').innerText().catch(() => '')); }
  throw error;
} finally { await browser?.close(); child.kill(); databaseWriter?.close(); server.close(); }
