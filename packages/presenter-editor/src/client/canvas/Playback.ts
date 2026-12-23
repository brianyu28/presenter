import {
  getPresentationTimeline,
  getSlideAnimationDuration,
  getSlideStateAtTime,
  getSlideTransitionDuration,
} from "presenter";

import { findSlideAtTime, getShownBuild, getSlideStart } from "../animation/video";
import type { Editor } from "../editor";

/** Where a video started playing, to work out where it is without its audio. */
interface VideoClock {
  /** In milliseconds since the video started */
  readonly videoTime: number;
  /** When it started playing, from `performance.now()` */
  readonly startedAt: number;
  readonly hasAudio: boolean;
}

/**
 * Plays the current build, or shows the slide partway through it. In a presentation that's a video,
 * it plays the slides along with their audio instead, from one slide into the next, and keeps a
 * playhead where it stops.
 */
export class Playback {
  private frame: number | null = null;
  /** In a video, where the playhead is, in milliseconds since the slide started */
  cursor: number | null = null;
  /** Whether the slide is drawn as it is at the playhead, rather than at the end of its build */
  private isHolding = false;
  /** Increases each time that playing starts or stops, so that an old loop knows to stop */
  private playCount = 0;
  /** Whether something is playing, which for a video starts while its audio is still loading */
  private isActive = false;
  /** Where a video that's playing started, once its audio has started too */
  private videoClock: VideoClock | null = null;

  constructor(private readonly editor: Editor) {}

  get isPlaying(): boolean {
    return this.isActive;
  }

  private get isVideo(): boolean {
    return this.editor.audio.isVideo;
  }

  /**
   * Plays the current build from its beginning, to show what it does, or the slide's transition
   * before its first build. In a video, the slide stays
   * as it is at the playhead instead, since its build plays along with the audio.
   */
  playBuild(): void {
    if (this.isVideo) {
      this.redraw();
      return;
    }
    this.stop();
    const { dragging, navigation, preview, session, slide } = this.editor;
    const { buildIndex, slideIndex } = navigation.position;
    const duration =
      buildIndex === 0 && session !== null
        ? getSlideTransitionDuration(session.presentation, slideIndex)
        : getSlideAnimationDuration(slide?.animations[buildIndex - 1] ?? []);
    if (session === null || dragging.isActive || preview.isShowing || duration === 0) {
      return;
    }
    const playCount = ++this.playCount;
    this.setActive(true);
    const startTime = performance.now();
    const showFrame = () => {
      const time = performance.now() - startTime;
      if (playCount !== this.playCount) {
        return;
      }
      if (time >= duration) {
        this.stop();
        return;
      }
      this.frame = window.requestAnimationFrame(showFrame);
      this.showTime(time);
    };
    showFrame();
  }

  /** Plays from the start: in a video, the whole slide along with its audio, or else the build. */
  playSlide(): void {
    if (this.isVideo) {
      void this.playVideo(0);
    } else {
      this.playBuild();
    }
  }

  /**
   * In a video, plays from the playhead, or pauses if it's already playing. With part of the slide
   * chosen in the timeline, it plays just that part, and goes back to its start afterward.
   */
  togglePlaying(): void {
    const range = this.editor.animationControls.timeline.range;
    if (this.isPlaying) {
      this.pause();
    } else if (range !== null) {
      void this.playVideo(range.start, range.end);
    } else {
      void this.playVideo(this.cursor ?? 0);
    }
  }

  /**
   * Plays the video from a time in the current slide, along with its audio, until a time in the
   * slide if there is one, and then goes back to where it started.
   */
  private async playVideo(slideTime: number, endTime: number | null = null): Promise<void> {
    this.cancel();
    const { audio, dragging, position, preview, session } = this.editor;
    if (session === null || dragging.isActive || preview.isShowing) {
      return;
    }
    const playCount = ++this.playCount;
    this.setActive(true);
    const total = getPresentationTimeline(session.presentation).duration;
    const slideStart = getSlideStart(session.presentation, position.slideIndex);
    const startTime = slideStart + slideTime;
    // Without audio, or past its end, the video still plays, by the clock
    const hasAudio = await audio.play(startTime);
    if (playCount !== this.playCount) {
      return;
    }
    this.videoClock = { videoTime: startTime, startedAt: performance.now(), hasAudio };
    const showFrame = () => {
      const videoTime = this.getPlayingTime() ?? startTime;
      if (endTime !== null && videoTime >= slideStart + endTime) {
        this.pause(startTime);
        return;
      }
      if (videoTime >= total) {
        this.pause(Math.max(0, total - 1));
        return;
      }
      this.frame = window.requestAnimationFrame(showFrame);
      this.showVideoTime(videoTime);
    };
    showFrame();
  }

  /** Where a video that's playing is, in milliseconds, or null if one isn't. */
  private getPlayingTime(): number | null {
    const clock = this.videoClock;
    if (clock === null) {
      return null;
    }
    const { audio } = this.editor;
    // The audio can end before the video does, which then goes on by the clock
    return clock.hasAudio && !audio.hasEnded
      ? audio.time
      : clock.videoTime + performance.now() - clock.startedAt;
  }

