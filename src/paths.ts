function cleanFilepathComponent(value: unknown, maxLength: number | null = null): string {
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- The filename filter accepts custom stringifiable Liquid values such as ReferenceDate.
  let text = String(value ?? '').normalize('NFC').trim()
    // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
    .replace(/[<>:"/\\|?*~\x00-\x1f\x7f#[\]^]+/g, '-')
    .replace(/^[.\s-]+|[.\s]+$/g, '');
  if (maxLength !== null) text = trimBytes(text, maxLength).replace(/[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(text)) text = `_${text}`;
  text ||= 'untitled';
  return maxLength === null ? text : trimBytes(text, maxLength);
}

function trimBytes(text: string, maxLength: number): string {
  const encoder = new TextEncoder();
  let length = 0;
  let clipped = '';
  for (const character of text) {
    length += encoder.encode(character).length;
    if (length > maxLength) break;
    clipped += character;
  }
  return clipped;
}

function filenameByteLimit(value: number): number {
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('The filename byte limit must be a positive integer.');
  return limit;
}

function normalizePathSeparators(path: string): string {
  return path.replace(/[/\\]+/g, '/');
}

/** Sanitize one filename; null leaves byte limiting to the final destination. */
export function sanitizeFilename(value: unknown, maxLength: number | null = 80): string {
  return cleanFilepathComponent(value, maxLength === null ? null : filenameByteLimit(maxLength));
}

/** Sanitize each path component, preserving separators and limiting each component's UTF-8 bytes. */
export function sanitizeFilepath(value: unknown, maxLength = 80): string {
  const limit = filenameByteLimit(maxLength);
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- The filename filter accepts custom stringifiable Liquid values such as ReferenceDate.
  const path = normalizePathSeparators(String(value ?? '').trim());
  if (!path) return cleanFilepathComponent('', limit);
  return path.split('/').map(part => part ? cleanFilepathComponent(part, limit) : '').join('/');
}

/** Leading '/' is vault-rooted. Reject traversal before any sanitization. */
export function resolveVaultPath(rendered: string, base = '', extension = '', maxFilenameLength: number | null = null, autoSanitize = true): string {
  const invalid = (message: string): never => {
    throw new Error(`${message} Rendered path: ${JSON.stringify(rendered)}; base directory: ${JSON.stringify(base)}.`);
  };
  const rawPath = rendered.trim();
  if (/^[a-z]:/i.test(rawPath) || rawPath.startsWith('\\\\') || rawPath.includes('\0')) {
    invalid('Use vault paths, not operating-system paths.');
  }
  const path = normalizePathSeparators(rawPath);
  if (!path || path === '/') invalid('The path template rendered an empty filename or folder.');
  const joined = normalizePathSeparators(path.startsWith('/') ? path.slice(1) : [base.trim(), path].filter(Boolean).join('/'));
  const parts = joined.split('/');
  if (parts.some(part => part.trim() === '..' || part.trim() === '.')) {
    invalid('Paths cannot traverse parent folders or contain dot segments.');
  }
  if (parts.some(part => !part)) invalid(path.endsWith('/')
    ? 'The filename template or expression ends with a folder separator, leaving an empty filename. Use sanitizeFilename for text that must stay in one filename component.'
    : 'Paths cannot contain empty folder names. Check the base directory and filename template or expression.');
  const cleaned = parts.map(part => {
    const clean = cleanFilepathComponent(part);
    if (!autoSanitize && clean !== part) invalid(`Invalid filename or folder: ${part}. Enable Auto-sanitize result or update the template.`);
    return autoSanitize ? clean : part;
  });
  let filename = cleaned.pop()!;
  if (extension && !filename.toLowerCase().endsWith(`.${extension.toLowerCase()}`)) filename += `.${extension}`;
  if (maxFilenameLength !== null) {
    if (!Number.isSafeInteger(maxFilenameLength) || maxFilenameLength < 1) invalid('Maximum filename length must be a positive integer or left blank.');
    const suffix = extension ? filename.slice(-extension.length - 1) : '';
    const remaining = maxFilenameLength - new TextEncoder().encode(suffix).length;
    const stem = trimBytes(filename.slice(0, filename.length - suffix.length), remaining).replace(/[.\s]+$/g, '');
    if (!stem) invalid(`Maximum filename length (${maxFilenameLength}) is too small to preserve the extension and a filename character.`);
    filename = stem + suffix;
  }
  return [...cleaned, filename].join('/');
}

export function resolveVaultFolder(rendered: string, autoSanitize = true): string {
  const path = rendered.trim().replace(/[/\\]+$/g, '');
  return path ? resolveVaultPath(path, '', '', null, autoSanitize) : '';
}

/** Template lookup never rewrites a filename: invalid or missing paths fail. */
export function templatePath(path: string): string {
  // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
  if (/^[a-z]:/i.test(path) || /[\\\x00-\x1f]/.test(path)) {
    throw new Error('Template paths must name a file inside the vault.');
  }
  const parts: string[] = [];
  for (const part of path.replace(/^\//, '').split('/')) {
    if (part === '.') continue;
    if (part === '..') {
      if (!parts.length) throw new Error('Template paths cannot escape the vault.');
      parts.pop();
    } else {
      if (!part || part.startsWith('.')) throw new Error('Template paths must name a visible file inside the vault.');
      parts.push(part);
    }
  }
  if (!parts.length) throw new Error('Template paths must name a file inside the vault.');
  return parts.join('/');
}
