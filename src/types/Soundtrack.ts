import { defined } from "../utils/core/defined";
/** An audio file that plays alongside a presentation, such as narration or music for a video. */
export interface Soundtrack {
  /** The audio file's path or URL, like an image's: paths are in the public directory. */
  readonly src: string;

  /**
   * Where in the audio the first slide starts, in milliseconds, which must be 0 or more. To start
   * the audio after the first slide does, add silence to the start of the audio file instead.
   */
  readonly start: number;
}

export function Soundtrack(props: Partial<Soundtrack> & Pick<Soundtrack, "src">): Soundtrack {
  return {
    start: 0,
    ...defined(props),
  };
}
