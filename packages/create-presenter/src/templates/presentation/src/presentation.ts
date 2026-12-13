import { Presentation } from "presenter";
import { size } from "./size";
import { TitleSlide } from "./slides/TitleSlide";

export const presentation = Presentation({
  title: "{{ projectTitle }}",
  size,
  slides: [TitleSlide],
});
