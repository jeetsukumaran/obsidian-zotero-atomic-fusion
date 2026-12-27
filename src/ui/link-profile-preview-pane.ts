import { ButtonComponent, SearchComponent, type App } from 'obsidian';
import { stringify } from 'yaml';
import { noteOrigin } from '../backlinks';
import { previewLinkProfile } from '../link-profile-preview';
import { defaultNoteLinkBinding } from '../link-profiles';
import { parseNote } from '../note';
import { ObsidianStore } from '../obsidian-store';
import { templateFields, type TemplateField } from '../template-fields';
import { templateExample } from '../template-preview';
import { Templates } from '../templates';
import { typedNoteWorkflowsClient } from '../typed-note-workflows';
import { errorMessage, type LinkProfileDefinition, type NoteLinkBinding, type NoteLinkContext, type Settings } from '../types';
import { selectField, textField } from './settings/editor';

export interface LinkProfileExample { kind: string; input: string; citationKey: string; originPath: string; }

/** Build sample data only; production profile evaluation supplies every predicted result. */
export function linkProfilePreviewPane(app: App, container: HTMLElement, settings: Settings, readProfile: () => LinkProfileDefinition,
  state: LinkProfileExample, draftBinding?: NoteLinkBinding, draftKind?: string): { refresh: () => void; close: () => void } {
  const pane = container.createDiv({ cls: 'zaf-template-preview zaf-link-profile-preview' });
  pane.createEl('h3', { text: 'Preview and variables' });
  pane.createEl('p', { cls: 'zaf-note-link-help', text: 'Preview uses the generation evaluator. It reads existing targets for comparison and creates no files. Example contexts do not need a Zotero connection.' });
  const example = templateExample();
  let generation = 0, timer: number | undefined, closed = false;
  let controller = new AbortController();
  let render = async (): Promise<void> => {};
  const refresh = (): void => {
    if (closed) return;
    controller.abort(); generation++;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = undefined; void render(); }, 180);
  };
  selectField(pane, 'Example note kind', state.kind, {
    citation: 'Citation note', annotation: 'Annotation note', comment: 'Comment note',
    'compilation-annotation': 'Annotation compilation', 'compilation-comment': 'Comment compilation',
  }, value => { state.kind = value; refresh(); });
  textField(pane, 'Example input', state.input, value => { state.input = value; refresh(); }, 'Tag name or collection path. Try ~Concept > foo bar : predicate, or omit the optional predicate.');
  textField(pane, 'Example citation key', state.citationKey, value => { state.citationKey = value; refresh(); }, 'Leave blank to preview the Zotero item-key fallback.');
  textField(pane, 'Example originating path', state.originPath, value => { state.originPath = value; refresh(); }, 'Optional resolved vault path override. Blank uses this note kind\'s current destination settings.');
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
  const standard = templateFields([example.reference, example.annotation, example.comment]);
  const drawVariables = (): void => {
    rows.empty();
    const fields: TemplateField[] = [...standard, ...[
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
    const current = ++generation;
    controller = new AbortController();
    const signal = controller.signal;
    const { kind, input, citationKey, originPath } = state;
    error.empty();
    output.empty(); output.createEl('p', { text: 'Rendering example…' });
    const profile = structuredClone(readProfile());
    const vault = new ObsidianStore(app), templates = new Templates(vault, settings);
    const sample = templateExample();
    const tags = { raw: [{ tag: input, type: 0 }], list: [input], string: input };
    for (const context of [sample.reference, sample.annotation, sample.comment]) {
      context.reference = { ...context.reference, citationKey, tags };
      context.collections = [{ key: 'COLLECTION', name: input.split('/').at(-1) ?? input, fullPathName: input }];
    }
    sample.annotation.annotation.tags = tags; sample.annotation.annotation.tagsCombined = tags;
    sample.comment.comment.tags = tags; sample.comment.comment.tagsCombined = tags;
    try {
      const comment = kind.endsWith('comment'), citation = kind === 'citation', compilation = kind.startsWith('compilation');
      const destination = citation ? await templates.citationNoteDestination(sample.reference, settings)
        : comment ? await templates.commentDestination(sample.comment, settings) : await templates.annotationDestination(sample.annotation, settings);
      const context: NoteLinkContext = destination.context;
      const path = originPath || (compilation ? `${settings.compilationsBase || 'Sources/Compilations'}/Example compilation.md` : destination.path);
      context.origin = noteOrigin(context, path, compilation ? 'compilation' : citation ? 'citation' : comment ? 'comment' : 'annotation');
      const bindings = compilation ? comment ? settings.compilationCommentNoteLinks : settings.compilationAnnotationNoteLinks
        : citation ? settings.citationNoteLinks : comment ? settings.commentNoteLinks : settings.annotationNoteLinks;
      const selected = kind === draftKind && draftBinding ? draftBinding : bindings.find(binding => binding.profileId === profile.id);
      const binding = selected ? structuredClone(selected) : defaultNoteLinkBinding(profile.input === 'collection' ? 'reference-collections' : citation ? 'reference-tags' : comment ? 'comment-tags' : 'annotation-tags');
      binding.propertyName ||= 'example-links'; binding.profileId = profile.id;
      const result = await previewLinkProfile(vault, profile, binding, context, {
        client: () => typedNoteWorkflowsClient(app),
        chooseUnmatched: async () => { throw new Error('The example tag does not match a Typed Note rule. Add a matching rule or change the example.'); },
      }, settings, signal);
      if (closed || current !== generation) return;
      output.empty(); drawVariables();
      output.createEl('p', { cls: 'zaf-note-link-help', text: `Origin: ${context.origin.vaultNotePath} · ${context.origin.backlinkProperty}` });
      if (result.collisions.length) output.createEl('p', { cls: 'zaf-error', text: `Distinct inputs resolve to the same target: ${result.collisions.join(', ')}` });
      if (!result.targets.length) output.createEl('p', { text: result.retiredTargets.length ? 'The example produces no new target. Previous generated relationships change as shown below.' : 'The example produces no target. Check matching rules and the input value.' });
      for (const target of result.targets) {
        const card = output.createDiv({ cls: 'zaf-link-profile-result' });
        const values = card.createEl('dl');
        for (const [label, value] of [
          ['Destination path', target.path], ['Target title', target.title], ['Forward link', target.forwardLinks.join('\n')],
          ['Aliases (YAML list)', stringify(target.aliases).trim()], ['Backlink property', target.backlinkProperty ?? '(omitted)'],
          ['Backlink display', target.backlinkDisplayTitle || '(no display title)'], ['Final backlink', target.backlink ?? '(omitted)'],
        ]) { values.createEl('dt', { text: label }); values.createEl('dd').createEl('pre', { text: value }); }
        const created = card.createEl('details', { attr: { open: '' } });
        created.createEl('summary', { text: 'New target preview' }); created.createEl('pre', { text: target.newTarget });
        if (profile.linkedNote.creationMode === 'typed-note-workflows') created.createEl('p', { cls: 'zaf-note-link-help', text: 'Typed Note Workflows supplies the initial body when creating the note. This preview shows the shared profile properties and backlinks.' });
        const existing = card.createEl('details'); existing.createEl('summary', { text: 'Existing target property changes' });
        if (target.existingTarget === undefined) existing.createEl('p', { text: 'No existing target at this path. New targets receive the configured properties above.' });
        else {
          const before = await vault.read(target.path);
          if (closed || current !== generation) return;
          existing.createEl('pre', { text: propertyDiff(before, target.existingTarget) });
          existing.createEl('p', { cls: 'zaf-note-link-help', text: 'The existing body is preserved.' });
        }
      }
      for (const target of result.retiredTargets) {
        const card = output.createDiv({ cls: 'zaf-link-profile-result' });
        card.createEl('p', { text: `Previous target relationship changes: ${target.path}` });
        card.createEl('pre', { text: propertyDiff(target.before, target.after) });
        card.createEl('p', { cls: 'zaf-note-link-help', text: 'Previously generated relationships are reconciled. The target note and its body are preserved.' });
      }
    } catch (cause) {
      if (closed || current !== generation) return;
      output.empty(); error.setText(`Preview unavailable: ${errorMessage(cause)}`);
    }
  };
  return { refresh, close: () => { closed = true; controller.abort(); generation++; if (timer !== undefined) window.clearTimeout(timer); } };
}

function propertyDiff(beforeText: string, afterText: string): string {
  const before = (parseNote(beforeText).document.toJS() ?? {}) as Record<string, unknown>;
  const after = (parseNote(afterText).document.toJS() ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changes = keys.filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => `${key}\n- ${key in before ? stringify(before[key]).trim() : '(absent)'}\n+ ${key in after ? stringify(after[key]).trim() : '(absent)'}`);
  return changes.join('\n\n') || 'No property changes for this example.';
}
