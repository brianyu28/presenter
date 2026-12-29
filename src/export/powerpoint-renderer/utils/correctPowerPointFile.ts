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

/** A file that a slide has, which pptxgenjs doesn't document */
interface MediaFile {
  /** What's in it, or nothing until it's read from `path` */
  data?: string;
  readonly extn: string;
  /** Whether it's a picture of the SVG that it comes with, for programs that can't show those */
  readonly isSvgPng?: boolean;
  readonly path: string;
  readonly type: string;
  /** Where it is in the PowerPoint file */
  Target: string;
}

/** A slide's own parts, which pptxgenjs doesn't document */
interface SlideParts {
  readonly _relsMedia?: readonly MediaFile[];
  readonly _slideNum?: number;
  readonly _slideObjects?: readonly { readonly mediaRid?: number }[];
}

/** Corrects parts of a PowerPoint file that `pptxgenjs` doesn't have options for, as it's saved. */
export function correctPowerPointFile(powerpoint: pptxgen): void {
  const repeatedFiles = shareFiles(powerpoint);
  // This step happens after slides and notes are added to the file and before the file is saved
  const steps = powerpoint as unknown as { createChartMediaRels?: CreateMedia };
  const createMedia = steps.createChartMediaRels;
  if (createMedia === undefined) {
    return;
  }

  let hasCorrectedTypes = false;
  steps.createChartMediaRels = (slide, zip, promises) => {
    const {
      _relsMedia: files = [],
      _slideNum: slideNumber,
      _slideObjects = [],
    } = slide as unknown as SlideParts;
    const newFiles = files.filter((file) => !repeatedFiles.has(file));
    createMedia(Object.assign(Object.create(slide), { _relsMedia: newFiles }), zip, promises);
    if (!hasCorrectedTypes) {
      hasCorrectedTypes = true;
      // What PowerPoint calls videos that end in .mov
      const correctTypes = (types: string) => types.replace('"video/mov"', '"video/quicktime"');
      promises.push(correctPart(zip, "[Content_Types].xml", correctTypes));
    }
    const videoIds = _slideObjects.flatMap(({ mediaRid }) => mediaRid ?? []);
    promises.push(
      correctPart(zip, `ppt/notesSlides/notesSlide${slideNumber}.xml`, separateNotesParagraphs),
      correctPart(zip, `ppt/slides/slide${slideNumber}.xml`, (content) =>
        numberShapes(addLineBreakSizes(content)),
      ),
      correctPart(zip, `ppt/slides/_rels/slide${slideNumber}.xml.rels`, (content) =>
        videoIds.reduce(correctVideoType, content),
      ),
    );
  };
}

/** Gives each shape on a slide its own ID, since `pptxgenjs` can give a video the same one as another. */
function numberShapes(content: string): string {
  let id = 0;
  return content.replace(/<p:cNvPr id="\d+"/g, () => `<p:cNvPr id="${++id}"`);
}

/** Says that a file is a video, which `pptxgenjs` only does for the first one on a slide with that file. */
function correctVideoType(relationships: string, id: number): string {
  return relationships.replace(
    `Id="rId${id}" Type="http://schemas.microsoft.com/office/2007/relationships/media"`,
    `Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video"`,
  );
}

/**
 * Makes everything with the same file or picture use one, which `pptxgenjs` only does for files on
 * the same slide. Returns the rest, which don't have to be read or saved.
 */
function shareFiles(powerpoint: pptxgen): ReadonlySet<MediaFile> {
  const { slides = [] } = powerpoint as unknown as { slides?: readonly SlideParts[] };
  const fileByContent = new Map<string, MediaFile>();
  const repeatedFiles = new Set<MediaFile>();
  for (const file of slides.flatMap(({ _relsMedia = [] }) => _relsMedia)) {
    if (file.type === "online" || file.isSvgPng) {
      continue;
    }
    const content = `${file.extn} ${file.data || file.path}`;
    const first = fileByContent.get(content);
    if (first === undefined) {
      fileByContent.set(content, file);
    } else {
      file.Target = first.Target;
      // Anything here keeps it from being read
      file.data = "repeated";
      repeatedFiles.add(file);
    }
  }
  return repeatedFiles;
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
