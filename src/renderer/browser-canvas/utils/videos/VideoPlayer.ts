import { getVideoStart } from "../../../../animations/PlayVideo";
import type { Video } from "../../../../objects/Video";
import { clamp } from "../../../../utils/core/clamp";
import { copyVideoFrame } from "../../../../utils/objects/video/copyVideoFrame";
import { ObjectIdentity } from "../ObjectIdentity";

/** How far playing can get from where an animation says it should be, in milliseconds. */
const PLAYING_TOLERANCE = 300;
/** How far off a video can start or stop playing, rather than visibly jump, in milliseconds. */
const STARTING_TOLERANCE = 150;

export interface VideoPlayerActions {
  /** Called once the video has its first frame */
  readonly onLoad: (video: HTMLVideoElement) => void;
  /** Called when there's a new frame to draw */
  readonly onFrame: () => void;
  /** Called when the browser won't play it until someone uses the page */
  readonly onBlocked: () => void;
}

/** What stops videos from playing as usual. */
export interface PlayingLimits {
  readonly isMuted: boolean;
  readonly isPaused: boolean;
}

interface LastUpdate extends Pick<Video, "isPlaying" | "time"> {
  readonly start: object | null;
}

/** What a video shows, or `null` for its poster or first frame */
export type LiveFrame = HTMLVideoElement | HTMLCanvasElement | null;

/** Plays a video on a slide, whose frames are drawn on the canvas. */
export class VideoPlayer {
  identity: ObjectIdentity | null = null;
  /** The slide that it's on, or `null` if it's only on one that's leaving */
  slideIndex: number | null = null;

  private readonly element = document.createElement("video");
  private readonly abortController = new AbortController();
  /** What the video was last matched to */
  private last: LastUpdate = { isPlaying: false, start: null, time: 0 };
  /** Whether an animation is playing it from one time to another */
  private isTimed = false;
  /** What to show while the video moves to another time, since it has no frame until it's there */
  private heldFrame: HTMLCanvasElement | null = null;

  constructor(
    private readonly src: string,
    private readonly actions: VideoPlayerActions,
  ) {
    const { element } = this;
    const { signal } = this.abortController;
    for (const event of ["loadeddata", "seeked"]) {
      element.addEventListener(event, () => this.showFrame(), { signal });
    }
    element.addEventListener("loadeddata", () => actions.onLoad(element), { signal });
    element.addEventListener("error", () => console.error("Error loading video:", src), { signal });
    this.watchFrames();
    element.playsInline = true;
    element.preload = "auto";
    element.src = src;
  }

  canShow({ src }: Video): boolean {
    return src === this.src;
  }

  /** Goes to where another player of the same video is, to play on from there. */
  continueFrom(other: VideoPlayer): void {
    this.last = other.last;
    this.element.currentTime = other.element.currentTime;
  }

  /**
   * Plays, pauses or moves the video to match how it is on the slide, and returns what to draw. One
   * that's playing on two slides in a row keeps playing when it arrives on the second.
   */
  update(
    video: Video,
    opacity: number,
    { isMuted, isPaused }: PlayingLimits,
    isArriving: boolean,
  ): LiveFrame {
    const { element, last } = this;
    element.loop = video.isLooped;
    element.volume = clamp(video.volume * opacity, 0, 1);
    // Browsers let silent videos play by themselves
    element.muted = isMuted || video.volume === 0;

    this.moveTo(video, isArriving);
    if (!video.isPlaying || opacity === 0 || isPaused) {
      this.pause();
    } else if (element.paused && !(element.ended && last.isPlaying)) {
      this.play();
    }

    const hasStarted = video.isPlaying || video.time !== 0;
    if (video.poster !== null && !hasStarted) {
      return null;
    }
    return element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA ? element : this.heldFrame;
  }

  pause(): void {
    // Safari gets slower each time that a video is paused, even if it already was
    if (!this.element.paused) {
      this.element.pause();
    }
  }

  /** Pauses it if an animation would stop it later, which doesn't happen while the page is hidden. */
  pauseIfTimed(): void {
    if (this.isTimed) {
      this.pause();
    }
  }

  destroy(): void {
    this.abortController.abort();
    this.pause();
    // Stops it from downloading any more
    this.element.removeAttribute("src");
    this.element.load();
  }

  /** Moves to the video's `time` if that changed, unless playing has already got there. */
  private moveTo(video: Video, isArriving: boolean): void {
    const { element, last } = this;
    const { isLooped, isPlaying, time } = video;
    // Without one, it's still where the last one put it, like on the next slide
    const start = getVideoStart(video) ?? last.start;
    const isRestarted = start !== last.start;
    const isStillPlaying = isPlaying && last.isPlaying && !isRestarted;
    if (isStillPlaying && isArriving) {
      this.isTimed = false;
      this.last = { isPlaying, start, time };
      return;
    }
    this.isTimed = isStillPlaying ? this.isTimed || time !== last.time : false;
    if (isPlaying === last.isPlaying && time === last.time && !isRestarted) {
      return;
    }
    if (time !== null) {
      if (element.seeking || (isStillPlaying && isWaiting(element))) {
        // It's drawn again once it's ready
        return;
      }
      const duration = element.duration || Infinity;
      const target = isLooped ? (time / 1000) % duration : Math.min(time / 1000, duration);
      const distance = Math.abs(element.currentTime - target);
      const tolerance = isStillPlaying
        ? PLAYING_TOLERANCE
        : isPlaying || last.isPlaying
          ? STARTING_TOLERANCE
          : 0;
      // The end of a video that loops is right before its start
      if ((isLooped ? Math.min(distance, duration - distance) : distance) * 1000 > tolerance) {
        this.holdFrame();
        element.currentTime = target;
      }
    }
    this.last = { isPlaying, start, time };
  }

  private play(): void {
    this.element.play().catch((error: Error) => {
      // Other errors are from pausing it before it has started, or are reported by the element
      if (error.name === "NotAllowedError") {
        this.actions.onBlocked();
      }
    });
  }

  private holdFrame(): void {
    const { element } = this;
    if (element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      this.heldFrame = copyVideoFrame(element);
    }
  }

  private showFrame(): void {
    this.heldFrame = null;
    this.actions.onFrame();
  }

  /** Draws the slide again for each frame that plays. */
  private watchFrames(): void {
    const { element } = this;
    const { signal } = this.abortController;
    const hasFrameCallbacks = "requestVideoFrameCallback" in element;
    const watch = () => {
      if (signal.aborted) {
        return;
      }
      if (hasFrameCallbacks) {
        element.requestVideoFrameCallback(watch);
      } else {
        requestAnimationFrame(watch);
      }
      if (!element.paused) {
        this.actions.onFrame();
      }
    };
    watch();
  }
}

/** Whether a video has stopped to load what's next. */
function isWaiting(element: HTMLVideoElement): boolean {
  return element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
}
