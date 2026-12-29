import { DrawnLink } from "../../utils/getDrawnLinks";
import { readPdf } from "./readPdf";

export interface PdfLink extends DrawnLink {
  /** The page that the link is on, starting at 0 */
  readonly page: number;
}

interface PdfUpdate {
  readonly title: string;
  readonly author: string | null;
  readonly links: readonly PdfLink[];
}

/**
 * Returns a PDF with its title, author and links, since skia-canvas doesn't have options for them.
 * PDFs can be updated by adding to the end of the file, so this adds new versions of the parts that
 * change, along with a table of where to find them.
 */
export function updatePdf(pdf: Buffer, { title, author, links }: PdfUpdate): Buffer {
  const file = readPdf(pdf);
  if (file === null) {
    return pdf;
  }
  const { infoId, pageIds, readObject, tableOffset, trailer } = file;

  const contentById = new Map<number, string>();
  contentById.set(
    infoId,
    dictionary([
      `/Title ${toPdfString(title)}`,
      ...(author === null ? [] : [`/Author ${toPdfString(author)}`]),
      `/Producer ${toPdfString("Presenter.js")}`,
    ]),
  );

  let { size } = file;
  for (const [page, pageId] of pageIds.entries()) {
    const pageLinks = links.filter((link) => link.page === page);
    if (pageLinks.length === 0) {
      continue;
    }
    const content = readObject(pageId);
    const height = Number(/\/MediaBox \[0 0 \S+ ([\d.]+)\]/.exec(content)?.[1]);
    const ids = pageLinks.map(({ box: { origin, size: boxSize }, target }) => {
      const id = size++;
      // PDFs are measured from the bottom left corner
      const [left, top] = [origin.x, height - origin.y];
      const corners = [left, top - boxSize.height, left + boxSize.width, top];
      const action =
        "url" in target
          ? `/A <</S /URI /URI <${Buffer.from(target.url).toString("hex")}>>>`
          : `/Dest [${pageIds[target.page]} 0 R /Fit]`;
      contentById.set(
        id,
        dictionary([
          "/Type /Annot",
          "/Subtype /Link",
          `/Rect [${corners.map((value) => value.toFixed(2)).join(" ")}]`,
          "/Border [0 0 0]",
          action,
        ]),
      );
      return `${id} 0 R`;
    });
    contentById.set(pageId, content.replace(/>>\s*$/, `\n/Annots [${ids.join(" ")}]>>`));
  }

  let update = "\n";
  const entries = [...contentById].map(([id, content]) => {
    const offset = pdf.length + update.length;
    update += `${id} 0 obj\n${content}\nendobj\n`;
    return `${id} 1\n${offset.toString().padStart(10, "0")} 00000 n \n`;
  });
  const newTrailer = trailer.replace(/\/Size \d+/, `/Size ${size}`);
  const newTableOffset = pdf.length + update.length;
  update +=
    `xref\n${entries.join("")}` +
    `trailer\n<<${newTrailer}\n/Prev ${tableOffset}>>\n` +
    `startxref\n${newTableOffset}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(update, "latin1")]);
}

function dictionary(entries: readonly string[]): string {
  return `<<${entries.join("\n")}>>`;
}

/** PDF strings are written as hexadecimal UTF-16, which supports every character. */
function toPdfString(value: string): string {
  return `<feff${Buffer.from(value, "utf16le").swap16().toString("hex")}>`;
}
