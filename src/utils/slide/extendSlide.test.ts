import { Show } from "../../animations/Show";
import { Rectangle } from "../../objects/Rectangle";
import { Slide } from "../../types/Slide";
import { extendSlide } from "./extendSlide";

describe("extendSlide", () => {
  it("adds objects and animations after the slide's own, and replaces other options", () => {
    const background = Rectangle();
    const box = Rectangle();
    const slide = Slide({ title: "Template", objects: [background], notes: "Template notes" });
    const extended = extendSlide(slide, {
      title: "Mine",
      objects: [box],
      animations: [Show(box)],
    });
    expect(extended.objects).toEqual([background, box]);
    expect(extended.animations).toEqual([Show(box)]);
    expect(extended.title).toBe("Mine");
    expect(extended.notes).toBe("Template notes");
    expect(slide.objects).toEqual([background]);
  });
});
