import { Image } from "../../../objects/Image";
import { ImageType, UnifiedImage } from "../../../renderer/browser-canvas/types/UnifiedImage";
import { Animate } from "../../../types/Animate";
import { Easing } from "../../../types/Easing";
import { UnitSlideAnimation } from "../../../types/SlideAnimation";
import { SlideObject } from "../../../types/SlideObject";
import { updateObjectStateWithAnimation } from "../../animate/updateObjectStateWithAnimation";
import { getImageSize } from "./imageSize";

const imageById = {
  "photo.png": {
    type: ImageType.Browser,
    image: { naturalWidth: 800, naturalHeight: 400 },
  } as UnifiedImage,
};

const imagePath = "photo.png";

/** Each way of giving an image's size, and the size it's drawn at. */
const SIZES = [
  { props: { width: 100, height: 300 }, size: { width: 100, height: 300 } },
  { props: { width: 600, height: null }, size: { width: 600, height: 300 } },
  { props: { width: null, height: 900 }, size: { width: 1800, height: 900 } },
  { props: { width: null, height: null }, size: { width: 800, height: 400 } },
];

function getStateAt(image: Image, animations: UnitSlideAnimation[], time: number | null): Image {
  const objectState = new Map<SlideObject, SlideObject>([[image, image]]);
  updateObjectStateWithAnimation(objectState, animations, time);
  return objectState.get(image) as Image;
}

const LINEAR = { duration: 1000, easing: Easing.LINEAR };

describe("getImageSize", () => {
  test.each(SIZES)("draws an image with $props at $size", ({ props, size }) => {
    expect(getImageSize(Image({ imagePath, ...props }), imageById)).toEqual(size);
  });

  test("only knows the size of an image whose file hasn't loaded if it gives both", () => {
    expect(getImageSize(Image({ imagePath, width: 600 }), {})).toBeNull();
    expect(getImageSize(Image({ imagePath, width: 6, height: 7 }), {})).toEqual(
      expect.objectContaining({ width: 6, height: 7 }),
    );
  });

  const pairs = SIZES.flatMap((from) => SIZES.map((to) => ({ from, to })));
  test.each(pairs)("resizes from $from.props to $to.props", ({ from, to }) => {
    const image = Image({ imagePath, ...from.props });
    const animations = [Animate(image, to.props, LINEAR)];
    const sizeAt = (time: number | null) =>
      getImageSize(getStateAt(image, animations, time), imageById);
    expect(sizeAt(0)).toEqual(from.size);
    expect(sizeAt(500)).toEqual({
      width: (from.size.width + to.size.width) / 2,
      height: (from.size.height + to.size.height) / 2,
    });
    expect(sizeAt(1000)).toEqual(to.size);
    // Nothing is left over from the resize once it's finished
    expect(getStateAt(image, animations, null)).toStrictEqual({ ...image, ...to.props });
  });

  test("continues from wherever an earlier resize had got to, while the image moves", () => {
    const image = Image({ imagePath, width: 600, x: 0 });
    const animations = [
      Animate(image, { width: null, height: 900 }, LINEAR),
      Animate(image, { x: 100 }, LINEAR),
      Animate(image, { width: 400, height: null }, { ...LINEAR, delay: 500 }),
    ];
    const halfway = getStateAt(image, animations, 500);
    expect(halfway.x).toBe(50);
    expect(getImageSize(halfway, imageById)).toEqual({ width: 1200, height: 600 });
    // The first has got to 1500 by 750, and the second is halfway from there to 400 by 200
    const overlapping = getStateAt(image, animations, 1000 - 250);
    expect(getImageSize(overlapping, imageById)?.width).toBeCloseTo(1500 + (400 - 1500) * 0.25);
    expect(getImageSize(getStateAt(image, animations, 1500), imageById)).toEqual({
      width: 400,
      height: 200,
    });
  });
});
