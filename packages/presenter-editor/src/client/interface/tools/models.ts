import { PublicFile } from "../../../shared/protocol";
import { createElement } from "../dom";
import { createIcon } from "../icons";
import { createLoadingContents } from "./loading";

interface ModelsProps {
  readonly getModels: () => Promise<PublicFile[]>;
  readonly onInsert: (model: PublicFile) => void;
  readonly onUpload: () => void;
}

/**
 * Shows the 3D models that the presentation has, to add one to the slide. Scenes that show the same
 * model share its file, which is only loaded once.
 */
export function createModelsContents(props: ModelsProps, close: () => void): HTMLElement {
  const contents = createLoadingContents(async (container) => {
    const models = await props.getModels();
    const upload = createElement(
      "button",
      {
        className: "images-upload",
        onclick: () => {
          close();
          props.onUpload();
        },
      },
      [createIcon("model"), "Add from this computer…"],
    );
    if (models.length === 0) {
      container.replaceChildren(
        createElement("div", { className: "empty-state" }, [
          createIcon("model"),
          createElement("p", {}, ["There aren’t any .glb 3D models in the public folder yet."]),
          createElement("small", {}, [
            "Models that you add or drop on a slide are kept in public/models.",
          ]),
        ]),
        upload,
      );
      return;
    }
    container.replaceChildren(
      createElement(
        "ul",
        { className: "three-model-list" },
        models.map((model) =>
          createElement("li", {}, [
            createElement(
              "button",
              {
                title: `Add ${model.name} to the slide`,
                onclick: () => {
                  close();
                  props.onInsert(model);
                },
              },
              [
                createIcon("model"),
                createElement("span", {}, [model.name]),
                createElement("small", {}, [
                  formatSize(model.size),
                  model.isUsed ? "" : " · Not used",
                ]),
              ],
            ),
          ]),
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
