import { LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

/**
 * A video, which is still until `PlayVideo` plays it, unless `isPlaying` is set. Its sound fades with
 * its opacity, and it only plays while it can be seen.
 *
 * It starts over when its slide opens. It keeps playing if the next slide has the same object, or
 * one with the same `key`, that's playing too.
 */
export interface Video extends SlideObject {
  readonly objectType: typeof ObjectType.VIDEO;
  readonly anchor: Anchor;
  readonly cornerRadius: number;
  /** `null` follows from the width and the poster's proportions, or the video's without a poster. */
  readonly height: number | null;
  /** Whether it goes back to the start whenever it ends. */
  readonly isLooped: boolean;
  readonly isPlaying: boolean;
  /** An image to show until it plays, instead of the first frame. */
  readonly poster: string | null;
  /** The path or URL of the video. */
  readonly src: string | null;
  /**
   * Which part of the video it shows, in milliseconds, or where it plays from. With `null`, it stays
   * wherever playing has got to. To go back to somewhere that it has already played from, use
   * `PlayVideo` with a `from`.
   */
  readonly time: number | null;
  /** From 0, which is silent, to 1. */
  readonly volume: number;
  /** `null` follows from the height, the same way. */
  readonly width: number | null;
  readonly x: number;
  readonly y: number;
}

export function Video(props: LiveProps<Video> | null = null): Video {
  return SlideObject({
    objectType: ObjectType.VIDEO,
    anchor: DEFAULT_ANCHOR,
    cornerRadius: 0,
    height: null,
    isLooped: false,
    isPlaying: false,
    poster: null,
    src: null,
    time: 0,
    volume: 1,
    width: null,
    x: 0,
    y: 0,
    ...defined(props as Partial<Video> | null),
  });
}
