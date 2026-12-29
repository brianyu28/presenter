import type { Video } from "../objects/Video";
import { Animate, AnimationParams } from "../types/Animate";
import { Easing } from "../types/Easing";
import { Interpolator } from "../types/Interpolator";
import { Update } from "../types/Update";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";
import { defined } from "../utils/core/defined";

export type PlayVideoParams = Pick<
  AnimationParams<Video>,
  "block" | "delay" | "isKey" | "notes" | "shortcut"
> &
  (PlayOnParams | PlayPartParams);

interface PlayOnParams {
  /** Where in the video to start, in milliseconds. By default, it's wherever the video is. */
  readonly from?: number;
  readonly to?: undefined;
}

interface PlayPartParams {
  /** Where in the video to start, in milliseconds, which has to be given with a `to`. */
  readonly from: number;
  /** Where in the video to stop, in milliseconds. Without this, it plays until the end. */
  readonly to: number;
}

/** Where a video keeps which `PlayVideo` moved it last, since another can start it at the same time. */
const START = Symbol("presenter.videoStart");

/** Returns what last moved a video to where it plays from, or `null` if nothing has. */
export function getVideoStart(video: Video): object | null {
  return (video as { [START]?: object })[START] ?? null;
}

/**
 * Plays a video, or each one in a list, from wherever it is, or from `from`. It keeps playing during
 * the builds after this one, unless there's a `to`: then it's an animation, which lasts as long as
 * that part of the video does.
 */
export function PlayVideo(video: Video, params?: PlayVideoParams): Animate<Video> | Update<Video>;
export function PlayVideo(
  videos: readonly Video[],
  params?: PlayVideoParams & StaggerParams,
): (Animate<Video> | Update<Video>)[];
export function PlayVideo(
  target: Video | readonly Video[],
  params: PlayVideoParams & StaggerParams = {},
): Animate<Video> | Update<Video> | (Animate<Video> | Update<Video>)[] {
  type Play = Animate<Video> | Update<Video>;
  return animateEach<Video, PlayVideoParams, Play>(
    target,
    params,
    (video, { from, to, ...rest }) => {
      if (to === undefined) {
        const props = { isPlaying: true, ...(from !== undefined && { time: from, [START]: {} }) };
        return Update(video, props, rest);
      }
      return Animate(
        video,
        { isPlaying: false, time: to },
        {
          ...defined(rest),
          duration: Math.max(0, to - from),
          easing: Easing.LINEAR,
          interpolators: [playBetween(from, to)],
        },
      );
    },
  );
}

/** Plays a video from one time to another, whatever it was doing before. */
function playBetween(start: number, end: number): Interpolator<unknown> {
  return {
    check: (_, key): _ is unknown => key === "time" || key === "isPlaying",
    interpolate: (_, __, proportion, key) =>
      key === "isPlaying" || start + (end - start) * proportion,
  };
}
