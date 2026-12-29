import { Group } from "../../objects/Group";
import { Image } from "../../objects/Image";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { Update } from "../../types/Update";
import { getPresentationObjects } from "./getPresentationObjects";

describe("getPresentationObjects", () => {
  test("includes content that only appears during an animation", () => {
    const image = Image({ src: "initial.png" });
    const group = Group([image]);
    const addedImage = Image({ src: "added.png" });
    const presentation = Presentation({
      slides: [
        Slide({
          objects: [group],
          animations: [
            Update(image, { src: "updated.png" }),
            Update(group, { objects: [addedImage] }),
            Update(addedImage, { src: "added-updated.png" }),
          ],
        }),
      ],
    });

    const imagePaths = Array.from(getPresentationObjects(presentation), (object) =>
      "src" in object ? object.src : null,
    ).filter((path) => path !== null);
    expect(imagePaths).toEqual(["initial.png", "added.png", "updated.png", "added-updated.png"]);
  });
});
