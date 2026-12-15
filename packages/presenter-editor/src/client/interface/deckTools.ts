import type { Color, Presentation } from "presenter";

import { DeckImage, ExportKind, ThemeGroup, ThemeValue } from "../../shared/protocol";
import { createColorInput, PaletteColor } from "../panel/colorInput";
import { Child, createElement } from "./dom";
import { createIcon } from "./icons";

/** Fills a menu once what goes in it has loaded, showing that it's loading until then. */
function createLoadingContents(load: (container: HTMLElement) => Promise<void>): HTMLElement {
  const container = createElement("div", { className: "deck-menu" }, [
    createElement("p", { className: "menu-loading" }, ["Loading…"]),
  ]);
  load(container).catch((error: unknown) => {
    container.replaceChildren(
      createElement("p", { className: "menu-error" }, [
        error instanceof Error ? error.message : String(error),
      ]),
    );
  });
  return container;
}

// Theme

interface ThemeProps {
  readonly getTheme: () => Promise<ThemeGroup[]>;
  readonly getPalette: () => PaletteColor[];
  readonly canEditLibraries: boolean;
  readonly onChange: (group: ThemeGroup, value: ThemeValue, text: string) => Promise<boolean>;
  /** Starts a prompt to make a theme, or is null if there's no agent to ask */
  readonly onAsk: (() => void) | null;
}

/** Shows the colors and fonts that the presentation keeps together, to change them in one place. */
export function createThemeContents(props: ThemeProps): HTMLElement {
  const contents = createLoadingContents(async (container) => {
    const groups = await props.getTheme();
    container.replaceChildren(...createThemeGroups(groups, props, () => refresh()));
  });
  const refresh = async () => {
    const groups = await props.getTheme();
    contents.replaceChildren(...createThemeGroups(groups, props, () => refresh()));
  };
  contents.classList.add("theme-menu");
  return contents;
}

function createThemeGroups(
  groups: ThemeGroup[],
  props: ThemeProps,
  refresh: () => Promise<void>,
): HTMLElement[] {
  if (groups.length === 0) {
    return [
      createElement("div", { className: "empty-state" }, [
        createIcon("theme"),
        createElement("p", {}, ["This presentation doesn’t have a theme yet."]),
        createElement("small", {}, [
          "Presentations can define a set of standard colors and fonts.",
        ]),
        props.onAsk !== null &&
          createElement("button", { onclick: props.onAsk }, ["Ask for a theme"]),
      ]),
    ];
  }
  // The presentation's own theme comes first
  const sorted = groups.toSorted((a, b) => Number(a.isLibrary) - Number(b.isLibrary));
  return sorted.map((group) => {
    const canEdit = group.isEditable && (!group.isLibrary || props.canEditLibraries);
    const colors = group.values.filter(({ color }) => color !== null);
    const fonts = group.values.filter(({ font }) => font !== null);
    const change = async (value: ThemeValue, text: string) => {
      if (await props.onChange(group, value, text)) {
        await refresh();
      }
    };
    return createElement("section", { className: "theme-group" }, [
      createElement("h3", {}, [
        group.name || "Colors",
        createElement("small", { title: group.file }, [group.displayPath]),
      ]),
      group.isLibrary &&
        createElement("p", { className: "hint-text" }, [
          canEdit
            ? "This is in a library, so other presentations that use it change too."
            : "This is in shared code. Choose “Edit shared code” to change it.",
        ]),
      createElement(
        "div",
        { className: "theme-colors" },
        colors.map((value) => createThemeColor(value, canEdit, props.getPalette, change)),
      ),
      fonts.length > 0 &&
        createElement(
          "div",
          { className: "theme-fonts" },
          fonts.map((value) => createThemeFont(value, canEdit, change)),
        ),
    ]);
  });
}

function createThemeColor(
  value: ThemeValue,
  canEdit: boolean,
  getPalette: () => PaletteColor[],
  onChange: (value: ThemeValue, text: string) => Promise<void>,
): HTMLElement {
  const input = createColorInput(value.color as Color, getPalette, (color) => {
    void onChange(value, getColorCode(color, value.code));
  });
  input.querySelectorAll("button, input").forEach((element) => {
    (element as HTMLButtonElement).disabled = !canEdit;
  });
  return createElement("div", { className: "theme-row", title: value.path.join(".") }, [
    createElement("span", { className: "theme-name" }, [getName(value.path)]),
    input,
  ]);
}

