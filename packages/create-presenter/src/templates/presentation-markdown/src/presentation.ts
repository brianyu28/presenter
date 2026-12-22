import { Presentation } from "presenter";
import slides from "./slides.md";

export const presentation = Presentation({
  title: "{{ projectTitle }}",
  slides,
});
