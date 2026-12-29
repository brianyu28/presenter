import { Video } from "../objects/Video";
import { UnitSlideAnimation } from "../types/SlideAnimation";
import { SlideObject } from "../types/SlideObject";
import { getSlideAnimationDuration } from "../utils/animate/getSlideAnimationDuration";
import { updateObjectStateWithAnimation } from "../utils/animate/updateObjectStateWithAnimation";
import { PauseVideo } from "./PauseVideo";
import { PlayVideo } from "./PlayVideo";

const video = Video({ src: "clip.mp4" });

/** Returns how the video is after some builds, or partway through the last one. */
function getStateAfter(builds: UnitSlideAnimation[], time: number | null = null) {
  const objectState = new Map<SlideObject, SlideObject>([[video, video]]);
  builds.forEach((build, index) =>
    updateObjectStateWithAnimation(objectState, build, index === builds.length - 1 ? time : null),
  );
  const { isPlaying, time: videoTime } = objectState.get(video) as Video;
  return { isPlaying, time: videoTime };
}

describe("PlayVideo", () => {
  test("plays part of a video at its own speed, as long as that part lasts", () => {
    const build = PlayVideo(video, { from: 2000, to: 8000 });
    expect(getSlideAnimationDuration(build)).toBe(6000);
    expect(getStateAfter([build], 1500)).toEqual({ isPlaying: true, time: 3500 });
    expect(getStateAfter([build])).toEqual({ isPlaying: false, time: 8000 });
  });

  test("keeps playing until it's paused, and then continues from there", () => {
    const [play, pause] = [PlayVideo(video), PauseVideo(video)];
    expect(getSlideAnimationDuration(play)).toBe(0);
    expect(getStateAfter([play])).toEqual({ isPlaying: true, time: 0 });
    expect(getStateAfter([play, pause])).toEqual({ isPlaying: false, time: null });
    expect(getStateAfter([play, pause, play])).toEqual({ isPlaying: true, time: null });
  });
});
