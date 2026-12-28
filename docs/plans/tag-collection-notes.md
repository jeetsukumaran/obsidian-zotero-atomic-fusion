# First-class Tag and Collection notes

This design replaces shared link profiles. The owner approved implementation
after reviewing the relationship table, three independent controls, no recursive
creation, custom capture naming, and the `reference-tag-notes` and
`reference-collection-notes` property names.

## Scope and settled behavior

- The top-level Metadata settings group contains exactly three pages: Tag notes,
  Collection notes, and Relationship link property names. They appear after the
  Notes group, which retains Citation, Comment, Annotation, Compilation, and
  Images and attachments settings. Tag and Collection templates independently
  define their folder, filename, title, body, and properties.
- Metadata settings follow Destination, Content, Properties, Links and related
  notes, then Input rules.
  The Creation method choice belongs to Destination and defaults to Template.
  Each method retains its settings. Template uses base directory, filename, and
  body templates. Native creation uses Typed Note Workflows for the destination
  and initial body, with summaries in the same sections. Title stays editable
  under Content. Properties, matching rules, and mapping filters are common.
- Base directory, filename, and title each select Template or Regular expression
  independently. Regex mode uses the raw tag name or full collection path and
  retains unmatched input. Replacements support JavaScript captures and remain
  literal text. Each editor retains inactive values and resets only its own
  field. Native creation still supplies paths; its configured title supports
  either mode, with explicit mapping titles retaining precedence.
- `templateNoteType` stores Template's optional type assignment; `noteType` stores
  the native fixed type. `validateTypedNoteSettings` selects and validates only
  the active method's configured type, and `MetadataNotes.plan` consumes that
  result. Clearing the Template assignment must retain the native selection.
  Tag and Collection method-switching tests verify generated type properties
  and native preparation calls, including unavailable inactive types.
- Note settings share one selected Preview input per note kind from the loaded
  Zotero library. Field previews and editors use that record; Reload library
  refreshes the choices. Missing records, failed loads, and mapping exclusions
  produce an explanatory state. Previews never substitute built-in records or
  create notes or copy assets.
- Tag and Collection mapping filters use the same text/regex predicates as
  Global filters. Inclusion and exclusion sets are independently enabled: any
  inclusion match admits a name, then any exclusion match rejects it; empty
  inclusions allow all. Filters run before capture extraction for both creation
  methods and leave workbench records intact. Tags expose their raw name;
  Collections expose name, full path, and key. Custom capture examples use
  ordinary matching settings.
- Each of the six note types has a Links and related notes settings group with
  independent forward-link creation/update, missing-destination creation, and
  backlink creation/update defaults, all initially enabled. Its visible table
  has one row per destination and one checkbox per choice.
- Relationship link property names configures property names and display titles
  for all 23 directed relationships. Both accept Liquid. The README contains
  the complete property defaults table.
- Creation dialogs show the same visible table and copy these choices into an
  operation draft. They do not save operation choices as new defaults.
- Explicit roots expand once. Existing scheduled endpoints can be cross-linked;
  writing a backlink never schedules another note. Disabling Citation creation
  for an Annotation operation cannot be bypassed by its Tag destination.
- Tag and Collection names are resolved from their own records. Their note
  templates expose explicit member lists rather than an arbitrary Reference.
  Relationship templates retain the concrete record and original `tag.name`.
- Several raw tags may resolve to one path. Titles and bodies must agree;
  conflicting output is reported before writes. Appendable properties and
  independent backlink labels can combine.
- Existing dependent bodies remain intact. Configured properties and enabled
  links update; missing-note creation controls only absent destinations.
- `reference-citation-note` remains the singular Citation-note link where
  applicable. `reference-citation-text` remains bibliographic content.
- Compilations have outward relationships and backlinks, but other note kinds
  cannot automatically create a Compilation with unspecified membership.
- No shared-profile format, per-note profile bindings, compatibility aliases,
  or migration machinery remains in this feature.

## Responsible code

`MetadataNotes` in `src/metadata-notes.ts` resolves Tag and Collection identities,
members, templates, native preparation, shared-path conflicts, and metadata-note
writes. `metadata-note-settings.ts` supplies and validates their settings.
`MetadataNotes.plan` renders each field through its selected expression mode
and returns the resolved base directory for settings previews. The previews
must not rerender that directory independently. `evaluateNoteReplacement` in
`note-expression-evaluator.ts` adapts field replacements to `evaluateNoteMatches`
and its existing cancellable worker. Path validation and sanitization remain in
`paths.ts`; replacement results never become Liquid template text.

`NoteOperations` in `src/note-operations.ts` resolves operation roots, direct
relationships, destination scheduling, collision checks, writes, and final link
reconciliation. Citation, Annotation, Comment, compilation, workbench, and command
entry points use it; they must not schedule related notes independently.

