import { Presentation } from "presenter";
import { theme } from "{{ projectName }}";
import { size } from "./size";
import { TitleSlide } from "./slides/TitleSlide";

export const presentation = Presentation({
  title: "{{ projectTitle }}",
  backgroundColor: theme.backgroundColor,
  size,
  slides: [TitleSlide],
});
