import { mkdir, writeFile } from "fs/promises";
import path from "path";
import type { Canvas } from "skia-canvas";

import { DEFAULT_OBJECT_RENDERERS } from "../../renderer/browser-canvas/utils/defaultObjectRenderers";
import { drawSlide } from "../../renderer/browser-canvas/utils/drawSlide";
import { Presentation } from "../../types/Presentation";
import { prepareEquations } from "../../utils/presentation/prepareEquations";
import { warnAboutPresentation } from "../../utils/presentation/warnAboutPresentation";
import { getKeySlideBuildIndices } from "../../utils/slide/getKeySlideBuildIndices";
import { createCanvasElement } from "../utils/createCanvasElement";
import { createPath2D } from "../utils/createPath2D";
import { loadSkiaCanvas } from "../utils/exportPackages";
import { getUnifiedContext } from "../utils/getUnifiedContext";
import { loadPresentationImages } from "../utils/loadPresentationImages";
import { PDFRendererProps } from "./types/PDFRendererProps";
import { PDF_RENDERER_DEFAULT_STATE, PDFRendererState } from "./types/PDFRendererState";
import { setPdfMetadata } from "./utils/setPdfMetadata";

export class PDFRenderer {
  props: PDFRendererProps;
  state: PDFRendererState;

  constructor(props: Partial<PDFRendererProps>) {
    const { objectRenderers, ...rest } = props;
    this.props = {
      presentation: Presentation(),
      author: null,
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
    await prepareEquations(presentation);

    this.state = {
      ...PDF_RENDERER_DEFAULT_STATE,
      imageById: await loadPresentationImages(presentation, resourcePathPrefix),
    };

    const canvas = createCanvasElement(presentation.size);

    for (let slideIndex = 0; slideIndex < presentation.slides.length; slideIndex++) {
      const slide = presentation.slides[slideIndex];
      if (slide === undefined) {
        continue;
      }

      const keyBuildIndices = getKeySlideBuildIndices(slide);
      for (const buildIndex of keyBuildIndices) {
        this.addPage(canvas, slideIndex, buildIndex);
      }
    }

    await mkdir(path.dirname(filename), { recursive: true });
    const pdf = await canvas.toBuffer("pdf");
    const { author } = this.props;
    await writeFile(filename, setPdfMetadata(pdf, { title: presentation.title, author }));
  }

  addPage(canvas: Canvas, slideIndex: number, buildIndex: number): void {
    const { objectRenderers, presentation } = this.props;
    const { imageById } = this.state;
    const slide = presentation.slides[slideIndex];
    if (slide === undefined) {
      return;
    }

    const { width, height } = presentation.size;
    drawSlide({
      ctx: getUnifiedContext(canvas.newPage(width, height)),
      presentation,
      slide,
      buildIndex,
      createPath2D,
      imageById,
      objectRenderers,
    });
  }
}
