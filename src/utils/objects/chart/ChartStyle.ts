import { Path } from "../../../objects/Path";
import { Text } from "../../../objects/Text";
import { Color } from "../../../types/Color";
import { Size } from "../../../types/Size";
import { fadeColor, lerp } from "./math";
import { ChartProps } from "./types";

/** A chart's colors, with those that aren't given made from its main one. */
export interface ChartInks {
  readonly text: Color;
  readonly muted: Color;
  readonly grid: Color;
  readonly axis: Color;
}

type InkOptions = Pick<ChartProps, "color" | "mutedColor" | "gridColor" | "axisColor">;

export function getInks({ color, mutedColor, gridColor, axisColor }: InkOptions): ChartInks {
  return {
    text: color,
    muted: mutedColor ?? fadeColor(color, 0.65),
    grid: gridColor ?? fadeColor(color, 0.13),
    axis: axisColor ?? fadeColor(color, 0.45),
  };
}

/** How opaque bars, lines and slices are. */
export function getMarkOpacity(chart: ChartProps, focus: number): number {
  return lerp(chart.dimOpacity, 1, focus);
}

/** How opaque labels are, which are dimmed less, so that they can still be read. */
export function getLabelOpacity(chart: ChartProps, focus: number): number {
  return lerp(lerp(chart.dimOpacity, 1, 0.45), 1, focus);
}

export function createLabel(
  chart: Pick<ChartProps, "fontFamily" | "fontSize">,
  text: string,
  props: Partial<Text> = {},
): Text {
  return Text(text, {
    fontFamily: chart.fontFamily,
    fontSize: chart.fontSize,
    ...props,
  });
}

/** Creates a path whose points are in the chart's own coordinates. */
export function createPath(size: Size, path: string, props: Partial<Path>): Path {
  return {
    ...Path({
      width: size.width,
      height: size.height,
      strokeWidth: 0,
      ...props,
    }),
    // The path's length is only for drawing part of it, and measuring it for every frame is slow
    path,
    pathLength: 0,
  };
}

/** Writes a number for a path, which needs no more precision than this. */
export function toPathNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}
