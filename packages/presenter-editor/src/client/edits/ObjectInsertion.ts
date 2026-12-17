import type {
  Component,
  HistoryState,
  MissingPackages,
  Placement,
  PublicFile,
  SiteId,
} from "../../shared/protocol";
import { api } from "../api";
import type { Bounds } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { findItem } from "../session/lists";
import { ModelInsertion } from "../three/ModelInsertion";
import { isAudioFile, setAudioFile } from "./AudioInsertion";
import { getAvailableArea, NEW_OBJECT_OFFSET } from "./placement";
import { getPublicFileUrl, uploadFile } from "./publicFiles";

interface Size {
  readonly width: number;
  readonly height: number;
}

/** How many objects to put diagonally before starting again further to the right. */
const MAX_OFFSET_COUNT = 6;
const COMPONENT_SIZE: Size = { width: 600, height: 600 };
/** The size to use for an image if its own isn't known. */
const IMAGE_SIZE: Size = { width: 800, height: 800 };
/** The most of the space on a slide that a new image takes up. */
const MAX_IMAGE_SCALE = 0.6;
/** The longest that the server can take to start again, in milliseconds */
const RESTART_TIMEOUT = 30_000;
const RESTART_POLL_DELAY = 100;

/** Adds objects to the slide. */
export class ObjectInsertion {
  components: Component[] = [];
  /** Chooses an image file to add */
  readonly imageInput = createElement("input", {
    type: "file",
    accept: "image/*",
    hidden: true,
    onchange: () => {
      const [file] = this.imageInput.files ?? [];
      if (file !== undefined) {
        void this.addImageFile(file);
      }
      this.imageInput.value = "";
    },
  });

  readonly models: ModelInsertion;

  constructor(private readonly editor: Editor) {
    this.models = new ModelInsertion(editor, this);
  }

  async loadComponents(): Promise<void> {
    try {
      this.components = await api.getComponents();
    } catch (error) {
      console.warn(error);
    }
  }

  /** Adds one of the kinds of objects that are in the toolbar, like text. */
  async addToolbarObject(name: string, isBox = false): Promise<void> {
    if (this.components.length === 0) {
      await this.loadComponents();
    }
    // A library's own version will match the rest of the presentation
    const matches = this.components.filter(
      (component) => component.kind === "object" && component.name.split(".").at(-1) === name,
    );
    const component = matches.find(({ library }) => library !== "presenter") ?? matches[0];
    const size = this.editor.session?.presentation.size ?? { width: 0, height: 0 };
    if (component === undefined) {
      this.editor.messages.showMessage(
        "Objects can’t be added without TypeScript installed.",
        true,
      );
    } else {
      await this.addObject(
        component,
        { width: Math.round(size.width / 5), height: Math.round(size.height / 5) },
        isBox,
      );
    }
  }

  /** Adds an equation, offering first to install what equations need if it isn't there. */
  async addEquation(): Promise<void> {
    const { messages } = this.editor;
    let missing: MissingPackages | null;
    try {
      missing = await api.getMissingEquationPackages();
    } catch (error) {
      messages.showError(error);
      return;
    }
    if (missing === null) {
      return this.addToolbarObject("Equation");
    }
    const { command, packages } = missing;
    const install = async () => {
      messages.showMessage("Installing MathJax…", false, true);
      try {
        await api.installPackages({ packages });
      } catch (error) {
        messages.showError(error);
        return;
      }
      // The server starts again to use MathJax, which reloads the presentation
      if (!(await this.waitForRestart())) {
        messages.showMessage(
          "MathJax was installed, but the presentation didn’t load again. Restart the editor to use it.",
          true,
        );
        return;
      }
      messages.hideMessage();
      await this.addToolbarObject("Equation");
    };
    messages.showMessage(
      createElement("div", {}, [
        "Equations are drawn with MathJax, which needs to be installed: ",
        createElement("code", { className: "command" }, [command]),
      ]),
      true,
      true,
      createElement("button", { className: "primary", onclick: () => void install() }, [
        "Install and Add Equation",
      ]),
    );
  }

  /** Waits for the presentation to load again after the server restarts, and returns whether it does. */
  private async waitForRestart(): Promise<boolean> {
    const { frame } = this.editor;
    const before = frame.session;
    const start = performance.now();
    while (frame.session === before) {
      if (performance.now() - start > RESTART_TIMEOUT) {
        return false;
      }
      await new Promise((resolve) => window.setTimeout(resolve, RESTART_POLL_DELAY));
    }
    return frame.waitUntilReady();
  }

  addObject(component: Component, size = COMPONENT_SIZE, isBox = false): Promise<void> {
    return this.editor.edits.run(async () => {
      const placement = { ...this.getPlacement(size), ...(isBox ? { isBox } : {}) };
      await this.insert((slide) => api.addObject({ slide, component: component.id, placement }));
    });
  }

  /** Adds an image from a file, which is copied into the presentation's public folder. */
  async addImageFile(file: File): Promise<void> {
    const upload = await uploadFile(this.editor, file);
    if (upload !== null) {
      await this.editor.edits.run(async () => {
        const size = await createImageBitmap(file).catch(() => IMAGE_SIZE);
        await this.insertImage(file.name, upload, size);
      });
    }
  }

  /** Adds an image that's already in the presentation's public folder. */
  addDeckImage(image: PublicFile): Promise<void> {
    return this.editor.edits.run(async () => {
      const size = await new Promise<Size>((resolve) => {
        const element = new Image();
        element.onload = () =>
          resolve({ width: element.naturalWidth, height: element.naturalHeight });
        element.onerror = () => resolve(IMAGE_SIZE);
        element.src = getPublicFileUrl(image);
      });
      await this.insertImage(image.name, null, size);
    });
  }

