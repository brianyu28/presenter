interface PdfMetadata {
  readonly title: string;
  readonly author: string | null;
}

/**
 * Returns a PDF with its title and author set, since skia-canvas doesn't have options for them.
 * PDFs can be updated by adding to the end of the file, so this adds a new version of the PDF's
 * information along with a table of where to find it.
 */
export function setPdfMetadata(pdf: Buffer, { title, author }: PdfMetadata): Buffer {
  const [, trailer, infoId, tableOffset] =
    /trailer\s*<<((?:(?!trailer)[\s\S])*?\/Info (\d+) 0 R[\s\S]*?)>>\s*startxref\s+(\d+)\s+%%EOF\s*$/.exec(
      pdf.subarray(-2048).toString("latin1"),
    ) ?? [];
  if (trailer === undefined) {
    return pdf;
  }

  const info = [
    `/Title ${toPdfString(title)}`,
    ...(author === null ? [] : [`/Author ${toPdfString(author)}`]),
    `/Producer ${toPdfString("Presenter.js")}`,
  ].join("\n");
  const object = `${infoId} 0 obj\n<<${info}>>\nendobj\n`;
  const infoOffset = pdf.length + 1;

  return Buffer.concat([
    pdf,
    Buffer.from(
      `\n${object}xref\n${infoId} 1\n${infoOffset.toString().padStart(10, "0")} 00000 n \n` +
        `trailer\n<<${trailer}\n/Prev ${tableOffset}>>\n` +
        `startxref\n${infoOffset + object.length}\n%%EOF\n`,
      "latin1",
    ),
  ]);
}

/** PDF strings are written as hexadecimal UTF-16, which supports every character. */
function toPdfString(value: string): string {
  return `<feff${Buffer.from(value, "utf16le").swap16().toString("hex")}>`;
}
