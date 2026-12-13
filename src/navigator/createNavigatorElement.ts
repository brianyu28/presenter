import { Presentation } from "../types/Presentation";
import { Slide } from "../types/Slide";
import { getSpeakerNotes } from "../utils/slide/getSpeakerNotes";
import {
  createNotesElement,
  createPreviewElement,
  createSlideElement,
  createToggleElement,
} from "./navigatorElements";
import {
  loadNavigatorStateForHotReload,
  saveNavigatorStateForHotReload,
} from "./navigatorHotReload";

interface Args {
  /** The navigator's own window */
  readonly win: Window;
  readonly presentation: Presentation;
  readonly onNavigateToSlide: (slideIndex: number) => void;
  readonly onNext: () => void;
  /** Called when a preview's size changes, including when it's first shown */
  readonly onResizePreview: () => void;
  readonly isActive: () => boolean;
  readonly close: () => void;
}

export interface NavigatorElement {
  readonly element: HTMLDivElement;
  readonly currentCanvas: HTMLCanvasElement;
  readonly nextCanvas: HTMLCanvasElement;
  readonly currentLabel: HTMLDivElement;
  readonly nextLabel: HTMLDivElement;
  readonly update: (
    slideIndex: number,
    buildIndex: number,
    nextSlideIndex: number | null,
    nextBuildIndex: number,
  ) => void;
}

