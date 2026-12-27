import { ButtonComponent, SearchComponent, type App } from 'obsidian';
import { stringify } from 'yaml';
import { noteOrigin } from '../backlinks';
import { buildCatalog } from '../catalog';
import { defaultSettings } from '../defaults';
import { previewLinkProfile, type LinkProfilePreview } from '../link-profile-preview';
import { defaultNoteLinkBinding } from '../link-profiles';
import { NOTE_LINK_SOURCES } from '../note-links';
import { parseNote } from '../note';
import { ObsidianStore } from '../obsidian-store';
import { templateFields, type TemplateField } from '../template-fields';
import { templateExample } from '../template-preview';
import { Templates } from '../templates';
import { typedNoteWorkflowsClient } from '../typed-note-workflows';
import { errorMessage, type LinkProfileDefinition, type NoteLinkBinding, type NoteLinkContext, type Settings } from '../types';
import { projectItemContexts } from '../workbench/items';
import { selectField, textField } from './settings/editor';

export interface LinkProfileExample { kind: string; input: string; citationKey: string; originPath: string; inputSource?: string; }

export type LinkProfilePreviewState = { status: 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; result: LinkProfilePreview; context: NoteLinkContext; profile: LinkProfileDefinition };

export interface LinkProfilePreviewOptions {
  exampleContainer?: HTMLElement;
  onPreview?: (state: LinkProfilePreviewState) => void;
  targetDisclosures?: Map<string, boolean>;
}