  /** Stops playing a video, and keeps showing where it stopped, or a time in the video. */
  pause(videoTime: number | null = null): void {
    const time = videoTime ?? this.getPlayingTime();
    this.stopLoop();
    this.editor.audio.pause();
    if (time !== null && this.editor.session !== null) {
      this.showVideoTime(time);
    }
  }

  /**
   * Goes to a time in the video, which can be on another slide, and holds it there. It keeps
   * playing if it was.
   */
  seekVideo(videoTime: number): void {
    this.whenReady(() => {
      const wasPlaying = this.isPlaying;
      this.stopLoop();
      this.editor.audio.pause();
      this.showVideoTime(videoTime);
      if (wasPlaying) {
        void this.playVideo(this.cursor ?? 0);
      }
    });
  }

  /**
   * Shows the slide at a time since its build started, or as usual again if the time is null. In a
   * video, the playhead stays there instead, and it keeps playing from there if it was.
   */
  seek(time: number | null): void {
    this.whenReady(() => {
      if (!this.isVideo) {
        this.cancel();
        if (time === null) {
          this.editor.refresh();
        } else {
          this.showTime(time);
        }
      } else if (time !== null) {
        const wasPlaying = this.isPlaying;
        this.stopLoop();
        this.showSlideTime(time);
        if (wasPlaying) {
          void this.playVideo(time);
        } else {
          this.editor.audio.scrub(this.getVideoTime(time));
        }
      }
    });
  }

  /**
   * Seeks once nothing is changing the presentation, since the slide could be different after. Only
   * the latest seek that's waiting happens.
   */
  private whenReady(seek: () => void): void {
    void this.editor.edits.run(seek, { key: "seek" });
  }

  /** Stops playing, and shows the end of the build again. */
  stop(): void {
    if (this.isPlaying) {
      this.cancel();
      this.editor.refresh();
    }
  }

  /** Stops playing without drawing anything, for when something else is about to. */
  cancel(): void {
    this.stopLoop();
    this.editor.audio.pause();
    const { timeline } = this.editor.animationControls;
    // In a video, the playhead stays where it is, to add animations and markers there
    timeline.showTime(this.isVideo ? this.cursor : null);
  }

  private stopLoop(): void {
    this.playCount++;
    window.cancelAnimationFrame(this.frame ?? 0);
    this.frame = null;
    this.videoClock = null;
    this.setActive(false);
  }

  private setActive(isActive: boolean): void {
    if (isActive !== this.isActive) {
      this.isActive = isActive;
      this.editor.animationControls.timeline.setPlaying(isActive);
    }
  }

  /** Forgets the playhead, such as when going to another slide. */
  forget(): void {
    this.cursor = null;
    this.isHolding = false;
    this.editor.animationControls.timeline.reset();
  }

  /** Draws the slide at the playhead if it's being held there, and returns whether it was. */
  redraw(): boolean {
    if (!this.isVideo || !this.isHolding || this.cursor === null) {
      return false;
    }
    this.showSlideTime(this.cursor);
    return true;
  }

  /** The playhead's time in the video, which is where it's playing if it is, or null if neither. */
  get videoTime(): number | null {
    return this.getPlayingTime() ?? (this.cursor === null ? null : this.getVideoTime(this.cursor));
  }

  private getVideoTime(slideTime: number): number {
    const { position, session } = this.editor;
    return (
      (session === null ? 0 : getSlideStart(session.presentation, position.slideIndex)) + slideTime
    );
  }

  /** Shows a time in the video, going to its slide if it's on another one. */
  private showVideoTime(videoTime: number): void {
    const { navigation, session } = this.editor;
    if (session === null) {
      return;
    }
    const spans = getPresentationTimeline(session.presentation).slides;
    const slideIndex = findSlideAtTime(spans, videoTime, navigation.position.slideIndex);
    if (slideIndex !== navigation.position.slideIndex) {
      const slide = session.presentation.slides[slideIndex];
      navigation.followPlayback(slideIndex, getShownBuild(slide, 0, true));
    }
    this.showSlideTime(videoTime - (spans[slideIndex]?.start ?? 0));
  }

  /** Shows the current slide at a time since it started. */
  private showSlideTime(slideTime: number): void {
    const { animationControls, overlay, position, session, slide } = this.editor;
    if (session === null || slide === null) {
      return;
    }
    this.cursor = Math.max(0, slideTime);
    this.isHolding = true;
    const { buildIndex, buildTime } = getSlideStateAtTime(
      slide,
      this.cursor,
      getSlideTransitionDuration(session.presentation, position.slideIndex),
    );
    session.renderer.renderSlide(position.slideIndex, buildIndex, buildTime);
    animationControls.timeline.showTime(this.cursor);
    // The slide stays as it is at the playhead, so what's selected is outlined where it is then.
    // While it plays, the selection is hidden instead.
    session.hitTester.reset();
    overlay.showSelection();
  }

  /** Shows the slide partway through the current build. */
  private showTime(time: number): void {
    const { buildIndex, slideIndex } = this.editor.position;
    this.editor.session?.renderer.renderSlide(slideIndex, buildIndex, time);
    this.editor.animationControls.timeline.showTime(time);
    this.editor.overlay.hideSelection();
  }
}
