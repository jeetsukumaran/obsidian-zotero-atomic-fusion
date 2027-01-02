import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { workbenchConfiguration, workbenchTableConfiguration, WORKBENCH_TABLE_PREFIXES, type WorkbenchViewKind } from '../src/workbench/configuration';
import { workbenchTableSort } from '../src/workbench/sorting';

describe('workbench default sorting', () => {
  it('persists relevance preferences through the common configuration for all five workbenches', () => {
    const settings = defaultSettings();
    for (const prefix of Object.values(WORKBENCH_TABLE_PREFIXES)) {
      settings[`${prefix}DefaultSortField`] = 'relevance';
      settings[`${prefix}DefaultSortDirection`] = 'desc';
    }
    const loaded = loadSettings(JSON.parse(JSON.stringify(settings)));
    for (const kind of Object.keys(WORKBENCH_TABLE_PREFIXES) as WorkbenchViewKind[]) {
      expect(workbenchTableConfiguration(loaded, kind).sort).toEqual({ field: 'relevance', direction: 'desc' });
    }
    expect(workbenchTableConfiguration(loadSettings({ zoteroDescriptorTagWorkbenchDefaultSortField: 'dateAdded' }), 'zoteroDescriptorTags').sort).toEqual({ field: 'name', direction: 'asc' });
  });
  it('uses document position for annotations and newest added first for other workbenches', () => {
    for (const settings of [defaultSettings(), loadSettings(null), loadSettings({})]) {
      expect(workbenchConfiguration(settings, 'annotations').sort).toEqual({ field: 'column.Order', direction: 'asc' });
      for (const kind of ['references', 'comments', 'attachments'] as const) {
        expect(workbenchConfiguration(settings, kind).sort).toEqual({ field: 'dateAdded', direction: 'desc' });
      }
    }
  });

  it('persists independent column and date preferences through JSON reload', () => {
    const settings = defaultSettings();
    settings.annotationWorkbenchDefaultSortField = 'column.Created';
    settings.annotationWorkbenchDefaultSortDirection = 'desc';
    settings.referenceWorkbenchDefaultSortField = 'dateModified';
    const loaded = loadSettings(JSON.parse(JSON.stringify(settings)));
    expect(workbenchConfiguration(loaded, 'annotations').sort).toEqual({ field: 'column.Created', direction: 'desc' });
    expect(workbenchConfiguration(loaded, 'references').sort).toEqual({ field: 'dateModified', direction: 'desc' });
  });

  it('restores valid defaults for malformed settings and removed display columns', () => {
    const withoutColumns = loadSettings({ annotationWorkbenchColumns: [], referenceWorkbenchColumns: [] });
    for (const kind of ['annotations', 'references'] as const) {
      expect(workbenchConfiguration(withoutColumns, kind).sort).toEqual({ field: 'dateAdded', direction: 'desc' });
    }
    const loaded = loadSettings(JSON.parse('{"annotationWorkbenchDefaultSortField":"column.Removed","annotationWorkbenchDefaultSortDirection":"asc","referenceWorkbenchDefaultSortField":"dateModified","referenceWorkbenchDefaultSortDirection":"sideways"}'));
    expect(workbenchConfiguration(loaded, 'annotations').sort).toEqual({ field: 'dateAdded', direction: 'desc' });
    expect(workbenchConfiguration(loaded, 'references').sort).toEqual({ field: 'dateModified', direction: 'desc' });
  });

  it('keeps column preferences attached to names when columns are reordered', () => {
    const settings = defaultSettings();
    settings.annotationWorkbenchColumns.reverse();
    const configuration = workbenchConfiguration(loadSettings(settings), 'annotations');
    expect(workbenchTableSort(configuration.columns, 'annotations', configuration.sort)).toEqual([{ column: 'c0', dir: 'asc' }]);
  });

  it('uses native dates with renamed columns and hidden dates for formatted or absent columns', () => {
    const columns = [{ name: 'When', template: '{{ annotation.dateAdded }}' }];
    const sort = { field: 'dateAdded' as const, direction: 'desc' as const };
    expect(workbenchTableSort(columns, 'annotations', sort)).toEqual([{ column: 'c0', dir: 'desc' }]);
    expect(workbenchTableSort(columns, 'references', sort)).toEqual([{ column: 'dateAdded', dir: 'desc' }]);
    columns[0]!.template = "{{ annotation.dateAdded | date: '%d %B %Y' }}";
    expect(workbenchTableSort(columns, 'annotations', sort)).toEqual([{ column: 'dateAdded', dir: 'desc' }]);
    expect(workbenchTableSort([], 'annotations', sort)).toEqual([{ column: 'dateAdded', dir: 'desc' }]);
  });
});
