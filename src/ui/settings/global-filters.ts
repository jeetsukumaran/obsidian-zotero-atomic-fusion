import { type SettingDefinitionItem, type SettingDefinitionPage } from 'obsidian';
import { compileFilterRule, FILTER_TARGETS } from '../../filters';
import type { FilterTarget } from '../../types';
import { run, type SettingsContext } from './context';
import { filterRules } from './filter-rules';

const FIELDS: Record<FilterTarget, Record<string, string>> = {
  references: { title: 'Title', itemType: 'Item type', 'zoteroDescriptorTags.zoteroDescriptorTag': 'Zotero descriptor tag name', 'creators.lastName': 'Creator surname',
    date: 'Date', publicationTitle: 'Publication title', abstractNote: 'Abstract', extra: 'Extra', note: 'Note text', key: 'Item key', 'library.name': 'Library name' },
  comments: { note: 'Note text', 'zoteroDescriptorTags.zoteroDescriptorTag': 'Zotero descriptor tag name', key: 'Item key', parentItem: 'Parent item key', dateAdded: 'Date added', dateModified: 'Date modified' },
  annotations: { annotationColor: 'Annotation color', annotationText: 'Highlighted text', annotationComment: 'Comment text',
    annotationType: 'Annotation type', annotationPageLabel: 'Page label', 'zoteroDescriptorTags.zoteroDescriptorTag': 'Zotero descriptor tag name', key: 'Item key' },
  zoteroDescriptorTags: { zoteroDescriptorTag: 'Zotero descriptor tag name', type: 'Zotero descriptor tag type (0 manual, 1 automatic)' },
  collections: { name: 'Collection name', fullPathName: 'Full collection path', key: 'Collection key' },
};

export function globalFiltersPage(ctx: SettingsContext): SettingDefinitionPage {
  const save = async (change: (settings: typeof ctx.owner.settings.globalFilters) => void): Promise<void> => {
    const settings = structuredClone(ctx.owner.settings.globalFilters); change(settings);
    await ctx.owner.setGlobalFilters(settings);
  };
  const items: SettingDefinitionItem[] = [{ name: 'Apply global filters', desc: 'Keep any inclusion match, then remove any exclusion match. Empty inclusion sets allow everything. Reference filters also remove descendants; Zotero descriptor tag and collection filters remove metadata only.', render: setting => {
    setting.addToggle(input => {
      input.toggleEl.setAttribute('aria-label', 'Apply global filters');
      input.setValue(ctx.owner.settings.globalFilters.enabled).onChange(enabled => run(ctx, async () => {
        await save(settings => { settings.enabled = enabled; }); ctx.update();
      }));
    });
  } }];
  for (const kind of Object.keys(FILTER_TARGETS) as FilterTarget[]) {
    const sections = filterRules(ctx, {
      label: FILTER_TARGETS[kind], fields: FIELDS[kind], allowCustomFields: kind !== 'zoteroDescriptorTags' && kind !== 'collections',
      defaultField: kind === 'collections' ? 'fullPathName' : kind === 'zoteroDescriptorTags' ? 'zoteroDescriptorTag' : kind === 'comments' ? 'note' : kind === 'annotations' ? 'annotationText' : 'title',
      read: () => ctx.owner.settings.globalFilters[kind],
      write: filters => save(settings => { settings[kind] = filters; }),
      validateRule: rule => { compileFilterRule(rule, kind); },
    });
    items.push({ type: 'group', heading: FILTER_TARGETS[kind], cls: `zaf-global-filter-target zaf-filters-${kind}`, items: sections });
  }
  return { type: 'page', name: 'Global filters', desc: 'Inclusion and exclusion filters for References, child notes, annotations, Zotero descriptor tags, and collections.', items };
}
