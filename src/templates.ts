import { setTimeout as delay } from 'node:timers/promises';
import { scalarText } from './scalar-text';
import { Context, filters, Liquid, toPromise, toValue } from 'liquidjs';
import { listItems, propertyText, propertyValue, validateBacklinkProperty } from './properties';
import { TemplateValue } from './template-value';
import { AnnotationContentEmitter, combinedHighlightImageComment, type AnnotationContent } from './annotation-content';
import { liquidDate } from './reference-date';
import { PropertyOutput, PropertyProcessing } from './property-processing';
import { commentDestination, annotationDestination, noteTemplateScope, prepareAnnotation, citationNoteDestination, referenceContext } from './note-destinations';
import { resolveVaultFolder, resolveVaultPath, sanitizeFilename, sanitizeFilepath, templatePath } from './paths';
import { isObject, propertyName, stringValue, type CommentContext, type AnnotationContext, type Json, type NoteLinkContext, type NoteProperty, type Settings, type TemplateKind, type TemplateSource, type VaultStore } from './types';

/** Supply the citation-key fallback uniformly to text, files, and typed values. */
function templateVariables(context: object): object {
  if (!('reference' in context) || !isObject(context.reference)) return context;
  return { sourceKey: stringValue(context.reference.citationKey) || stringValue(context.reference.key), ...context };
}

export class Templates {
  private readonly liquid: Liquid;
  private readonly parsed = new Map<string, ReturnType<Liquid['parse']>>();

