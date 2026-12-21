import { Text } from "../objects/Text";
import { parseMarkdown } from "./parseMarkdown";
import { PartialMarkdownTheme } from "./types/MarkdownTheme";

export interface MarkdownProps extends Partial<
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
  return Text(parseMarkdown(source, { fontSize: props.fontSize, theme }), props);
}
