# Zotero Atomic Fusion

Read, highlight, and classify atomic concepts using Zotero descriptor tags in Zotero.

Link, synthesize, write, and think in Obsidian.


[Documentation](#documentation) · [Tutorials](#quick-start) · [Installation](#installation)

![Browse References, Child notes, Attachments, Annotations, and Zotero descriptor tags in Obsidian](docs/assets/workbench-tour.gif)

## Overview


Highlight individual concepts and assign Zotero descriptor tags as you read in Zotero, then develop your thinking and writing in Obsidian.

Zotero Atomic Fusion generates atomic notes for individual annotations or aggregate notes for selected annotations of a Reference. You can link to or embed them in arguments, comparisons, and syntheses. Zotero descriptor tags, collections, and bibliographic metadata carry through into configurable properties and links.

Keep Zotero records, highlights, and child notes in Zotero, and use generated
Citation, Annotation, and Comment notes as anchors for your Obsidian writing.
Their content and metadata are configurable. Explicit regeneration replaces
their generated bodies; unmanaged frontmatter is preserved by default.

Descriptor and Collection notes represent Zotero keywords and collections directly in
Obsidian. Configure each note type once, then create it from workbench actions
or alongside related Citation, Annotation, and Comment notes. Each note type's
settings control its default forward links, missing destination creation, and
backlinks.

Generate automatic individual "junction" notes from 
your Zotero highlights and annotations,
to 
link to or embed in your own writing, 
without
losing track of the source attribution
or context.


An extensive system to map Zotero descriptor tags and metadata to generated filenames, folder locations,
and metadata properties, allows a *structured flow of curated metadata* from Zotero, allowing us
to track concepts and their provenance across source material and our notes in the same framework: 
ideas tracked with links and backlinks throughout from root to fruit.

Your Zotero descriptor tag keywords and classifications can become connections in the vault.
Create Descriptor and Collection notes with LiquidJS templates or regular-expression replacements,
then connect them to Citation, Annotation, and Comment notes through configurable links and backlinks.

- **Notes with connected context.** Generate individual Annotation and Comment notes or group selected records into aggregate notes, alongside a Citation note anchoring each Reference.
- **Metadata that fits your vault.** Give Descriptor and Collection notes their own templates, properties, and folder hierarchies. Configure link names and display text centrally.
- **Hierarchical views for rediscovery.** Browse collection trees, expand References into their related records, and expand Zotero descriptor tags into assigned materials organized by type. Group Zotero descriptor tag names to bring related topics together.
- **Naming and Zotero descriptor tag management.** Control generated note titles, folders, and filenames; preview Zotero descriptor tag renames, find-and-replace operations, deletions, and color changes.
- **Selections across papers.** Combine filters, queries, previews, and flags to gather material, then generate notes and documents. Copy citations and bibliographies; export selected annotations or child notes as a single Markdown, HTML, PDF, or slides file, and export tabular data as CSV or JSON. Markdown exports embed images in the file.
- **Local access.** Auto reads a detected local Zotero database, including with Zotero closed, and otherwise uses the local HTTP API. All Zotero changes use HTTP. No other Obsidian plugin is required.

<details>
<summary>How this compares with ZotLit and ZotFlow</summary>

All three plugins connect Zotero material to writing in Obsidian, with different emphases:

- **Zotero Atomic Fusion:** Read and annotate in Zotero, assign Zotero descriptor tags; search, atomize, link, and synthesize in Obsidian in fine-grained note units (citation, child note, annotation).
- **[ZotLit](https://zotlit.com/):** Read and annotate in Obsidian, work with literature notes and live query views, and bring excerpts and citations into drafts.
- **[ZotFlow](https://zotflow.peterduan.dev/concepts):** Read and annotate in Obsidian, synchronize Zotero edits, and write in preserved sections of per-item notes or separate notes linked to them.

</details>

## Workbenches

Five workbenches offer filters, search, previews, configurable columns, and actions for the current selection. Open several in tabs or separate windows to keep different reading questions in view.

Focus a table row and press Ctrl+A (Cmd+A on macOS) to select all rows matching the current filters, including rows outside the visible area. In an expanded record, the shortcut selects rows in the focused embedded table. Select **Mouse-selected** under **Apply to** to act on the selection; flags remain independent.

During a search, click the **Match** column header to sort by relevance, strongest
first; click again for weakest first. Cells explain the match rather than showing
a percentage. Relevance favors identifying fields such as citation keys, titles,
creators, and descriptor tag names, then whole-word matches and terms together in
one field. Literal matches precede similar spellings. Repeated metadata and child
records do not increase a score merely by repeating a term.

Choose **Relevance** under a workbench's **Default sort field** to use it for new
tabs. Header-sort choices are saved with each tab and survive refresh. Equal
scores use the ordinary sort; clearing the search restores that order. Relevance
resumes on the next search unless another column is selected. With grouping
enabled, results remain grouped; select **Group: None** for one ranked list.
Pure exclusion, existence, date/count, and regular-expression filters do not
produce relevance scores. **Running Zotero** results also lack local match
evidence. These searches use ordinary ordering. Expanded record tables have no
independent search and use ordinary sorting.

### References

Start with the paper, book, or other top-level Zotero item. A Reference can also be a standalone attachment or note.

- Expand any Reference to switch between Child notes, Attachments, and Annotations tabs, including empty types.
- Generate Citation notes, copy citations, and export bibliographies.

![References workbench with an expanded Reference and its related records](docs/assets/references.png)

### Child notes

Bring the longer notes written in Zotero into the same workspace as your developing ideas.

- Search and preview formatted child-note content across References.
- Generate individual or aggregate Comment notes, gather them into a document, or copy their Markdown.

![Child notes workbench showing a linked table of contents and its Reference preview](docs/assets/child-notes.png)

### Attachments

Find the file behind a passage and see how it relates to the rest of your reading.

- Inspect PDFs, other files, and URL attachments, including local availability and associated annotations.
- Open or copy files, export metadata, and review title or filename changes.

![Attachments workbench with file metadata and associated annotations](docs/assets/attachments.png)

### Annotations

Turn the concepts you highlighted and assigned Zotero descriptor tags in Zotero into reusable anchors for your thinking and writing.

- Filter, flag, and group annotations while previewing text, images, and mathematics.
- Generate individual or aggregate Annotation notes to link or embed, with links back to Zotero and configurable topic-note links and backlinks.
- The default `[!annotation]` callout uses a custom quotation icon and theme-aware styling while the plugin is enabled.
- Assemble selections into a reading document or slide deck.

![Annotations workbench showing passages, comments, Zotero descriptor tags, and a preview](docs/assets/annotations.png)

![Filter annotations and generate linked notes in Obsidian](docs/assets/annotation-to-notes.gif)

### Descriptor tags

Resurface material by concept or category, and manage the names that organize your library.

- See assignment counts and expand a Zotero descriptor tag into References, Child notes, Attachments, and Annotations tabs.
- Group Zotero descriptor tags by name components or combine names virtually without changing Zotero; preview library-wide renames, find-and-replace operations, deletions, and color changes.

![Descriptor tags workbench with assignment counts and expanded annotations](docs/assets/zotero-descriptor-tags.png)

Each record tab shows **shown/available** counts. All tabs remain visible, while
only the selected tab prepares and displays its records. A new expansion selects the first tab
with matching records; subsequent filtering, refreshes, and workspace restoration
retain your chosen tab, even if it becomes empty. Use Left/Right or Home/End to
move between tab buttons, then Enter or Space to select one.

For References, the available count includes that Reference's children before
sidebar Zotero descriptor tag filtering. For Zotero descriptor tags, it includes direct assignments to the represented
Zotero descriptor tag names before collection and sidebar Zotero descriptor tag filtering, using the selected
assignment type. Both counts use the catalog after global filters. Empty tabs
distinguish absent records from records hidden by sidebar Zotero descriptor tag or collection
filters. Search text and query rules select parent rows; they do not filter the
records inside these tabs and are not reported as a cause of empty tabs.

The References sidebar **Inclusions** filters require every checked child type: attachments, child notes, and annotations. Standalone items do not count as their own children.
Libraries, Collections, and the descriptor tag Sources, Scope, Group, and Conflate sections start collapsed; their disclosure states are saved with the workbench.

The search help button lists query syntax and the fields available in the current workbench. In Query filters, `[annotation]` and `-[annotation]` select items with and without annotations; `[comment]`, `[attachment]`, and `[zoteroDescriptorTag]` test for child notes, attachments, and directly assigned descriptor tags. These tests apply to the current item: use `reference:([attachment])` to test a child item's Reference. A standalone attachment or note matches its own attachment or comment relation. In the descriptor tags workbench, use counts such as `annotations:>0` or `annotations:0` instead.

Clipboard actions copy either the rendered annotation or comment body, or the complete generated note including properties.

Sidebar descriptor tag conditions test each enabled **Scope** type
against that item's own tags. Every `=` tag must be on the same item; `+`
requires at least one selected tag, and `−` excludes an item with that tag.
A Reference appears when it or an enabled child matches. An excluded Reference
removes its family, while an excluded child removes only that child. When the
Reference type is disabled, a matching enabled child is required to show it.
Children of disabled types remain visible under a matching Reference. Library
and collection filters still apply to the family.

In the descriptor tag workbench, a row appears when an assigned, enabled item
matches the conditions. Its expanded tabs show matching enabled assignments and
disabled-type assignments in the selected Reference families. The available
counts include assignments hidden by these filters.

Use the **Group** and **Conflate** selectors to apply saved descriptor tag
profiles to the current tab. Grouping arranges rows under a virtual label;
conflation combines matching descriptor tags within each library without
changing Zotero. Choose **Create or edit** to enter a LiquidJS template or a
regular expression, select a library record or custom text, and preview its
label. **Apply** changes the current tab, while **Save** stores a named profile
without applying it. **Clear** resets the draft; **Cancel** discards it. Select
**None** to remove an applied expression. Manage, copy, reorder, or delete
profiles under **Settings → Descriptor tags workbench → Table organization**.
The default grouping and conflation settings apply to new tabs.

In every workbench, the sidebar **Descriptor tags → Group** and **Conflate**
sections organize the sidebar's tag list independently of the descriptor tags
workbench table. Both sections start collapsed and use the same saved profiles.
The sidebar combines matching names across the selected libraries. A filter on
a conflated row matches any of its member names, and Rename targets those native
names. Active conditions retain their members when the presentation changes.

Open workbenches share the library snapshot and search indexes. Refresh prepares
only the workbench types currently open; closed types are prepared when reopened.
The sidebar toggles sit at the left and right ends of the action toolbar, next
to their respective panes.

## Installation

Requires **Obsidian 1.15.1 or newer on desktop**.

Install through Obsidian's [community plugins](https://obsidian.md/help/community-plugins):

1. Open **Settings → Community plugins**. Select **Turn on community plugins** if prompted.
2. Select **Browse** and search for **Zotero Atomic Fusion**.
3. Open the plugin's listing, select **Install**, then **Enable**.
4. In Zotero's advanced settings, enable **Allow other applications on this computer to communicate with Zotero** and keep Zotero running.
5. Open the plugin settings. Under **Connection**, keep the default **Auto** and select **Connect / refresh** to load your library and check HTTP availability.

If the plugin cannot read or validate its settings, it explains the problem and
offers **Back up and reset** or **Delete and reset**. A backup is kept beside
`data.json` in the plugin folder. Both choices remove the failed settings file
and start with defaults; notes and the Zotero library are unaffected. If the
file cannot be copied or removed, correct the reported problem and retry.

**Connection methods:** **Auto** reads the detected local database; if no database is detected, it reads the local HTTP API. **HTTP API** always reads HTTP. Database reads use **Library scope**; HTTP reads use the configured **Library type** and **Library ID**, including when Auto falls back. A detected database that fails to read reports an error; select HTTP API to use HTTP instead. Database reading requires a recent Obsidian desktop installer.

Database snapshots exclude trashed items and their descendants, including attachments, annotations, and child notes beneath a trashed Reference. These excluded records do not produce missing-parent warnings; genuinely broken live hierarchies still do.

The main settings page shows the current method, library scope, HTTP address, and separate **Read** and **Write** statuses under **Connection**. **Connect / refresh** checks both connections independently and refreshes the shared library snapshot used by workbenches and template previews. Opening another workbench or settings page, or editing a template, reuses that snapshot. An explicit refresh or a change to connection settings or global filters loads it again. Global collection filters match collection names, full paths, or keys and remove excluded collection metadata and memberships without removing References. When a parent collection is filtered out, retained descendants appear under the nearest retained ancestor.

A live notification shows progress during the first library load and subsequent refreshes. It reports HTTP items, collections, and citation keys; database verification and reading stages; and workbench row preparation. The notification closes when loading finishes or fails. **Connection → Show snapshot progress** is enabled by default; turn it off to hide the notification. Cached workbenches and previews do not reload the catalog or start a new notification. Connection status remains visible in settings regardless of this toggle.

Database browsing can work while HTTP writes are unavailable. A reachable HTTP API does not grant write permission: Zotero requests authorization when changes are applied. All writes, their live record/version checks, and explicitly selected **Running Zotero** searches use the local HTTP API and require Zotero to be running with API access enabled.

### Quick start

1. In Zotero, highlight a few passages around a concept and give those annotations a shared Zotero descriptor tag.
2. In Obsidian, run **Zotero Atomic Fusion: References: Open workbench** from the command palette. Choose a collection or search for a paper; expand a Reference to inspect related records.
3. In the **Annotations** workbench sidebar, enable **Annotations** under both **Sources** and **Scope**, then mark your Zotero descriptor tag **Include (+)**. Select a few rows with Ctrl/Cmd-click and set **Apply to** to **Mouse-selected**.
4. Choose **Actions… → Annotation notes → Generate annotation notes**. Check the destinations and generate the notes.
5. Open the resulting Annotation notes, then link or embed them in your own writing.

Workbench note menus can copy or append Reference citation keys, Zotero keys, Annotation keys, and Child note keys. The Attachment **Files and links** menu offers attachment keys; the Descriptor notes menu offers descriptor tag names. Right-click a collection in the sidebar for its collection key. Values are newline-separated, and references without citation keys are omitted from citation-key output.

To carry classifications into the vault, open the **Notes** settings group. It contains **Descriptor notes**, **Collection notes**, and **Relationship link property names**. Descriptor and Collection filename, title, body, and property templates apply wherever those notes are created. **Relationship link property names** controls links between note types. Each creation dialog starts with these defaults and allows changes for that operation.

## File-system access disclosure

The plugin uses direct file-system access outside the vault to work with Zotero
and to create temporary files:

- **Locate Zotero:** Read `profiles.ini` and `prefs.js` to find the Zotero data
  directory, attachment base path, and other connection settings. The plugin
  parses the preferences as data; it does not execute `prefs.js`.
- **Browse the local database:** Read `zotero.sqlite` and, when present, its
  write-ahead log (WAL). The WAL can contain committed changes not yet included
  in the main database. The plugin copies and verifies the files in a temporary
  directory, opens the snapshot read-only, and cleans it up after use. Immutable
  snapshot mode intentionally omits the WAL and may show older data. The plugin
  does not open the original database for SQLite writes; Zotero record changes
  use the local HTTP API.
- **Read Zotero content:** Read locally available attachment files, cached
  annotation images, embedded images in Child notes, and Zotero's full-text cache
  as needed for previews, searching, note generation, and exports.
- **Create temporary files:** Write temporary database snapshots and files for
  PDF rendering and annotation-image viewing. The plugin cleans these up after
  use; interrupted execution can leave temporary files behind.

Some actions write to other locations selected by the user. The plugin can copy
attachments to a chosen folder, save annotation images, and export documents,
bibliographies, and tabular data to a chosen file or directory. When the user
selects **Also rename file** while editing an attachment title, the plugin also
renames the Zotero attachment file in its existing location. Generated vault
notes use Obsidian's vault API.

## Default note locations

All paths are relative to the vault. The **source key** is the Reference's citation key, falling back to that top-level Zotero item's key. Citation, Annotation, and Comment notes share the same source-key folder.

| Output | Default path |
| --- | --- |
| Citation note | `References/Sources/<initial>/<source-key>/@<source-key>.md` |
| Annotation note | `References/Sources/<initial>/<source-key>/<source-key>__<attachment-key>__<sort-index>__<heading>.md` |
| Comment note | `References/Sources/<initial>/<source-key>/<source-key>--YYYYMMDDHHmmss__<title>.md` |
| Aggregate Annotation note | `References/Sources/<initial>/<source-key>/<source-key>--Annotations--<attachment-key>.md` |
| Aggregate Comment note | `References/Sources/<initial>/<source-key>/<source-key>--Comments.md` |
| Imported Annotation and Comment assets | `References/Sources/<initial>/<source-key>/_assets/` |

Comment filenames use the child note's creation timestamp in the device's local timezone. An empty title omits the `__<title>` suffix. Filename components are sanitized, including Zotero sort-index separators. Each primary note type has configurable base and filename templates. Forward links and backlinks are enabled initially except for links to Collection notes; creation of missing related notes is disabled.

Annotation and Comment notes default to **Atomic** modality. Select **Aggregate** in either settings page to group the records actioned in an operation by their rendered destination. The default aggregate Annotation filename groups them by attachment; the default aggregate Comment filename groups them by Reference. Aggregate Comment destination, title, and property templates use Reference data; aggregate Annotation templates also have attachment data. Neither exposes individual `comment.*` or `annotation.*` fields. Use `aggregateNote.title` and `aggregateNote.vaultNotePath` for the aggregate note. When records sharing a destination produce different aggregate titles or properties, generation reports an error; include the distinguishing fields in the filename to separate them.

![Annotation note settings with Aggregate modality selected](docs/assets/settings-annotation-aggregate.png)

The aggregate Annotation filename includes the attachment key; its title uses `[source-key]` followed by the attachment title when present. Annotation notes include `reference-attachment-key` and `reference-attachment-title`. The default `descriptor-tags` property combines the Reference's descriptor tags with those of the selected annotations or child notes; aggregate notes deduplicate the combined list across their selected records. The `semantic-descriptors` relationship property links to Descriptor notes for those tags.

Default `zotero-key` and `zotero-link` properties identify the Zotero item and link to it in Citation, Annotation, and Comment notes. Aggregate notes contain lists for their selected items. Descriptor notes use the descriptor tag name for both properties; Collection notes use the Zotero collection key and full collection path, respectively. The latter values are text rather than Zotero links.

Each aggregate note has a level-one title and renders the existing body template for each selected record beneath it. Regenerating an aggregate replaces its body with the records selected for that operation, so unselected records are omitted. Atomic and aggregate filename, title, and property settings remain separate when switching modality. Entry heading, body, image, and relationship settings remain shared.

![An aggregate Annotation note with two selected annotations](docs/assets/generated-aggregate-note.png)

Use `citationNote.title` and `citationNote.vaultNotePath` in templates. Annotation and Comment notes link to the Citation note through the default `reference-citation` property. The Annotation property `reference-citation-text` contains the formatted bibliographic citation.

By default, every created note includes an `aliases` list whose first entry
duplicates its `title` property. This includes Citation, Annotation, Comment,
Descriptor, and Collection notes. Citation aliases use the Reference
title stored in frontmatter. Property templates remain configurable.

The default `type` property is `Reference--Citation` for Citation notes, `Reference--Annotation` for Annotation notes, `Reference--Comment` for Comment notes, `Descriptor` for Descriptor notes, `Reference--Collection` for Collection notes. All five note types have configurable property templates.

The built-in `sourceKey` variable supplies the citation key or Zotero item key without an `assign` statement. For example, the Annotation filename template is:

```liquid
{{ sourceKey | first | upcase }}/{{ sourceKey }}/{{ sourceKey }}__{{ zt.attachmentKey }}__{{ annotation.annotationSortIndex }}__{{ annotation.heading | sanitizeFilename: null }}
```

Under **Policies → Images and attachments**, choose **Save in subdirectory of asset parent** to put imported images and attachments in a subdirectory of the generated note's folder. The subdirectory defaults to `_assets` and follows custom note filenames, folders, and operation overrides. Alternatively, choose **Save in vault directory** and configure a Liquid template for the vault-relative directory. That template has Reference and Citation note context, including `sourceKey`; Annotation and Comment fields are not available. Asset filenames use the source key, Zotero item key, and asset key so assets from different notes remain distinct. Existing files are not moved when the location changes.

Filename and vault asset-directory editors enable **Auto-sanitize result** by default. Sanitization cleans each path component after rendering. Both `/` and `\` separate folders, including separators supplied by template values; repeated separators collapse to `/`. Invalid characters, including `~` and `:`, become `-`. Leading dots, hyphens, and whitespace are trimmed after replacement, as are trailing dots and whitespace. Internal spaces are preserved, including repeated spaces. Components emptied by cleanup become `untitled`.

The explicit `sanitizeFilepath` filter applies the same component cleanup and preserves folder separators. For example, ` .Folder//~Name: title ` becomes `Folder/Name- title`. Use `sanitizeFilename` when a value must become one filename component; this filter replaces separators with `-`. With automatic sanitization disabled, invalid component names report an error. Vault destinations reject `.` and `..` path components and operating-system drive or UNC paths. Neither mode writes into hidden folders: automatic sanitization trims leading dots, while disabling it rejects those names.

The default Annotation and Comment filename templates use `sanitizeFilename: null` for their heading or title. This keeps slashes and LaTeX backslashes inside one filename component without truncating that value. It also prevents a heading clipped at a backslash from becoming a path with an empty filename. The note heading and title retain their original text.

Citation-note creation also resolves the related notes enabled in **Links and related notes**. A failure in one of those destinations stops planning before notes are written. Destination errors identify the affected note and derived field; path-validation errors include the rendered path and base directory. Check that note type's filename template or expression when the error reports a trailing folder separator.

Note settings share an input selector. Use **Find record…** to fuzzy
search your loaded Zotero library, then click a result or select it with the
arrow keys and Enter. Escape dismisses the picker without changing the input.
Descriptor and Collection settings also have a separate **Custom text…** button: enter a Zotero descriptor tag name or a
full collection path such as `Research/Projects`. The collection name is the
last path component. Custom input works without a loaded library and has no
Zotero identity, library metadata, or members. Citation, Annotation, and Comment
previews require a library record.

Field previews, template editors, properties, and mapping rules share the chosen
input. Custom text is remembered for the settings session and does not change
saved settings. Use **Reload library** to refresh available records. Previews
do not create notes or copy assets. Generation checks and relationship-link
previews require a library record; select one to inspect its related notes.
If a library input is unavailable, the preview explains why it cannot render.

Path previews include the configured base folder, extension, sanitization, and
maximum filename length. The raw result shows the text before path processing.
File templates and their includes are read from the vault; unavailable files or
invalid templates show an error. A preview illustrates the selected record's
output and does not check for existing destination files or collisions.

Use **Check selected input** to run destination planning with the saved settings
for the selected record and its enabled related notes. This checks rendered
paths, relationship properties, destination collisions, and metadata-note
content without creating notes or copying assets. Errors identify the failing
definition and record; related destination errors also identify the originating
Reference. It is a sample check, not a library-wide guarantee: other records,
ordinary note bodies, assets, and write permissions may still fail during
generation. Rerun it after changing external templates.

Automatic sanitization does not truncate individual values. Set **Maximum filename length** to limit the final filename in UTF-8 bytes, including its extension. The explicit `sanitizeFilepath` filter defaults to an 80-byte limit per component; `sanitizeFilepath: 120` changes that limit to 120 bytes per component. `sanitizeFilename` accepts the same limit for its single component, or `null` to leave it unlimited. Neither filter splits UTF-8 characters. **Restore defaults** loads the default templates and enabled sanitizer into the editor; **Save** applies the draft.

## Descriptor and Collection notes

Each Zotero descriptor tag and collection can have a corresponding Obsidian note.
**Notes → Descriptor notes** and **Notes → Collection notes** begin with
**Filters**, followed by **Destination → Content → Properties** and related
note settings. Configure the base directory, filename, title, body, and
properties independently. Liquid fields can use inline text or Markdown template files in the
vault; default folders are `References/Descriptors` and `References/Collections`.

Zotero descriptor tag identity includes its library and exact Zotero name. Collection identity
includes its library and collection key. Templates can map several Zotero descriptor tag names to
one note, for example when their relationship predicates differ. When an
operation maps multiple records to the same note, the last record supplies the
title and body. Appendable lists combine their values; other property values
follow the last applicable record.

Descriptor and Collection note templates use `zoteroDescriptorTag.*` or `collection.*`, their resolved
`descriptorNote.*` or `collectionNote.*` fields, and explicit member lists. They do not
inherit Reference data from an arbitrarily chosen member. A relationship with a
particular Citation, Annotation, or Comment note provides that record's context
for its link property and display title.

### Directory, filename, and title expressions

Open **Edit** beside **Base directory**, **Filename template**, or **Title
template**, then choose **Template** or **Regular expression**. Each field has
its own choice, pattern, replacement, and flags. Switching modes retains the
other mode's values; Restore defaults resets only the field being edited.
Template mode retains the existing LiquidJS controls, including vault template
files for filenames and titles.

Regex mode transforms the raw `zoteroDescriptorTag.name` for Descriptor notes or
`collection.fullPathName` for Collection notes. The full collection path includes
all parent names separated by `/`. Enter a JavaScript regex without `/`
delimiters. Replacement strings support `$1`, `$2`, `$<name>`, `$&`, and `$$`
for a literal dollar sign. Use `i` to ignore case and `g` to replace every match.
Only matched text is replaced: any unmatched prefix or suffix remains unchanged.
Anchor with `^` and `$` when replacing the whole input. Replacement output is
literal text, so Liquid expressions in that output are not evaluated.

Choose what happens when the expression does not match: report an error (the
default), skip that note, or use the original text. Skipping also omits its
links when the note would otherwise be created as a related note. **Validate
library** opens a dry run for every available descriptor tag or collection,
using the current settings and the unsaved changes in the open editor. The
Valid, Skipped, and Errors tabs show record counts and sortable destination
folders, filepaths, titles, and details. Skipped and failed records include a
best-effort hypothetical destination, using the original text for non-matches
where possible. Validation does not write notes.

For the Zotero descriptor tag `~Subject > Network science :textbook`, choose Regular expression
for all three fields and use the pattern
`^\s*~\s*(?<category>[^>]+?)\s*>\s*(?<name>[^:]+?)\s*(?::.*)?$` with these replacements:

| Field | Replacement | Result |
| --- | --- | --- |
| Base directory | `Topics/$<category>` | `Topics/Subject` |
| Filename template | `$<name>` | `Network science.md` |
| Title template | `$<name>` | `Network science` |

The note is written to `Topics/Subject/Network science.md`. For the collection
path `Ecology/Island biogeography`, the pattern
`^(?<category>[^/]+)/(?<name>.*)$` with the same replacements produces
`Topics/Ecology/Island biogeography.md`, titled `Island biogeography`.

The Zotero descriptor tag pattern also accepts multiword categories and an optional predicate.
To keep only the name after the last `>` and before the first following `:`, use
`^.*>\s*([^:]+?)\s*(?::.*)?$` with replacement `$1` and no flags. For example,
`~Foo bar > Foo bar foo :predicate` becomes `Foo bar foo`. The final
`(?::.*)?$` consumes the optional predicate; a pattern that stops before the
colon leaves that suffix in the result. `[^:]+` matches one or more non-colon
characters, whereas `[^:]` matches just one.

Live previews use the selected library record and the same plan used for note
creation and relationship links. Normal path validation and filename
sanitization apply after replacement. An empty base directory uses the vault
root; empty filenames and titles report errors. A pattern that does not match
keeps the original input. Use **Filters** to exclude inputs instead.

### Filters

Each note type's **Filters** group has independently enabled inclusion
and exclusion sets. An empty inclusion set allows every name. Otherwise, any
inclusion match admits it, then any exclusion match removes it. These filters
control note mappings while keeping the Zotero records visible in workbenches.

Rules use the same predicates as Global filters, with case-sensitive text or
`/regex/flags` values. Zotero descriptor tag rules match the raw Zotero descriptor tag name. Collection rules can
match the name, full collection path, or collection key. For example, include
Zotero descriptor tag names containing `/^~(Concept|Method) >/i`, then exclude names containing
`private`. Filters apply to previews,
direct creation, and related-note creation.

### Links and related notes

Open a note type's settings and find **Links and related notes** to set its
creation defaults. Citation, Annotation, Comment, Descriptor, and Collection notes each have independent defaults. The table lists the related note
types with three checkboxes per row. Forward links and backlinks are enabled by default except for links to Collection notes; creating missing notes is disabled by default:

- **Generate** creates a missing destination note or regenerates an existing destination's body and configured properties.
- **Forward link** creates or updates the destination link on the origin.
- **Backlink** creates or updates the origin link on an existing destination.

Settings and creation dialogs show the same table, with every row visible.
Use **Generate all** to select every Generate checkbox, **Link all** to select
every Forward link and Backlink checkbox, or **Clear** to clear all checkboxes.
The first two actions preserve the other choices. Settings choices are saved for that
note type; existing saved choices remain in effect.
Other note dialogs' choices apply only to that operation and do not change the saved defaults.
In generation dialogs, each row shows the number of distinct related note
destinations, regardless of the selected checkboxes or whether those notes exist.
Aggregate records sharing a destination count as one note. The summary separates
notes whose content will be created or updated from other existing notes that may
receive property or backlink updates. Counts are a preview; changes
to the vault or errors during generation can change the result.
Turning off destination creation can leave a
forward link unresolved. A backlink does not create its destination by itself.
When **Generate** is off, existing dependent notes retain their bodies;
their configured properties and links can update. Explicitly selected notes
follow normal regeneration settings.
Turning off forward-link or backlink updates leaves that direction's existing
links untouched. Enabled directions reconcile previously generated links while
preserving manual links.

### Relationship link property names

Open **Notes → Relationship link property names** to configure link property
names and display text for all note creation actions. **Restore defaults** on
that page resets every relationship's property names and display text while
preserving its creation choices.

Property names and forward/backlink display titles accept Liquid. Display titles
default to blank, producing `[[path]]`. `origin.kind`, `origin.title`, and
`origin.vaultNotePath` describe the origin; `destination.*` describes its
counterpart. `reference-citation-text` remains a normal bibliographic text
property, separate from these note links.

| Origin | Destination | Forward property | Backlink property |
| --- | --- | --- | --- |
| Annotation | Citation | `reference-citation` | `reference-annotations` |
| Annotation | Descriptor | `semantic-descriptors` | `reference-annotations` |
| Annotation | Collection | `reference-collections` | `reference-annotations` |
| Comment | Citation | `reference-citation` | `reference-comments` |
| Comment | Descriptor | `semantic-descriptors` | `reference-comments` |
| Comment | Collection | `reference-collections` | `reference-comments` |
| Citation | Annotation | `reference-annotations` | `reference-citation` |
| Citation | Comment | `reference-comments` | `reference-citation` |
| Citation | Descriptor | `semantic-descriptors` | `reference-citations` |
| Citation | Collection | `reference-collections` | `reference-citations` |
| Descriptor | Citation | `reference-citations` | `semantic-descriptors` |
| Descriptor | Annotation | `reference-annotations` | `semantic-descriptors` |
| Descriptor | Comment | `reference-comments` | `semantic-descriptors` |
| Descriptor | Collection | `reference-collections` | `semantic-descriptors` |
| Collection | Citation | `reference-citations` | `reference-collections` |
| Collection | Annotation | `reference-annotations` | `reference-collections` |
| Collection | Comment | `reference-comments` | `reference-collections` |
| Collection | Descriptor | `semantic-descriptors` | `reference-collections` |

### Creation scope

Creation expands only the direct relationships of explicitly selected notes.
It never recursively creates destinations of those generated destinations.
For example, creating an Annotation with Descriptor note creation enabled and Citation
creation disabled creates the Annotation and Descriptor notes only. Starting with a
Descriptor note and enabling Descriptor → Citation creates its relevant Citation notes.
Each destination is scheduled once per operation.

Annotation and Comment relationships use their directly assigned Zotero descriptor tags. Citation
relationships include Zotero descriptor tags on the Reference and its owned children. Reverse
Descriptor → Citation relationships include the owners of children with Zotero descriptor tags; reverse
Descriptor → Annotation or Comment relationships use direct assignments. Collection
relationships use the Reference's direct collection memberships, inherited by
its Annotations and Comments. Descriptor ↔ Collection relationships connect collections
containing those References. Creating a Collection note uses that collection's
direct memberships. Global filters apply to the eligible catalog.

Attachment workbench actions use applicable Citation,
Annotation, Comment, Descriptor, and Collection notes; there is no Attachment-note type.
Clipboard and document previews do not create notes.

Relationship properties are generated from the current settings and available catalog.
Updates replace managed property values. Operations with a partial catalog and
forward links on related notes retain links outside their available data. Changes to settings take effect on the next note
operation.

## License

Copyright © 2026 Jeet Sukumaran. Licensed under [AGPL-3.0-or-later](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.
