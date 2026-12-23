import { getAnimationParts, type Presentation, type Slide, type SlideObject } from "presenter";

/** The type of animation that only waits, so doesn't have an object. */
type Animation = Exclude<Slide["animations"][number], unknown[]>;
export type ObjectAnimation = Extract<Animation, { object: SlideObject }>;

/** Where an object is in a presentation, which stays the same when its properties are edited. */
export interface ObjectPath {
  readonly slideIndex: number;
  readonly childIndices: number[];
}

/** Returns text that's the same for paths to the same place, to compare them or use as a key. */
export function getPathKey({ childIndices, slideIndex }: ObjectPath): string {
  return `${slideIndex}:${childIndices.join()}`;
}

/** Returns the path to another object in the same list. */
export function getSiblingPath(
  { childIndices, slideIndex }: ObjectPath,
  index: number,
): ObjectPath {
  return { slideIndex, childIndices: [...childIndices.slice(0, -1), index] };
}

/** Whether two paths are to objects in the same list. */
export function areSiblings(path: ObjectPath, other: ObjectPath): boolean {
  return isSamePath(getSiblingPath(path, 0), getSiblingPath(other, 0));
}

export function isSamePath(
  path: ObjectPath | null | undefined,
  other: ObjectPath | null | undefined,
): boolean {
  return path != null && other != null && getPathKey(path) === getPathKey(other);
}

/** Whatever gives a property its current value: the object itself, or an animation that set it. */
export interface Holder {
  readonly source: SlideObject | ObjectAnimation;
  readonly props: Record<string, unknown>;
  readonly isAnimation: boolean;
}

export function getChildren(object: SlideObject): SlideObject[] {
  return Object.values(object).flatMap(getSlideObjects);
}

function getSlideObjects(value: unknown): SlideObject[] {
  if (Array.isArray(value)) {
    return value.flatMap(getListedObjects);
  }
  return isSlideObject(value) ? [value] : [];
}

/** Returns the objects that an item of a list is or holds, like one of a table's rows. */
function getListedObjects(item: unknown): SlideObject[] {
  const isHolder =
    typeof item === "object" && item !== null && !Array.isArray(item) && !isSlideObject(item);
  return isHolder ? Object.values(item).flatMap(getSlideObjects) : getSlideObjects(item);
}

function isSlideObject(value: unknown): value is SlideObject {
  return typeof value === "object" && value !== null && "objectType" in value;
}

export function getObjectAtPath(
  presentation: Presentation,
  { childIndices, slideIndex }: ObjectPath,
): SlideObject | null {
  let siblings = presentation.slides[slideIndex]?.objects ?? [];
  let object: SlideObject | null = null;
  for (const index of childIndices) {
    object = siblings[index] ?? null;
    if (object === null) {
      return null;
    }
    siblings = getChildren(object);
  }
  return object;
}

/** Returns the path to an object, given the objects that contain it, starting with the outermost. */
export function getPathToObject(
  slide: Slide,
  slideIndex: number,
  ancestry: SlideObject[],
): ObjectPath | null {
  let siblings = slide.objects;
  const childIndices: number[] = [];
  for (const object of ancestry) {
    const index = siblings.indexOf(object);
    if (index === -1) {
      return null;
    }
    childIndices.push(index);
    siblings = getChildren(object);
  }
  return { slideIndex, childIndices };
}

/** Returns an object after everything that contains it, starting with the outermost. */
export function findAncestry(siblings: SlideObject[], object: SlideObject): SlideObject[] | null {
  for (const sibling of siblings) {
    const ancestry = sibling === object ? [] : findAncestry(getChildren(sibling), object);
    if (ancestry !== null) {
      return [sibling, ...ancestry];
    }
  }
  return null;
}

/** Returns the animations of an object, in the order that they happen. */
export function getAnimations(slide: Slide, object: SlideObject): ObjectAnimation[] {
  return getAnimationParts(slide.animations).filter(
    (animation): animation is ObjectAnimation =>
      "object" in animation && animation.object === object,
  );
}

/**
 * Returns what gives an object's property its value, after a number of a slide's builds. Text that
 * an animation gives an object replaces its number, so that's what gives its `value` then.
 */
export function getHolder(
  slide: Slide,
  buildIndex: number,
  object: SlideObject,
  key: string,
): Holder {
  const isTextValue = key === "value" && object.objectType === "Text";
  const animation = getAnimationParts(slide.animations.slice(0, buildIndex)).findLast(
    (candidate): candidate is ObjectAnimation =>
      "object" in candidate &&
      candidate.object === object &&
      (key in candidate.props || (isTextValue && "text" in candidate.props)),
  );
  return animation === undefined
    ? { source: object, props: object as unknown as Record<string, unknown>, isAnimation: false }
    : { source: animation, props: animation.props, isAnimation: true };
}

/** Returns the value that something gives a property, which is null for a number that it replaces. */
export function getHeldValue({ props }: Holder, key: string): unknown {
  // Properties that objects don't always have
  const isMissing = !(key in props) && ((key === "value" && "text" in props) || key === "key");
  return isMissing ? null : props[key];
}

/** Returns a name for an object, including what it says if there's any text in it. */
export function getLabel(name: string, content: unknown): string {
  const text = getFirstText(content)?.trim();
  if (!text) {
    return name;
  }
  const excerpt = text.length > 28 ? `${text.slice(0, 28)}…` : text;
  return `${name} “${excerpt}”`;
}

/** Returns the first line of text that has something in it, including all of its styled parts. */
function getFirstText(content: unknown): string | null {
  return (
    getAllText(content)
      .split("\n")
      .find((line) => line.trim() !== "") ?? null
  );
}

/** Returns all of the text in text content, with lines and paragraphs on lines of their own. */
function getAllText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    // A list of lists is lines, while a list of strings and units is one line
    const isLines = content.some((part) => Array.isArray(part) || isParagraph(part));
    return content.map(getAllText).join(isLines ? "\n" : "");
  }
  if (typeof content !== "object" || content === null) {
    return "";
  }
  return "text" in content
    ? getAllText(content.text)
    : Object.values(content).filter(Array.isArray).map(getAllText).join("\n");
}

function isParagraph(part: unknown): boolean {
  return typeof part === "object" && part !== null && !Array.isArray(part) && !("text" in part);
}

/** Returns the objects in the same list as the one at a path, including it. */
export function getSiblingsAtPath(
  presentation: Presentation,
  { childIndices, slideIndex }: ObjectPath,
): SlideObject[] {
  const parentIndices = childIndices.slice(0, -1);
  if (parentIndices.length === 0) {
    return presentation.slides[slideIndex]?.objects ?? [];
  }
  const parent = getObjectAtPath(presentation, { slideIndex, childIndices: parentIndices });
  return parent === null ? [] : getChildren(parent);
}