/** Build sample data only; production profile evaluation supplies every predicted result. */
export function linkProfilePreviewPane(app: App, container: HTMLElement, settings: Settings, readProfile: () => LinkProfileDefinition,
  state: LinkProfileExample, draftBinding?: NoteLinkBinding, draftKind?: string,
  options: LinkProfilePreviewOptions = {}): { refresh: () => void; close: () => void } {
  const pane = container.createDiv({ cls: 'zaf-template-preview zaf-link-profile-preview' });
  pane.createEl('h3', { text: 'Preview and variables' });
  pane.createEl('p', { cls: 'zaf-note-link-help', text: 'See the complete linked note and the changes to an existing note. Preview reads your vault but never creates or changes files.' });
  const example = profileExample(state.citationKey, state.input, 0);
  let variableContext: NoteLinkContext = state.kind === 'citation' ? example.reference : state.kind.endsWith('comment') ? example.comment : example.annotation;
  let generation = 0, timer: number | undefined, closed = false;
  let controller = new AbortController();
  let render = async (): Promise<void> => {};
  const disclosures = options.targetDisclosures ?? new Map<string, boolean>();
  const rememberDisclosures = (): void => {
    for (const details of output.querySelectorAll<HTMLDetailsElement>('details[data-preview-disclosure]')) {
      disclosures.set(details.getAttribute('data-preview-disclosure')!, details.open);
    }
  };
  const clearOutput = (): void => {
    rememberDisclosures();
    output.empty();
  };
  const disclosure = (card: HTMLElement, path: string, section: string, open = false): HTMLDetailsElement => {
    const key = JSON.stringify([path, section]);
    const details = card.createEl('details', { attr: { 'data-preview-disclosure': key } });
    details.open = disclosures.get(key) ?? open;
    return details;
  };
  const refresh = (): void => {
    if (closed) return;
    controller.abort(); generation++;
    options.onPreview?.({ status: 'loading' });
    error.empty(); clearOutput(); output.createEl('p', { text: 'Updating example…' });
    variableContext = state.kind === 'citation' ? example.reference : state.kind.endsWith('comment') ? example.comment : example.annotation;
    drawVariables();
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = undefined; void render(); }, 180);
  };
  const examples = options.exampleContainer ?? pane;
  examples.createEl('h3', { text: 'Try an example' });
  examples.createEl('p', { cls: 'zaf-note-link-help', text: 'This sample drives all previews below. No notes are created.' });
  selectField(examples, 'Example note kind', state.kind, {
    citation: 'Citation note', annotation: 'Annotation note', comment: 'Comment note',
    'compilation-annotation': 'Annotation compilation', 'compilation-comment': 'Comment compilation',
  }, value => { state.kind = value; refresh(); }).setDesc('The note containing the outgoing link.');
  textField(examples, 'Example input', state.input, value => { state.input = value; refresh(); }, 'Try a Zotero tag or collection path.').setClass('zaf-profile-example-text');
  const adjustments = examples.createEl('details', { cls: 'zaf-link-profile-example-options' });
  adjustments.createEl('summary', { text: 'Adjust the example Reference and input source' });
  selectField(adjustments, 'Example input source', state.inputSource ?? 'binding', {
    binding: 'Use the note kind selection', 'manual-tag': 'Manual tag', 'automatic-tag': 'Automatic tag', collection: 'Collection',
  }, value => { state.inputSource = value; refresh(); }).setDesc('The configured selection chooses an included tag kind automatically. Explicit tag kinds still follow the selection’s manual and automatic tag filters.');
  textField(adjustments, 'Example citation key', state.citationKey, value => { state.citationKey = value; refresh(); }, 'Used by reference.citationKey and the default source-key folder. Leave blank to preview the Zotero item-key fallback.').setClass('zaf-profile-example-text');
  textField(adjustments, 'Example originating path', state.originPath, value => { state.originPath = value; refresh(); }, 'Optional vault path for the note linking to the target. Blank uses this note kind\'s current destination settings.').setClass('zaf-profile-example-text');
  const sampleDescription = adjustments.createDiv({ cls: 'zaf-note-link-help', attr: { 'aria-label': 'Example context' } });
  const previewAction = pane.createDiv({ cls: 'zaf-dialog-actions' });
  new ButtonComponent(previewAction).setButtonText('Refresh preview').onClick(() => { refresh(); });
  const output = pane.createDiv({ attr: { 'aria-label': 'Profile preview', 'aria-live': 'polite' } });
  const error = pane.createDiv({ cls: 'zaf-error', attr: { role: 'status' } });
  const variables = pane.createEl('details', { cls: 'zaf-link-profile-variables' });
  variables.createEl('summary', { text: 'Browse template variables' });
  variables.createEl('p', { cls: 'zaf-note-link-help', text: 'The selected note kind supplies its own fields. Compilation examples retain each included record\'s Reference fields. tag or collection is the selected input; origin describes the actual generated note. Missing fields render empty.' });
  let query = '';
  const search = new SearchComponent(variables).setPlaceholder('Filter variables…').onChange(value => { query = value.toLocaleLowerCase(); drawVariables(); });
  search.inputEl.setAttribute('aria-label', 'Filter profile variables');
  const table = variables.createDiv({ cls: 'zaf-field-browser' }).createEl('table');
  const header = table.createEl('thead').createEl('tr');
  for (const label of ['Variable', 'Type', 'Description']) header.createEl('th', { text: label });
  const rows = table.createEl('tbody');
  const drawVariables = (): void => {
    rows.empty();
    const available = (field: TemplateField): boolean => {
      if (!('annotation' in variableContext) && /^(annotation(?:\.|$)|raw\.annotation(?:\.|$)|annotationsBase$)/.test(field.name)) return false;
      if (!('comment' in variableContext) && /^(comment(?:\.|$)|raw\.comment(?:\.|$)|commentsBase$)/.test(field.name)) return false;
      if (!('attachment' in variableContext) && /^(attachment(?:\.|$)|raw\.attachment(?:\.|$))/.test(field.name)) return false;
      return true;
    };
    const fields: TemplateField[] = [...templateFields([variableContext]).filter(available), ...[
      ['origin.kind', 'Text', 'citation, annotation, comment, or compilation.'],
      ['origin.vaultNotePath', 'Text', 'Resolved path of the actual generated note, including a dialog override.'],
      ['origin.title', 'Text', 'Title of the actual generated note.'],
      ['origin.backlinkProperty', 'Text', 'Default backlink property for this originating note kind.'],
      ['match.groups.<name>', 'Text', 'A named regex capture, for example match.groups.predicate.'],
      ['match.captures', 'List', 'Regex captures; element zero is the complete match.'],
      ...readProfile().expression.replacements.map(replacement => [`match.values.${replacement.name}`, 'Text', 'A named regex replacement result, used as literal data.']),
    ].map(([name, type, description]) => ({ name: name!, type: type!, description: description! }))];
    for (const field of fields.filter(field => `${field.name} ${field.description}`.toLocaleLowerCase().includes(query))) {
      const row = rows.createEl('tr');
      row.createEl('td').createEl('code', { text: field.name });
      row.createEl('td', { text: field.type }); row.createEl('td', { text: field.description });
    }
  };
  drawVariables();
  render = async () => {
    if (closed) return;
    const current = ++generation;
    controller = new AbortController();
    const signal = controller.signal;
    const { kind, input, citationKey, originPath, inputSource = 'binding' } = state;
    error.empty();
    clearOutput(); output.createEl('p', { text: 'Rendering example…' });
    try {
      const profile = structuredClone(readProfile());
      const vault = new ObsidianStore(app), templates = new Templates(vault, settings);
      const comment = kind.endsWith('comment'), citation = kind === 'citation', compilation = kind.startsWith('compilation');
      const bindings = compilation ? comment ? settings.compilationCommentNoteLinks : settings.compilationAnnotationNoteLinks
        : citation ? settings.citationNoteLinks : comment ? settings.commentNoteLinks : settings.annotationNoteLinks;
      const selected = kind === draftKind && draftBinding ? draftBinding : bindings.find(binding => binding.profileId === profile.id);
      const binding = selected ? structuredClone(selected) : defaultNoteLinkBinding(profile.input === 'collection' ? 'reference-collections' : citation ? 'reference-tags' : comment ? 'comment-tags' : 'annotation-tags');
      if (inputSource === 'collection') binding.source = 'reference-collections';
      else if (inputSource !== 'binding' && binding.source === 'reference-collections') binding.source = citation ? 'reference-tags' : comment ? 'comment-tags' : 'annotation-tags';
      binding.propertyName ||= 'example-links'; binding.profileId = profile.id;
      const tagType = inputSource === 'automatic-tag' || inputSource === 'binding' && !binding.includeManualTags && binding.includeAutomaticTags ? 1 : 0;
      const sample = profileExample(citationKey, input, tagType);
      const inputKind = binding.source === 'reference-collections' ? 'Collection' : tagType ? 'Automatic tag' : 'Manual tag';
      sampleDescription.empty();
      sampleDescription.createEl('p', { text: `Reference: ${String(sample.reference.reference.title)} (${citationKey || sample.reference.zt.referenceKey}).` });
      if (!citation) sampleDescription.createEl('p', { text: comment ? `Child note: ${sample.comment.comment.note}` : `Annotation: ${sample.annotation.annotation.highlight}` });
      sampleDescription.createEl('p', { text: `${inputKind}: ${input}. Selection: ${NOTE_LINK_SOURCES[binding.source]}; manual tags ${binding.includeManualTags ? 'included' : 'excluded'}, automatic tags ${binding.includeAutomaticTags ? 'included' : 'excluded'}.` });
      const destination = citation ? await templates.citationNoteDestination(sample.reference, settings)
        : comment ? await templates.commentDestination(sample.comment, settings) : await templates.annotationDestination(sample.annotation, settings);
      if (closed || current !== generation) return;
      const context: NoteLinkContext = destination.context;
      const path = originPath || (compilation ? `${settings.compilationsBase || 'Sources/Compilations'}/Example compilation.md` : destination.path);
      context.origin = noteOrigin(context, path, compilation ? 'compilation' : citation ? 'citation' : comment ? 'comment' : 'annotation',
        compilation ? path.split('/').at(-1)!.replace(/\.md$/i, '') : undefined);
      const result = await previewLinkProfile(vault, profile, binding, context, {
        client: () => typedNoteWorkflowsClient(app),
        chooseUnmatched: async () => { throw new Error('The example tag does not match a Typed Note rule. Add a matching rule or change the example.'); },
      }, settings, signal);
      if (closed || current !== generation) return;
      const beforeTargets = await Promise.all(result.targets.map(async target => target.existingTarget === undefined ? undefined : vault.read(target.path)));
      if (closed || current !== generation) return;
      variableContext = context;
      clearOutput(); drawVariables();
      output.createEl('p', { cls: 'zaf-note-link-help', text: `Origin: ${context.origin.vaultNotePath} · ${context.origin.backlinkProperty}` });
      if (result.collisions.length) output.createEl('p', { cls: 'zaf-error', text: `Distinct inputs resolve to the same target: ${result.collisions.join(', ')}` });
      if (!result.targets.length) output.createEl('p', { text: result.retiredTargets.length ? 'The example produces no new target. Previous generated relationships change as shown below.' : 'The example produces no target. Check matching rules and the input value.' });
      for (const [index, target] of result.targets.entries()) {
        const card = output.createDiv({ cls: 'zaf-link-profile-result' });
        const values = card.createEl('dl');
        for (const [label, value] of [
          ['Destination path', target.path], ['Target title', target.title], ['Forward link', target.forwardLinks.join('\n')],
          ['Aliases (YAML list)', stringify(target.aliases).trim()], ['Backlink property', target.backlinkProperty ?? '(omitted)'],
          ['Backlink display', target.backlinkDisplayTitle || '(no display title)'], ['Final backlink', target.backlink ?? '(omitted)'],
        ]) { values.createEl('dt', { text: label }); values.createEl('dd').createEl('pre', { text: value }); }
        const created = disclosure(card, target.path, 'new', true);
        created.createEl('summary', { text: 'New target preview' }); created.createEl('pre', { text: target.newTarget });
        if (profile.linkedNote.creationMode === 'typed-note-workflows') created.createEl('p', { cls: 'zaf-note-link-help', text: 'Typed Note Workflows supplies the initial body when creating the note. This preview shows the shared profile properties and backlinks.' });
        const existing = disclosure(card, target.path, 'existing'); existing.createEl('summary', { text: 'Existing target property changes' });
        if (target.existingTarget === undefined) existing.createEl('p', { text: 'No existing target at this path. New targets receive the configured properties above.' });
        else {
          existing.createEl('pre', { text: propertyDiff(beforeTargets[index]!, target.existingTarget) });
          existing.createEl('p', { cls: 'zaf-note-link-help', text: 'The existing body is preserved.' });
        }
      }
      for (const target of result.retiredTargets) {
        const card = output.createDiv({ cls: 'zaf-link-profile-result' });
        card.createEl('p', { text: `Previous target relationship changes: ${target.path}` });
        card.createEl('pre', { text: propertyDiff(target.before, target.after) });
        card.createEl('p', { cls: 'zaf-note-link-help', text: 'Previously generated relationships are reconciled. The target note and its body are preserved.' });
      }
      options.onPreview?.({ status: 'ready', result, context, profile });
    } catch (cause) {
      if (closed || current !== generation) return;
      const message = errorMessage(cause);
      clearOutput(); error.setText(`Preview unavailable: ${message}`);
      options.onPreview?.({ status: 'error', message });
    }
  };
  return { refresh, close: () => { rememberDisclosures(); closed = true; controller.abort(); generation++; if (timer !== undefined) window.clearTimeout(timer); } };
}

