import { describe, expect, it } from 'vitest';
import { columnRendersZoteroDescriptorTags, isZoteroDescriptorTagField } from '../src/ui/zotero-descriptor-tag-text';

describe('Zotero descriptor tag text presentation', () => {
  it('recognizes Zotero descriptor tag names and tag lists across record kinds without relying on column titles', () => {
    for (const name of ['zoteroDescriptorTag.name', 'zoteroDescriptorTag.names', 'reference.zoteroDescriptorTags.list', 'annotation.zoteroDescriptorTagsCombined.string', 'attachment.zoteroDescriptorTags.string', 'comment.zoteroDescriptorTags.list']) {
      expect(isZoteroDescriptorTagField(name)).toBe(true);
      expect(columnRendersZoteroDescriptorTags({ name: 'Custom title', template: `{{ ${name} }}` })).toBe(true);
    }
    expect(columnRendersZoteroDescriptorTags({ name: 'Short label', template: '{{- zoteroDescriptorTag.name | upcase -}}' })).toBe(true);
  });

  it('leaves other metadata and mixed rich-content templates in their existing renderer', () => {
    for (const template of ['{{ reference.title }}', '{{ zoteroDescriptorTag.counts.annotations }}', '{{ reference.zoteroDescriptorTags.count }}',
      '{{ annotation.highlight }}\n{{ annotation.zoteroDescriptorTags.string }}', 'Tags: {{ annotation.zoteroDescriptorTags.string }}']) {
      expect(columnRendersZoteroDescriptorTags({ name: 'Tags', template })).toBe(false);
    }
    expect(isZoteroDescriptorTagField('zoteroDescriptorTag.color')).toBe(false);
  });

  it('honors an explicit Markdown format on a custom tag column', () => {
    expect(columnRendersZoteroDescriptorTags({ name: 'Tags', template: '{{ zoteroDescriptorTag.name }}', textFormat: 'markdown' })).toBe(false);
  });
});
