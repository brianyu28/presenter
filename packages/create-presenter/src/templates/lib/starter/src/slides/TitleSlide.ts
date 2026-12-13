import { Anchor, Slide } from "presenter";
import { TitleText } from "{{ projectName }}";
import { position } from "../size";

const title = TitleText("{{ projectTitle }}", {
  anchor: Anchor.CENTER,
  ...position(0.5, 0.5),
});

export const TitleSlide = Slide({
  objects: [title],
});
