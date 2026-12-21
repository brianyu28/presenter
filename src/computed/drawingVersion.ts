let version = 0;

/**
 * Goes up when drawing the same objects again could give a different result, like once a font has
 * loaded and text measures differently, so that computed objects aren't drawn from before then.
 */
export function getDrawingVersion(): number {
  return version;
}

/** Forgets what computed objects have drawn and remembered so far. */
export function invalidateDrawings(): void {
  version++;
}
