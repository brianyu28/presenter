const PARAGRAPH_BREAK = '</a:t></a:r></a:p><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>';

/**
 * Makes each line of a slide's notes its own paragraph, in the notes' XML. `pptxgenjs` puts all of a
 * slide's notes in one paragraph, where PowerPoint isn't guaranteed to show line breaks.
 */
export function separateNotesParagraphs(notes: string): string {
  return notes.replace(/<a:t>[^<]*/, (text) => text.replaceAll("\r\n", PARAGRAPH_BREAK));
}
