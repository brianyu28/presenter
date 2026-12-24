import { getObjectDefinition, isComputedObject } from "../../../../computed/defineObject";
import { getSettledObject } from "../../../../computed/transitions";
import type { Text } from "../../../../objects/Text";
import { getParagraphOpacity } from "../../../../text/getParagraphOpacity";
import { getTextContent } from "../../../../text/getTextContent";
import { getUnitsLength } from "../../../../text/getTextContentLength";
import { getTextLines } from "../../../../text/getTextLines";
import { ObjectType } from "../../../../types/ObjectType";
import { Slide } from "../../../../types/Slide";
import { SlideObject } from "../../../../types/SlideObject";
import { getObjectChildren } from "../../../../utils/presentation/getObjectChildren";

export function createAccessibleDescriptionElement(presentationTitle: string): HTMLDivElement {
  const element = document.createElement("div");
  // Treat the element as a live region so that screen readers announce changes to its content
  element.setAttribute("role", "status");
  element.setAttribute("aria-label", presentationTitle);
  element.setAttribute("aria-atomic", "true");

  // Hide visually without removing the element from the accessibility tree
  Object.assign(element.style, {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    // Selecting everything on the page would copy it
    userSelect: "none",
    webkitUserSelect: "none",
  });

  return element;
}

export function getAccessibleDescription(
  slide: Slide,
  objectState: Map<SlideObject, SlideObject>,
): string {
  const descriptions = describeObjects(slide.objects, (object) => objectState.get(object));
  return [...(slide.description ? [slide.description] : []), ...descriptions].join("\n");
}

/** Describes objects, and what's in them, leaving out any that can't be seen. */
export function describeObjects(
  objects: readonly SlideObject[],
  getCurrentObject: (object: SlideObject) => SlideObject | undefined,
): string[] {
  const descriptions: string[] = [];
  const describedObjects = new Set<SlideObject>();

  function addObjectDescriptions(object: SlideObject, parentOpacity: number): void {
    const currentObject = getCurrentObject(object);
    if (currentObject === undefined || describedObjects.has(object)) {
      return;
    }

    const effectiveOpacity = parentOpacity * currentObject.opacity;
    if (!isVisible(currentObject, effectiveOpacity)) {
      return;
    }
    describedObjects.add(object);

    const description = getObjectDescription(currentObject);
    if (description) {
      descriptions.push(description);
    }
    if (currentObject.description === null && isDescribedWhole(currentObject)) {
      return;
    }

    for (const childObject of getObjectChildren(currentObject)) {
      addObjectDescriptions(childObject, effectiveOpacity);
    }
  }

  for (const object of objects) {
    addObjectDescriptions(object, 1);
  }
  return descriptions;
}

function isVisible(object: SlideObject, opacity: number): boolean {
  return opacity !== 0 && (!("drawn" in object) || object.drawn !== 0);
}

/** Whether an object's definition describes it, along with everything in it. */
function isDescribedWhole(object: SlideObject): boolean {
  return isComputedObject(object) && getObjectDefinition(object).describe !== undefined;
}

function getObjectDescription(object: SlideObject): string | null {
  if (object.description !== null) {
    return object.description;
  }
  if (isComputedObject(object)) {
    return getObjectDefinition(object).describe?.(getSettledObject(object)) ?? null;
  }
  return isTextObject(object) ? getTextDescription(object) : null;
}

function isTextObject(object: SlideObject): object is Text {
  return object.objectType === ObjectType.TEXT;
}

function getTextDescription(text: Text): string {
  let remainingLength = text.length;

  return getTextLines(getTextContent(text))
    .flatMap(({ marker, paragraph, units }) => {
      // Paragraphs that are fading in are described, so that they're read out as soon as they appear
      if (getParagraphOpacity(text.paragraphs, paragraph) === 0) {
        remainingLength = remainingLength === null ? null : remainingLength - getUnitsLength(units);
        return [];
      }
      // Markers appear along with the first character after them
      const isMarkerVisible = marker !== null && (remainingLength === null || remainingLength > 0);

      const lineText = units
        .map((unit) => {
          if (remainingLength === null) {
            return unit.text;
          }
          if (remainingLength <= 0) {
            return "";
          }

          const visibleText = unit.text.slice(0, remainingLength);
          remainingLength -= visibleText.length;
          return visibleText;
        })
        .join("");
      return [isMarkerVisible ? `${marker.text} ${lineText}` : lineText];
    })
    .join("\n");
}

export function updateAccessibleDescription(element: HTMLElement, description: string): void {
  if (element.textContent !== description) {
    element.textContent = description;
  }
}
