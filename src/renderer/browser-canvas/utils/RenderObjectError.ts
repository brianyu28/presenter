import { SlideObject } from "../../../types/SlideObject";

/** An error from an object's renderer, with the object that couldn't be rendered. */
export class RenderObjectError extends Error {
  constructor(
    /** An object that's on the slide, as defined there, before any animations */
    readonly object: SlideObject,
    override readonly cause: unknown,
  ) {
    super(
      `Could not render ${object.objectType}: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.name = "RenderObjectError";
  }
}