/** Rebuild derived fields from coherent example records, using the normal catalog projection. */
function profileExample(citationKey: string, input: string, tagType: number): ReturnType<typeof templateExample> {
  const original = templateExample(), settings = defaultSettings();
  const reference = structuredClone(original.reference.raw.reference);
  reference.data = { itemType: 'book', title: 'The theory of island biogeography', date: '1967', publisher: 'Princeton University Press',
    creators: [{ creatorType: 'author', firstName: 'Robert H.', lastName: 'MacArthur' }, { creatorType: 'author', firstName: 'Edward O.', lastName: 'Wilson' }],
    extra: citationKey ? `Citation Key: ${citationKey}` : '', tags: [{ tag: input, type: tagType }], collections: [] };
  const annotation = structuredClone(original.annotation.raw.annotation);
  annotation.data = { ...annotation.data, annotationText: 'Larger islands support more species, while isolation limits the arrival of new species.',
    annotationComment: 'Use island area and distance to compare predictions of species richness.', tags: [{ tag: input, type: tagType }] };
  const comment = structuredClone(original.comment.raw.comment);
  comment.data = { ...comment.data, note: 'Compare species richness on large nearby islands and small distant islands.', tags: [{ tag: input, type: tagType }] };
  const catalog = buildCatalog([reference, original.annotation.raw.attachment, annotation, comment], [], settings);
  const sample = { reference: catalog.references[0]!, annotation: catalog.annotations[0]!, comment: projectItemContexts(catalog, settings).comments[0]!, asset: original.asset };
  for (const context of [sample.reference, sample.annotation, sample.comment]) {
    context.collections = [{ key: 'COLLECTION', name: input.split('/').at(-1) ?? input, fullPathName: input }];
  }
  return sample;
}

function propertyDiff(beforeText: string, afterText: string): string {
  const before = (parseNote(beforeText).document.toJS() ?? {}) as Record<string, unknown>;
  const after = (parseNote(afterText).document.toJS() ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changes = keys.filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => `${key}\n- ${key in before ? stringify(before[key]).trim() : '(absent)'}\n+ ${key in after ? stringify(after[key]).trim() : '(absent)'}`);
  return changes.join('\n\n') || 'No property changes for this example.';
}
