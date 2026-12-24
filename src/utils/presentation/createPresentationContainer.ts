import { getFullscreenElement } from "../../renderer/browser-canvas/utils/controls/fullscreen";
import { Presentation } from "../../types/Presentation";
import { isFullBodyPresentation } from "./isFullBodyPresentation";

export function createPresentationContainer(
  presentation: Presentation,
  root: HTMLElement,
  signal: AbortSignal,
): HTMLDivElement {
  const container = document.createElement("div");
  container.style.width = "100%";
  container.style.aspectRatio = `${presentation.size.width} / ${presentation.size.height}`;
  container.style.position = "relative";

  if (isFullBodyPresentation(root)) {
    // Set container to be vertically centered.
    container.style.top = "50%";
    container.style.transform = "translateY(-50%)";

    // Set container to be horizontally centered.
    container.style.marginLeft = "auto";
    container.style.marginRight = "auto";

    // Don't allow scrolling of container
    container.style.overflowY = "clip";

    // Set document title to title of presentation.
    document.title = presentation.title;

    // Set root element styles.
    document.documentElement.style.height = "100%";

    // Set body styles.
    document.body.style.margin = "0";
    document.body.style.height = "100%";
    document.body.style.width = "100%";
    document.body.style.backgroundColor = "#000000";

    // Ensure style properties change to maintain aspect ratio fit.
    const targetAspectRatio = presentation.size.height / presentation.size.width;
    updateContainerSize(container, targetAspectRatio);

    window
      .matchMedia(`(min-aspect-ratio: ${presentation.size.width} / ${presentation.size.height})`)
      .addEventListener("change", () => updateContainerSize(container, targetAspectRatio), {
        signal,
      });
  } else {
    // The element that it's in goes full screen, where it fits the slide and centers it
    const ratio = presentation.size.width / presentation.size.height;
    const update = () =>
      Object.assign(
        container.style,
        getFullscreenElement() === root
          ? {
              position: "absolute",
              inset: "0",
              margin: "auto",
              width: `min(100%, 100vh * ${ratio})`,
              height: `min(100%, 100vw / ${ratio})`,
            }
          : { position: "relative", inset: "", margin: "", width: "100%", height: "" },
      );
    document.addEventListener("fullscreenchange", update, { signal });
    document.addEventListener("webkitfullscreenchange", update, { signal });
  }

  return container;
}

function updateContainerSize(container: HTMLElement, targetAspectRatio: number) {
  if (window.innerHeight / window.innerWidth > targetAspectRatio) {
    container.style.width = "100%";
    container.style.height = "auto";
  } else {
    container.style.width = "auto";
    container.style.height = "100%";
  }
}
