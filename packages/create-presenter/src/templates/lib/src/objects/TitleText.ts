import { FontWeight, Text, type TextContent } from "presenter";
import { theme } from "../theme";

export function TitleText(content: TextContent, props: Partial<Text> | null = null): Text {
  return Text(content, {
    color: theme.textColor,
    fontFamily: theme.fontFamily,
    fontSize: 200,
    fontWeight: FontWeight.BOLD,
    ...props,
  });
}
