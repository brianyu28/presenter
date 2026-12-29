import { mkdir, writeFile } from "fs/promises";
import path from "path";
import type { Canvas } from "skia-canvas";

import { DEFAULT_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { drawSlide } from "../../renderer/browser-canvas/utils/drawSlide";
import { Presentation } from "../../types/Presentation";
import { prepareObjects } from "../../utils/presentation/prepareObjects";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { getKeySlideBuildIndices } from "../../utils/slide/getKeySlideBuildIndices";
import { createCanvasElement } from "../utils/createCanvasElement";
import { createPath2D } from "../utils/createPath2D";
import { loadSkiaCanvas } from "../utils/exportPackages";
import { DrawnLink, getDrawnLinks } from "../utils/getDrawnLinks";
import { getUnifiedContext } from "../utils/getUnifiedContext";
import { loadPresentationImages } from "../utils/loadPresentationImages";
import { PDFRendererProps } from "./types/PDFRendererProps";
import { PDF_RENDERER_DEFAULT_STATE, PDFRendererState } from "./types/PDFRendererState";
import { PdfLink, updatePdf } from "./utils/updatePdf";

export class PDFRenderer {
  props: PDFRendererProps;
  state: PDFRendererState;

  constructor(props: Partial<PDFRendererProps>) {
    const { objectRenderers, ...rest } = props;
    this.props = {
      presentation: Presentation(),
      author: null,
      links: true,
      objectRenderers: {
        ...DEFAULT_OBJECT_RENDERERS,
        ...objectRenderers,
      },
      resourcePathPrefix: "",
      ...rest,
    };
    this.state = { ...PDF_RENDERER_DEFAULT_STATE };
  }

  async save(filename: string): Promise<void> {
    await loadSkiaCanvas();
    const { presentation, resourcePathPrefix } = this.props;
    warnAboutPresentation(presentation);
    await prepareObjects(presentation);

    this.state = {
      ...PDF_RENDERER_DEFAULT_STATE,
      imageById: await loadPresentationImages(presentation, resourcePathPrefix),
    };

    const canvas = createCanvasElement(presentation.size);
    const links: PdfLink[] = [];
    let page = 0;

    for (let slideIndex = 0; slideIndex < presentation.slides.length; slideIndex++) {
      const slide = presentation.slides[slideIndex];
      if (slide === undefined) {
        continue;
      }

      const keyBuildIndices = getKeySlideBuildIndices(slide);
      for (const buildIndex of keyBuildIndices) {
        const pageLinks = this.addPage(canvas, slideIndex, buildIndex);
        links.push(...pageLinks.map((link) => ({ ...link, page })));
        page++;
      }
    }

    await mkdir(path.dirname(filename), { recursive: true });
    const pdf = await canvas.toBuffer("pdf");
    const { author } = this.props;
    await writeFile(filename, updatePdf(pdf, { title: presentation.title, author, links }));
  }

  /** Adds a build as the next page, and returns the links on it. */
  addPage(canvas: Canvas, slideIndex: number, buildIndex: number): DrawnLink[] {
    const { links: hasLinks, objectRenderers, presentation } = this.props;
    const { imageById } = this.state;
    if (presentation.slides[slideIndex] === undefined) {
      return [];
    }

    const links: DrawnLink[] = [];
    const { width, height } = presentation.size;
    drawSlide({
      ctx: getUnifiedContext(canvas.newPage(width, height)),
      presentation,
      slideIndex,
      buildIndex,
      createPath2D,
      handlers: hasLinks
        ? {
            add: (args) => links.push(...getDrawnLinks(args, presentation)),
          }
        : undefined,
      imageById,
      objectRenderers,
    });
    return links;
  }
}
