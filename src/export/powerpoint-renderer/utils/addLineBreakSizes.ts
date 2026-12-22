/**
 * Makes line breaks in a slide's XML the same size as the text before them. Without a size, they have
 * PowerPoint's default one, which adds space between lines of smaller text.
 */
export function addLineBreakSizes(slide: string): string {
  let size: string | undefined;
  return slide.replace(/ sz="(\d+)"|<a:br\/>/g, (match, newSize: string | undefined) => {
    if (newSize !== undefined) {
      size = newSize;
      return match;
    }
    return size === undefined ? match : `<a:br><a:rPr lang="en-US" sz="${size}"/></a:br>`;
  });
}
