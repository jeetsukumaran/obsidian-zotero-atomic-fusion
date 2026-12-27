# Shared link profiles and consistent note settings

Implemented and verified, 2026-12-27. The user authorized implementation on 2026-12-27. Their final naming correction restores `reference-citation-note` for the forward property while retaining `reference-citation-text` for formatted citation text. The plan below records the reviewed scope and original diagnosis; the implementation and verification record appears at the end.

The recommended change is to make a link profile a reusable vault Markdown file. Citation, Annotation, Comment, and aggregate notes select profiles instead of keeping independent copies of their rules. Template becomes the deterministic creation default. Typed Note Workflows remains available. Configured target properties and backlinks apply to existing targets without an update switch.

## Original review findings (before implementation)

| Finding | Evidence | Consequence |
| --- | --- | --- |
| Installing Typed Note Workflows changes the default creation method. | `defaultNoteLinkMapping` in [note-links.ts](../../src/note-links.ts), line 22, selects Typed Note whenever its `noteTypes` argument is nonempty. The settings factory passes installed types. | The same settings action behaves differently between vaults. Template should remain selected regardless of installed types; a new Template profile should also have no implicitly assigned type. |
| Defaults have multiple construction points. | The factory initializes `create` and `update` to false; [settings/links.ts](../../src/ui/settings/links.ts), lines 31–35, sets both true and overrides backlink properties by note kind. | Factory, UI, and loading semantics can disagree. Use one factory with explicit note-kind context. |
| Profiles are copied per generating note type. | `Settings` and `NoteLinkMapping` in [types.ts](../../src/types.ts), and `metadataPage` in [settings/links.ts](../../src/ui/settings/links.ts). | Sharing a body template does not share path, title, properties, matching, or backlink rules. |
| Vault template support already exists, but shares only content. | `Templates.renderTextSourceRaw` in [templates.ts](../../src/templates.ts), line 181; the linked-note content fields in [note-link-profile-dialog.ts](../../src/ui/note-link-profile-dialog.ts). | Extend the existing vault/Liquid infrastructure with a structured profile format. A second template engine is unnecessary. |
| Existing-note updates really are conditional. | `LinkedNotes.prepare`, lines 66 and 80, and `LinkedNotes.write`, line 120, in [linked-notes.ts](../../src/linked-notes.ts). | Removing the help text alone would leave the rejected behavior in both ordinary writes and concurrent creation. Remove the setting and those branches. |
| Backlink labels cannot be configured. | Hard-coded wikilinks in [linked-notes.ts](../../src/linked-notes.ts), line 96, [exporter.ts](../../src/exporter.ts), line 169, and [comment-exporter.ts](../../src/comment-exporter.ts), line 120. | A shared backlink renderer must serve classification targets and backlinks stored on citation notes. |
| Existing backlink deduplication compares complete strings. | `appendBacklinks` in [note.ts](../../src/note.ts), line 30. | Once labels are editable, changing a label would append another link unless generated relationships are reconciled separately from display text. |
| The Comment profile dialog contains Annotation-specific help. | The backlink default description at line 119 and final help at line 129 of [note-link-profile-dialog.ts](../../src/ui/note-link-profile-dialog.ts) distinguish only citation versus other. | Comment variables, execution descriptions, and default-property help need the same explicit note-kind definition used by generation. |
| Aggregate notes bypass link profiles. | `exportDocument` in [workbench/documents.ts](../../src/workbench/documents.ts) and `ItemOperations.exportItems` in [item-operations.ts](../../src/ui/item-operations.ts) render bodies and create a document without processing link mappings. | “Across all note types” requires explicit aggregate integration. Merely changing the three individual-note settings pages is insufficient. |

The reusable parts are substantial: `resolveNoteLinks` already resolves destinations for the three individual-note exporters; `LinkedNotes` already applies linked-note changes; `Templates` supports Liquid and vault includes; the property system already supports typed lists and append/overwrite/skip rules. Preserve and extend these implementations.

The original document-only review used six focused test files with 214 passing tests. Before implementation, the complete baseline passed `npm run check`, including 886 unit tests. The evidence and line references above describe that pre-implementation state; current verification is recorded below.

## Recommended settings structure

