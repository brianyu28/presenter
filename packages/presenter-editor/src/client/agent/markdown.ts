import { Marked, type Tokens } from "marked";

/** Link protocols that are safe to follow from an agent's reply */
const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

function getSafeUrl(href: string): string | null {
  try {
    const url = new URL(href);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Markdown for what agents write, which can't add any HTML of its own to the page: tags are shown
 * as text, links only go to web pages, and pictures are links rather than loaded.
 */
const markdown = new Marked({
  async: false,
  breaks: true,
  gfm: true,
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag): string {
      const text = escapeHtml(token.text);
      return "block" in token && token.block ? `<p>${text.trim()}</p>\n` : text;
    },
    // Text after a tag like `<code>` is passed through as it is, since marked takes it as raw HTML
    text(token: Tokens.Text | Tokens.Escape): string | false {
      return "escaped" in token && token.escaped ? escapeHtml(token.text) : false;
    },
    link({ href, title, tokens }: Tokens.Link): string {
      const text = this.parser.parseInline(tokens);
      const url = getSafeUrl(href);
      if (url === null) {
        return text;
      }
      const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(url)}"${titleAttribute} target="_blank" rel="noreferrer">${text}</a>`;
    },
    image({ href, text }: Tokens.Image): string {
      const url = getSafeUrl(href);
      const label = escapeHtml(text || href);
      return url === null
        ? label
        : `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${label}</a>`;
    },
  },
});

/** Shows an agent's reply, written in Markdown, in an element. */
export function renderMarkdown(element: HTMLElement, source: string): void {
  element.innerHTML = markdown.parse(source) as string;
}
