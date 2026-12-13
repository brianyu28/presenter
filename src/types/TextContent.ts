import { TextParagraph } from "./TextParagraph";
import { TextUnit } from "./TextUnit";

export type TextContent = string | ((TextUnit | string)[] | TextParagraph)[];