`note-relationships.ts` supplies the complete directed table and validates
operation settings. `LinkRelationshipStore` in `src/link-relationships.ts`
records generated link ownership, preserving manual values and other origins'
links during reconciliation. Forward and backlink controls are independent.

`Templates` retains Liquid rendering, typed property conversion, and vault
template reads. It no longer discovers or loads shared profiles.

## Verification

The field-expression revision passes `npm run check` on Node 26.15.1, including
all 901 unit tests, and the README HTML build. The isolated Obsidian 1.16.2
metadata-note smoke run passes with no renderer errors; both settings pages
and the narrow regex editor screenshots were inspected. Logs are
`/tmp/zaf-regex-check.log`, `/tmp/zaf-regex-docs.log`, and
`/tmp/zaf-regex-obsidian.log`. Application artifacts are in
`/tmp/zaf-obsidian-smoke-7PXfy8/artifacts/`.

The preceding creation-tab and mapping-filter revision passed all 749 unit tests, source
and CSS lint, type checking, query-engine checks, and the production build.
Isolated Obsidian checks cover both creation methods, keyboard navigation, retained
settings, invalid-filter recovery, direct and linked mapping exclusions, and
the real Typed Note Workflows integration. Screenshots of both tabs and the
mapping filters were inspected. The README HTML build also passes.

The original architecture implementation was verified as follows.
The pre-change `npm run check` passed. The final check also passed on Node
26.15.1: source/CSS lint, lint regression checks, type checking, all 743 unit
tests, query-engine checks, and the production build. The final log is
`/tmp/zaf-first-class-final-check.log`. The README HTML build passed with a
temporary Quarto cache.

Five isolated Obsidian 1.16.2 runs passed without renderer errors: metadata-note
settings/actions, general settings, native Typed Note Workflows integration,
standalone Reference generation, and Child-note/compilation workbench actions.
Screenshots were inspected, including narrow template dialogs and rendered
forward/backlink YAML previews. The native integration used the real sibling
Typed Note Workflows plugin. All writes used fixtures and temporary vaults.

Regressions must exercise Annotation → Tag with Citation disabled, reverse
Tag → Citation creation, all independent switches, existing body preservation,
same-target conflicts, literal capture values, stable library identity,
operation overrides, native creation, manual links, and compilation contexts.
UI checks use the real settings and generation dialogs and inspect actual
generated Markdown. Settings checks verify the Creation method choice,
persistence, keyboard navigation, independent type assignment, live-library
field previews, mapping-filter editing, and filtered note creation. They also verify
the three Metadata pages belong to
their own group, rather than Notes, and capture the Metadata group on the home
screen. Passing helper tests alone is insufficient.

Field-expression regressions in `tests/metadata-note-expressions.test.ts` cover
all combinations of directory, filename, and title modes for both note kinds,
direct and linked creation, raw collection hierarchy, literal replacements,
nonmatches, invalid expressions, cancellation, empty output, and path validation.
`tests/typed-note-workflows.test.ts` covers regex titles with native destinations.
`scripts/metadata-notes-smoke.mjs` exercises all six editors, cancellation,
validation, retained values, defaults, selected library records, narrow dialogs,
and actual creation at the previewed paths in an isolated vault.

The new relationship ledger is `note-relationships.json`, schema version 2.
Obsolete shared-profile configuration and tracking files are not imported.

## Active authorities

Read `AGENTS.md` and `CONTRIBUTING.md` line by line before continuing this work.
They control the Reference/Comment/Citation vocabulary, work-in-progress policy,
full verification gate, CSS sources, and isolated application testing. The user
authorized replacement within this feature and did not request migration or Git
history changes.

The development-policies skill's bundled `STYLE-architecture.md`,
`STYLE-agent-language.md`, `STYLE-agent-handoffs.md`,
`STYLE-upstream-contracts.md`, `STYLE-verification.md`, `STYLE-docs.md`,
`STYLE-workflow-docs.md`, `STYLE-workflow-vocabulary.md`, `STYLE-writing.md`, and
`STYLE-git.md` also apply and require line-by-line reading for downstream work.
Keep concrete responsibilities, settled decisions, scope, and verification
requirements in handoffs. No mutating Git operations are authorized.

Relevant primary implementation references are the installed LiquidJS render
and typed-value APIs, `node_modules/obsidian/obsidian.d.ts` for settings and
atomic vault/frontmatter updates, and the sibling Typed Note Workflows
`src/api.ts` and `src/services/TypedNoteCreationService.ts`. Verify external
behavior there before changing adapters. Report a material unresolved conflict
instead of hiding it behind local exceptions.
