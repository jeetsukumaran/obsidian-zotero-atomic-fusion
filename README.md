# Zotero Atomic Fusion

Read, highlight, and classify atomic concepts using tags in Zotero.

Link, synthesize, write, and think in Obsidian.


[Documentation](#documentation) · [Tutorials](#quick-start) · [Installation](#installation)

![Browse References, Child notes, Attachments, Annotations, and Tags in Obsidian](docs/assets/workbench-tour.gif)

## Overview


Highlight and tag individual concepts as you read in Zotero, then develop your thinking and writing in Obsidian. 

Zotero Atomic Fusion turns each annotation into an atomic anchor note you can link to or embed in arguments, comparisons, and syntheses. Tags, collections, and bibliographic metadata carry through into configurable properties and links, keeping each idea connected to its context.

Keep Zotero records, highlights, and child notes in Zotero, and use generated
Citation, Annotation, and Comment notes as anchors for your Obsidian writing.
Their content and metadata are configurable. Explicit regeneration replaces
their generated bodies; unmanaged frontmatter is preserved by default.

Shared link profiles can create separate topic or classification notes. Their
body templates initialize missing notes, while subsequent applications update
configured properties and backlinks without replacing the existing body.
Use **Apply profiles to existing notes** to refresh those relationships while
also preserving the originating Citation, Annotation, Comment, or compilation
body.

Generate automatic individual "junction" notes from 
your Zotero highlights and annotations,
to 
link to or embed in your own writing, 
without
losing track of the source attribution
or context.


An extensive system to map Zotero tags and metadata to generated filenames, folder locations,
and metadata properties, allows a *structured flow of curated metadata* from Zotero, allowing us
to track concepts and their provenance across source material and our notes in the same framework: 
ideas tracked with links and backlinks throughout from root to fruit.

Your Zotero tag keywords and classifications can become connections in the vault.
Map tags and collections to note metadata properties and links using LiquidJS or regular expressions.
Backlinks created on note generation resulting in bilateral networking of ideas to sources and vice versa.

- **Atomic notes, connected context.** Generate an Annotation note for each highlight or image, a Comment note for each Zotero child note, and a Citation note anchoring each Reference.
- **Metadata that fits your vault.** Map tags, collections, and other record metadata into properties, titles, and paths with Liquid templates. Tag and collection mappings can preserve hierarchies in linked-note paths.
- **Hierarchical views for rediscovery.** Browse collection trees, expand References into their related records, and expand tags into assigned materials organized by type. Group tag names to bring related topics together.
- **Naming and tag management.** Control generated note titles, folders, and filenames; preview Zotero tag renames, find-and-replace operations, deletions, and color changes.
- **Selections across papers.** Combine filters, queries, previews, and flags to gather material, then generate notes and documents. Copy citations and bibliographies; export Markdown, HTML, PDF, slides, CSV, and JSON where supported.
- **Local access.** Use Zotero's local HTTP API, or select local database access to browse with Zotero closed. No other Obsidian plugin is required.

<details>
<summary>How this compares with ZotLit and ZotFlow</summary>

All three plugins connect Zotero material to writing in Obsidian, with different emphases:

- **Zotero Atomic Fusion:** Read, annotate, and tag in Zotero; search, atomize, link, and synthesize in Obsidian in fine-grained note units (citation, child note, annotation).
- **[ZotLit](https://zotlit.com/):** Read and annotate in Obsidian, work with literature notes and live query views, and bring excerpts and citations into drafts.
- **[ZotFlow](https://zotflow.peterduan.dev/concepts):** Read and annotate in Obsidian, synchronize Zotero edits, and write in preserved sections of per-item notes or separate notes linked to them.

</details>

## Workbenches

Five workbenches offer filters, search, previews, configurable columns, and actions for the current selection. Open several in tabs or separate windows to keep different reading questions in view.

### References

Start with the paper, book, or other top-level Zotero item. A Reference can also be a standalone attachment or note.

- Expand any Reference to switch between Child notes, Attachments, and Annotations tabs, including empty types.
- Generate Citation notes, copy citations, and export bibliographies.

![References workbench with an expanded Reference and its related records](docs/assets/references.png)

### Child notes

Bring the longer notes written in Zotero into the same workspace as your developing ideas.

- Search and preview formatted child-note content across References.
- Generate separate Comment notes, gather them into a document, or copy their Markdown.

![Child notes workbench showing a linked table of contents and its Reference preview](docs/assets/child-notes.png)

### Attachments

Find the file behind a passage and see how it relates to the rest of your reading.

- Inspect PDFs, other files, and URL attachments, including local availability and associated annotations.
- Open or copy files, export metadata, and review title or filename changes.

![Attachments workbench with file metadata and associated annotations](docs/assets/attachments.png)

### Annotations

Turn the concepts you highlighted and tagged in Zotero into reusable anchors for your thinking and writing.

- Filter, flag, and group annotations while previewing text, images, and mathematics.
- Generate individual Annotation notes to link or embed, with links back to Zotero and configurable topic-note links and backlinks.
- Assemble selections into a reading document or slide deck.

![Annotations workbench showing passages, comments, tags, and a preview](docs/assets/annotations.png)

![Filter annotations and generate linked notes in Obsidian](docs/assets/annotation-to-notes.gif)

### Tags

Resurface material by concept or category, and manage the names that organize your library.

- See assignment counts and expand a tag into References, Child notes, Attachments, and Annotations tabs.
- Group tags by name components or combine names virtually without changing Zotero; preview library-wide renames, find-and-replace operations, deletions, and color changes.

![Tags workbench with assignment counts and expanded annotations](docs/assets/tags.png)

Each record tab shows **shown/available** counts. All tabs remain visible, while
only the selected tab prepares and displays its records. A new expansion selects the first tab
with matching records; subsequent filtering, refreshes, and workspace restoration
retain your chosen tab, even if it becomes empty. Use Left/Right or Home/End to
move between tab buttons, then Enter or Space to select one.

For References, the available count includes that Reference's children before
sidebar tag filtering. For Tags, it includes direct assignments to the represented
tag names before collection and sidebar tag filtering, using the selected
assignment type. Both counts use the catalog after global filters. Empty tabs
distinguish absent records from records hidden by sidebar tag or collection
filters. Search text and query rules select parent rows; they do not filter the
records inside these tabs and are not reported as a cause of empty tabs.

Open workbenches share the library snapshot and search indexes. Refresh prepares
only the workbench types currently open; closed types are prepared when reopened.

## Installation

Requires **Obsidian 1.15.1 or newer on desktop**.

Install through Obsidian's [community plugins](https://obsidian.md/help/community-plugins):

1. Open **Settings → Community plugins**. Select **Turn on community plugins** if prompted.
2. Select **Browse** and search for **Zotero Atomic Fusion**.
3. Open the plugin's listing, select **Install**, then **Enable**.
4. In Zotero's advanced settings, enable **Allow other applications on this computer to communicate with Zotero** and keep Zotero running.
5. Open the plugin settings. Under **Connection**, keep the default **Local HTTP API** and select **Connect / refresh** to load your library.

**Backup connection:** Select **Local database (auto-detect)** under **Connection** to browse your library while Zotero is closed. This mode requires a recent Obsidian desktop installer. Changes to Zotero still require Zotero to be running with API access enabled.

### Quick start

1. In Zotero, highlight a few passages around a concept and give those annotations a shared tag.
2. In Obsidian, run **Zotero Atomic Fusion: Open Zotero references workbench** from the command palette. Choose a collection or search for a paper; expand a Reference to inspect related records.
3. In the **Annotations** workbench sidebar, enable **Annotations** under both **Tag sources** and **Filter scope**, then mark your tag **Include (+)**. Select a few rows with Ctrl/Cmd-click and set **Apply to** to **Mouse-selected**.
4. Choose **Actions… → Annotation notes → Generate atomic annotation notes**. Check the destinations and generate the notes.
5. Open the resulting Annotation notes, then link or embed them in your own writing.

To carry your classifications into the vault, configure tag and collection mappings for properties, linked topic notes, and backlinks. **Notes → Citation notes**, **Comment notes**, and **Annotation notes** control individual notes. **Compilations** controls aggregate Annotation and Comment notes. **Shared link profiles** manages reusable rules for all five outputs. No tag-to-note mappings are enabled until you select a profile.

## Default note locations

All paths are relative to the vault. The **source key** is the Reference's citation key, falling back to that top-level Zotero item's key. Citation, Annotation, and Comment notes share the same source-key folder.

| Output | Default path |
| --- | --- |
| Citation note | `Sources/Notes/<source-key>/@<source-key>.md` |
| Annotation note | `Sources/Notes/<source-key>/<source-key>__<attachment-key>__<sort-index>__<heading>.md` |
| Comment note | `Sources/Notes/<source-key>/<source-key>--YYYYMMDDHHmmss__<title>.md` |
| Aggregate annotations note | `Sources/Compilations/Annotations.md` |
| Aggregate comment note | `Sources/Compilations/Zotero export.md` |

Comment filenames use the child note's creation timestamp in the device's local timezone. An empty title omits the `__<title>` suffix. Filename components are sanitized, including Zotero sort-index separators. Each primary note type has configurable base and filename templates; **Compilation base folder** sets the shared starting folder for both aggregate-note actions, whose dialogs allow destination changes.

Use `citationNote.title` and `citationNote.vaultNotePath` in templates. Annotation and Comment notes link to the Citation note through the default `reference-citation-note` property. The Annotation property `reference-citation-text` contains the formatted bibliographic citation.

The built-in `sourceKey` variable supplies the citation key or Zotero item key without an `assign` statement. For example, the Annotation filename template is:

```liquid
{{ sourceKey }}/{{ sourceKey }}__{{ zt.attachmentKey }}__{{ annotation.annotationSortIndex }}__{{ annotation.heading }}
```

Filename and asset-path editors enable **Auto-sanitize result** by default. Sanitization cleans each path component after rendering; `/` remains a folder separator, including slashes supplied by template values. With sanitization disabled, invalid names report an error. Paths cannot escape the vault or write into hidden folders in either mode. Use `sanitizeFilepath` explicitly when a value containing slashes must become a single filename component.

Every template editor shows a live **Example preview** using fixed example records, without a Zotero connection or file writes. Path previews include the configured base folder, extension, sanitization, and maximum filename length. The expandable raw result shows the text before path processing. File templates and their includes are read from the vault; unavailable files or invalid templates show an error. The example illustrates template behavior and does not check for existing destination files or collisions.

Automatic sanitization does not truncate individual values. Set **Maximum filename length** to limit the final filename in UTF-8 bytes, including its extension. The explicit `sanitizeFilepath` filter still defaults to an 80-byte limit. **Restore defaults** loads the simplified templates and enabled sanitizer into the editor; **Save** applies the draft.

## Shared link profiles

A shared link profile is a Markdown file in your vault. Its `zaf-link-profile`
YAML frontmatter contains matching rules, target paths and titles, target
properties, backlinks, and the creation method. Its Markdown body supplies the
initial content for new targets; the profile configuration is excluded from
generated notes. A profile can instead refer to an existing Markdown body
template, including a Liquid path expression.

Each note type selects profiles through **Tags and collections → Tag metadata**
or **Collections metadata**. A binding chooses the input metadata, the outgoing
link property, and the shared file. Tag bindings also choose manual and automatic
tags. The matching and target rules stay in the shared profile, so editing that
file changes every binding that selects it. **Map to property values** remains a
separate action for metadata that should not become note links.

1. Add a binding under **Link tags to notes** or **Link collections to notes**.
2. Choose **Select existing** or **New profile**. Selecting an ordinary Markdown
   template opens a new profile that refers to its body, leaving the original
   template unchanged.
3. Start at **Try an example**. Choose the originating note kind and an example
   tag or collection path. Change the citation key or originating path to see
   how they affect links.
4. Choose a **Quick start** and apply it to fill the **Linked note** and link
   settings immediately below. Applying a preset replaces the draft settings;
   each result remains editable.
5. Adjust the linked note's folder, path, title, properties, and link text. The
   result beside each field uses the current example. Expand **Matching rules
   and captures** when you need filters, regex extraction, or replacements.
6. Inspect the full preview for new-note content and existing-note property
   changes. Under **Save this profile**, choose a name and vault file, then
   **Save and use** and **Save binding**. Other note types can select that file.

Quick starts illustrate different ways to organize notes:

| Quick start | Example input | Linked note |
| --- | --- | --- |
| Classified tags: ~Class > topic : relationship | `~Method > Difference-in-differences : identifies policy effects` | `Classifiers/Method/Difference-in-differences.md`, with the predicate in its backlink text |
| One note per tag | `sleep-dependent memory consolidation` | `Topics/sleep-dependent memory consolidation.md` |
| Nested tags: field/topic | `Ecology/Islands/Colonization` | `Topics/Ecology/Islands/Colonization.md`, titled `Colonization` |
| Zotero collection folders | `Dissertation/Chapter 3/Field experiments` | `Collections/Dissertation/Chapter 3/Field experiments.md`, titled `Field experiments` |

The previews use the same evaluator as generation. Results beside fields show
individual values; the full preview combines properties, content, and both link
directions. Switch among Citation, Annotation, Comment, and both compilation
examples, and browse their template variables. Previews read files without
creating targets. **Used by** identifies the note types sharing the profile.
**Edit** changes that shared definition; **Duplicate** creates an independent
profile identity. **Open Markdown file** opens its saved configuration and body.

New profiles select **Template**, with no assigned note type, even when Typed
Note Workflows is installed. Template uses the configured folder, path, and
initial body. Expand **Use a vault template or assign a note type** for those
optional settings. **Typed note** uses Typed Note Workflows' native destination
and initial content, then applies the shared target properties and backlinks.
Ordered tag-to-type rules are available in that mode.

Profiles retain their identity when moved or renamed within the vault. Duplicate
identifiers, deleted profiles, and invalid configuration produce diagnostics.
Use **Duplicate** when making an independent copy. Each generation or Apply
operation reads a consistent profile snapshot; external edits take effect on
the next operation.

### Classifier tags

The **Classified tags: ~Class > topic : relationship** preset recognizes
`~<class> > <name> : <predicate>`.
The ` : <predicate>` suffix is optional. Components are trimmed, and the first
` : ` delimiter separates the name from the predicate; later colons remain in
the predicate. The class and name are sanitized as individual filename
components. Use **Nested tags: field/topic** when slashes should create nested
folders.

For `~Concept > island biogeography : supports`, the preset creates
`Classifiers/Concept/island biogeography.md`. If an Annotation note is generated
at `References/Annotations/Island area and species richness.md` for citation key
`macarthur1967`, the target contains:

```yaml
---
title: island biogeography
aliases:
  - island biogeography
reference-annotations:
  - "[[References/Annotations/Island area and species richness|supports (macarthur1967)]]"
---
```

Its initial body is `# island biogeography`. Without a predicate, the backlink
label is `(macarthur1967)`. Without a citation key, it uses the Reference's
Zotero item key. The actual generated note path, including a dialog override,
determines the backlink destination.

### Expressions and backlink labels

Liquid fields use the normal Reference, Citation-note, Annotation, and Comment
variables. `tag.*` or `collection.*` describes the current input. Regex mode
matches a tag or collection name, or the full collection path; no match produces
no link. Use `match.groups.<name>` for named captures and `match.captures` for
indexed captures, with the complete match at index zero. Named replacement rows
support `$1`, `$2`, `$<name>`, and `$$`; their results are available through
`match.values.<name>`. Captures and replacement results remain literal data,
including text that resembles Liquid syntax.

`origin.kind`, `origin.vaultNotePath`, and `origin.title` describe the actual
originating note. `origin.backlinkProperty` selects the default property on the
linked target:

| Originating note | Default backlink property |
| --- | --- |
| Citation note | `reference-citations` |
| Annotation note | `reference-annotations` |
| Comment note | `reference-comments` |
| Either compilation | `reference-compilations` |

**Link text in the originating note** labels its link to the linked note.
**Link text back to the originating note** labels the return link stored on the
linked note. These are independent of **Linked note title**. Presets use
`{{ targetTitle }}` for their `title` and `aliases` property rows, so changing the
linked note title also changes those values and Template's default initial
heading. Property rows remain editable; aliases are serialized as a YAML list.
A blank backlink display produces
`[[path]]`, while a blank backlink property omits that relationship. Backlink
property and display controls also appear in Annotation generation's
corresponding-Citation-note options and the Comment-to-Citation settings. Those
direct Citation-note relationships have no selected tag or collection.

Compilations evaluate profiles for each included record, combine outgoing links
in the compilation's frontmatter, and point backlinks at the compilation file.
Each member supplies its own Reference data for labels. Compilation generation
does not create intermediary Annotation or Comment notes. Clipboard Markdown,
previews, HTML, PDF, slides, CSV, and JSON do not create or update linked targets.

### Applying changes to existing notes

Configured target properties and backlinks apply to both new and existing
linked notes. **Create missing notes** controls creation only: disabling it
still updates existing targets and leaves links to missing targets unresolved.
Existing target bodies and unrelated properties are preserved. Property rows
can append unique list values, overwrite values, or skip existing values.
Removing a scalar-property row does not delete that property from a target.

Run **Zotero Atomic Fusion: Apply profiles to existing notes** from the command
palette, or choose **Apply profiles** on the shared profiles settings page, to
refresh outgoing links, target properties, and backlinks without regenerating
originating bodies. It uses the current Zotero catalog and recorded generation
paths, including dialog overrides. Existing individual notes without a record
use their current configured destinations. It does not locate manually moved
generated notes by their content. Saving settings or editing a profile file does
not automatically rewrite notes.

Changed labels, target paths, or backlink properties replace previously generated
relationships. Independent predicates, other bindings, and manual links are
retained. Interrupted target updates can be retried with the same command; old
target files are kept when a profile points elsewhere. Preserve the generated
relationship records when backing up or synchronizing the vault:
`<vault configuration folder>/plugins/zotero-atomic-fusion/link-relationships.json`
(`.obsidian` is the usual configuration folder). These records distinguish
generated links from manual values; links without a generation record are not
assumed to belong to the plugin.

The default property-error policy reports skipped errors as warnings. Check the
operation details when a profile or target cannot be updated. Shared image
options for Annotation and Comment notes are under **Notes → Images and
attachments**. **Remove mappings for this note type** removes bindings and
property mappings without deleting shared profile files or generated notes.

## License

Copyright © 2026 Jeet Sukumaran. Licensed under [AGPL-3.0-or-later](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.
