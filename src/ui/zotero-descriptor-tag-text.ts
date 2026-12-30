import type { WorkbenchColumn } from '../types';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Recognize Zotero descriptor tag values independently of configurable column headings. */
export function isZoteroDescriptorTagField(name: string): boolean {
  return /^(?:(?:reference|annotation|attachment|comment)\.zoteroDescriptorTags(?:Combined)?\.(?:list|string)|zoteroDescriptorTag\.(?:name|names))$/.test(name);
}

export function columnRendersZoteroDescriptorTags(field: WorkbenchColumn): boolean {
  if (field.textFormat === 'markdown') return false;
  const value = /^\s*{{-?\s*([\w.]+)\s*(?:\|[^{}]*)?-?}}\s*$/.exec(field.template);
  return !!value && isZoteroDescriptorTagField(value[1]!);
}

/** Preserve literal text and graphemes; colors never change Zotero descriptor tag identity. */
export function renderZoteroDescriptorTagText(container: HTMLElement, text: string): void {
  const fragment = container.ownerDocument.adoptNode(createFragment());
  let previous = '', run: HTMLElement | undefined;
  for (const { segment } of graphemes.segment(text)) {
    const kind = /^[\p{L}\p{M}]/u.test(segment) ? 'letter' : /^\p{N}/u.test(segment) ? 'number'
      : /^\p{P}/u.test(segment) ? 'punctuation' : /^\s+$/u.test(segment) ? '' : 'special';
    if (!kind) { fragment.append(segment); run = undefined; }
    else if (run && previous === kind) run.append(segment);
    else {
      run = fragment.createSpan();
      run.className = `zaf-zotero-descriptor-tag-${kind}`; run.textContent = segment; fragment.append(run);
    }
    previous = kind;
  }
  container.classList.add('zaf-zotero-descriptor-tag-text');
  container.replaceChildren(fragment);
}
