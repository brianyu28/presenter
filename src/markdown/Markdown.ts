import { isLiveValue, LiveProps } from "../live/values/LiveValue";
import { Text } from "../objects/Text";
import { parseMarkdown } from "./parseMarkdown";
import { PartialMarkdownTheme } from "./types/MarkdownTheme";

export interface MarkdownProps extends LiveProps<
  Omit<Text, "objectType" | "text" | "value" | "format">
> {
  /** Styles to use instead of the defaults, for each kind of Markdown element. */
  readonly theme?: PartialMarkdownTheme | undefined;
}

/**
 * Creates a text object from Markdown. Set `width` so that long paragraphs wrap, since a newline
 * within a paragraph of Markdown doesn't start a new line.
 */
export function Markdown(source: string, { theme, ...props }: MarkdownProps = {}): Text {
  const fontSize = isLiveValue(props.fontSize) ? undefined : props.fontSize;
  return Text(parseMarkdown(source, { fontSize, theme }), props);
}
