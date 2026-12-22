import type pptxgen from "pptxgenjs";

import { addLineBreakSizes } from "./addLineBreakSizes";
import { separateNotesParagraphs } from "./separateNotesParagraphs";

/** The part of JSZip that's used here */
interface ZipFile {
  file(path: string): { async(type: "string"): Promise<string> } | null;
  file(path: string, content: string): void;
}

/** A step in creating a PowerPoint file that pptxgenjs doesn't document */
type CreateMedia = (slide: pptxgen.Slide, zip: ZipFile, promises: Promise<unknown>[]) => void;

/** Corrects parts of a PowerPoint file that `pptxgenjs` doesn't have options for, as it's saved. */
export function correctPowerPointFile(powerpoint: pptxgen): void {
  // This step happens after slides and notes are added to the file and before the file is saved
  const steps = powerpoint as unknown as { createChartMediaRels?: CreateMedia };
  const createMedia = steps.createChartMediaRels;
  if (createMedia === undefined) {
    return;
  }

  steps.createChartMediaRels = (slide, zip, promises) => {
    createMedia(slide, zip, promises);
    const slideNumber = (slide as { _slideNum?: number })._slideNum;
    promises.push(
      correctPart(zip, `ppt/notesSlides/notesSlide${slideNumber}.xml`, separateNotesParagraphs),
      correctPart(zip, `ppt/slides/slide${slideNumber}.xml`, addLineBreakSizes),
    );
  };
}

async function correctPart(
  zip: ZipFile,
  path: string,
  correct: (content: string) => string,
): Promise<void> {
  // Layouts don't have notes
  const content = await zip.file(path)?.async("string");
  if (content !== undefined) {
    zip.file(path, correct(content));
  }
}
