import type { SettingDefinitionPage } from 'obsidian';
import { NOTE_LINK_SOURCES } from '../../note-links';
import { defaultNoteLinkBinding } from '../../link-profiles';
import { defaultMetadataPropertyProfile } from '../../metadata';
import type { NoteLinkSource } from '../../types';
import { NoteLinkProfileDialog } from '../note-link-profile-dialog';
import { editableList, run, type SettingsContext } from './context';
import { editMetadataPropertyProfile } from './metadata-property-editor';

/** Replace one visible group without changing profiles in the other metadata workflow. */
function replaceGroup<T extends { source: NoteLinkSource }>(all: T[], group: T[], collections: boolean): T[] {
  let index = 0;
  const result = all.flatMap(profile => (profile.source === 'reference-collections') === collections
    ? index < group.length ? [group[index++]!] : [] : [profile]);
  return [...result, ...group.slice(index)];
}

export function metadataPage(ctx: SettingsContext, kind: 'annotation' | 'citation' | 'comment', collections: boolean, compilation = false): SettingDefinitionPage {
  const linkKey = compilation ? kind === 'comment' ? 'compilationCommentNoteLinks' : 'compilationAnnotationNoteLinks'
    : kind === 'comment' ? 'commentNoteLinks' : kind === 'citation' ? 'citationNoteLinks' : 'annotationNoteLinks';
  const propertyKey = kind === 'comment' ? 'commentMetadataProperties' : kind === 'citation' ? 'citationNoteMetadataProperties' : 'annotationMetadataProperties';
  const label = collections ? 'collections' : 'tags';
  const selected = (profile: { source: NoteLinkSource }): boolean => (profile.source === 'reference-collections') === collections;
  const source = collections ? 'reference-collections' : kind === 'comment' ? 'comment-tags' : kind === 'citation' ? 'reference-tags' : 'annotation-tags';
  return {
    type: 'page', name: collections ? 'Collections metadata' : 'Tag metadata',
    desc: `Map ${label} to note links and property values.`, items: [
      editableList(ctx, {
        heading: `Link ${label} to notes`, cls: 'zaf-settings-note-links', noun: 'binding',
        read: () => ctx.owner.settings[linkKey].filter(selected),
        write: profiles => ctx.patch({ [linkKey]: replaceGroup(ctx.owner.settings[linkKey], profiles, collections) }),
        create: () => defaultNoteLinkBinding(source), name: profile => profile.propertyName || '(unnamed)',
        copy: profile => ({ ...structuredClone(profile), id: crypto.randomUUID() }),
        describe: profile => `${NOTE_LINK_SOURCES[profile.source]} → ${profile.propertyName || '(choose a property)'} · ${profile.profilePath || '(select a shared profile)'}`,
        edit: (profile, save) => new NoteLinkProfileDialog(ctx.owner.app, profile, `${collections ? 'Collection' : 'Tag'} link binding`, save, kind, ctx.owner.settings, compilation).open(),
      }),
      ...compilation ? [] : [editableList(ctx, {
        heading: `Map ${label} to property values`, cls: 'zaf-settings-metadata-properties', noun: 'property profile',
        read: () => ctx.owner.settings[propertyKey].filter(selected),
        write: profiles => ctx.patch({ [propertyKey]: replaceGroup(ctx.owner.settings[propertyKey], profiles, collections) }),
        create: () => defaultMetadataPropertyProfile(source), name: profile => profile.name || '(unnamed)',
        describe: profile => `${NOTE_LINK_SOURCES[profile.source]} · ${profile.properties.length} properties`,
        edit: (profile, save) => editMetadataPropertyProfile(ctx.owner.app, profile, kind, save),
      })],
      { name: 'Remove mappings for this note type', desc: `Remove ${label} bindings${compilation ? '' : ' and property mappings'} for these ${kind} ${compilation ? 'compilations' : 'notes'}. Shared profile files and generated notes are kept.`, render: setting => {
        setting.addButton(button => button.setButtonText('Remove mappings').onClick(() => run(ctx, async () => {
          await ctx.patch({ [linkKey]: ctx.owner.settings[linkKey].filter(profile => !selected(profile)),
            ...compilation ? {} : { [propertyKey]: ctx.owner.settings[propertyKey].filter(profile => !selected(profile)) } }); ctx.update();
        })));
      } },
    ],
  };
}

export function tagsAndCollectionsPage(ctx: SettingsContext, kind: 'annotation' | 'citation' | 'comment', compilation = false): SettingDefinitionPage {
  return { type: 'page', name: 'Tags and collections', desc: 'Select shared link profiles or map metadata to property values.',
    items: [metadataPage(ctx, kind, false, compilation), metadataPage(ctx, kind, true, compilation)] };
}