Keep Connection and the five workbenches recognizable. Within Notes, use the same order and subsections for Citation, Comment, and Annotation notes: Destination, Content, Properties, Tags and collections, and Backlinks. Give Compilations a real page rather than a lone base-folder field. Add a Shared link profiles page alongside these note pages.

| Surface | What the user configures |
| --- | --- |
| Shared link profiles | Find, create, edit, duplicate, and inspect reusable profiles; see which note types use each one. |
| Each note type → Tags and collections | Select input metadata, select a shared profile, and choose the outgoing link property. Show a one-line example of the result. |
| Each note type → Backlinks | Set the property name and display-title template together, including citation-note backlinks. |
| Each note type → Content | Existing filename/title/body templates, with consistent file selection and full editor behavior. |
| Compilations | Destination plus shared profiles for aggregate Annotation and Comment notes. |

Keep “Map to property values” visibly separate from “Link to notes.” They produce different outputs. Do not turn this work into a rewrite of the workbenches or query engine.

Replace the current nested profile form with a small binding form: input metadata, manual/automatic tag selection when applicable, outgoing property, and profile selection. Put matching/exclusion rules in the shared profile; do not repeat regex filters in both the binding and profile. Use the existing appropriate defaults for input metadata: Reference tags for Citation notes, Annotation tags for Annotation notes, and Comment tags for Comment notes. Reference collections remain available to every kind.

The profile picker has **Select existing**, **New profile**, and **Edit**. The full editor provides **Duplicate** and **Open Markdown file**. New profile offers Liquid, regex, and presets in one dialog. “Save and use” creates the file and selects it in the current binding; other note types can select that same file. “Edit” changes the shared definition and shows its uses; “Duplicate” creates a new identity and file for independent changes.

## Profile format and responsibilities

A proposed profile file such as `Templates/Zotero/Link profiles/Classifier.md` contains a reserved `zaf-link-profile` frontmatter object and an initial Markdown body. Parse its YAML configuration before rendering individual fields. Never render the complete configuration file as Liquid and then parse the generated YAML.

The profile contains its stable identifier, display name, supported input kind, matching rule, destination/title expressions, target property rows, backlink property/display expressions, and creation method. Its Markdown body initializes a new target. Configuration frontmatter must never leak into the generated note. Target properties belong in explicit property rows, including `title` and `aliases`.

Keep plain Markdown body templates supported: a profile can use its own body or reference an existing body-template note. Selecting an ordinary Markdown template should offer to create a profile referring to it, without rewriting that note into profile configuration. Profile selection itself is a concrete vault-file selection; dynamic Liquid paths remain available for body templates where currently supported.

Per-note bindings hold a profile identifier/path reference, input selection, and outgoing property. They do not copy the profile's destination, properties, or backlink expressions. Resolve moved profile files by their identifier; duplicate identifiers are errors. A deleted or invalid profile produces a useful diagnostic, never a silent fallback to an unrelated default. Read a consistent profile snapshot once per generation operation and reload it for the next operation so external vault edits take effect.

Use one common context for generated relationships:

- `origin.kind`, `origin.vaultNotePath`, `origin.title`, and `origin.backlinkProperty` describe the actual originating Obsidian note.
- `reference.*` continues to contain Zotero Reference data. `citationNote.*`, `annotation.*`, and `comment.*` retain their established meanings.
- `tag.*` or `collection.*` describes the selected input. `match.groups.*` contains regex captures as data.
- Existing `targetPath` and `targetTitle` describe the linked target. Keep forward-link display, target title/aliases, and backlink display distinct.

The originating path must be the resolved path used by the exporter, including any dialog override. Do not reconstruct it from a filename template. A shared profile must not need three conditional branches merely to choose a backlink property.

