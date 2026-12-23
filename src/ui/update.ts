import { Child, getDescription, h, listen } from "./dom";

/**
 * Makes an element's children match new ones, changing the elements that are already there rather
 * than replacing them, so that a tap, focus or something half typed survives an update. Children
 * match by `key`, or by tag for ones without. One that's already in the element, like a card that
 * updates itself, stays as it is.
 */
export function update(parent: Element, ...children: Child[]): void {
  const focused = document.activeElement;
  updateChildren(parent, flatten(children));
  // Moving an element takes its focus away
  if (
    focused instanceof HTMLElement &&
    focused !== document.activeElement &&
    parent.contains(focused)
  ) {
    focused.focus({ preventScroll: true });
  }
}

/**
 * Puts an element that's kept between draws, with `key` and `keep`, inside a new one for `update`.
 * Adding it there directly would take it out of the page, and its focus with it, so this gives a
 * stand-in that `update` matches with the one that's already there.
 */
export function place(element: HTMLElement): HTMLElement {
  return element.isConnected
    ? h(element.localName as keyof HTMLElementTagNameMap, {
        key: getDescription(element)?.key ?? null,
        keep: true,
      })
    : element;
}

function flatten(children: readonly Child[]): Node[] {
  return children.flatMap((child): Node[] => {
    if (child === null || child === undefined || child === false) {
      return [];
    }
    if (Array.isArray(child)) {
      return flatten(child);
    }
    return [child instanceof Node ? child : document.createTextNode(String(child))];
  });
}

/** What a node matches by, or `null` if only itself. */
function getMatchName(node: Node): string | null {
  const { key = null, keep = false } = getDescription(node) ?? {};
  return key === null && keep ? null : `${node.nodeName}:${key ?? ""}`;
}

function updateChildren(parent: Element, wanted: readonly Node[]): void {
  const existing = Array.from(parent.childNodes) as Node[];
  const staying = new Set(wanted.filter((node) => node.parentNode === parent));
  const candidates = new Map<string, Node[]>();
  for (const node of existing) {
    const name = staying.has(node) ? null : getMatchName(node);
    if (name !== null) {
      candidates.set(name, [...(candidates.get(name) ?? []), node]);
    }
  }

  const result = wanted.map((node) => {
    const name = staying.has(node) ? null : getMatchName(node);
    const match = name === null ? undefined : candidates.get(name)?.shift();
    if (match === undefined) {
      return node;
    }
    updateNode(match, node);
    return match;
  });

  const kept = new Set(result);
  for (const node of existing) {
    if (!kept.has(node)) {
      parent.removeChild(node);
    }
  }
  let next = parent.firstChild;
  for (const node of result) {
    if (next !== null && node === next.nextSibling) {
      // The one before it moved down, so move only that, rather than everything after it
      parent.appendChild(next);
      next = node as ChildNode;
    }
    if (node === next) {
      next = node.nextSibling;
    } else {
      parent.insertBefore(node, next);
    }
  }
}

function updateNode(node: Node, wanted: Node): void {
  if (!(node instanceof Element) || !(wanted instanceof Element)) {
    if (node.nodeValue !== wanted.nodeValue) {
      node.nodeValue = wanted.nodeValue;
    }
    return;
  }
  const description = getDescription(node);
  if (description?.keep === true) {
    return;
  }

  for (const name of node.getAttributeNames()) {
    if (!wanted.hasAttribute(name)) {
      node.removeAttribute(name);
    }
  }
  for (const name of wanted.getAttributeNames()) {
    const value = wanted.getAttribute(name) ?? "";
    if (node.getAttribute(name) !== value) {
      node.setAttribute(name, value);
    }
  }

  const next = getDescription(wanted);
  if (description !== undefined && next !== undefined) {
    description.handlers = next.handlers;
    listen(node);
    for (const [name, value] of Object.entries(next.typed)) {
      if (value !== description.typed[name]) {
        (node as any)[name] = value;
      }
    }
    description.typed = next.typed;
  }
  updateChildren(node, Array.from(wanted.childNodes));
}
