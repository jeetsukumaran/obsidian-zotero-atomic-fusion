import type { SettingDefinitionGroup, SettingDefinitionPage } from 'obsidian';
import { generationCheck } from './generation-check';
import { run, type SettingsContext } from './context';
import { baseDirectorySetting, blockIDSetting, templateSetting } from './templates';
import { propertiesGroup } from './properties';
import { previewInput } from './preview-fields';
import { noteRelationshipDefaultsGroup } from './note-relationships';

function modality(ctx: SettingsContext, kind: 'annotation' | 'comment'): SettingDefinitionGroup {
  const key = kind === 'annotation' ? 'annotationNoteModality' : 'commentNoteModality';
  return { type: 'group', heading: 'Modality', items: [{ name: 'Note modality', render: setting => {
    const group = setting.controlEl.createDiv({ cls: 'zaf-note-modality-options', attr: { role: 'radiogroup', 'aria-label': 'Note modality' } });
    for (const [value, label] of [['atomic', 'Atomic'], ['aggregate', 'Aggregate']] as const) {
      const option = group.createEl('label');
      const input = option.createEl('input', { type: 'radio', attr: { name: `zaf-${kind}-modality`, value } });
      input.checked = ctx.owner.settings[key] === value;
      input.addEventListener('change', () => { if (input.checked) run(ctx, async () => { await ctx.patch({ [key]: value }); ctx.update(); }); });
      option.createSpan({ text: label });
    }
  } }] };
}

export function annotationNotesPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Annotation notes', desc: 'Configure Obsidian notes generated from Zotero annotations', items: [
      previewInput(ctx, 'annotation'),
    generationCheck(ctx, 'annotation'),
      modality(ctx, 'annotation'),
      { type: 'group', heading: 'Destination', items: [
      baseDirectorySetting(ctx, 'annotation'),
      templateSetting(ctx, ctx.owner.settings.annotationNoteModality === 'aggregate' ? 'aggregateAnnotationFilename' : 'filename', 'Filename template', ctx.owner.settings.annotationNoteModality === 'aggregate'
        ? 'Use Reference and attachment fields. A leading / uses the vault root; .md is added automatically.'
        : 'Defaults group notes by citation key or parent Zotero key, with attachment key, annotation order, and heading in the filename. A leading / uses the vault root; .md is added automatically.'),
      {
        name: 'Maximum filename length', desc: 'Optional limit in UTF-8 bytes, including the extension, for notes and assets.',
        render: setting => void setting.addText(input => {
          input.inputEl.type = 'number'; input.inputEl.min = '1'; input.inputEl.step = '1';
          input.inputEl.setAttribute('aria-label', 'Maximum filename length');
          input.setValue(ctx.owner.settings.maxFilenameLength?.toString() ?? '').setPlaceholder('Not set').onChange(value => {
            const limit = value.trim() === '' ? null : Number(value);
            const valid = !input.inputEl.validity.badInput && (limit === null || (Number.isSafeInteger(limit) && limit > 0));
            input.inputEl.setCustomValidity(valid ? '' : 'Enter a positive whole number, or leave blank.');
            if (!valid) { input.inputEl.reportValidity(); return; }
            run(ctx, () => ctx.patch({ maxFilenameLength: limit }));
          });
        }),
      },
      ] },
      { type: 'group', heading: 'Content', items: [
        ...(ctx.owner.settings.annotationNoteModality === 'aggregate' ? [templateSetting(ctx, 'aggregateAnnotationTitle', 'Title template', 'Sets the aggregate note title.')] : []),
        templateSetting(ctx, 'heading', 'Heading template', 'Sets annotation.heading for filenames, annotation note content, and properties.'),
        blockIDSetting(ctx),
        templateSetting(ctx, 'body', 'Body template', 'LiquidJS supports loops, conditions, filters, includes, and layouts inside this vault.'),
      ] },
      propertiesGroup(ctx),
      noteRelationshipDefaultsGroup(ctx, 'annotation'),
      { name: 'Shared image settings', desc: 'Configure Annotation and Comment images in Policies → Images and attachments.' },
    ],
  };
}

export function citationNotesPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Citation notes', desc: 'Configure Obsidian notes generated from Zotero references', items: [
      previewInput(ctx, 'citation'),
    generationCheck(ctx, 'citation'),
      { type: 'group', heading: 'Destination', items: [
      baseDirectorySetting(ctx, 'citation'),
      templateSetting(ctx, 'citationNoteFilename', 'Filename template', 'Defaults to <initial>/<source-key>/@<source-key>.md, using the citation key or parent Zotero key. A leading / uses the vault root; .md is added automatically.'),
      ] },
      { type: 'group', heading: 'Content', items: [
        templateSetting(ctx, 'citationNoteTitle', 'Title template', 'Defaults to reference.citation.apaLong, falling back to reference.title or reference.key; use reference.citation.apaShort for a parenthetical citation. Sets citationNote.title for filenames, properties, links, and the note body.'),
        templateSetting(ctx, 'citationNoteBody', 'Body template', 'Blank by default. LiquidJS supports loops, conditions, filters, includes, and layouts inside this vault.'),
      ] },
      propertiesGroup(ctx, 'citation'),
      noteRelationshipDefaultsGroup(ctx, 'citation'),
    ],
  };
}

export function commentNotesPage(ctx: SettingsContext): SettingDefinitionPage {
  return { type: 'page', name: 'Comment notes', desc: 'Configure Obsidian notes generated from Zotero child notes', items: [
    previewInput(ctx, 'comment'),
    generationCheck(ctx, 'comment'),
    modality(ctx, 'comment'),
    { type: 'group', heading: 'Destination', items: [
    baseDirectorySetting(ctx, 'comment'),
    templateSetting(ctx, ctx.owner.settings.commentNoteModality === 'aggregate' ? 'aggregateCommentFilename' : 'commentFilename', 'Filename template', ctx.owner.settings.commentNoteModality === 'aggregate'
      ? 'Use Reference fields. The path is relative to the base directory.'
      : 'Relative to the base directory. Defaults group notes by citation key or parent Zotero key, with the creation timestamp (YYYYMMDDHHmmss) and optional title in the filename.'),
    ] },
    { type: 'group', heading: 'Content', items: [
    ...(ctx.owner.settings.commentNoteModality === 'aggregate' ? [templateSetting(ctx, 'aggregateCommentTitle', 'Aggregate title template', 'Sets the aggregate note title.')] : []),
    templateSetting(ctx, 'commentTitle', 'Title template', 'Sets comment.title. Reference metadata remains in reference.*.'),
    templateSetting(ctx, 'commentBody', 'Body template', 'comment.note contains converted Markdown when generating notes. Embedded images are copied from locally available files.'),
    ] },
    propertiesGroup(ctx, 'comment'),
    noteRelationshipDefaultsGroup(ctx, 'comment'),
    { name: 'Shared image settings', desc: 'Configure Annotation and Comment images in Policies → Images and attachments.' },
  ] };
}