| Proposed code entity | Responsibility and consumers | What must stop being duplicated | Direct verification |
| --- | --- | --- | --- |
| `LinkProfileStore` in new `src/link-profiles.ts` | Parse, validate, identify, load, and save vault profiles for settings, preview, and generation. | Complete profile copies in the three settings arrays. | Two note kinds select one file; editing and moving that file changes both consumers correctly. |
| `resolveNoteLinks` in `src/note-links.ts` | Evaluate each binding/profile into destination, outgoing link, target properties, and relationship context. | Separate preset-only or exporter-only matching/destination logic. | Liquid, regex, preset, and Typed Note routes produce the same normalized result for equivalent inputs. |
| `Templates` in `src/templates.ts` | Render Liquid text and typed property values for profile evaluation and previews. | A second Liquid evaluator in the profile editor. | Preview and generated output agree, including lists and missing variables. |
| New `renderBacklink` in `src/backlinks.ts` | Validate and format a destination plus optional display title for linked targets and citation-note backlinks. | Hard-coded backlink interpolation in the three locations identified above. | Both Template and Typed Note paths, plus annotation/comment-to-citation backlinks, render the requested label. |
| `LinkedNotes.prepare/write` | Apply configured properties to existing/new targets and initialize only missing target bodies. | `linkedNote.update` and `PropertyUpdate.updateExisting` behavior. | Existing-target, new-target, and concurrent-create cases receive the same configured property rules. |
| New `LinkRelationshipStore` in `src/link-relationships.ts` | Record successful generated relationships and reconcile their changed labels/targets on subsequent application. | Treating the complete rendered wikilink as generated relationship identity. | Label edits replace prior generated labels; independent predicates and manual links survive. |

The exact new type declarations belong to implementation design; the responsibilities and observable results above are the recommendation. Preserve the existing Typed Note Workflows API integration: it determines native typed destinations and initial content. The shared property/backlink operations apply afterward. Template mode must not inherit the first installed note type implicitly.

## Full editors and presets

Use a full modal with the variable browser, input examples, validation messages, and preview. Show destination path, target title, forward link, aliases as a YAML list, backlink property, backlink display, and final backlink. Include a new-target preview and an existing-target property diff. Switch example contexts among Citation, Comment, Annotation, and compilation outputs without saving.

Liquid mode exposes the current standard variables, plus the common origin and matching context. Regex mode matches `tag.name`, or explicitly selected `collection.name`/`collection.fullPathName`, and supplies capture/replace fields with `$1`, `$2`, and `$<name>` assistance. Use one matching expression per new profile initially; no-match means that profile produces no link. Preserve the existing ordered tag-to-type rules in Typed Note mode.

Regex capture/replace results become data consumed by the common renderer. They must not become a second executable template pass: a tag containing `{{ ... }}` remains literal tag data. Keep regex replacement syntax and Liquid syntax visibly separated in the editor. For conditional backlink formatting, named captures remain accessible through `match.groups.*`. Preview and generation must use identical evaluation code. Run user regex evaluation through a cancellable worker, consistent with the existing tag-expression machinery.

Offer these quick starts as ordinary editable, saved profiles:

| Preset | Result |
| --- | --- |
| Classifier tag | `~Concept > foo bar : predicate` → `Classifiers/Concept/foo bar.md`, title/alias `foo bar`, optional predicate in backlink label. |
| Plain tag | Tag name → a chosen topic folder, with target title and alias from the name. |
| Hierarchical tag | Explicit slash-separated tag components → nested folders. |
| Collection hierarchy | `collection.fullPathName` → a chosen collections folder; title and alias use the leaf name. |

The first preset generalizes Concept into a captured classifier name. For the first version, interpret the user's square brackets as indicating an optional suffix: `~<class> > <name> [: <predicate>]` in syntax documentation. The concrete input is `~Concept > foo bar : predicate`. If literal `[:predicate]` is desired, provide it as an explicit preset variant rather than guessing from arbitrary punctuation. This is a proposed syntax decision, not an established project convention.

Trim captured components. The preset splits the optional predicate at the first delimiter ` : ` after the name; subsequent colons belong to predicate text. Empty class/name is invalid. No suffix gives an empty predicate. Treat class and name as filename components and sanitize them individually; only the hierarchical preset interprets slashes as folders. Show sanitization and collisions in preview.

For the user's example, the target is `Classifiers/Concept/foo bar.md`:

```yaml
---
title: foo bar
aliases:
  - foo bar
reference-annotations:
  - "[[References/Annotations/foo bar|predicate (author1821foobar)]]"
---
```

Its initial body can be `# foo bar`. The backlink destination in this example uses the user's illustrative Annotation path; generation uses the actual resolved Annotation path. This does not change the default `Sources/Notes/<source-key>/` layout.

Use the following proposed defaults for classification-target backlinks:

