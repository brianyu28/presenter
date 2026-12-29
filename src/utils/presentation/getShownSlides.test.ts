import { Circle } from "../../objects/Circle";
import { Text } from "../../objects/Text";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { getShownSlides } from "./getShownSlides";

describe("getShownSlides", () => {
  const [texture, logo, own] = [Circle(), Circle(), Circle()];

  test("puts the presentation's layers around each slide's objects, unless it has its own", () => {
    const plain = Slide({ background: null, foreground: null, objects: [own] });
    const presentation = Presentation({
      background: [texture],
      foreground: ({ slideNumber, slideCount }) => [Text(`${slideNumber} / ${slideCount}`)],
      slides: [Slide({ objects: [own] }), Slide({ foreground: [logo] }), plain],
    });

    const [first, second, third] = getShownSlides(presentation);
    expect(first!.objects).toEqual([texture, own, Text("1 / 3")]);
    expect(second!.objects).toEqual([texture, logo]);
    expect(third).toBe(plain);
  });

  test("keeps the same objects each time it's called, so that they stay the same on screen", () => {
    const presentation = Presentation({ foreground: () => [Circle()], slides: [Slide(), Slide()] });
    const objects = getShownSlides(presentation).map((slide) => slide.objects[0]);
    getShownSlides(presentation).forEach((slide, i) => expect(slide.objects[0]).toBe(objects[i]));

    presentation.slides.push(Slide());
    expect(getShownSlides(presentation)).toHaveLength(3);
  });
});
