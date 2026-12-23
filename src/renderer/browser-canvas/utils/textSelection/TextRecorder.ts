import { Mask } from "../../../../objects/Mask";
import { Text } from "../../../../objects/Text";
import { getDrawnLines } from "../../../../text/getDrawnLines";
import { getFont } from "../../../../text/getFont";
import { getLetterSpacingInPixels } from "../../../../text/getLetterSpacingInPixels";
import { getTextBox } from "../../../../text/getTextBox";
import { getTextStyleFromText } from "../../../../text/getTextStyleFromText";
import { BoundingBox } from "../../../../types/BoundingBox";
import { ObjectType } from "../../../../types/ObjectType";
import { Position } from "../../../../types/Position";
import { Size } from "../../../../types/Size";
import { SlideObject } from "../../../../types/SlideObject";
import { TextUnit } from "../../../../types/TextUnit";
import { Affine, multiply, transformBox } from "../../../../utils/layout/affine";
import { getObjectBounds } from "../../../../utils/layout/getObjectBounds";
import {
  BrowserCanvasObjectRenderer,
  BrowserCanvasObjectRendererArgs,
} from "../../types/BrowserCanvasObjectRenderer";
import { getSlidePlacement } from "../getSlidePlacement";

/** A line of text on a slide, with what a page needs to put the same text in the same place. */
export interface SelectableLine {
  /** From the line's own coordinates, with its top left corner at 0, 0, to the slide's */
  readonly transform: Affine;
  readonly height: number;
  readonly units: readonly SelectableUnit[];
  /** What goes between this line and the next one when they're copied */
  separator: string;
}

export interface SelectableUnit {
  readonly text: string;
  readonly font: string;
  readonly hasLigatures: boolean;
  readonly letterSpacing: number;
  /** How wide it is on the slide, or `null` if only part of it is shown */
  readonly width: number | null;
}

type Renderers = Record<string, BrowserCanvasObjectRenderer<any>>;