| Originating note | Property |
| --- | --- |
| Annotation | `reference-annotations` |
| Comment | `reference-comments` |
| Citation | `reference-citations` |
| Compilation | `reference-compilations` |

`reference-citations` follows the plural pattern for classification backlinks. The singular forward property `reference-citation-note` remains the link to the Reference's Citation note. No old-name aliases are required.

The classifier backlink display is `predicate (citationKey)` when a predicate is present, and `(citationKey)` otherwise. Use `reference.key` when the citation key is absent. In Liquid, the proposed expression is:

```liquid
{% assign predicate = match.groups.predicate | strip %}{% if predicate != blank %}{{ predicate }} {% endif %}({{ reference.citationKey | default: reference.key }})
```

Store aliases as typed list values and serialize YAML through the existing property machinery; do not ask users to construct indentation or quote a complete wikilink manually. A blank display expression produces `[[path]]`. An empty backlink property omits that backlink. Invalid wikilink delimiters in a label produce a field-specific diagnostic.

## Existing notes and backlink updates

Remove the update toggle, persisted update flag, associated help, summary badges, and load-time branches preserving that obsolete option. Use the explanation: “Configured properties and backlinks apply to new and existing linked notes. The body template initializes new notes.”

Keep Create missing notes as a separate choice, enabled for newly created profiles. With it disabled, existing targets still receive configured updates, while missing targets remain outgoing links only. Keep the existing advanced per-property append/overwrite/skip rules. Defaults should append unique aliases, overwrite scalar target title, and reconcile generated backlinks. Preserve unrelated target frontmatter and existing body text. Merely removing a configured scalar-property row does not delete that property from a target; this plan does not promise destructive scalar-field synchronization.

Apply these rules on every generation/regeneration. Also provide **Apply profiles to existing notes** for refreshing existing linked relationships without replacing the originating notes' bodies. Saving a settings dialog or editing a profile file should not immediately launch a vault-wide rewrite. This timing is a recommendation; it is separate from the required removal of the existing-target update opt-in.

Backlink display updates require more than a string Set. Track generated relationship sets by binding identifier and originating record/note identity. Compare the previous successful set with the current complete set so changing a predicate, citation key, display expression, backlink property, or target path removes the prior plugin-created edge and adds the current edge. Retain multiple distinct predicates from one originating note to the same target. Reference-count coincident generated links across bindings. Record whether a value was inserted by this plugin, so an identical preexisting manual value is never claimed and later removed.

Persist only successful writes, preserve manually edited values that no longer match the recorded generated value, and make interrupted application retryable. Do not delete an old target note when a mapping stops pointing at it. The relationship records support this new behavior; they are not migration machinery for legacy settings. Preexisting backlinks with no generation record must not be guessed to be plugin-owned.

Resolve all profiles and destinations before mutation where possible; use current frontmatter at commit time through `ObsidianStore.processFrontMatter`. Keep conflict/error reporting specific to profile, originating note, input tag/collection, and target path. Preview and render-only operations must not create typed notes or classifier notes.

## All note types and dialogs

The three individual-note exporters must consume the same profile/evaluation/backlink implementations. Add display-title controls to the shared profile editor outside the Template/Typed Note tabs. Add the same property-plus-display controls to annotation generation's corresponding-Citation-note dialog, its settings defaults and remembered options, and the Comment-to-Citation backlink settings. In those citation-note backlink contexts there is no individual selected tag or collection; the variable browser must say so.

Include aggregate Annotation and Comment notes in this effort. Reuse selected profiles while rendering each included record, union outgoing links into the compilation's properties, and point backlinks at the actual compilation file or a stable generated block within it. Do not generate nonexistent intermediary atomic notes just to obtain backlinks. The compilation renderer supplies both the originating compilation context and the included record's Reference context, so labels are evaluated per record rather than using the first Reference in the document. Recommend `reference-compilations` for these relationships.

Clipboard Markdown, previews, HTML, PDF, slides, CSV, and JSON remain render/export operations without linked-vault-note writes. Standalone Zotero attachment and note References use Citation-note behavior; this proposal does not invent an Attachment note type.

## Other defaults worth changing

These are recommendations beyond the explicit link-profile requirements, not decisions already made by the user:

