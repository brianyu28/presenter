/** Thrown when what's being drawn can't be turned into outlines, such as an image. */
export class UnsupportedDrawingError extends Error {
  constructor(readonly drawing: string) {
    super(`There are no outlines for ${drawing}`);
    this.name = "UnsupportedDrawingError";
  }
}
