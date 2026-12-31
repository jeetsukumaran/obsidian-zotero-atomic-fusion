# Contributing

Read [AGENTS.md](AGENTS.md) for the domain vocabulary and work-in-progress
policy. This project does not require compatibility aliases or migration code
unless the maintainer requests them. Keep code, defaults, tests, and documentation
consistent with each change.

Use Node 26 LTS (the preparation baseline is in `.node-version`) and npm:

```sh
npm ci
npm ci --prefix packages/query-filters
npm run check
```

`check` runs source and CSS lint with zero warnings, lint regression tests,
type checking, unit tests, query-engine tests, and a production build.
`lint:source` extends the official Obsidian ESLint preset and explicitly enforces
imports, timers, DOM helpers, worker globals, and void callbacks checked by the
directory review. Preset changes must not silently weaken these checks.
`lint:css` rebuilds `styles.css` and scans all repository CSS outside dependencies,
build output, and verification artifacts. It uses the official Obsidian review
rules, including bundled vendor CSS, with the review's conservative Electron 39
baseline. The preset's additional formatting preferences are not submission rules.
The `test:lint` fixtures must fail when any of these review checks is removed.
The TypeScript 6 pin is deliberate: the current Obsidian linter requires the
JavaScript compiler API unavailable in TypeScript 7. ESLint 9 is pinned to match
the official plugin's dependency peer requirements; review that pin when the
upstream plugin supports ESLint 10 throughout its dependency tree.

`npm run dev` includes inline debugging maps. Edit `src/styles.css` and
`src/rich-content.css`, then rebuild; the root `styles.css` is generated.
`scripts/build-styles.mjs` places vendor rules in a lower cascade layer, corrects
Tabulator's disabled-page selector, and adapts KaTeX's visual hiding and obsolete
vendor fallbacks for Electron. Keep the shared query engine free of Obsidian imports.

`npm run docs:html` uses Quarto to render the README under `dist/readme`. Generated
HTML and its third-party website assets are build output; commit the Markdown
and documentation images instead.

Regression tests must reproduce the changed behavior. UI changes also need
screenshots and checks in an isolated Obsidian vault. Use fixture
libraries and temporary vaults for write/delete tests. A passing unit suite
does not replace application or platform testing.

Relationship creation defaults for Citation, Annotation, Comment, Descriptor,
and Collection notes belong in each note type's **Links and related notes**
group. Their dialog choices modify only an operation draft. Aggregate note
dialogs remember their last successful relationship choices. The central
relationship editor controls property names and display text; saving those
templates must preserve creation defaults and remembered choices. UI checks
should cover saved defaults, temporary overrides, and aggregate preferences.

Lint exceptions are narrow and explained at their call sites. Control-character
regexes intentionally validate names and paths. Liquid text conversion and
custom property stringification retain their documented semantics. Desktop
services import Node timers explicitly; browser controllers use window timers,
and worker code uses `self`. Vitest forwards imported Node timers to its fake
clock so pacing, cancellation, and timeout checks cover the production API. Do
not add broad suppressions to make CI pass.

Standalone and embedded tables import `src/ui/tabulator.ts`, which registers
the Tabulator modules used by the workbenches. Extend that registration when
adding table features. Existing presentation, sorting, and Zotero descriptor tags smoke tests
exercise the shared table interactions.

Database snapshots use Node's exclusive file-copy API, requesting a native clone
in Auto and Reflink modes and falling back to a full copy when unsupported.
The reported mode reflects the operation used for both the database and its
write-ahead log. macOS installers without native cloning use full copies, which
can take longer and require more temporary disk space. Snapshot byte checks,
source-change detection, read-only SQLite access, and cleanup apply to both modes.
Optional SQLite loading uses Node's `getBuiltinModule`: Obsidian evaluates the
plugin as CommonJS without a dynamic-import callback. The snapshot tests exercise
that evaluation environment and the missing-SQLite error.

`ZoteroBackend` in `src/zotero-backend.ts` selects read adapters and supplies the
shared HTTP write client. Workbenches, settings, templates, and exports obtain
their readers through this service. Auto selects a detected database or falls
back to HTTP; HTTP API forces HTTP reads. Live Zotero search and write preparation
also go through the service and use HTTP. Keep adapter construction in this
module, preserve one write queue per endpoint, and never write to Zotero SQLite.
Connection checks must distinguish database reads from HTTP write availability
and must not request write authorization or mutate records.

Database ingestion excludes trashed items and their descendants after resolving
parent relationships, matching the visibility rules in Zotero's
[`Zotero.Search._deletedItemsSQL`](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/data/search.js).
Do not remove parents alone, promote their children to standalone References,
or suppress genuine orphan diagnostics. Library boundaries and attachment-stored
notes must retain their existing ownership semantics.

Full catalog reads from the local HTTP API use pages of up to 1000 items or
collections. Better BibTeX citation-key lookups use batches of up to 1000 keys.
Keep pagination version checks, duplicate detection, and incremental progress
when changing those limits. `WorkbenchSession` publishes one complete snapshot
for workbenches and previews; cached consumers must not trigger another catalog
load. Its load progress drives the notification controlled by **Connection →
Show snapshot progress**, which defaults to enabled. Progress text must update
without rebuilding settings editors. Database progress must retain the file
verification, read-only SQLite, retry, and cleanup checks described above.

Run the synthetic loading benchmarks with:

```sh
node scripts/snapshot-cpu-benchmark.mjs
node scripts/snapshot-http-benchmark.mjs
```

Both use `tests/large-library-fixture.ts`: 3443 References, 3606 attachments,
852 annotations, seven child notes, and 369 collections. The CPU benchmark
reports catalog construction, search data, annotation rows, and preview indexing.
The HTTP benchmark reports request counts and elapsed time with Better BibTeX
disabled and enabled. It simulates 25 ms of latency per request by default;
set `ZAF_BENCHMARK_LATENCY_MS` to change that delay. These measurements use
synthetic records and simulated transport, not a real Zotero library, and do not
predict an individual library's loading time.

For reports, include plugin and Obsidian versions, installer/Electron/Node
versions, operating system, connection method, reproduction steps, and a small
redacted fixture where possible. Do not attach a real Zotero database or private
vault by default. Open an issue or pull request in the repository hosting this
source. Keep public reports free of personal paths, authentication material,
and private annotation content.

Contributions retain the project's AGPL-3.0-or-later license. When changing
dependencies, update lockfiles, `THIRD_PARTY_NOTICES.md`, and the verified upstream
revisions/checksums in `DEPENDENCY_SOURCES.json`. Follow
[Obsidian's developer policies](https://docs.obsidian.md/community-directory/developer-policies)
and [plugin guidelines](https://docs.obsidian.md/plugins/releasing/guidelines).
