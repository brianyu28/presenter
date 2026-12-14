import type { Presentation, Slide, SlideObject } from "presenter";

/** The type of animation that only waits, so doesn't have an object. */
type Animation = Exclude<Slide["animations"][number], unknown[]>;
export type ObjectAnimation = Extract<Animation, { object: SlideObject }>;

/** Where an object is in a presentation, which stays the same when its properties are edited. */
export interface ObjectPath {
  readonly slideIndex: number;
  readonly childIndices: number[];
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
    return value.flatMap(getSlideObjects);
  }
  const isObject = typeof value === "object" && value !== null && "objectType" in value;
  return isObject ? [value as SlideObject] : [];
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

/** Returns what gives an object's property its value, after a number of a slide's builds. */
export function getHolder(
  slide: Slide,
  buildIndex: number,
  object: SlideObject,
  key: string,
): Holder {
  const animation = slide.animations
    .slice(0, buildIndex)
    .flat()
    .findLast(
      (candidate): candidate is ObjectAnimation =>
        "object" in candidate && candidate.object === object && key in candidate.props,
    );
  return animation === undefined
    ? { source: object, props: object as unknown as Record<string, unknown>, isAnimation: false }
    : { source: animation, props: animation.props, isAnimation: true };
}

/** Returns a name for an object, including what it says if it's text. */
export function getLabel(object: SlideObject, name: string = object.objectType): string {
  const text = getFirstText((object as { text?: unknown }).text)?.trim();
  if (!text) {
    return name;
  }
  const excerpt = text.length > 28 ? `${text.slice(0, 28)}…` : text;
  return `${name} “${excerpt}”`;
}

function getFirstText(content: unknown): string | null {
  if (typeof content === "string") {
    return content.trim() === "" ? null : content;
  }
  if (Array.isArray(content)) {
    return content.reduce<string | null>((text, part) => text ?? getFirstText(part), null);
  }
  if (typeof content !== "object" || content === null) {
    return null;
  }
  return "text" in content
    ? getFirstText(content.text)
    : getFirstText(Object.values(content).filter(Array.isArray));
}
