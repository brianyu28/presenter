import type { BuildPosition } from "../../live/protocol/channels";
import { getSlideAnimationDuration } from "../../utils/animate/getSlideAnimationDuration";
import { getSlideTransition } from "../../utils/transition/getSlideTransition";
import type { BrowserCanvasRenderer } from "./BrowserCanvasRenderer";

/** Moves a presentation from build to build, playing the animations between them. */
export class Playback {
  /** The animation that's playing, which stops when anything else is shown */
  private run: object | null = null;

  constructor(private readonly renderer: BrowserCanvasRenderer) {}

  /** The build that's showing, once any animation to it has finished. */
  get position(): BuildPosition {
    const { slideIndex, buildIndex } = this.renderer.state;
    return { slide: slideIndex, build: buildIndex };
  }

  /** Returns the build after another, or `null` at the end of the presentation. */
  getNext({ slide, build }: BuildPosition): BuildPosition | null {
    const { slides } = this.renderer.props.presentation;
    if (build < (slides[slide]?.animations.length ?? 0)) {
      return { slide, build: build + 1 };
    }
    const nextSlide = slides[slide + 1];
    if (nextSlide === undefined) {
      return null;
    }
    const isAutoPlayed = nextSlide.autoPlayFirstBuild && nextSlide.animations.length > 0;
    return { slide: slide + 1, build: isAutoPlayed ? 1 : 0 };
  }

  next(skipIntermediateBuilds: boolean): void {
    const { slides } = this.renderer.props.presentation;
    const { slide: slideIndex, build: buildIndex } = this.position;

    this.cancelAnimation();

    const currentSlide = slides[slideIndex];
    if (currentSlide === undefined) {
      return;
    }

    const nextAnimation = currentSlide.animations[buildIndex];
    if (nextAnimation !== undefined && !skipIntermediateBuilds) {
      this.playAnimation(slideIndex, buildIndex + 1, getSlideAnimationDuration(nextAnimation));
    } else if (slideIndex + 1 < slides.length) {
      this.showNextSlide(slideIndex + 1, skipIntermediateBuilds);
    } else {
      // At the end of the presentation, skip to the end of the slide
      this.renderer.renderSlide(slideIndex, currentSlide.animations.length);
    }
  }

  previous(skipIntermediateBuilds: boolean): void {
    const { slide, build } = this.position;

    this.cancelAnimation();

    if (build > 0) {
      this.renderer.renderSlide(slide, skipIntermediateBuilds ? 0 : build - 1);
    } else if (slide > 0) {
      const { animations } = this.renderer.props.presentation.slides[slide - 1]!;
      this.renderer.renderSlide(slide - 1, skipIntermediateBuilds ? 0 : animations.length);
    } else {
      this.renderer.renderSlide(0, 0);
    }
  }

  /**
   * Goes straight to a build, if the slide exists. Going to the start of the presentation starts it
   * over, unless it's only returning to where it was.
   */
  goTo({ slide, build }: BuildPosition, isReturning: boolean = false): void {
    const target = this.renderer.props.presentation.slides[slide];
    if (target !== undefined) {
      this.renderer.setBlank(false);
      // Remember where this was, so that a shortcut can go back to it
      const { position } = this;
      this.renderer.state.shortcutState.previousPosition = {
        slideIndex: position.slide,
        buildIndex: position.build,
      };
      if (slide === 0 && build <= 0 && !isReturning) {
        this.renderer.variables.reset(undefined, 0);
      }
      this.renderer.renderSlide(slide, Math.max(0, Math.min(build, target.animations.length)));
    }
  }

  cancelAnimation(): void {
    const { state } = this.renderer;
    this.run = null;
    if (state.currentAnimationId !== null) {
      cancelAnimationFrame(state.currentAnimationId);
      state.currentAnimationId = null;
    }
  }

  /** Advances to a slide, playing its transition, and its first build if it plays by itself. */
  private showNextSlide(slideIndex: number, skipAnimations: boolean): void {
    const { presentation } = this.renderer.props;
    const slide = presentation.slides[slideIndex];
    const transition = getSlideTransition(presentation, slideIndex);
    const firstAnimation = slide?.autoPlayFirstBuild ? slide.animations[0] : undefined;
    const playFirstBuild = () => {
      if (firstAnimation !== undefined) {
        this.playAnimation(slideIndex, 1, getSlideAnimationDuration(firstAnimation));
      }
    };

    if (skipAnimations) {
      this.renderer.renderSlide(slideIndex);
    } else if (transition !== null) {
      this.playAnimation(slideIndex, 0, transition.duration, playFirstBuild);
    } else {
      // Show the slide's starting state first, so that the navigator and notes update right away
      this.renderer.renderSlide(slideIndex);
      playFirstBuild();
    }
  }

  /** Plays the animation that leads to a build, or the transition that leads to a slide. */
  private playAnimation(
    slideIndex: number,
    buildIndex: number,
    duration: number,
    onEnd?: () => void,
  ): void {
    const { screenResolution, variables } = this.renderer;
    variables.forgetAfter({ slide: slideIndex, build: buildIndex });
    screenResolution.startAnimation();
    let startTime = performance.now();
    let lastTime = startTime;
    const run = (this.run = {});
    const animate = (currentTime: number) => {
      if (this.renderer.isBlank) {
        startTime += Math.max(0, currentTime - lastTime);
      }
      lastTime = currentTime;
      // A frame's timestamp can be slightly earlier than when the key was pressed
      const elapsed = Math.max(0, currentTime - startTime);

      if (elapsed < duration) {
        screenResolution.addFrame(currentTime);
        this.renderer.renderSlide(slideIndex, buildIndex, elapsed);
        // Drawing a frame can run code that goes somewhere else, like a variable's listener
        if (this.run === run) {
          this.renderer.state.currentAnimationId = requestAnimationFrame(animate);
        }
      } else {
        this.renderer.renderSlide(slideIndex, buildIndex, null);
        const { slide, build } = this.position;
        if (this.run === null && slide === slideIndex && build === buildIndex) {
          onEnd?.();
        }
      }
    };

    // Start now, so that pressing a key again before the next frame moves on from this build
    animate(startTime);
  }
}
