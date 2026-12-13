import { Group } from "../../objects/Group";
import { Image } from "../../objects/Image";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { Update } from "../../types/Update";
import { getPresentationObjects } from "./getPresentationObjects";

describe("getPresentationObjects", () => {
  test("includes content that only appears during an animation", () => {
    const image = Image({ imagePath: "initial.png" });
    const group = Group([image]);
    const addedImage = Image({ imagePath: "added.png" });
    const presentation = Presentation({
      slides: [
        Slide({
          objects: [group],
          animations: [
            Update(image, { imagePath: "updated.png" }),
            Update(group, { objects: [addedImage] }),
            Update(addedImage, { imagePath: "added-updated.png" }),
          ],
        }),
      ],
    });

    const imagePaths = Array.from(getPresentationObjects(presentation), (object) =>
      "imagePath" in object ? object.imagePath : null,
    ).filter((path) => path !== null);
    expect(imagePaths).toEqual(["initial.png", "added.png", "updated.png", "added-updated.png"]);
  });
});