  /** Adds an image or a 3D model that's dropped on the slide, or sets the presentation's audio. */
  onDrop(event: DragEvent): void {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file === undefined) {
      return;
    }
    if (file.type.startsWith("image/")) {
      void this.addImageFile(file);
    } else if (/\.(glb|gltf)$/i.test(file.name)) {
      void this.models.addModelFile(file, event);
    } else if (isAudioFile(file)) {
      void setAudioFile(this.editor, file);
    } else {
      this.editor.messages.showNote(
        `${file.name} can’t be added. Drop an image, a .glb 3D model, or audio for the presentation.`,
      );
    }
  }

  // For the edit queue's actions

  /**
   * Adds objects to the current slide, and then selects them. Returns whether they were added. This
   * only works as part of an action for the edit queue.
   */
  async insert(request: (slide: SiteId) => Promise<HistoryState>, count = 1): Promise<boolean> {
    const { edits, messages, position, selection, session, slide, source } = this.editor;
    if (session === null || slide === null) {
      return false;
    }
    const call = await source.loadSlideTarget(slide);
    if (call === undefined) {
      messages.showNote("This slide is part of a library, so objects can’t be added to it.");
      return false;
    }
    const { slideIndex } = position;
    const { objects } = slide;
    // New objects go after the rest of the slide's own objects, but before any from a library.
    // A slide from a template gets them at the end, after the template's objects.
    const newIndex =
      call.callee === "Slide"
        ? objects.findLastIndex((_, index) => findItem(session.runtime, objects, index) !== null) +
          1
        : objects.length;
    const copyCount = session.runtime.callCounts.get(call.id) ?? 1;
    const objectCounts = this.getObjectCounts();
    const didSucceed = await edits.send(() => request(call.id), {
      isCorrect: ({ presentation }) =>
        presentation.slides[slideIndex]!.objects.length >= objects.length + count,
      selection: Array.from({ length: count }, (_, index) => ({
        slideIndex,
        childIndices: [newIndex + index],
      })),
    });
    if (didSucceed) {
      const object = selection.main?.object;
      if (copyCount > 1) {
        messages.showNote(`Added to all ${copyCount} slides that use this code.`);
      } else if (this.describeOtherSlides(objectCounts, "Added")) {
        // Other slides share the list that it was added to
      } else if (object !== undefined && !this.editor.session?.hitTester.getBounds(object)) {
        messages.showNote("This is empty or hidden to begin with. Use its options to fill it in.");
      }
    }
    return didSucceed;
  }

  /** Returns how many objects each slide has, to tell which ones an edit changes. */
  getObjectCounts(): number[] {
    return this.editor.session?.presentation.slides.map(({ objects }) => objects.length) ?? [];
  }

  /**
   * Says if objects were also added to slides other than the current one, since they share its
   * code. Returns whether they were.
   */
  describeOtherSlides(before: number[], verb: string): boolean {
    const { messages, position, session } = this.editor;
    const others = (session?.presentation.slides ?? []).flatMap(({ objects }, index) =>
      index !== position.slideIndex && objects.length > (before[index] ?? Infinity)
        ? [index + 1]
        : [],
    );
    if (others.length === 0 || session?.presentation.slides.length !== before.length) {
      return false;
    }
    const slides = others.length === 1 ? `slide ${others[0]}` : `slides ${others.join(", ")}`;
    messages.showNote(`${verb} on ${slides} too, which use the same code as this slide.`);
    return true;
  }

  private async insertImage(name: string, upload: string | null, size: Size): Promise<void> {
    const area = this.getAvailableArea();
    const scale = Math.min(
      1,
      (area.width * MAX_IMAGE_SCALE) / size.width,
      (area.height * MAX_IMAGE_SCALE) / size.height,
    );
    const placement = this.getPlacement({
      width: Math.round(size.width * scale),
      height: Math.round(size.height * scale),
    });
    await this.insert((slide) => api.addImage({ slide, name, upload, placement }));
  }

  /** Returns the part of the slide that isn't taken up by something like a sidebar. */
  private getAvailableArea(): Bounds {
    const { selection, session, slide } = this.editor;
    const { hitTester, presentation, renderer, runtime } = session!;
    const scale =
      (renderer.state.canvas?.width ?? presentation.size.width) / presentation.size.width;
    const backgrounds = slide!.objects
      .filter((object) => selection.isBackground(object) && runtime.drawings.has(object))
      .flatMap((object) => hitTester.getBounds(object) ?? [])
      .map(({ height, width, x, y }) => ({
        x: x / scale,
        y: y / scale,
        width: width / scale,
        height: height / scale,
      }));
    return getAvailableArea(presentation.size, backgrounds);
  }

  /** Returns the middle of the slide, or next to it if there's already something there. */
  private getPlacement({ height, width }: Size): Placement {
    const area = this.getAvailableArea();
    const centerX = Math.round(area.x + area.width / 2);
    const centerY = Math.round(area.y + area.height / 2);
    const objects = this.editor.slide!.objects as unknown as Record<string, unknown>[];
    for (let index = 0; ; index++) {
      const row = index % MAX_OFFSET_COUNT;
      const x = centerX + (row + Math.floor(index / MAX_OFFSET_COUNT)) * NEW_OBJECT_OFFSET;
      const y = centerY + row * NEW_OBJECT_OFFSET;
      // Text is placed by its left edge, which is half of the width to the left
      const isTaken = objects.some(
        (object) =>
          object["y"] === y && (object["x"] === x || object["x"] === Math.round(x - width / 2)),
      );
      if (!isTaken) {
        return { x, y, width, height };
      }
    }
  }
}
