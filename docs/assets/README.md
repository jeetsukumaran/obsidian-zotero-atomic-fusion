# README visuals

These images capture Zotero Atomic Fusion running in the official Obsidian 1.16.2 desktop application on Linux, using Gruvbox Calm 1.0.1 in dark mode and the plugin's default settings.

The isolated capture vault uses a selection from the project owner's Zotero library: six References, six PDF attachments, 14 annotations, and one child note. The account identifier is replaced in the fixture. The annotation examples come from five journal papers:

- Kong et al., *Classes of explicit phylogenetic networks and their biological and mathematical significance* (2022): definitions, mathematical notation, comments, and a network figure.
- Lewis et al., *Estimating Bayesian phylogenetic information content* (2016): prior and posterior distributions, entropy, concept Zotero descriptor tags, and the owner's research question.
- Smith, *Information theoretic generalized Robinson–Foulds metrics for comparing phylogenetic trees* (2020): interpretation and comparison of tree distances.
- Meilă, *Comparing clusterings—an information based distance* (2007): variation of information, mutual information, and partitions.
- Kuchta and Wake, *Wherefore and whither the ring species?* (2016): species concepts, gene flow, and the owner's comments.

The Child notes example uses the existing detailed table of contents for Felsenstein's *Inferring Phylogenies* (2004), including its headings, tables, and PDF-page links. It is the sole book in the selection.

The selected Zotero content is unchanged, and capture operations do not modify the original library. The private snapshot and PDFs are not included in this repository.

| Asset | Content |
| --- | --- |
| `workbench-tour.gif` | References, expanded related records, Child notes, Attachments, Annotations with comments and an image, and Zotero descriptor tags. |
| `annotation-to-notes.gif` | Filter and select annotations, generate linked notes, and open the results. |
| `references.png` | An expanded paper Reference with its attachment and annotations. |
| `child-notes.png` | Felsenstein's formatted contents note and its record preview. |
| `attachments.png` | Attachment metadata and local file availability. |
| `annotations.png` | Passages, annotation comments, Zotero descriptor tags, and a preview. |
| `zotero-descriptor-tags.png` | Zotero descriptor tag assignment counts and expanded assigned annotations. |
| `generate-notes.png` | Annotation-note generation options, including corresponding Citation notes. |
| `generate-notes-linked.png` | Generation options with Citation, Descriptor, and Collection notes selected. |
| `generated-note.png` | An Annotation note with the passage, the owner's research question, Zotero links, and mapped concept links. |
| `generate-aggregate-notes.png` | Two annotations selected for one aggregate Annotation note. |
| `generated-aggregate-note.png` | An aggregate Annotation note containing the selected annotations. |
| `settings-annotation-atomic.png` | Annotation note settings with the default Atomic modality. |
| `settings-annotation-aggregate.png` | Annotation note settings with Aggregate modality selected. |
| `settings-comment-aggregate.png` | Comment note settings with Aggregate modality selected. |

The generation example selects three annotations from Lewis and Meilă. The initial dialog shows the defaults: forward links and backlinks are enabled, and related-note generation is disabled. The example then selects Citation, Descriptor, and Collection notes for generation. Lewis's existing `~Concept > … :mention` Zotero descriptor tags become Descriptor notes under `References/Descriptors/`, with links from the Annotation notes and `reference-annotations` backlinks. No descriptor tags are invented for the captures.

The default heading template uses an excerpt of the annotation passage or comment. The full passage and comment remain in the generated note.

## Regeneration

Regenerate from the repository root after building the plugin. The capture script requires the project's npm dependencies, an Obsidian executable supporting headless Ozone, and `ffmpeg` on PATH:

```sh
npm run build
OBSIDIAN_EXECUTABLE=/path/to/obsidian \
README_CAPTURE_DATA=/path/to/capture.json \
README_CAPTURE_THEME='/path/to/.obsidian/themes/Gruvbox Calm' \
node scripts/capture-readme.mjs
```

`README_CAPTURE_DATA` points to a private JSON snapshot with these fields:

| Field | Content |
| --- | --- |
| `records`, `collections`, `schema` | Selected Zotero API item records, their collections and ancestors, and the Zotero schema. Include the parent attachment and Reference for every annotation. |
| `libraryID` | The personal library's numeric user ID. |
| `files` | An object mapping attachment keys to absolute paths of copied local PDFs. |
| `dataDirectory` | An isolated directory containing copied annotation images at `cache/library/<annotation-key>.png`. |
| `referenceKey`, `attachmentKey`, `childNoteKey`, `annotationKey`, `imageAnnotationKey` | Records to select in the workbench captures. |
| `zoteroDescriptorTagName` | The Zotero descriptor tag whose assigned records are expanded. |
| `query`, `flowKeys` | Search text and the annotation keys selected for note generation. Include at least two annotations from the first attachment for the aggregate example. |
| `generatedKey`, `expectedExcerpt` | The generated Annotation note to open and text that must appear in it. |
| `zoteroDescriptorTagColors` | Optional Zotero descriptor tag color settings returned by the API. Omit when unavailable. |

Prepare and review the snapshot before capture, including any personal content that should be omitted. Keep its JSON, copied PDFs, and cached images outside the repository. `README_CAPTURE_THEME` must contain the installed theme's `manifest.json` and `theme.css`.

The script creates a temporary vault, an independent Obsidian profile, and a local fixture API that accepts only GET requests. It reads the supplied snapshot, copied attachment files, cached images, and theme; generated notes stay in the temporary vault. It checks the active dark theme, note modalities, default relationship choices, generation results, Descriptor backlinks, and application errors before copying thirteen PNGs and two GIFs into `docs/assets`. Set `README_CAPTURE_OUTPUT` to another directory for review before replacing the assets. The script prints its temporary artifact directory.

GIFs sequence actual application captures with pauses for reading; they do not represent operation timings.