- Change the default property error policy from `skip-log` to visible reporting such as `skip-warn`. A mapping that silently disappears is difficult to diagnose.
- Default preservation of unmanaged fields on generated Citation, Annotation, and Comment notes to true. This is distinct from linked-target preservation, which already exists and must continue. Replacing generated body content during explicit regeneration remains a separate documented behavior.
- Move shared image options into one discoverable shared location, with links from Comment and Annotation settings. Currently the Comment page exposes settings also used by Annotation import.
- Replace destructive “Restore defaults” wording on metadata pages with “Remove mappings for this note type,” since that action currently empties arrays. Restoring a single profile means reverting its draft, not deleting unrelated profile files.

Keep default mappings empty until the user selects a profile or quick start; do not turn every Zotero tag into a vault file merely because the plugin was installed. Keep the existing source-key folder convention and manual/automatic-tag defaults. The selected creation method should always default to Template.

## Ordered implementation tranches

1. **Consistent defaults and existing-target application.** Centralize fresh profile defaults, select Template without an assigned type, remove the global update field and both runtime suppression branches, correct note-kind help, and update affected tests/docs together. End with direct tests for all three note kinds and the concurrent-create case. This uses the existing shared runtime and does not add new per-dialog policy.
2. **Shared vault profiles.** Implement `LinkProfileStore`, replace embedded definitions with bindings, and integrate the common resolver into the three individual-note exporters. Provide a working picker and file editing path. Verify shared edits, rename/delete/error behavior, body-template references, and Typed Note preservation. Replace obsolete scoped settings structures; do not add compatibility aliases or migration branches.
3. **Backlink rendering and reconciliation.** Add the common origin context, renderer, property/display controls across relevant dialogs, and relationship records. Verify label changes, property/target changes, two predicates, manual values, multiple bindings, partial failures, and repeated application. Add Apply profiles to existing notes.
4. **Full authoring and quick starts.** Complete the Liquid and regex dialogs, variables, previews, capture/replace support, Save and use, Duplicate, and the four presets. Use the same evaluator as production. Verify the exact classifier example through both Template and Typed Note creation, with/without a predicate and citation key.
5. **Compilations and settings presentation.** Integrate aggregate note mappings/backlinks, complete the uniform Notes pages, document the revised model and optional default changes, and run isolated Obsidian checks with screenshots. Verify render-only exports remain free of linked-note writes.

Each tranche starts from a recorded green baseline and ends with its direct regressions plus `npm run check`. UI tranches also require isolated-vault application checks and screenshots under `CONTRIBUTING.md`; finish with `npm run docs:html`. A green unit suite alone does not prove file-picking, dialog behavior, or rendered YAML in Obsidian.

## Completion conditions

The work is not complete if any of these independently observable failures remains:

| Requirement | Original failure or reproduction | Verification target |
| --- | --- | --- |
| Template default | Add a tag/collection profile with Typed Note Workflows available; current factory selects Typed Note. | UI and factory tests for all note kinds, with and without integration, plus screenshot of Template selected. |
| Shared definition | Change one embedded profile; other note types retain independent copies. | One saved Markdown profile used by Citation, Annotation, Comment, and compilation output; external edit changes every use on the next run. |
| Full authoring | Linked-note template input lacks the complete shared-file creation/save/use workflow. | Create, preview, save, cancel, reopen, duplicate, and select in both Liquid and regex modes. |
| Classifier shortcut | No saved shortcut currently produces the complete requested target and backlink. | Exact resulting path, title, YAML aliases list, property, and labeled backlink for the example and absent-predicate case. |
| Backlink display everywhere | Runtime interpolates a path-only backlink. | Template/Typed Note, tag/collection, and corresponding-Citation-note examples all display configured labels. |
| Existing targets update | Set update false on a profile with property rules; existing target properties are skipped. | New, existing, and concurrently created targets receive equivalent configured updates without an update setting. Body and unrelated fields remain intact. |
| Repeatability | Full-string deduplication cannot replace a prior generated label. | Repeat generation is unchanged; changing the label replaces its prior generated edge and preserves unrelated/manual links and distinct predicates. |
| Aggregate parity | Both aggregate creation implementations omit profile evaluation. | Annotation and Comment compilations contain mapped links and receive backlinks to their actual file/blocks, with per-record labels. |
| Current-model consistency | Removed names/flags or Annotation-only help survives in loaders, dialogs, examples, or tests. | Scoped code/schema/docs review plus direct Comment-context UI and generation checks. |

