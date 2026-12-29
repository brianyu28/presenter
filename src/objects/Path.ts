import { isLiveValue, LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { Fill } from "../types/Fill";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { Transparent } from "../utils/color/Transparent";
import { defined } from "../utils/core/defined";
import { getPathLength } from "../utils/objects/path/getPathLength";

export interface Path extends SlideObject {
  readonly objectType: typeof ObjectType.PATH;
  readonly anchor: Anchor;
  readonly strokeColor: Color;

  /** Pixels between dashes. If `null`, it's the same as `dashLength`. */
  readonly dashGap: number | null;

  /** Length of each dash in pixels, including its ends if they're rounded. 0 is a solid line. */
  readonly dashLength: number;

  readonly drawn: number;
  readonly fillColor: Fill;
  readonly height: number;
  readonly isRounded: boolean;
  readonly isRoundedLineJoin: boolean;
  readonly path: string;

  /**
   * Length of `path`, or of its longest stroke if it has several. Always measured when a Path is
   * created, and remeasured while rendering if an animation changes `path`.
   */
  readonly pathLength: number;

  readonly strokeWidth: number;
  readonly viewboxHeight: number;
  readonly viewboxWidth: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export function Path(props: LiveProps<Path> | null = null): Path {
  const { path, height = 100, width = 100, viewboxHeight, viewboxWidth, ...rest } = props ?? {};
  const pathDescription = path ?? "M 0 0 L 100 100";

  return SlideObject({
    objectType: ObjectType.PATH,
    anchor: DEFAULT_ANCHOR,
    strokeColor: DEFAULT_COLOR,
    dashGap: null,
    dashLength: 0,
    drawn: 1,
    fillColor: Transparent(),
    isRounded: false,
    isRoundedLineJoin: false,
    height,
    path: pathDescription,
    strokeWidth: 4,
    viewboxHeight: viewboxHeight ?? height,
    viewboxWidth: viewboxWidth ?? width,
    width,
    x: 0,
    y: 0,
    ...defined(rest as Partial<Path>),
    // Not overridable, since props copied from another Path would include that path's length
    pathLength: isLiveValue(pathDescription)
      ? pathDescription.map(getPathLength)
      : getPathLength(pathDescription),
  }) as Path;
}
