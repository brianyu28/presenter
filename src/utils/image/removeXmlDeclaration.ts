/** Removes an SVG's XML declaration, which isn't needed and can prevent it from loading. */
export function removeXmlDeclaration(svg: string): string {
  return svg.replace(/<\?xml[^?]*\?>\s*/g, "");
}
