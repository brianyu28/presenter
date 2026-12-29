import { LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color } from "../types/Color";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { checkListItems } from "../utils/core/checkListItems";
import { defined } from "../utils/core/defined";

export interface Group extends SlideObject {
  readonly objectType: typeof ObjectType.GROUP;
  readonly anchor: Anchor;
  /** `null` fits the contents as they are now, so the group can move when they do. */
  readonly height: number | null;
  readonly objects: SlideObject[];
  readonly rotateOriginPreviewSize: number;
  readonly rotateOriginX: number;
  readonly rotateOriginY: number;
  /** How far it's turned around its rotation origin, which is where its own `0, 0` is by default. */
  readonly rotation: number;
  readonly skewOriginPreviewSize: number;
  readonly skewOriginX: number;
  readonly skewOriginY: number;
  readonly skewX: number;
  readonly skewY: number;
  readonly previewColor: Color | null;
  readonly scaleX: number;
  readonly scaleY: number;
  /** `null` fits the contents as they are now, so the group can move when they do. */
  readonly width: number | null;
  readonly x: number;
  readonly y: number;
}

/** A group whose box has a size of its own, rather than fitting its contents. */
export interface SizedGroup extends Group {
  readonly height: number;
  readonly width: number;
}

export function Group(
  objects: SlideObject[],
  props?: LiveProps<Omit<SizedGroup, "objects">> | null,
): SizedGroup;
export function Group(
  objects: SlideObject[],
  props?: LiveProps<Omit<Group, "objects">> | null,
): Group;
export function Group(
  objects: SlideObject[],
  props: LiveProps<Omit<Group, "objects">> | null = null,
): Group {
  checkListItems(objects, "a group", true);
  return SlideObject({
    objectType: ObjectType.GROUP,
    anchor: DEFAULT_ANCHOR,
    height: 0,
    objects,
    previewColor: null,
    rotateOriginPreviewSize: 0,
    rotateOriginX: 0,
    rotateOriginY: 0,
    skewOriginPreviewSize: 0,
    skewOriginX: 0,
    skewOriginY: 0,
    skewX: 0,
    skewY: 0,
    scaleX: 1,
    scaleY: 1,
    width: 0,
    x: 0,
    y: 0,
    ...defined(props as Partial<Group> | null),
  });
}
