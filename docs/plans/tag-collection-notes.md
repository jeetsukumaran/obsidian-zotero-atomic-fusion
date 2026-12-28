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
- Template and Typed note are mutually exclusive creation tabs, with Template
  selected by default. The selected method persists while each method retains
  its settings. Template shows base directory, filename, and body. Typed note
  shows native creation and type mapping settings; Typed Note Workflows owns its
  path and initial body. Template creation can assign a type when the integration
  is installed. Title, properties, matching rules, and mapping filters are common.
- Tag and Collection mapping filters use the same text/regex predicates as
  Global filters. Inclusion and exclusion sets are independently enabled: any
  inclusion match admits a name, then any exclusion match rejects it; empty
  inclusions allow all. Filters run before capture extraction for both creation
  methods and leave workbench records intact. Tags expose their raw name;
  Collections expose name, full path, and key. Custom capture examples use
  ordinary matching settings.
- Relationship link property names defines 23 directed relationships. Each has
  forward-link creation/update, missing-destination creation, and backlink
  creation/update switches, all initially enabled. Property names and display
  titles accept Liquid. The README contains the complete defaults table.
- Creation dialogs copy these switches into an operation draft. They do not
  save operation choices as new defaults.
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

The creation-tab and mapping-filter revision passes all 749 unit tests, source
and CSS lint, type checking, query-engine checks, and the production build.
Isolated Obsidian checks cover both creation tabs, keyboard navigation, retained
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
generated Markdown. Settings checks verify method tabs, persistence, keyboard
navigation, mapping-filter editing, and filtered note creation. They also verify
the three Metadata pages belong to
their own group, rather than Notes, and capture the Metadata group on the home
screen. Passing helper tests alone is insufficient.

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