/** Notes the text on a slide as it's drawn, leaving out any that can't be seen. */
export class TextRecorder {
  readonly lines: SelectableLine[] = [];
  private previous: { box: BoundingBox; drawnBy: SlideObject | undefined } | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** The part of the slide that shows, which is less of it inside a mask */
    private visibleBox: BoundingBox,
  ) {}

  /** Returns renderers that also note the text that they draw. */
  watch(renderers: Renderers): Renderers {
    const { [ObjectType.TEXT]: renderText, [ObjectType.MASK]: renderMask } = renderers;
    return {
      ...renderers,
      ...(renderText && {
        [ObjectType.TEXT]: (args: BrowserCanvasObjectRendererArgs<Text>) => {
          this.addText(args);
          renderText(args);
        },
      }),
      ...(renderMask && {
        [ObjectType.MASK]: (args: BrowserCanvasObjectRendererArgs<Mask>) => {
          const outerBox = this.visibleBox;
          const bounds = getObjectBounds(args.object, args, args.originalObject);
          if (bounds !== null) {
            this.visibleBox = intersect(outerBox, transformBox(getTransform(args), bounds));
          }
          renderMask(args);
          this.visibleBox = outerBox;
        },
      }),
    };
  }

  private addText(args: BrowserCanvasObjectRendererArgs<Text>): void {
    const { ctx, drawnBy, object: text, opacity } = args;
    const transform = getTransform(args);
    const [a, b, c, d] = transform;
    if (
      text.opacity * opacity === 0 ||
      a * d - b * c === 0 ||
      getSlidePlacement(ctx).ctx.context.canvas !== this.canvas
    ) {
      return;
    }

    const style = getTextStyleFromText(text);
    const toSelectable = ({ text, ...unitStyle }: TextUnit, width: number | null) => {
      const combinedStyle = { ...style, ...unitStyle };
      return {
        text,
        font: getFont(combinedStyle),
        hasLigatures: combinedStyle.ligatures,
        letterSpacing: getLetterSpacingInPixels(combinedStyle),
        width,
      };
    };

    const textBox = getTextBox(text, ctx);
    const box = transformBox(transform, textBox.bounds);
    const drawnLines = getDrawnLines(text, textBox).filter(({ baselineY, line, x }) => {
      const { height, top } = getLineHeight(line);
      const lineBox = BoundingBox({
        origin: Position({ x, y: baselineY - top }),
        size: Size({ width: line.width, height }),
      });
      return isOverlapping(transformBox(transform, lineBox), this.visibleBox);
    });

    drawnLines.forEach(({ baselineY, line, marker, units, x }, index) => {
      const previousLine = drawnLines[index - 1]?.line;
      const lastLine = this.lines.at(-1);
      if (lastLine !== undefined) {
        lastLine.separator =
          previousLine === undefined
            ? this.getTextSeparator(box, drawnBy)
            : previousLine.lineIndex === line.lineIndex
              ? " ".repeat(previousLine.trailingSpaces)
              : "\n";
      }
      const { height, top } = getLineHeight(line);
      const nextLine = drawnLines[index + 1];
      const nextTop = nextLine && nextLine.baselineY - getLineHeight(nextLine.line).top;
      this.lines.push({
        transform: multiply(transform, [1, 0, 0, 1, marker?.x ?? x, baselineY - top]),
        // Lines can be closer together than their font's full height, but highlights shouldn't overlap
        height: Math.min(height, (nextTop ?? Infinity) - (baselineY - top)),
        units: [
          ...(marker === null
            ? []
            : [toSelectable({ ...marker.unit, text: `${marker.unit.text} ` }, x - marker.x)]),
          ...units.map(({ unit }, unitIndex) =>
            toSelectable(
              unit,
              unit.text === line.units[unitIndex]?.text
                ? (line.measurements[unitIndex]?.width ?? null)
                : null,
            ),
          ),
        ],
        separator: "",
      });
    });
    if (drawnLines.length > 0) {
      this.previous = { box, drawnBy };
    }
  }

  /** Returns what goes between two text objects, which is a tab for ones in the same row of a table. */
  private getTextSeparator({ origin, size }: BoundingBox, drawnBy: SlideObject | undefined) {
    const { previous } = this;
    if (previous === null || drawnBy === undefined || previous.drawnBy !== drawnBy) {
      return "\n";
    }
    const distance = origin.y + size.height / 2 - previous.box.origin.y;
    const isSameRow = distance > 0 && distance < previous.box.size.height;
    return isSameRow && origin.x > previous.box.origin.x ? "\t" : "\n";
  }
}

function getTransform({ ctx }: BrowserCanvasObjectRendererArgs<SlideObject>): Affine {
  const { a, b, c, d, e, f } = ctx.context.getTransform();
  return [a, b, c, d, e, f];
}

function getLineHeight({
  measurements,
}: {
  measurements: readonly { top: number; bottom: number }[];
}) {
  const top = Math.max(0, ...measurements.map(({ top }) => top));
  return { top, height: top + Math.max(0, ...measurements.map(({ bottom }) => bottom)) };
}

/** Whether boxes share more than a sliver. A box with no width, like a blank line's, can too. */
function isOverlapping(first: BoundingBox, second: BoundingBox): boolean {
  const sliver = 1;
  return (
    first.origin.x < second.origin.x + second.size.width - sliver &&
    first.origin.x + first.size.width > second.origin.x + sliver &&
    first.origin.y < second.origin.y + second.size.height - sliver &&
    first.origin.y + first.size.height > second.origin.y + sliver
  );
}

function intersect(first: BoundingBox, second: BoundingBox): BoundingBox {
  const x = Math.max(first.origin.x, second.origin.x);
  const y = Math.max(first.origin.y, second.origin.y);
  const right = Math.min(first.origin.x + first.size.width, second.origin.x + second.size.width);
  const bottom = Math.min(first.origin.y + first.size.height, second.origin.y + second.size.height);
  return BoundingBox({
    origin: Position({ x, y }),
    size: Size({ width: Math.max(0, right - x), height: Math.max(0, bottom - y) }),
  });
}
