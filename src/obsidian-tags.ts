/** Convert to a conservative subset of Obsidian tag characters, preserving nesting. */
export function obsidianTagNames(names: string[]): string[] {
  const result = new Map<string, string>();
  for (const name of names) {
    let obsidianTag = name.trim().replace(/^#+/, '');
    obsidianTag = obsidianTag.replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d_/-]+/gu,
      (match, offset: number, original: string) => offset === 0 || offset + match.length === original.length ? '' : '-')
      .replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
    if (!obsidianTag) continue;
    if (/^\p{N}+$/u.test(obsidianTag)) obsidianTag = `tag-${obsidianTag}`;
    const key = obsidianTag.toLowerCase();
    if (!result.has(key)) result.set(key, obsidianTag);
  }
  return [...result.values()];
}

