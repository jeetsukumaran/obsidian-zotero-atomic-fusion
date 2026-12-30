import type { GlobalFilters } from './types';

/** Commands update the master switch without changing individual filter groups. */
export function filterCommands(read: () => GlobalFilters, write: (settings: GlobalFilters) => Promise<void>) {
  return (['enable', 'disable', 'toggle'] as const).map(action => ({
    id: `${action}-all-filters`,
    name: `Filters: ${action[0]!.toUpperCase()}${action.slice(1)}`,
    callback: async (): Promise<void> => {
      const settings = structuredClone(read());
      settings.enabled = action === 'toggle' ? !settings.enabled : action === 'enable';
      await write(settings);
    },
  }));
}
