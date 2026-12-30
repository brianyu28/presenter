import { openNavigatorWindow } from "../../navigator/openNavigatorWindow";
import { isInteractiveElement } from "../../utils/dom/isInteractiveElement";
import { isFullBodyPresentation } from "../../utils/presentation/isFullBodyPresentation";
import { setupKeyEventListeners } from "../../utils/presentation/setupKeyEventListeners";
import type { BrowserCanvasRenderer } from "./BrowserCanvasRenderer";
import type { LiveConnection } from "./LiveConnection";
import type { Playback } from "./Playback";
import { ControlStrip, createControlStrip } from "./utils/controls/createControlStrip";
import { createShortcutHelp, ShortcutHelp } from "./utils/controls/createShortcutHelp";
import {
  fullscreenOnOtherScreen,
  getFullscreenElement,
  hasExtendedScreen,
  isFullscreenSupported,
  keepScreenOnWhileFullscreen,
  toggleFullscreen,
} from "./utils/controls/fullscreen";
import { setupTouchNavigation } from "./utils/controls/setupTouchNavigation";

/** How people control a presentation on its own page: keys, touch and the strip of buttons. */
export class DeckControls {
  private readonly strip: ControlStrip | null = null;
  private readonly help: ShortcutHelp;
  /** What goes full screen. */
  private readonly fullscreenElement: HTMLElement;

  constructor(
    private readonly renderer: BrowserCanvasRenderer,
    private readonly playback: Playback,
    private readonly live: LiveConnection,
    container: HTMLElement,
    signal: AbortSignal,
  ) {
    const { controls, element, presentation } = renderer.props;
    const { shortcutState } = renderer.state;
    const isFullBody = isFullBodyPresentation(element);
    const keyTarget = isFullBody ? window : container;
    const showNavigator = isFullBody ? () => openNavigatorWindow(presentation) : null;
    this.fullscreenElement = isFullBody ? document.documentElement : element;

    setupKeyEventListeners(
      presentation,
      container,
      shortcutState,
      {
        onNext: (skipIntermediateBuilds) => {
          this.strip?.hide();
          renderer.next(skipIntermediateBuilds);
        },
        onPrevious: (skipIntermediateBuilds) => {
          this.strip?.hide();
          renderer.previous(skipIntermediateBuilds);
        },
        onRenderSlide: (slideIndex, buildIndex, isReturning) => {
          const { slide } = playback.position;
          playback.goTo({ slide: slideIndex ?? slide, build: buildIndex }, isReturning);
        },
        onShowNavigator: () => showNavigator?.(),
        onToggleBlank: () => {
          this.strip?.hide();
          renderer.setBlank(!renderer.isBlank);
        },
      },
      { focusOnPointerDown: !isFullBody, keyEventTarget: keyTarget, signal },
    );
    this.setupKeys(keyTarget, signal);

    // The first event only says where the mouse is, since browsers send one when a page loads under it
    let mouse: { readonly x: number; readonly y: number } | null = null;
    element.addEventListener(
      "mousemove",
      ({ clientX: x, clientY: y }) => {
        if (mouse !== null && (mouse.x !== x || mouse.y !== y)) {
          element.style.cursor = "auto";
          this.strip?.show();
        }
        mouse = { x, y };
      },
      { signal },
    );
    setupTouchNavigation(
      container,
      {
        onNext: () => renderer.next(),
        onPrevious: () => renderer.previous(),
        onTouch: () => this.strip?.show(),
      },
      signal,
    );

    if (controls !== false) {
      this.strip = createControlStrip(container, {
        onPrevious: () => renderer.previous(),
        onNext: () => renderer.next(),
        onNavigator: showNavigator,
        onFullscreen: isFullscreenSupported()
          ? () => void toggleFullscreen(this.fullscreenElement)
          : null,
        onPresent: () => void this.presentOnTwoScreens(),
        onHelp: () => this.help.toggle(),
        onTakeOver: () => live.takeOver(),
      });
      const update = () => this.update();
      for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
        document.addEventListener(type, update, { signal });
      }
      // Screens change when a projector is plugged in, which changes whether the deck can present
      const screen = window.screen as Screen & Partial<EventTarget>;
      screen.addEventListener?.("change", update, { signal });
    }
    this.help = createShortcutHelp(container, {
      hasNavigator: isFullBody,
      isLive: () => live.isLive,
      shortcutKeys: Object.keys(shortcutState.shortcuts),
    });
    keepScreenOnWhileFullscreen(signal);
  }

  /** Shows where the presentation is and which buttons apply. */
  update(): void {
    const { position } = this.playback;
    this.strip?.update({
      slide: position.slide,
      slideCount: this.renderer.props.presentation.slides.length,
      hasPrevious: this.renderer.hasPrevious(),
      hasNext: this.renderer.hasNext(),
      isFullscreen: getFullscreenElement() !== null,
      canPresent: hasExtendedScreen(),
      isReplaced: this.live.isReplaced,
    });
  }

  destroy(): void {
    this.strip?.destroy();
    this.help.destroy();
  }

  /** Puts the deck full screen on the other screen and the navigator on this one, if it can. */
  private async presentOnTwoScreens(): Promise<void> {
    const { element, presentation } = this.renderer.props;
    const bounds = await fullscreenOnOtherScreen(this.fullscreenElement);
    if (bounds === null) {
      await toggleFullscreen(this.fullscreenElement);
    }
    if (isFullBodyPresentation(element)) {
      openNavigatorWindow(presentation, bounds);
    }
  }

  /**
   * Keys beyond changing slides: Escape closes the help or brings the slides back, `?` lists the
   * shortcuts, F goes full screen, R puts variables back, and Q shows the audience page's QR code
   * over the slides, for joining a live talk.
   */
  private setupKeys(target: HTMLElement | Window, signal: AbortSignal): void {
    target.addEventListener(
      "keyup",
      (event) => {
        const keyEvent = event as KeyboardEvent;
        if (
          isInteractiveElement(keyEvent.target) ||
          keyEvent.ctrlKey ||
          keyEvent.metaKey ||
          keyEvent.altKey ||
          this.renderer.state.shortcutState.textCommand !== null
        ) {
          return;
        }
        switch (keyEvent.key) {
          case "f":
          case "F":
            if (isFullscreenSupported()) {
              void toggleFullscreen(this.fullscreenElement);
            }
            return;
          case "r":
          case "R":
            this.renderer.variables.reset();
            return;
          case "q":
          case "Q":
            // One that's behind the black screen is shown again
            this.live.setJoinScreen(this.renderer.isBlank || !this.live.isJoinScreenShown);
            return;
          case "Escape":
            if (this.help.isShown) {
              this.help.hide();
            } else {
              this.renderer.setBlank(false);
            }
            if (this.live.isJoinCodeShown) {
              this.live.setJoinScreen(false);
            }
            return;
          default:
            return;
        }
      },
      { signal },
    );
    // Shift is often let go before the key, so `?` is only certain when the key goes down
    target.addEventListener(
      "keydown",
      (event) => {
        const keyEvent = event as KeyboardEvent;
        if (keyEvent.key === "?" && !keyEvent.repeat && !isInteractiveElement(keyEvent.target)) {
          this.help.toggle();
        }
      },
      { signal },
    );
  }
}
