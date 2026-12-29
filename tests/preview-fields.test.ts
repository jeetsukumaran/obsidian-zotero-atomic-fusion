import { describe, expect, it, vi } from 'vitest';
import type { SettingsContext } from '../src/ui/settings/context';
import { bindPreview } from '../src/ui/settings/preview-fields';

vi.mock('obsidian', () => ({ FuzzySuggestModal: class {} }));

function element() {
  return { isConnected: true, createDiv: element, createEl: element, setText: vi.fn(), empty: vi.fn(), remove: vi.fn() };
}

describe('asynchronous settings previews', () => {
  it('renders only the current request after shared library loading publishes multiple updates', async () => {
    let loaded!: () => void, changed!: () => void;
    const loading = new Promise<void>(resolve => { loaded = resolve; });
    const ctx = { previews: { ensure: () => loading, subscribe: (listener: () => void) => { changed = listener; return vi.fn(); } } } as unknown as SettingsContext;
    const render = vi.fn(async () => 'Ready');
    const binding = bindPreview(ctx, element() as unknown as HTMLElement, render);
    changed(); changed(); loaded();
    await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
    binding.dispose();
  });

  it('does not render a closed settings field when its library load completes', async () => {
    let loaded!: () => void;
    const loading = new Promise<void>(resolve => { loaded = resolve; }), unsubscribe = vi.fn();
    const ctx = { previews: { ensure: () => loading, subscribe: () => unsubscribe } } as unknown as SettingsContext;
    const render = vi.fn(async () => 'Ready');
    const binding = bindPreview(ctx, element() as unknown as HTMLElement, render);
    binding.dispose(); loaded(); await loading;
    expect(render).not.toHaveBeenCalled(); expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
