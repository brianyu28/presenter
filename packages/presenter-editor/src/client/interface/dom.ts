export type Child = Node | string | null | false;

/** Creates an element, with properties to set on it and what to put inside it. */
export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], "style">> = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children.filter((child): child is Node | string => !!child));
  return element;
}

export function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("input, select, textarea, [contenteditable]") !== null
  );
}

/**
 * Copies text, and returns whether it was copied. It's copied right away the old way first, which
 * works in a click even in browsers that don't allow the clipboard to be written to otherwise.
 */
export async function copyText(text: string): Promise<boolean> {
  const focused = document.activeElement;
  const field = createElement("textarea", { value: text, readOnly: true });
  field.style.cssText = "position: fixed; opacity: 0; pointer-events: none";
  document.body.append(field);
  field.select();
  const isCopied = document.execCommand("copy");
  field.remove();
  if (focused instanceof HTMLElement) {
    focused.focus({ preventScroll: true });
  }
  return (
    isCopied ||
    navigator.clipboard?.writeText(text).then(
      () => true,
      () => false,
    ) ||
    false
  );
}