Also cover malformed YAML, missing/moved profile files, empty/no-match inputs, invalid paths, sanitization collisions, reserved property conflicts, nested collections with repeated leaf names, profile cancellation, and missing Typed Note Workflows. Do not use real personal vaults or Zotero databases for mutation checks.

## Governance and implementation handoff

Before acting on this proposal, read the repository [AGENTS.md](../../AGENTS.md) and [CONTRIBUTING.md](../../CONTRIBUTING.md) line by line. Also read the applicable bundled authorities under `/home/jeetsukumaran/.codex/skills/development-policies/references/`: `STYLE-architecture.md`, `STYLE-agent-language.md`, `STYLE-agent-handoffs.md`, `STYLE-upstream-contracts.md`, `STYLE-verification.md`, `STYLE-workflow-docs.md`, `STYLE-workflow-vocabulary.md`, `STYLE-docs.md`, `STYLE-writing.md`, and `STYLE-git.md`. Carry these reading, naming, concrete-responsibility, verification, and handoff obligations into downstream work. Repository/user rules take precedence, particularly the absence of a compatibility or migration requirement.

The parent authority is the user's 2026-12-27 request for a review and recommendations. Settled requirements are Template default with Typed Note preserved, shared vault templates, full Liquid and regex authoring, quick saved presets, backlink display-title support, and application to existing targets without the update toggle. The subsequent “Go” authorized the recommended profile schema, optional-suffix spelling, citation/compilation backlink defaults, explicit apply command, relationship records, and ancillary defaults.

Implementation is authorized by the user's “Go” instruction on 2026-12-27. The implementation scope is the settings/profile/backlink subsystem, the named exporters and dialogs, tests, and documentation. Unrelated workbench/query redesign, Zotero mutations, deleting target notes, git mutations, deployment, and speculative legacy support are outside this proposal. Stop and revise the plan if rechecking current code invalidates the diagnosis, a necessary integration contract differs, or the chosen behavior would overwrite user prose or unowned values.

Upstream evidence read for this proposal:

