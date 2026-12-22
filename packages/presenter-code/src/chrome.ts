import { Anchor, Circle, Color, Rectangle, type SlideObject, Text } from "presenter";

import { DEFAULT_TITLE_FONT_FAMILY } from "./defaults";

/** A title bar across the top of a block, so it looks like an editor's or a terminal's window. */
export interface WindowOptions {
  /** Text in the middle of the title bar, like a file's name. */
  readonly title: string | null;
  readonly barColor: Color;
  readonly titleColor: Color;
  readonly titleFontFamily: string;
  /** Whether to draw macOS's close, minimize, and zoom buttons. */
  readonly buttons: boolean;
}

/**
 * Window options from a prop that's `true`, `false`, or some of the options, with the block's colors
 * and title font for the rest.
 */
export function windowOptions(
  value: boolean | Partial<WindowOptions> | undefined,
  { titleBar, title }: { readonly titleBar: Color; readonly title: Color },
  titleFontFamily = DEFAULT_TITLE_FONT_FAMILY,
): WindowOptions | null {
  if (value === undefined || value === false) return null;
  return {
    title: null,
    barColor: titleBar,
    titleColor: title,
    titleFontFamily,
    buttons: true,
    ...(value === true ? {} : value),
  };
}

/** How a block's background looks. */
export interface FrameStyle {
  readonly backgroundColor: Color;
  /** `null` scales with the font size. */
  readonly backgroundRounding: number | null;
  readonly isBackgroundVisible: boolean;
  readonly window: WindowOptions | null;
  readonly fontSize: number;
}

const BUTTON_COLORS = [Color("#ff5f57"), Color("#febc2e"), Color("#28c840")];

/** The height of a window's title bar, which is where the area for code starts. */
export const bodyTopOf = ({ window, fontSize }: Pick<FrameStyle, "window" | "fontSize">) =>
  window === null ? 0 : 1.5 * fontSize;

/** The background of a block, with a title bar if it's a window, for a code area of this size. */
export function drawFrame(style: FrameStyle, width: number, bodyHeight: number): SlideObject[] {
  const { backgroundColor: color, window } = style;
  const rounding = style.backgroundRounding ?? 0.3 * style.fontSize;
  const opacity = style.isBackgroundVisible ? 1 : 0;

  if (window === null) {
    return [
      Rectangle({ width, height: bodyHeight, fillColor: color, cornerRadius: rounding, opacity }),
    ];
  }

  // Proportions of a macOS title bar, scaled to the code's font size
  const barHeight = bodyTopOf(style);
  const radius = 0.19 * barHeight;
  const firstButton = 0.62 * barHeight;
  const buttonGap = 0.6 * barHeight;

  // The window is the bar's color, with the code area below. Another rectangle squares off the code
  // area's top corners, since a rectangle rounds all its corners or none.
  return [
    Rectangle({
      width,
      height: barHeight + bodyHeight,
      fillColor: window.barColor,
      cornerRadius: rounding,
      opacity,
    }),
    Rectangle({
      y: barHeight,
      width,
      height: bodyHeight,
      fillColor: color,
      cornerRadius: rounding,
      opacity,
    }),
    Rectangle({
      y: barHeight,
      width,
      height: Math.min(rounding, bodyHeight),
      fillColor: color,
      opacity,
    }),
    ...(window.buttons
      ? BUTTON_COLORS.map((fillColor, i) =>
          Circle({
            x: firstButton + i * buttonGap,
            y: barHeight / 2,
            radius,
            fillColor,
            anchor: Anchor.CENTER,
          }),
        )
      : []),
    ...(window.title === null
      ? []
      : [
          Text(window.title, {
            x: width / 2,
            y: barHeight / 2,
            anchor: Anchor.CENTER,
            fontFamily: window.titleFontFamily,
            fontSize: 0.7 * style.fontSize,
            color: window.titleColor,
          }),
        ]),
  ];
}
