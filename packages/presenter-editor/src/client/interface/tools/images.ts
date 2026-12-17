import { PublicFile } from "../../../shared/protocol";
import { createElement } from "../dom";
import { createIcon } from "../icons";
import { createLoadingContents } from "./loading";

interface ImagesProps {
  readonly getImages: () => Promise<PublicFile[]>;
  /** Where the presentation serves an image from its public folder */
  readonly getUrl: (image: PublicFile) => string;
  readonly onInsert: (image: PublicFile) => void;
  readonly onUpload: () => void;
}

/** Shows the images that the presentation has, to add one to the slide. */
export function createImagesContents(props: ImagesProps, close: () => void): HTMLElement {
  const contents = createLoadingContents(async (container) => {
    const images = await props.getImages();
    const upload = createElement(
      "button",
      {
        className: "images-upload",
        onclick: () => {
          close();
          props.onUpload();
        },
      },
      [createIcon("image"), "Add from this computer…"],
    );
    if (images.length === 0) {
      container.replaceChildren(
        createElement("div", { className: "empty-state" }, [
          createIcon("images"),
          createElement("p", {}, ["There aren’t any images in the public folder yet."]),
          createElement("small", {}, ["Images that you add or drop on a slide are kept there."]),
        ]),
        upload,
      );
      return;
    }
    container.replaceChildren(
      createElement(
        "div",
        { className: "image-grid" },
        images.map((image) =>
          createElement(
            "button",
            {
              className: "image-tile",
              title: `Add ${image.name} to the slide`,
              onclick: () => {
                close();
                props.onInsert(image);
              },
            },
            [
              createElement("img", { src: props.getUrl(image), alt: "", loading: "lazy" }),
              createElement("span", {}, [image.name]),
              createElement("small", {}, [
                formatSize(image.size),
                image.isUsed ? "" : " · Not used",
              ]),
            ],
          ),
        ),
      ),
      upload,
    );
  });
  contents.classList.add("images-menu");
  return contents;
}

function formatSize(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

// Export
