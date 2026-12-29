import type { Video } from "../objects/Video";
import { Update, UpdateParams } from "../types/Update";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";

/** Pauses a video, or each one in a list. `PlayVideo` continues it from there. */
export function PauseVideo(video: Video, updateParams?: UpdateParams<Video>): Update<Video>;
export function PauseVideo(
  videos: readonly Video[],
  updateParams?: UpdateParams<Video> & StaggerParams,
): Update<Video>[];
export function PauseVideo(
  target: Video | readonly Video[],
  updateParams: UpdateParams<Video> & StaggerParams = {},
): Update<Video> | Update<Video>[] {
  return animateEach(target, updateParams, (video, params: UpdateParams<Video>) =>
    Update(video, { isPlaying: false, time: null }, params),
  );
}
