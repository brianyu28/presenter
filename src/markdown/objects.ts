import { defineObject } from "../computed/defineObject";
import type { Equation } from "../equation/Equation";
import { Grid } from "../objects/Grid";
import { Group } from "../objects/Group";
import { Alignment } from "../types/Alignment";
import { SlideObject } from "../types/SlideObject";
import { warnOnce } from "../utils/core/warnOnce";

interface FittedEquationProps {
  readonly equation: Equation;
  /** Every LaTeX that the equation changes to, including what it starts as. */
  readonly versions: readonly string[];
  readonly maxWidth: number;
  /** Where the equation goes when it's narrower than another version. */
  readonly alignment: Alignment;
}

/**
 * An equation in a box that has room for each of its versions, so that what's below it stays still
 * while it changes. It's shrunk if the widest one wouldn't fit.
 */
export const FittedEquation = /* @__PURE__ */ defineObject<FittedEquationProps>({
  type: "FittedEquation",
  defaults: {
    equation: null as unknown as Equation,
    versions: [],
    maxWidth: Infinity,
    alignment: Alignment.LEFT,
  },
  draw: ({ alignment, equation, maxWidth, versions }, ctx) => {
    const sizes = versions.flatMap(
      (latex) => ctx.boundsOf({ ...equation, latex } as Equation)?.size ?? [],
    );
    const width = Math.max(1, ...sizes.map((size) => size.width));
    const height = Math.max(0, ...sizes.map((size) => size.height));
    const scale = Math.min(1, maxWidth / width);
    const space = (width - (ctx.boundsOf(equation)?.size.width ?? 0)) * scale;
    const x = alignment === Alignment.LEFT ? 0 : alignment === Alignment.CENTER ? space / 2 : space;
    return [
      Group([Group([equation], { x, scale })], { width: width * scale, height: height * scale }),
    ];
  },
});

interface OverflowCheckProps {
  /**
   * The slide's own objects, and its regions with how wide what's in them should be. This is a
   * function, since they belong to the slide rather than to this.
   */
  readonly getContent: () => {
    readonly objects: readonly SlideObject[];
    readonly regions: ReadonlyMap<Grid, number>;
  };
  /** Where the slide is written. */
  readonly location: string;
}

/** Draws nothing, but warns if a region is too wide for its place, or too tall for the slide. */
export const OverflowCheck = /* @__PURE__ */ defineObject<OverflowCheckProps>({
  type: "OverflowCheck",
  defaults: { getContent: () => ({ objects: [], regions: new Map() }), location: "" },
  draw: ({ getContent, location }, ctx) => {
    const { objects, regions } = getContent();
    for (const [region, width] of regions) {
      // Measurements can be off by a little
      if (region.items.some((item) => item && (ctx.boundsOf(item)?.size.width ?? 0) > width + 1)) {
        warnOnce(`${location}: This slide's content is too wide to fit.`);
      }
    }
    for (const object of objects) {
      const bounds = ctx.boundsOf(object);
      if (bounds && bounds.origin.y + bounds.size.height > ctx.slideSize.height + 1) {
        warnOnce(`${location}: This slide's content is too tall to fit.`);
      }
    }
    return [];
  },
});
