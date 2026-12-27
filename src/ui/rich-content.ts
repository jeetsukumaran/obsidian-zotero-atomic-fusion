import { RichContentRenderer } from '../rich-content';
import { sanitizeHTMLToDom } from 'obsidian';

/** The only DOM insertion point for generated Markdown and math markup. */
export function renderRichContent(container: HTMLElement, source: string, renderer: RichContentRenderer, enabled = true): void {
  container.classList.toggle('zaf-rich-content', enabled);
  container.classList.toggle('zaf-literal-content', !enabled);
  if (!enabled) { container.textContent = source; return; }
  try {
    container.replaceChildren(sanitizeHTMLToDom(renderer.render(source)));
  } catch (error) {
    container.textContent = source;
    container.classList.remove('zaf-rich-content');
    container.classList.add('zaf-literal-content');
    container.title = `Could not render Markdown: ${error instanceof Error ? error.message : String(error)}`;
  }
}