- [LiquidJS file rendering and custom filesystem documentation](https://liquidjs.com/tutorials/render-file.html), installed `node_modules/liquidjs/dist/fs/fs.d.ts`, and the project's `Templates` constructor. Liquid supports custom file access and asynchronous rendering; continue routing access through the vault. The reserved profile YAML format is this proposal, not a Liquid feature.
- [Obsidian Vault documentation](https://docs.obsidian.md/Plugins/Vault) and installed `node_modules/obsidian/obsidian.d.ts` for `Vault.getMarkdownFiles/read/process`, `FileManager.processFrontMatter`, and rename behavior. Use current-content callbacks for edits; they do not provide a multi-file transaction.
- Local `src/typed-note-workflows.ts` and `src/typed-note-resolver.ts` establish the plugin's existing integration calls. No upstream Typed Note Workflows checkout was found in the reviewed repository. Preserve the existing API; read its implementation before changing assumptions about native creation or cancellation. Additional upstream checkouts can be added as implementation context if supplied.

Revalidate the listed findings before implementation, retain the separate completion conditions, and report exact test/UI artifacts at each tranche end. Proposed new modules must enforce the responsibilities in the table; callers must not retain competing implementations of defaults, profile loading, label formatting, or existing-target update policy.


## Implementation record

Implemented the five internal tranches in the authorized run. Shared vault profiles now supply matching, destinations, content, target properties, and backlinks for Citation, Annotation, Comment, and both compilation outputs. Bindings select metadata and outgoing properties. Template is the default; native Typed Note Workflows remains available. Existing targets receive configured properties and backlinks without an update switch. Their bodies are preserved.

The forward property is `reference-citation-note`. The user restored this name after implementation and retained `reference-citation-text` for formatted citation text. Classification backlinks use `reference-citations`, `reference-annotations`, `reference-comments`, or `reference-compilations` according to the actual originating note.

The editor supports Liquid, regex captures/replacements, four saved presets, selection of vault files, new/existing target previews, shared editing, and duplication. Previews execute the same property and relationship logic in a memory overlay. Profile snapshots last one operation; the next operation reloads external edits. Native Typed Note preparation and unmatched-tag decisions remain shared within a clipboard batch.

Generated relationships are recorded separately from link display strings. Reconciliation preserves unowned links, keeps distinct predicates and coincident relationships, removes retired owned edges, and journals interrupted backlink changes. The Apply command preserves originating bodies and manual outgoing values, including changes made during the frontmatter callback. It uses recorded actual output paths, including dialog overrides.

Regression coverage includes malformed/missing/moved/duplicate profiles, reserved paths, duplicate binding IDs, worker cancellation and time limits, literal capture data, Template and Typed Note behavior, existing and concurrently created targets, manual value preservation, label replacement, recovery after interruption, compilation collisions, and preview/generation agreement. Obsidian tests use fixture libraries and temporary vaults; no personal vault or live Zotero library was used for write tests.


Final verification:

- `npm run check`: passed source/CSS lint, lint regression tests, type checking, all 951 unit tests in 62 files, two query-engine tests, and the production build.
- Isolated Obsidian 1.16.2 shared-profile smoke: 10 checks passed, including delayed profile-load selection, all five note contexts, native preparation without creation, and retired-target previews without vault mutations. Artifacts: `/tmp/zaf-obsidian-smoke-TlqvXS/artifacts/`.
- Isolated settings and corresponding-Citation-note smoke: 31 checks passed. Artifacts: `/tmp/zaf-obsidian-smoke-1M1Q5r/artifacts/`.
- Native Typed Note Workflows API v1 smoke: 10 checks passed against the built sibling plugin. Artifacts: `/tmp/zaf-obsidian-smoke-SvdUgE/artifacts/`.
- Reference workbench smoke: 18 checks passed. Artifacts: `/tmp/zaf-obsidian-smoke-9OCgLs/artifacts/`.
- Wide and narrow UI screenshots were visually inspected; source diff whitespace checks passed.
- `npm run docs:html` passed using `XDG_CACHE_HOME=/tmp/zaf-quarto-cache` for the sandbox-writable Quarto cache.

Two full-suite attempts encountered unrelated five-second test timeouts while parallel application tests were running. The final complete check passed after those workloads finished, with no timeout changes. No source edits remain pending. Installation into a personal vault, release, and git operations were not part of this run.

## Editor usability revision

The user subsequently requested clearer starting instructions, Quick start next to the settings it fills, individual field previews, and meaningful examples. The editor now starts with an editable example and shows a preset's input and resulting path before applying it. Quick start sits directly above the linked-note settings. Matching rules and optional Template integrations are expandable; storage metadata follows the complete preview. Shared usage remains visible when editing an existing profile.

Folder, path, title, body, link, backlink, property, and matching previews use one production evaluation. Pending, invalid, and unmatched examples replace previous results. The complete preview remains available, including existing-note changes, and its expanded sections remain open across edits. Compilation examples use the document title. Presets use `targetTitle` for the stored title and aliases, allowing a single title edit while preserving independent link text.

Examples use island biogeography, a `supports` relationship, and `macarthur1967`. The layout has been inspected in wide and narrow isolated Obsidian windows; the narrow-window check requires Quick start and Apply preset to be visible above the footer on opening.

Verification for this revision:

- `npm run check`: passed lint, lint regression tests, type checking, all 958 unit tests in 63 files, two query-engine tests, and the production build. Log: `/tmp/zaf-profile-usability-check.log`.
- Shared-profile Obsidian smoke: 13 checks passed, including local/full preview agreement, invalid/no-match/pending states, all presets, compilation titles, and disclosure state across form rebuilds. Artifacts: `/tmp/zaf-obsidian-smoke-Fjq8lZ/artifacts/`.
- Settings and corresponding-Citation-note smoke: 31 checks passed. Light and dark screenshots inspected. Artifacts: `/tmp/zaf-obsidian-smoke-lVd54X/artifacts/`.
- Native Typed Note Workflows smoke: 10 checks passed. Artifacts: `/tmp/zaf-obsidian-smoke-bY1tM3/artifacts/`.
- `npm run docs:html`, smoke-script syntax checks, and diff whitespace checks passed.
