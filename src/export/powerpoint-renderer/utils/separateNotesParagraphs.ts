import type pptxgen from "pptxgenjs";

const PARAGRAPH_BREAK = '</a:t></a:r></a:p><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>';

/** The part of JSZip that's used here */
interface ZipFile {
  file(path: string): { async(type: "string"): Promise<string> } | null;
  file(path: string, content: string): void;
}

/** A step in creating a PowerPoint file that pptxgenjs doesn't document */
type CreateMedia = (slide: pptxgen.Slide, zip: ZipFile, promises: Promise<unknown>[]) => void;

/**
 * Makes each line of a slide's notes its own paragraph. `pptxgenjs` puts all of a slide's notes in
 * one paragraph, where PowerPoint isn't guaranteed to show line breaks.
 */
export function separateNotesParagraphs(powerpoint: pptxgen): void {
  // This step happens after the notes are added to the file and before the file is saved
  const steps = powerpoint as unknown as { createChartMediaRels?: CreateMedia };
  const createMedia = steps.createChartMediaRels;
  if (createMedia === undefined) {
    return;
  }

  steps.createChartMediaRels = (slide, zip, promises) => {
    createMedia(slide, zip, promises);
    const slideNumber = (slide as { _slideNum?: number })._slideNum;
    promises.push(separateParagraphs(zip, `ppt/notesSlides/notesSlide${slideNumber}.xml`));
  };
}

async function separateParagraphs(zip: ZipFile, notesPath: string): Promise<void> {
  // Layouts don't have notes
  const notes = await zip.file(notesPath)?.async("string");
  if (notes !== undefined) {
    const separatedNotes = notes.replace(/<a:t>[^<]*/, (text) =>
      text.replaceAll("\r\n", PARAGRAPH_BREAK),
    );
    zip.file(notesPath, separatedNotes);
  }
}