  constructor(private readonly vault: VaultStore, private readonly settings?: Settings) {
    this.liquid = new Liquid({
      strictFilters: true, strictVariables: false, ownPropertyOnly: true,
      root: [''], extname: '.md', cache: false,
      parseLimit: 1_000_000, renderLimit: 5_000, memoryLimit: 20_000_000,
      fs: {
        exists: async path => vault.exists(templatePath(path)),
        existsSync: path => vault.exists(templatePath(path)),
        readFile: path => vault.read(templatePath(path)),
        readFileSync: () => { throw new Error('Vault templates require asynchronous rendering.'); },
        resolve: (directory, file, extension) => {
          const path = file.startsWith('/') ? file.slice(1) : [directory, file].filter(Boolean).join('/');
          const resolved = templatePath(path);
          return /\.[^/]+$/.test(resolved) ? resolved : `${resolved}${extension}`;
        },
        dirname: file => file.slice(0, Math.max(0, file.lastIndexOf('/'))),
        contains: async (_, path) => { templatePath(path); return true; },
        containsSync: (_, path) => { templatePath(path); return true; },
        sep: '/',
      },
    });
    this.liquid.registerFilter('sanitizeFilepath', sanitizeFilepath);
    this.liquid.registerFilter('sanitizeFilename', (value: unknown, maxLength?: unknown) => {
      const limit: unknown = toValue(maxLength);
      return sanitizeFilename(value, limit === null ? null : limit === undefined ? undefined : Number(limit));
    });
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Template filters accept custom stringifiable values, including ReferenceDate.
    this.liquid.registerFilter('clip', (value: unknown, size = 80) => Array.from(String(value ?? '')).slice(0, Math.max(0, Number(size))).join('').trim());
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Preserve custom Liquid value stringification and array composition.
    this.liquid.registerFilter('single_line', (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim());
    this.liquid.registerFilter('blockquote', (value: unknown, depth = 1) => {
      const prefix = '> '.repeat(Math.min(8, Math.max(1, Number(depth))));
      // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Preserve custom Liquid value stringification and array composition.
      return String(value ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => `${prefix}${line}`).join('\n');
    });
    this.liquid.registerFilter('json', (value: unknown) => JSON.stringify(value ?? null));
    this.liquid.registerFilter('image_embed', (value: unknown, width?: number) => {
      if (value == null) return '';
      if (!isObject(value) || typeof value.path !== 'string' || !value.path || /[\r\n[\]|]/u.test(value.path)) {
        throw new Error('image_embed requires an image object with a vault-relative path.');
      }
      if (width !== undefined && (!Number.isSafeInteger(width) || width < 1)) throw new Error('image_embed width must be a positive integer.');
      return `![[${value.path}${width === undefined ? '' : `|${width}`}]]`;
    });
    const dateFilter = filters.date;
    if (typeof dateFilter !== 'function') throw new Error('Liquid date filter is unavailable.');
    this.liquid.registerFilter('date', function (value: unknown, format?: string, timezoneOffset?: number | string) {
      if (isObject(value) && value.kind === 'text') return liquidDate(value);
      const result: unknown = dateFilter.call(this, liquidDate(value), format, timezoneOffset);
      return result;
    });
  }

  async prepare(context: AnnotationContext, settings: Settings): Promise<AnnotationContext> {
    return prepareAnnotation(this.destinationRenderer, settings, context);
  }

  async prepareAll(contexts: AnnotationContext[], settings: Settings): Promise<AnnotationContext[]> {
    const prepared: AnnotationContext[] = [];
    for (const context of contexts) {
      prepared.push(await this.prepare(context, settings));
      if (prepared.length % 100 === 0) await delay(0);
    }
    return prepared;
  }

  annotationDestination(context: AnnotationContext, settings: Settings, baseOverride?: string) {
    return annotationDestination(this.destinationRenderer, settings, context, baseOverride);
  }

  commentDestination(context: CommentContext, settings: Settings, baseOverride?: string) {
    return commentDestination(this.destinationRenderer, settings, context, baseOverride);
  }

  citationNoteDestination(context: NoteLinkContext, settings: Settings, baseOverride?: string) {
    return citationNoteDestination(this.destinationRenderer, settings, context, baseOverride);
  }

  async assetDirectory(context: AnnotationContext | CommentContext, settings: Settings, notePath: string): Promise<string> {
    if (settings.assetLocation === 'vault') {
      const reference = referenceContext(context);
      if (!reference) throw new Error('An asset directory requires a parent Reference.');
      const rendered = await this.renderTextTemplate('assetDirectory', settings, reference);
      return resolveVaultFolder(rendered, settings.assetDirectoryAutoSanitize);
    }
    const subdirectory = settings.assetSubdirectory.trim();
    if (!subdirectory || /^[/\\]/.test(subdirectory) || /^[a-z]:/i.test(subdirectory)) throw new Error('Enter a relative asset subdirectory.');
    const parent = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/')) : '';
    return resolveVaultPath(subdirectory, parent);
  }

  async assetDestination(context: AnnotationContext | CommentContext, settings: Settings, asset: { key: string; kind: string; extension: string }, notePath: string): Promise<string> {
    const directory = await this.assetDirectory(context, settings, notePath);
    const sourceKey = stringValue(context.reference.citationKey) || stringValue(context.reference.key) || context.zt.referenceKey;
    const filename = [sourceKey, context.zt.itemKey, asset.key].map(value => sanitizeFilename(value, null)).join('-');
    return resolveVaultPath(filename, directory, asset.extension, settings.maxFilenameLength);
  }

  private readonly destinationRenderer = {
    renderText: (template: string, scope: object) => this.renderTextRaw(template, scope),
    renderTextTemplate: (kind: TemplateKind, settings: Settings, scope: object) =>
      this.renderTextSourceRaw(settings[`${kind}Source`], settings[`${kind}Template`], settings[`${kind}TemplatePath`], scope),
  };

  private scope(context: object, settings = this.settings): object {
    let scope = context;
    if (settings && 'reference' in context && 'zt' in context && 'raw' in context && 'collections' in context) {
      scope = noteTemplateScope(this.destinationRenderer, settings, context as NoteLinkContext);
    }
    if ('annotation' in scope && isObject(scope.annotation)) {
      const { highlight, comment, hasImage } = scope.annotation;
      if (typeof highlight === 'string' && typeof comment === 'string' && typeof hasImage === 'boolean') {
        // Recreate text conversion after structuredClone, using the current annotation values.
        return { ...scope, annotation: { ...scope.annotation,
          combinedHighlightImageComment: combinedHighlightImageComment({ highlight, comment, hasImage }) } };
      }
    }
    return scope;
  }

  private parse(template: string): ReturnType<Liquid['parse']> {
    let parsed = this.parsed.get(template);
    if (!parsed) {
      parsed = this.liquid.parse(template);
      if (this.parsed.size >= 256) this.parsed.clear();
      this.parsed.set(template, parsed);
    }
    return parsed;
  }

  /** Bodies, paths, headings, text columns, and search fields compose text. */
  async renderText(template: string, context: object, settings = this.settings): Promise<string> {
    return this.renderTextRaw(template, this.scope(context, settings));
  }

  async renderBacklinkProperty(template: string, context: object, occupied: string[] = [],
    processing = new PropertyProcessing(this.settings?.propertyErrorPolicy)): Promise<string | undefined> {
    try {
      const name = await this.renderText(template, context);
      return name.trim() ? validateBacklinkProperty(name, occupied) : undefined;
    } catch (error) { await processing.failure(error, 'Backlink property name'); return undefined; }
  }

  private async renderTextRaw(template: string, context: object): Promise<string> {
    return String(await this.liquid.render(this.parse(template), templateVariables(context)));
  }

  /** Preserve list boundaries before converting individual items to display text. */
  async renderList(template: string, context: object, settings = this.settings): Promise<string[]> {
    return listItems(await this.renderValue(template, this.scope(context, settings))).map(value => value == null ? '' : scalarText(value));
  }

  async renderContent(template: string, context: object, settings = this.settings): Promise<AnnotationContent> {
    const output = new AnnotationContentEmitter();
    const scope = new Context(templateVariables(this.scope(context, settings)), { ...this.liquid.options, keepOutputType: true }, {}, { liquid: this.liquid });
    await toPromise(this.liquid.renderer.renderTemplates(this.parse(template), scope, output));
    return output.result();
  }

  /** Evaluate once, retaining values before the consumer's declared conversion. */
  private async renderValue(template: string, context: object): Promise<unknown> {
    const output = new TemplateValue();
    const scope = new Context(templateVariables(context), { ...this.liquid.options, keepOutputType: true }, {}, { liquid: this.liquid });
    await toPromise(this.liquid.renderer.renderTemplates(this.parse(template), scope, output));
    return output.result();
  }

  async renderTextTemplate(kind: TemplateKind, settings: Settings, context: object): Promise<string> {
    return this.renderTextSourceRaw(settings[`${kind}Source`], settings[`${kind}Template`], settings[`${kind}TemplatePath`], this.scope(context, settings));
  }

  async renderTextSource(source: TemplateSource, text: string, file: string, context: object): Promise<string> {
    return this.renderTextSourceRaw(source, text, file, this.scope(context));
  }

  private async renderTextSourceRaw(source: TemplateSource, text: string, file: string, context: object): Promise<string> {
    if (source === 'inline') return this.renderTextRaw(text, context);
    const path = templatePath(await this.renderTextRaw(file, context));
    return String(await this.liquid.renderFile(path, templateVariables(context)));
  }

  async renderProperties(mappings: NoteProperty[], context: object, settings = this.settings,
    processing = new PropertyProcessing(settings?.propertyErrorPolicy)): Promise<Record<string, Json>> {
    return (await this.renderPropertyRows(mappings, context, settings, processing)).values;
  }

  /** Render both fields before conversion, retaining resolved names for property update rules. */
  async renderPropertyRows(mappings: NoteProperty[], context: object, settings = this.settings,
    processing = new PropertyProcessing(settings?.propertyErrorPolicy), output = new PropertyOutput(), location = 'Property'): Promise<PropertyOutput> {
    context = this.scope(context, settings);
    for (const [index, property] of mappings.entries()) {
      try {
        const renderedName = await this.renderValue(property.name, context);
        if (renderedName == null || !propertyText(renderedName).trim()) continue;
        if (typeof renderedName === 'object') throw new Error('Property names must resolve to text, not a list or object.');
        const name = propertyName(propertyText(renderedName));
        const value = await this.renderValue(property.template, context);
        if (value == null || property.emptyValue === 'skip' && typeof value === 'string' && !value.trim()) continue;
        const resolved = { ...property, name };
        output.add(resolved, propertyValue(resolved, value));
      } catch (error) {
        await processing.failure(error, `${location} row ${index + 1} (${property.name || 'unnamed'})`);
      }
    }
    return output;
  }

  async noteProperties(kind: 'annotation' | 'citation' | 'comment', settings: Settings, context: NoteLinkContext,
    processing = new PropertyProcessing(settings.propertyErrorPolicy)): Promise<Record<string, Json>> {
    const properties = kind === 'comment' ? settings.commentProperties : kind === 'annotation' ? settings.properties : settings.citationNoteProperties;
    return this.renderProperties(properties, context, settings, processing);
  }

  async properties(settings: Settings, context: AnnotationContext,
    processing = new PropertyProcessing(settings.propertyErrorPolicy)): Promise<Record<string, Json>> {
    return this.noteProperties('annotation', settings, context, processing);
  }
}
