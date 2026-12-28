import { describe, expect, it, vi } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { SnapshotProgressNotice } from '../src/ui/snapshot-progress';
import { WorkbenchSession, type SnapshotProgress, type WorkbenchSnapshot } from '../src/workbench/session';
import type { Settings } from '../src/types';

class FakeNotice {
  hidden = false;
  readonly messages: string[];
  constructor(message: string) { this.messages = [message]; }
  setMessage(message: string): this { this.messages.push(message); return this; }
  hide(): void { this.hidden = true; }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function progressFixture() {
  const settings = defaultSettings();
  const create = vi.fn((message: string) => new FakeNotice(message));
  const notice = new SnapshotProgressNotice(() => settings.showSnapshotProgress, create);
  const events: SnapshotProgress[] = [];
  const progress = (event: SnapshotProgress): void => {
    events.push(event);
    if (event.stage === 'loading') notice.start();
    else if (event.stage === 'preparing') notice.update(`Preparing ${event.kind}…`);
    else notice.finish();
  };
  return { settings, create, notice, progress, events };
}

describe('snapshot progress notifications', () => {
  it('defaults to enabled and persists an explicit opt-out', () => {
    expect(loadSettings(null).showSnapshotProgress).toBe(true);
    expect(loadSettings(JSON.parse(JSON.stringify({ showSnapshotProgress: false })) as Partial<Settings>).showSnapshotProgress).toBe(false);
    expect(loadSettings({ showSnapshotProgress: 'invalid' as unknown as boolean }).showSnapshotProgress).toBe(true);
  });

  it('updates one notification through loading and projection, sharing concurrent openings and cached views', async () => {
    const fixture = progressFixture(), loaded = deferred<WorkbenchSnapshot>(), projected = deferred<never[]>();
    const load = vi.fn(() => loaded.promise), project = vi.fn(() => projected.promise);
    const session = new WorkbenchSession(load, project, fixture.progress);
    const first = session.ensure('annotations'), second = session.ensure('annotations');
    expect(fixture.create).toHaveBeenCalledOnce();
    const notice = fixture.create.mock.results[0]!.value;
    expect(notice.messages.at(-1)).toContain('Loading library');
    fixture.notice.update('Loading library: 1000 Zotero items, 100 collections received…');
    expect(notice.messages.at(-1)).toContain('1000 Zotero items');
    loaded.resolve({} as WorkbenchSnapshot);
    await vi.waitFor(() => expect(project).toHaveBeenCalledOnce());
    expect(notice.messages.at(-1)).toContain('Preparing annotations');
    expect(notice.hidden).toBe(false);
    projected.resolve([]);
    await Promise.all([first, second]);
    expect(notice.hidden).toBe(true);
    expect(fixture.create).toHaveBeenCalledOnce();
    expect(fixture.events).toEqual([{ stage: 'loading' }, { stage: 'preparing', kind: 'annotations' }, { stage: 'idle' }]);
    await session.ensure('annotations');
    await session.ensure('references');
    await session.ensureCatalog();
    expect(load).toHaveBeenCalledOnce();
    expect(fixture.create).toHaveBeenCalledOnce();
    await session.refresh();
    expect(load).toHaveBeenCalledTimes(2);
    expect(fixture.create).toHaveBeenCalledTimes(2);
    expect(fixture.create.mock.results[1]!.value.hidden).toBe(true);
  });

  it('loads a shared catalog without requesting table rows for template consumers', async () => {
    const fixture = progressFixture(), snapshot = {} as WorkbenchSnapshot;
    const load = vi.fn(async () => snapshot), project = vi.fn(async () => []);
    const session = new WorkbenchSession(load, project, fixture.progress);
    expect(await session.ensureCatalog()).toBe(snapshot);
    expect(await session.ensureCatalog()).toBe(snapshot);
    expect(load).toHaveBeenCalledOnce();
    expect(project).not.toHaveBeenCalled();
    expect(fixture.events).toEqual([{ stage: 'loading' }, { stage: 'idle' }]);
    await session.ensure('annotations');
    expect(project).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
    expect(fixture.create).toHaveBeenCalledOnce();
  });

  it.each(['annotations', 'references'] as const)('serializes cached annotations and %s projections without repeating rows or notifications', async otherKind => {
    const fixture = progressFixture(), projected = deferred<never[]>();
    let active = 0, maximum = 0;
    const load = vi.fn(async () => ({} as WorkbenchSnapshot)), project = vi.fn(async () => {
      active++; maximum = Math.max(maximum, active);
      try { return await projected.promise; } finally { active--; }
    });
    const session = new WorkbenchSession(load, project, fixture.progress);
    await session.ensureCatalog();
    const first = session.ensure('annotations'), second = session.ensure(otherKind);
    expect(project).toHaveBeenCalledOnce();
    projected.resolve([]); await Promise.all([first, second]);
    expect(project).toHaveBeenCalledTimes(otherKind === 'annotations' ? 1 : 2);
    expect(maximum).toBe(1);
    expect(load).toHaveBeenCalledOnce();
    expect(fixture.create).toHaveBeenCalledOnce();
  });

  it('finishes the old notification before listeners can start another refresh', async () => {
    const fixture = progressFixture(), next = deferred<WorkbenchSnapshot>();
    const load = vi.fn(async () => ({} as WorkbenchSnapshot));
    load.mockImplementationOnce(async () => ({} as WorkbenchSnapshot)).mockImplementationOnce(() => next.promise);
    const session = new WorkbenchSession(load, async () => [], fixture.progress);
    let following: Promise<void> | undefined;
    const unsubscribe = session.subscribe(() => {
      if (!session.refreshing && !following) {
        unsubscribe();
        following = session.refresh();
      }
    });
    await session.refresh();
    expect(fixture.create).toHaveBeenCalledTimes(2);
    expect(fixture.create.mock.results[0]!.value.hidden).toBe(true);
    expect(fixture.create.mock.results[1]!.value.hidden).toBe(false);
    next.resolve({} as WorkbenchSnapshot); await following;
    expect(fixture.create.mock.results[1]!.value.hidden).toBe(true);
  });

  it.each(['load', 'projection'] as const)('closes after a %s failure and permits a fresh notification on retry', async stage => {
    const fixture = progressFixture();
    const load = vi.fn(async () => ({} as WorkbenchSnapshot)), project = vi.fn(async () => []);
    if (stage === 'load') load.mockRejectedValueOnce(new Error('offline'));
    else project.mockRejectedValueOnce(new Error('invalid template'));
    const session = new WorkbenchSession(load, project, fixture.progress);
    await expect(session.ensure('annotations')).rejects.toThrow();
    expect(fixture.events.at(-1)).toEqual({ stage: 'idle' });
    expect(fixture.create.mock.results[0]!.value.hidden).toBe(true);
    await session.ensure('annotations');
    expect(fixture.create).toHaveBeenCalledTimes(2);
    expect(fixture.create.mock.results[1]!.value.hidden).toBe(true);
  });

  it('disabling and re-enabling during a load changes only the notification, not the snapshot', async () => {
    const fixture = progressFixture(), loaded = deferred<WorkbenchSnapshot>();
    const load = vi.fn(() => loaded.promise), session = new WorkbenchSession(load, async () => [], fixture.progress);
    const loading = session.ensure('annotations');
    fixture.settings.showSnapshotProgress = false;
    fixture.notice.sync();
    expect(fixture.create.mock.results[0]!.value.hidden).toBe(true);
    fixture.notice.update('Loading library: 2000 Zotero items, 100 collections received…');
    expect(fixture.create).toHaveBeenCalledOnce();
    fixture.settings.showSnapshotProgress = true;
    fixture.notice.sync();
    expect(fixture.create).toHaveBeenCalledTimes(2);
    expect(fixture.create.mock.results[1]!.value.messages.at(-1)).toContain('2000 Zotero items');
    loaded.resolve({} as WorkbenchSnapshot); await loading;
    await session.ensureCatalog();
    expect(load).toHaveBeenCalledOnce();
    expect(session.needsRefresh).toBe(false);
  });

  it('does not show disabled notifications or open notifications for unrelated read progress', () => {
    const fixture = progressFixture();
    fixture.notice.update('Full-text reading');
    expect(fixture.create).not.toHaveBeenCalled();
    fixture.settings.showSnapshotProgress = false;
    fixture.notice.start(); fixture.notice.update('Loading library'); fixture.notice.finish();
    expect(fixture.create).not.toHaveBeenCalled();
    fixture.settings.showSnapshotProgress = true;
    fixture.notice.update('Live search'); fixture.notice.sync();
    expect(fixture.create).not.toHaveBeenCalled();
  });

  it('respects manual dismissal until the next load and cannot reopen after unload', () => {
    const fixture = progressFixture();
    fixture.notice.start();
    fixture.create.mock.results[0]!.value.hide();
    fixture.notice.update('Loading library: 2000 Zotero items');
    expect(fixture.create).toHaveBeenCalledOnce();
    expect(fixture.create.mock.results[0]!.value.hidden).toBe(true);
    fixture.notice.finish(); fixture.notice.start();
    expect(fixture.create).toHaveBeenCalledTimes(2);
    fixture.notice.dispose();
    expect(fixture.create.mock.results[1]!.value.hidden).toBe(true);
    fixture.notice.update('Delayed result'); fixture.notice.start(); fixture.notice.sync();
    expect(fixture.create).toHaveBeenCalledTimes(2);
  });
});
