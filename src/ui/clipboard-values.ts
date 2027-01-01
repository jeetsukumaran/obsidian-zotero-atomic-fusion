import { clipboard } from '@electron/remote';

/** Copy newline-separated values, preserving existing clipboard text when appending. */
export async function writeClipboardValues(values: string[], append: boolean): Promise<void> {
  const text = values.filter(value => value.length > 0).join('\n');
  if (!text) return;
  const previous = append ? await clipboard.readText() : '';
  clipboard.writeText(previous + (previous && !previous.endsWith('\n') ? '\n' : '') + text);
}

