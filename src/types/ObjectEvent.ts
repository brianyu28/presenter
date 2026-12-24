import type { WebViewContext } from "../objects/WebView";

/** A click or drag of an object, and ways to change slides because of it. */
export interface ObjectEvent extends Pick<WebViewContext, "goTo" | "next" | "previous"> {
  /** Where the pointer is, in the same coordinates as the object's own position. */
  readonly x: number;
  readonly y: number;
  /**
   * Where the object's center should go while it's dragged, so that it doesn't jump when it's picked
   * up near an edge.
   */
  readonly centerX: number;
  readonly centerY: number;
}

/** What to do when an object is clicked or dragged while presenting. */
export type ObjectEventHandler = (event: ObjectEvent) => void;
