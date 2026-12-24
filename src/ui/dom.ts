/**
 * A small helper for building elements. Text goes in through text nodes, never as HTML, so that
 * anything the audience or presenter typed is shown as it is.
 */

export type Child = Node | string | number | null | undefined | false | readonly Child[];

type Handler = (event: any) => void;

export type Props = {
  readonly class?: string | undefined;
  readonly key?: string | null;
  readonly keep?: boolean;
  readonly [name: string]: unknown;
};

/** Properties that would parse HTML, which are never set. */
const UNSAFE = new Set(["innerHTML", "outerHTML", "srcdoc"]);

/** Properties that people change by typing or tapping, so `update` leaves them unless they're new. */
const TYPED: ReadonlySet<string> = new Set(["value", "checked", "selected"]);

/** What `h` was told about an element, for `update` to compare. */
export interface Description {
  readonly key: string | null;
  readonly keep: boolean;
  handlers: Record<string, Handler>;
  typed: Record<string, unknown>;
  readonly listening: Set<string>;
}

const descriptions = new WeakMap<Node, Description>();

export function getDescription(node: Node): Description | undefined {
  return descriptions.get(node);
}

/**
 * Creates an element. `on…` props add listeners, props the element has (like `value` or
 * `disabled`) are set as properties, and the rest become attributes; `null`, `undefined` and
 * `false` skip an attribute.
 *
 * Two props are for `update`: `key` names an element among its siblings, and `keep` marks one that
 * looks after itself, which `update` can move or remove but never changes.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const { key = null, keep = false, ...rest } = props ?? {};
  const element = document.createElement(tag);
  const description: Description = {
    key,
    keep,
    handlers: {},
    typed: {},
    listening: new Set(),
  };
  descriptions.set(element, description);

  for (const [name, value] of Object.entries(rest)) {
    if (value === null || value === undefined || UNSAFE.has(name)) {
      continue;
    }
    const current = (element as any)[name];
    if (name === "class") {
      element.className = String(value);
    } else if (name.startsWith("on") && typeof value === "function") {
      description.handlers[name.slice(2)] = value as Handler;
    } else if (value === false && typeof current !== "boolean") {
      continue;
    } else if (name in element && !name.includes("-")) {
      (element as any)[name] = value;
    } else {
      element.setAttribute(name, value === true ? "" : String(value));
    }
    if (TYPED.has(name)) {
      description.typed[name] = value;
    }
  }
  listen(element);
  append(element, children);
  return element;
}

/** Listens for the events an element has handlers for, which `update` can replace later. */
export function listen(element: Element): void {
  const description = descriptions.get(element);
  if (description === undefined) {
    return;
  }
  for (const type of Object.keys(description.handlers)) {
    if (!description.listening.has(type)) {
      description.listening.add(type);
      element.addEventListener(type, (event) => description.handlers[type]?.(event));
    }
  }
}

/** Appends children, skipping empty ones and flattening arrays. */
export function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (Array.isArray(child)) {
      append(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/** Replaces an element's children. */
export function replace(parent: Element, ...children: Child[]): void {
  parent.replaceChildren();
  append(parent, children);
}

const SVG = "http://www.w3.org/2000/svg";

/** Paths for the pages' icons, drawn on a 24-unit grid with round strokes. */
export const ICONS = {
  up: "M12 19V5M5 12l7-7 7 7",
  down: "M12 5v14M19 12l-7 7-7-7",
  left: "M15 18l-6-6 6-6",
  right: "M9 18l6-6-6-6",
  check: "M5 12.5l4.5 4.5L19 7",
  close: "M6 6l12 12M18 6L6 18",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5",
  people:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 19.5c1.2-3 3.6-4.5 6.5-4.5s5.3 1.5 6.5 4.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 15.3c1.6.6 2.8 2 3.5 4.2",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  play: "M7 5l12 7-12 7z",
  pause: "M8 5v14M16 5v14",
  reset: "M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5",
  copy: "M9 9h10v10H9zM5 15V5h10",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  sliders:
    "M4 8h9M17 8h3M4 16h3M11 16h9M13 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM7 16a2 2 0 1 0 4 0 2 2 0 0 0-4 0z",
  slides: "M3 4h18v11H3zM3 20h4M10 20h4M17 20h4",
  chart: "M5 20V11M12 20V4M19 20v-7",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z",
} as const;

/** Creates an icon, which screen readers skip. */
export function icon(name: keyof typeof ICONS, className: string = "icon"): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name]);
  svg.appendChild(path);
  return svg;
}

/** Reads from localStorage, or sessionStorage, either of which can throw in private modes. */
export function load(key: string, session: boolean = false): string | null {
  try {
    return (session ? sessionStorage : localStorage).getItem(key);
  } catch {
    return null;
  }
}

export function save(key: string, value: string | null, session: boolean = false): void {
  try {
    const storage = session ? sessionStorage : localStorage;
    if (value === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, value);
    }
  } catch {
    // Not saved, which only matters after a reload
  }
}

/** Whether the viewer asked for less motion. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Like "1 room" or "2,000 rooms". */
export function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}
