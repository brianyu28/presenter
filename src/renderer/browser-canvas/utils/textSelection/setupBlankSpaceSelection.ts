/** On what the presentation is in, while text is being selected */
export const SELECTING_ATTRIBUTE = "data-presenter-selecting";

interface TextPosition {
  readonly node: Node;
  readonly offset: number;
}

/**
 * Selects the nearest text while the mouse is dragged over blank space, where browsers would jump
 * to the start of the slide. Browsers do the rest, like selecting whole words.
 */
export function setupBlankSpaceSelection(
  /** What the presentation is in, which is the page itself if the presentation fills it */
  element: HTMLElement,
  canvas: HTMLCanvasElement,
  /** Contains an element for each line of text, in the order that they're read */
  content: HTMLElement,
  signal: AbortSignal,
): void {
  setUserSelect(canvas, "none");

  const isText = (target: EventTarget | null) => content.contains(target as Node | null);
  let isDragging = false;
  let startedOnText = false;

  window.addEventListener(
    "mousedown",
    ({ button, clientX, clientY, ctrlKey, detail, shiftKey, target }) => {
      startedOnText = isText(target);
      isDragging =
        button === 0 &&
        !ctrlKey &&
        // Clicks go through the canvas when there's a web view under it
        (startedOnText || [canvas, canvas.parentElement, element].includes(target as HTMLElement));
      if (!isDragging) {
        return;
      }
      // There can be space around the slide too. Its text can still be selected.
      setUserSelect(element, "none");
      element.toggleAttribute(SELECTING_ATTRIBUTE, true);
      if (shiftKey) {
        return;
      }
      if (!startedOnText) {
        const start = findNearestText(content, clientX, clientY);
        window.getSelection()?.collapse(start?.node ?? null, start?.offset);
      } else if (detail === 1) {
        // Otherwise, text that's already selected would be dragged away as invisible text
        window.getSelection()?.removeAllRanges();
      }
    },
    { signal },
  );
  const stop = () => {
    setUserSelect(element, "");
    element.removeAttribute(SELECTING_ATTRIBUTE);
  };
  window.addEventListener("mouseup", stop, { signal });
  signal.addEventListener("abort", stop);
  window.addEventListener(
    "mousemove",
    ({ buttons, clientX, clientY, target }) => {
      const selection = window.getSelection();
      if (!isDragging || buttons !== 1 || !selection?.anchorNode) {
        return;
      }
      const end =
        startedOnText && isText(target) ? null : findNearestText(content, clientX, clientY);
      if (end !== null) {
        selection.extend(end.node, end.offset);
      }
    },
    { signal },
  );
}

function setUserSelect(element: HTMLElement, value: "none" | ""): void {
  element.style.setProperty("user-select", value);
  // Safari only has its own name for it
  element.style.setProperty("-webkit-user-select", value);
}

/** Returns the place in the text that's closest to a point on the page. */
function findNearestText(content: HTMLElement, x: number, y: number): TextPosition | null {
  const bounds = content.getBoundingClientRect();
  const slideToPage = new DOMMatrix()
    .translate(bounds.left, bounds.top)
    .scale(bounds.width / content.offsetWidth);

  let nearest: TextPosition | null = null;
  let nearestDistance = Infinity;
  for (const line of content.children as HTMLCollectionOf<HTMLElement>) {
    const lineToPage = slideToPage.multiply(new DOMMatrix(line.style.transform));
    const { offsetHeight: height, offsetWidth: width } = line;
    const pointer = lineToPage.inverse().transformPoint({ x, y });
    // Just inside the line, so that the page can be asked which character is there
    const closest = {
      x: Math.min(Math.max(pointer.x, 1), width - 1),
      y: Math.min(Math.max(pointer.y, 1), height - 1),
    };
    // Lines that are level with the pointer come before ones above or below it that are closer
    const distance =
      Math.hypot(closest.x - pointer.x, 4 * (closest.y - pointer.y)) *
      Math.hypot(lineToPage.a, lineToPage.b);
    if (distance >= nearestDistance) {
      continue;
    }
    nearestDistance = distance;
    const text = getTextAt(lineToPage.transformPoint(closest));
    // The last child is what separates the line from the next one, rather than text
    nearest =
      pointer.x <= 0
        ? { node: line, offset: 0 }
        : pointer.x < width && line.contains(text?.node ?? null)
          ? text
          : { node: line, offset: line.childNodes.length - 1 };
  }
  return nearest;
}

function getTextAt({ x, y }: DOMPoint): TextPosition | null {
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) {
    return { node: position.offsetNode, offset: position.offset };
  }
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}
