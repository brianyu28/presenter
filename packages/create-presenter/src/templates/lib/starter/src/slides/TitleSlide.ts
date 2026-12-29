import { Slide } from "presenter";
import { TitleText } from "{{ projectName }}";
import { centered } from "../size";

const title = TitleText("{{ projectTitle }}", { ...centered });

export const TitleSlide = Slide({
  objects: [title],
});
