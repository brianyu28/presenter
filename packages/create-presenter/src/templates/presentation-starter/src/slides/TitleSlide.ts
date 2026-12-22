import { Alignment, Anchor, FontWeight, Slide, Text } from "presenter";
import { position, scaleX } from "../size";

const title = Text("{{ projectTitle }}", {
  alignment: Alignment.CENTER,
  anchor: Anchor.BOTTOM,
  fontSize: 200,
  fontWeight: FontWeight.BOLD,
  maxWidth: scaleX(0.9),
  ...position(0.5, 0.5),
});

const subtitle = Text("Open src/presentation.ts to add or edit slides", {
  anchor: Anchor.TOP,
  fontSize: 100,
  ...position(0.5, 0.54),
});

export const TitleSlide = Slide({
  title: "{{ projectTitle }}",
  objects: [title, subtitle],
});