function createThemeFont(
  value: ThemeValue,
  canEdit: boolean,
  onChange: (value: ThemeValue, text: string) => Promise<void>,
): HTMLElement {
  const input = createElement("input", {
    value: value.font ?? "",
    disabled: !canEdit,
    spellcheck: false,
    onchange: () => void onChange(value, JSON.stringify(input.value)),
    onkeydown: (event) => {
      if (event.key === "Enter") {
        input.blur();
      }
    },
  });
  input.style.fontFamily = value.font ?? "";
  return createElement("label", { className: "theme-row", title: value.path.join(".") }, [
    createElement("span", { className: "theme-name" }, [getName(value.path)]),
    input,
  ]);
}

/** Writes "PRIMARY" in "Color.PRIMARY" as "Primary". */
function getName(path: string[]): string {
  const name = path.at(-1) ?? "";
  return name
    .toLowerCase()
    .split("_")
    .join(" ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

/** Writes a color the way that the code already did, as numbers or as hex. */
function getColorCode({ alpha, blue, green, red }: Color, previous: string): string {
  const round = (channel: number) => Math.round(channel);
  if (/Color\(\s*["']/.test(previous)) {
    const hex = [red, green, blue, ...(alpha < 1 ? [Math.round(alpha * 255)] : [])]
      .map((channel) => round(channel).toString(16).padStart(2, "0"))
      .join("");
    return `Color("#${hex}")`;
  }
  const channels = [red, green, blue].map(round);
  return `Color(${[...channels, ...(alpha < 1 ? [Math.round(alpha * 100) / 100] : [])].join(", ")})`;
}

// Images

interface ImagesProps {
  readonly getImages: () => Promise<DeckImage[]>;
  /** Where the presentation serves an image from its public folder */
  readonly getUrl: (image: DeckImage) => string;
  readonly onInsert: (image: DeckImage) => void;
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

const EXPORTS: { kind: ExportKind; name: string; description: string }[] = [
  { kind: "pdf", name: "PDF", description: "A page for each build" },
  { kind: "powerpoint", name: "PowerPoint", description: "A slide for each build" },
  { kind: "images", name: "Images", description: "A PNG of each build" },
  { kind: "notes", name: "Speaker notes", description: "Notes next to each build" },
];

/** Lists the ways to export the presentation. */
export function createExportContents(
  onExport: (kind: ExportKind) => void,
  close: () => void,
): Child[] {
  return [
    createElement("h3", {}, ["Export"]),
    ...EXPORTS.map(({ description, kind, name }) =>
      createElement(
        "button",
        {
          className: "export-choice",
          title: description,
          onclick: () => {
            close();
            onExport(kind);
          },
        },
        [name],
      ),
    ),
  ];
}

// Grid

interface GridProps {
  readonly onSelect: (index: number) => void;
  readonly onMove: (from: number, to: number) => void;
  readonly onClose: () => void;
  /** Returns the folder that each slide's code is in, to group them by */
  readonly getSections: () => Promise<(string | null)[]>;
}

interface GridSource {
  readonly presentation: Presentation;
  readonly renderer: {
    readonly state: { readonly canvas: HTMLCanvasElement | null };
    readonly props: { readonly scale: number };
    renderCanvas(
      canvas: HTMLCanvasElement,
      slideIndex: number,
      buildIndex: number,
      time: null,
      scale: number,
      resolution: number,
    ): void;
  };
}

const GRID_THUMBNAIL_WIDTH = 360;
/** How many slides there are in a section on average, at least, for sections to be shown */
const MIN_SECTION_LENGTH = 3;

/** Shows every slide at once, to go to one or move them around. */
export class GridView {
  private source: GridSource | null = null;
  private currentIndex = 0;
  private draggedIndex: number | null = null;
  private drawTimer = 0;
  private readonly content = createElement("div", { className: "grid-content" });
  readonly element = createElement("div", { className: "grid-view", hidden: true }, [
    createElement("div", { className: "grid-header" }, [
      createElement("h2", {}, ["Slides"]),
      createElement("span", { className: "hint-text" }, ["Drag slides to move them."]),
      createElement("span", { className: "spacer" }),
      createElement(
        "button",
        {
          className: "icon-button",
          title: "Close (Escape)",
          ariaLabel: "Close",
          onclick: () => this.props.onClose(),
        },
        [createIcon("close")],
      ),
    ]),
    this.content,
  ]);

  constructor(private readonly props: GridProps) {}

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  setOpen(isOpen: boolean): void {
    this.element.hidden = !isOpen;
    if (isOpen) {
      void this.render();
    } else {
      window.clearTimeout(this.drawTimer);
    }
  }

  update(source: GridSource | null, currentIndex: number): void {
    this.source = source;
    this.currentIndex = currentIndex;
    if (this.isOpen) {
      void this.render();
    }
  }

  private async render(): Promise<void> {
    const { source } = this;
    if (source === null) {
      return;
    }
    const sections = await this.props.getSections().catch(() => []);
    if (source !== this.source) {
      return;
    }
    const { size, slides } = source.presentation;
    this.element.style.setProperty("--slide-aspect", `${size.width} / ${size.height}`);
    // Folders only make sections if slides are mostly kept together by them
    const runCount = sections.filter((section, index) => section !== sections[index - 1]).length;
    const hasSections =
      new Set(sections.filter((section) => section !== null)).size > 1 &&
      runCount <= slides.length / MIN_SECTION_LENGTH;
    const canvases: HTMLCanvasElement[] = [];
    const children: HTMLElement[] = [];
    let list: HTMLElement | null = null;
    slides.forEach((slide, index) => {
      const section = sections[index] ?? null;
      if (list === null || (hasSections && section !== (sections[index - 1] ?? null))) {
        if (hasSections) {
          children.push(createElement("h3", { className: "grid-section" }, [section ?? "Other"]));
        }
        list = createElement("ol", { className: "grid-list" });
        children.push(list);
      }
      const canvas = createElement("canvas");
      canvases.push(canvas);
      const card = createElement(
        "li",
        {
          className: index === this.currentIndex ? "current" : "",
          draggable: true,
          ondragstart: (event) => {
            this.draggedIndex = index;
            event.dataTransfer?.setData("text/plain", String(index));
            card.classList.add("dragging");
          },
          ondragend: () => {
            this.draggedIndex = null;
            card.classList.remove("dragging");
            this.showDrop(null);
          },
          ondragover: (event) => {
            if (this.draggedIndex !== null && this.draggedIndex !== index) {
              event.preventDefault();
              const { left, width } = card.getBoundingClientRect();
              this.showDrop(card, event.clientX > left + width / 2);
            }
          },
          ondrop: (event) => {
            const from = this.draggedIndex;
            if (from === null) {
              return;
            }
            event.preventDefault();
            const { left, width } = card.getBoundingClientRect();
            const isAfter = event.clientX > left + width / 2;
            const to = index + (isAfter ? 1 : 0) - (from < index ? 1 : 0);
            this.showDrop(null);
            if (to !== from) {
              this.props.onMove(from, to);
            }
          },
        },
        [
          createElement(
            "button",
            {
              title: `Go to slide ${index + 1}`,
              onclick: () => {
                this.props.onSelect(index);
                this.props.onClose();
              },
            },
            [
              canvas,
              createElement("span", { className: "grid-label" }, [
                createElement("b", {}, [String(index + 1)]),
                slide.title || "Untitled",
              ]),
            ],
          ),
        ],
      );
      list!.append(card);
    });
    this.content.replaceChildren(...children);
    this.drawAll(source, canvases);
    this.content.querySelector("li.current")?.scrollIntoView({ block: "nearest" });
  }

  private showDrop(card: HTMLElement | null, isAfter = false): void {
    for (const other of this.content.querySelectorAll(".drop-before, .drop-after")) {
      other.classList.remove("drop-before", "drop-after");
    }
    card?.classList.add(isAfter ? "drop-after" : "drop-before");
  }

  /** Draws slides one at a time, so that the page keeps responding. */
  private drawAll(source: GridSource, canvases: HTMLCanvasElement[]): void {
    window.clearTimeout(this.drawTimer);
    const { presentation, renderer } = source;
    const { size, slides } = presentation;
    const resolution = GRID_THUMBNAIL_WIDTH / size.width;
    const drawNext = (index: number) => {
      const canvas = canvases[index];
      if (canvas === undefined || source !== this.source || !this.isOpen) {
        return;
      }
      try {
        const drawn = renderer.state.canvas!.ownerDocument.createElement("canvas");
        renderer.renderCanvas(
          drawn,
          index,
          slides[index]!.animations.length,
          null,
          renderer.props.scale,
          resolution,
        );
        canvas.width = Math.round(size.width * resolution);
        canvas.height = Math.round(size.height * resolution);
        canvas.getContext("2d")?.drawImage(drawn, 0, 0, canvas.width, canvas.height);
      } catch (error) {
        console.warn(error);
      }
      this.drawTimer = window.setTimeout(() => drawNext(index + 1));
    };
    drawNext(0);
  }
}
