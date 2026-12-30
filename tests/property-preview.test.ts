import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import type AtomicFusionPlugin from '../src/main';
import { defaultSettings } from '../src/defaults';
import { propertyPreview, bindPropertyPreview } from '../src/ui/settings/property-editor';
import { NotePreviewSession } from '../src/ui/settings/note-preview';
import type { SettingsContext } from '../src/ui/settings/context';
import { WorkbenchSession } from '../src/workbench/session';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

let vault: MemoryVault;
vi.mock('obsidian', () => ({ Modal: class {}, ButtonComponent: class {}, Setting: class {} }));
vi.mock('../src/obsidian-store', () => ({ ObsidianStore: class { constructor() { return vault; } } }));

function setup() {
  const settings = defaultSettings(), data = itemFixture(settings);
  vault = new MemoryVault();
  const snapshot = { catalog: data.catalog, source: data.source, settings, references: [] };
  const session = new WorkbenchSession(async () => snapshot, async () => []); session.snapshot = snapshot;
  const owner = { settings, session, app: { plugins: { plugins: {} } } } as unknown as AtomicFusionPlugin;
  const previews = new NotePreviewSession(owner);
  const ctx: SettingsContext = { owner, previews, patch: vi.fn(), update: vi.fn() };
  return { settings, data, previews, ctx };
}

describe('settings property previews', () => {
  it('uses custom metadata text for property previews even while the library is unavailable', async () => {
    const { ctx, previews } = setup();
    ctx.owner.session.snapshot = undefined;
    const refresh = vi.spyOn(ctx.owner.session, 'refresh').mockRejectedValue(new Error('Offline'));
    previews.setCustomText('collection', 'Research/Projects');
    const result = await propertyPreview(ctx, 'collection').render({ name: 'path', type: 'text', template: '{{ collection.fullPathName }}' });
    expect(result.value).toBe('Research/Projects');
    expect(refresh).not.toHaveBeenCalled(); expect(vault.writes).toBe(0); previews.dispose();
  });

  it('renders names and typed values from the selected real record and follows selection changes without writing', async () => {
    const { data, previews, ctx } = setup(), preview = propertyPreview(ctx, 'annotation');
    const property = { name: 'record-{{ zt.itemKey }}', type: 'list' as const, template: '{{ annotation.zoteroDescriptorTags.list }}' };
    for (const context of data.catalog.annotations) {
      previews.select('annotation', context.zt.stableID);
      const rendered = await preview.render(property);
      expect(rendered.name).toBe(`record-${context.zt.itemKey}`);
      expect(parse(rendered.value)).toEqual(context.annotation.zoteroDescriptorTags.list);
      expect(parse(rendered.document)).toEqual({ [rendered.name]: context.annotation.zoteroDescriptorTags.list });
    }
    expect(vault.writes).toBe(0); previews.dispose();
  });

  it('reports omitted fields and rendering errors even when generation skips property errors silently', async () => {
    const { settings, previews, ctx } = setup(); settings.propertyErrorPolicy = 'skip-silent';
    const preview = propertyPreview(ctx, 'citation');
    expect(await preview.render({ name: '{{ nil }}', type: 'text', template: 'ignored' })).toEqual({ name: '(skipped)', value: '(skipped)', document: '(skipped)' });
    await expect(preview.render({ name: 'bad', type: 'number', template: 'not a number' })).rejects.toThrow();
    expect(vault.writes).toBe(0); previews.dispose();
  });

  it('uses the prepared metadata scope for property previews', async () => {
    const { ctx, previews } = setup();
    const provide = vi.fn(async () => ({ descriptorNote: { title: 'Prepared title' } }));
    const preview = propertyPreview(ctx, 'descriptor', provide);
    expect(await preview.render({ name: 'title', type: 'text', template: '{{ descriptorNote.title }}' })).toEqual({
      name: 'title', value: 'Prepared title', document: 'title: Prepared title',
    });
    expect(provide).toHaveBeenCalledOnce(); expect(vault.writes).toBe(0); previews.dispose();
  });

  it('keeps the latest property preview when an earlier asynchronous render completes later and unsubscribes on close', async () => {
    const pending: Array<(value: { name: string; value: string; document: string }) => void> = [];
    const unsubscribe = vi.fn(); let update = (): void => {};
    const name = { isConnected: true, setText: vi.fn() }, value = { setText: vi.fn() };
    const binding = bindPropertyPreview({ render: () => new Promise(resolve => pending.push(resolve)), subscribe: listener => { update = listener; return unsubscribe; } },
      () => ({ name: 'field', type: 'text', template: '' }), name as unknown as HTMLElement, value as unknown as HTMLElement);
    update(); pending[1]!({ name: 'current', value: 'current value', document: 'current: current value' }); await Promise.resolve();
    pending[0]!({ name: 'old', value: 'old value', document: 'old: old value' }); await Promise.resolve();
    expect(name.setText).toHaveBeenLastCalledWith('current'); expect(value.setText).toHaveBeenLastCalledWith('current value');
    binding.dispose(); expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
