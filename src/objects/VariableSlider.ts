import { ComputedObject, defineObject } from "../computed/defineObject";
import { LiveProps } from "../live/values/LiveValue";
import { countDecimals, formatNumber } from "../text/formatNumber";
import { Alignment } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color } from "../types/Color";
import { NumberFormat } from "../types/NumberFormat";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { TextStyle } from "../types/TextStyle";
import { clamp } from "../utils/core/clamp";
import { defined } from "../utils/core/defined";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import type { Variable } from "../variables/Variable";
import { Circle } from "./Circle";
import { Rectangle } from "./Rectangle";
import { Text } from "./Text";

export interface VariableSliderProps {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly anchor: Anchor;
  /** What's written above the track, which is the variable's name unless it's given. */
  readonly label: string | null;
  /** How to write the value, across from the label, or `null` to leave it out. */
  readonly format: NumberFormat | null;
  /** Whether to write the least and most that it can be, smaller, under the ends of the track. */
  readonly showRange: boolean;
  /** The style of the label, the value and the range. */
  readonly textStyle: Partial<TextStyle>;
  /** Color of the track up to the knob. */
  readonly fillColor: Color;
  readonly trackColor: Color;
  readonly trackHeight: number;
  readonly knobColor: Color;
  readonly knobRadius: number;
  /** Pixels between the text and the knob. */
  readonly gap: number;
}

/** How big the range is, compared to the label and the value. */
const RANGE_SCALE = 0.75;

interface SliderProps extends VariableSliderProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number | null;
  readonly onChange: (value: number) => void;
}

export type VariableSlider = ComputedObject<SliderProps>;

const Slider = /* @__PURE__ */ defineObject<SliderProps>({
  type: "VariableSlider",
  defaults: {
    value: 0,
    min: 0,
    max: 1,
    step: null,
    onChange: () => {},
    x: 0,
    y: 0,
    width: 800,
    anchor: DEFAULT_ANCHOR,
    label: null,
    format: {},
    showRange: false,
    textStyle: {},
    fillColor: /* @__PURE__ */ Color(37, 125, 224),
    trackColor: /* @__PURE__ */ Color(214, 217, 224),
    trackHeight: 16,
    knobColor: /* @__PURE__ */ Color(37, 125, 224),
    knobRadius: 32,
    gap: 16,
  },
  draw: (slider, { measureText }) => {
    const { format, gap, knobRadius, label, max, min, onChange, trackHeight, value, width } =
      slider;
    const style = { fontSize: 64, ...slider.textStyle };
    const rangeStyle = { ...style, fontSize: style.fontSize * RANGE_SCALE, opacity: 0.6 };
    const valueText = format === null ? null : formatValue(slider, value);
    const range = slider.showRange ? [min, max].map((end) => formatValue(slider, end)) : [];
    const getHeight = (text: string | null | undefined, style: Partial<Text>) =>
      text == null ? 0 : gap + measureText(Text(text, style)).height;
    const textHeight = getHeight(label ?? valueText, style);
    const { origin, size } = getBoundingBox(
      Position({ x: slider.x, y: slider.y }),
      slider.anchor,
      Size({ width, height: textHeight + knobRadius * 2 + getHeight(range[0], rangeStyle) }),
    );
    /** Writes text at both ends of the track. */
    const createTexts = (
      [left, right]: readonly (string | null)[],
      y: number,
      style: Partial<Text>,
      [leftAnchor, rightAnchor]: readonly [Anchor, Anchor],
    ) =>
      [
        Text(left ?? "", { ...style, x: origin.x, y, anchor: leftAnchor }),
        Text(right ?? "", {
          ...style,
          x: origin.x + width,
          y,
          anchor: rightAnchor,
          alignment: Alignment.RIGHT,
        }),
      ].filter(({ text }) => text !== "");

    // The knob stays within the track
    const start = origin.x + knobRadius;
    const length = width - knobRadius * 2;
    const y = origin.y + textHeight + knobRadius;
    const progress = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
    const knobX = start + length * progress;
    const setFrom = (x: number) => onChange(min + (max - min) * clamp((x - start) / length, 0, 1));

    const track = { x: origin.x, anchor: Anchor.LEFT, y, cornerRadius: trackHeight / 2 };
    const objects: SlideObject[] = [
      ...createTexts([label, valueText], origin.y, style, [Anchor.TOP_LEFT, Anchor.TOP_RIGHT]),
      ...createTexts(range, origin.y + size.height, rangeStyle, [
        Anchor.BOTTOM_LEFT,
        Anchor.BOTTOM_RIGHT,
      ]),
      Rectangle({ ...track, width, height: trackHeight, fillColor: slider.trackColor }),
      Rectangle({
        ...track,
        width: knobX - origin.x,
        height: trackHeight,
        fillColor: slider.fillColor,
      }),
      Rectangle({
        ...track,
        width,
        height: knobRadius * 2,
        fillColor: Color.TRANSPARENT,
        // The knob does the same from the keyboard
        description: "",
        onClick: ({ x }) => setFrom(x),
      }),
      Circle({
        x: knobX,
        y,
        radius: knobRadius,
        fillColor: slider.knobColor,
        description: [label, valueText].filter(Boolean).join(": "),
        onDrag: ({ centerX }) => setFrom(centerX),
      }),
    ];
    return objects;
  },
  describe: (slider) =>
    [slider.label, formatValue(slider, slider.value)].filter(Boolean).join(": "),
});

/** Writes a number with as many decimal places as a step has, even partway between two. */
function formatValue({ format, step }: SliderProps, value: number): string {
  return formatNumber(value, format, step === null ? null : countDecimals(step));
}

/**
 * A slider that shows a variable, and sets it when its knob is dragged or its track is clicked, like
 * `VariableSlider(rate, { x: 960, y: 900, width: 600 })`. Its range, steps and label are the
 * variable's `min`, `max`, `step` and `name`.
 */
export function VariableSlider(
  variable: Variable<number>,
  props: LiveProps<VariableSliderProps & Omit<SlideObject, "objectType">> = {},
): VariableSlider {
  const { max, min, name = null, step = null } = variable;
  if (min === undefined || max === undefined) {
    throw new Error("A VariableSlider's variable needs a `min` and a `max`.");
  }
  return Slider({
    label: name,
    ...defined(props),
    value: variable,
    min,
    max,
    step,
    onChange: (value) => variable.set(value),
  });
}
