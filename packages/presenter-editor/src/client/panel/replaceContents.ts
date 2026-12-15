/** What can have the keyboard's focus in a panel. */
const CONTROLS = "a, button, input, select, textarea, summary, [contenteditable]";

/**
 * Replaces everything in a panel with a newer version of it, without it seeming to go anywhere:
 * sections stay open, it stays scrolled to the same place, and the same control has the focus.
 */
export function replaceContents(panel: HTMLElement, children: HTMLElement[]): void {
  const openNames = getSections(panel)
    .filter(({ open }) => open)
    .map(getSectionName);
  const { scrollTop } = panel;
  const restoreFocus = saveFocus(panel);
  panel.replaceChildren(...children);
  for (const section of getSections(panel)) {
    section.open ||= openNames.includes(getSectionName(section));
  }
  panel.scrollTop = scrollTop;
  restoreFocus();
}

function getSections(panel: HTMLElement): HTMLDetailsElement[] {
  return [...panel.querySelectorAll("details")];
}

function getSectionName(section: HTMLElement): string | null | undefined {
  return section.firstElementChild?.textContent;
}

/** Remembers which control has the focus, and returns a function that focuses the new one like it. */
function saveFocus(panel: HTMLElement): () => void {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !panel.contains(focused)) {
    return () => {};
  }
  const findSimilar = () =>
    [...panel.querySelectorAll<HTMLElement>(CONTROLS)].filter(
      (control) => control.tagName === focused.tagName && getName(control) === getName(focused),
    );
  const index = findSimilar().indexOf(focused);
  return () => {
    const control = findSimilar()[index];
    control?.focus({ preventScroll: true });
    if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
      const { selectionEnd, selectionStart, value } = focused as HTMLInputElement;
      if (selectionStart !== null && value === control.value) {
        control.setSelectionRange(selectionStart, selectionEnd);
      } else {
        control.select();
      }
    }
  };
}

function getName(control: HTMLElement): string | null {
  return control.ariaLabel ?? control.textContent;
}