/** Creates the contents of the navigator: the list of slides, previews, and speaker notes. */
export function createNavigatorElement({
  win,
  presentation,
  onNavigateToSlide,
  onNext,
  onResizePreview,
  isActive,
  close,
}: Args): NavigatorElement {
  const doc = win.document;

  // Set up container
  const navigatorElement = doc.createElement("div");
  navigatorElement.style.boxSizing = "border-box";
  navigatorElement.style.display = "grid";
  navigatorElement.style.gridTemplateColumns = "260px 1fr";
  navigatorElement.style.gap = "18px";
  navigatorElement.style.height = "100vh";
  navigatorElement.style.overflow = "hidden";
  navigatorElement.style.padding = "18px";
  navigatorElement.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  navigatorElement.style.backgroundColor = "#f5f6f8";
  navigatorElement.style.color = "#1f2937";

  doc.body.style.margin = "0";
  doc.body.style.overflow = "hidden";

  // List of all slides on the left
  const slideList = doc.createElement("div");
  slideList.style.display = "flex";
  slideList.style.flexDirection = "column";
  slideList.style.gap = "8px";
  slideList.style.minHeight = "0";
  slideList.style.overflowY = "auto";
  slideList.style.paddingRight = "4px";

  // Preview of current and next slide
  const previewColumn = doc.createElement("div");
  previewColumn.style.display = "flex";
  previewColumn.style.flexDirection = "column";
  previewColumn.style.gap = "14px";
  previewColumn.style.minHeight = "0";
  previewColumn.style.minWidth = "0";
  previewColumn.style.overflow = "hidden";

  // Options to show what's visible in navigator
  const controls = doc.createElement("div");
  controls.style.display = "flex";
  controls.style.gap = "14px";
  controls.style.alignItems = "center";
  controls.style.flexWrap = "wrap";
  controls.style.fontSize = "13px";
  controls.style.color = "#4b5563";

  const previewGrid = doc.createElement("div");
  previewGrid.style.display = "flex";
  previewGrid.style.gap = "14px";
  previewGrid.style.flex = "1 1 auto";
  previewGrid.style.minHeight = "0";
  previewGrid.style.minWidth = "0";
  previewGrid.style.overflow = "hidden";

  const currentPreview = createPreviewElement(win, "Current", presentation, onResizePreview);
  const nextPreview = createPreviewElement(win, "Next", presentation, onResizePreview);
  const notesPanel = createNotesElement(doc);
  const navigatorState = loadNavigatorStateForHotReload();
  nextPreview.container.style.cursor = "pointer";
  nextPreview.container.addEventListener("click", () => {
    if (isActive()) {
      onNext();
    }
  });

  const slideElements = presentation.slides.map((slide, index) => {
    const slideElement = createSlideElement(doc, slide, index);
    slideElement.style.cursor = "pointer";
    slideElement.addEventListener("click", (event) => {
      if (!isActive()) {
        return;
      }

      // If shift key is pressed, close window
      if (event.shiftKey) {
        close();
      }
      onNavigateToSlide(index);
    });
    slideList.appendChild(slideElement);
    return slideElement;
  });

  const slidesToggle = createToggleElement(
    doc,
    "Slides",
    slideList,
    navigatorState.visibility.slides,
  );
  const currentToggle = createToggleElement(
    doc,
    "Current",
    currentPreview.container,
    navigatorState.visibility.current,
  );
  const nextToggle = createToggleElement(
    doc,
    "Next",
    nextPreview.container,
    navigatorState.visibility.next,
  );
  const notesToggle = createToggleElement(
    doc,
    "Notes",
    notesPanel.container,
    navigatorState.visibility.notes,
  );

  const updateLayout = () => {
    const shouldStackPreviews =
      currentToggle.input.checked && nextToggle.input.checked && isNarrowPreviewLayout();
    navigatorElement.style.gridTemplateColumns = slidesToggle.input.checked ? "260px 1fr" : "1fr";
    previewGrid.style.flexDirection = shouldStackPreviews ? "column" : "row";
    currentPreview.container.style.flex = "1 1 0";
    nextPreview.container.style.flex = "1 1 0";
    requestAnimationFrame(() => {
      currentPreview.resize();
      nextPreview.resize();
    });
    saveNavigatorStateForHotReload({
      ...navigatorState,
      open: true,
      visibility: {
        slides: slidesToggle.input.checked,
        current: currentToggle.input.checked,
        next: nextToggle.input.checked,
        notes: notesToggle.input.checked,
      },
    });
  };
  slidesToggle.input.addEventListener("change", updateLayout);
  currentToggle.input.addEventListener("change", updateLayout);
  nextToggle.input.addEventListener("change", updateLayout);
  notesToggle.input.addEventListener("change", updateLayout);
  win.addEventListener("resize", updateLayout);

  controls.appendChild(slidesToggle.element);
  controls.appendChild(currentToggle.element);
  controls.appendChild(nextToggle.element);
  controls.appendChild(notesToggle.element);

  previewGrid.appendChild(currentPreview.container);
  previewGrid.appendChild(nextPreview.container);
  previewColumn.appendChild(controls);
  previewColumn.appendChild(previewGrid);
  previewColumn.appendChild(notesPanel.container);
  navigatorElement.appendChild(slideList);
  navigatorElement.appendChild(previewColumn);

  function update(
    slideIndex: number,
    buildIndex: number,
    nextSlideIndex: number | null,
    nextBuildIndex: number,
  ) {
    if (!isActive()) {
      return;
    }

    slideElements.forEach((element, index) => {
      const isActive = index === slideIndex;
      element.style.backgroundColor = isActive ? "#dbeafe" : "#ffffff";
      element.style.borderColor = isActive ? "#60a5fa" : "#e5e7eb";
      element.style.color = isActive ? "#1e3a8a" : "#1f2937";
    });

    currentPreview.label.textContent = getBuildLabel(presentation, slideIndex, buildIndex);
    nextPreview.label.textContent = getBuildLabel(presentation, nextSlideIndex, nextBuildIndex);
    notesPanel.content.textContent =
      getSpeakerNotes(presentation.slides[slideIndex] ?? Slide(), buildIndex) ?? "";
    scrollSlideIntoView(slideElements[slideIndex], slideList);
    updateLayout();
  }

  function isNarrowPreviewLayout() {
    const slideListWidth = slidesToggle.input.checked ? 260 + 18 : 0;
    const availableWidth = win.innerWidth - 36 - slideListWidth;
    const availableHeight = win.innerHeight - 36 - controls.offsetHeight - 14;
    if (availableWidth <= 0 || availableHeight <= 0) {
      return false;
    }

    return availableWidth / availableHeight < 1.1;
  }

  return {
    element: navigatorElement,
    currentCanvas: currentPreview.canvas,
    nextCanvas: nextPreview.canvas,
    currentLabel: currentPreview.label,
    nextLabel: nextPreview.label,
    update,
  };
}

function getBuildLabel(
  presentation: Presentation,
  slideIndex: number | null,
  buildIndex: number,
): string {
  if (slideIndex === null) {
    return "End of presentation";
  }

  const slide = presentation.slides[slideIndex];
  if (slide === undefined) {
    return "No slide";
  }

  return `Slide ${slideIndex + 1} of ${presentation.slides.length}, Build ${buildIndex + 1} of ${
    slide.animations.length + 1
  }`;
}

function scrollSlideIntoView(slideElement: HTMLDivElement | undefined, slideList: HTMLDivElement) {
  if (slideElement === undefined) {
    return;
  }

  const slideTop = slideElement.offsetTop;
  const slideBottom = slideTop + slideElement.offsetHeight;
  const listTop = slideList.scrollTop;
  const listBottom = listTop + slideList.clientHeight;

  if (slideTop < listTop || slideBottom > listBottom) {
    slideElement.scrollIntoView({ block: "nearest" });
  }
}
