interface PdfFile {
  /** What's in the dictionary at the end of the file, about the file as a whole */
  readonly trailer: string;
  /** Where the table of the file's objects is */
  readonly tableOffset: number;
  /** One more than the highest object ID */
  readonly size: number;
  readonly infoId: number;
  /** The ID of each page's object, in order */
  readonly pageIds: readonly number[];
  readonly readObject: (id: number) => string;
}

/** Length of each entry in a PDF's table of objects */
const ENTRY_LENGTH = 20;

/** Reads what's needed to update a PDF from skia-canvas. Returns `null` for any other kind. */
export function readPdf(pdf: Buffer): PdfFile | null {
  const [, trailer, tableOffsetText] =
    /trailer\s*<<((?:(?!trailer)[\s\S])*?)>>\s*startxref\s+(\d+)\s+%%EOF\s*$/.exec(
      pdf.subarray(-2048).toString("latin1"),
    ) ?? [];
  if (trailer === undefined) {
    return null;
  }

  const tableOffset = Number(tableOffsetText);
  const heading = /^xref\s+0 (\d+)\s*?\n/.exec(
    pdf.subarray(tableOffset, tableOffset + 64).toString("latin1"),
  );
  const infoId = getReference(trailer, "Info");
  const rootId = getReference(trailer, "Root");
  if (heading === null || infoId === null || rootId === null) {
    return null;
  }

  const readObject = (id: number): string => {
    const entryOffset = tableOffset + heading[0].length + id * ENTRY_LENGTH;
    const offset = Number(pdf.subarray(entryOffset, entryOffset + 10).toString("latin1"));
    const start = pdf.indexOf("obj", offset) + "obj".length;
    return pdf.subarray(start, pdf.indexOf("endobj", start)).toString("latin1").trim();
  };
  /** Pages are in a tree, with a limited number in each part of it */
  const getPageIds = (id: number): number[] => {
    const kids = /\/Kids \[([^\]]*)\]/.exec(readObject(id))?.[1];
    return kids === undefined
      ? [id]
      : [...kids.matchAll(/(\d+) 0 R/g)].flatMap(([, kid]) => getPageIds(Number(kid)));
  };
  const pagesId = getReference(readObject(rootId), "Pages");
  return {
    infoId,
    pageIds: pagesId === null ? [] : getPageIds(pagesId),
    readObject,
    size: Number(heading[1]),
    tableOffset,
    trailer,
  };
}

function getReference(dictionary: string, name: string): number | null {
  const id = new RegExp(`/${name} (\\d+) 0 R`).exec(dictionary)?.[1];
  return id === undefined ? null : Number(id);
}
