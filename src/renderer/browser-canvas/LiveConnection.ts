import type { DeckHost } from "../../controller/DeckHost";
import { resolveLiveConfig } from "../../live/client/LiveOptions";
import type { LiveOverlay } from "../../live/client/liveOverlay";
import type { LiveHost, LiveSession } from "../../live/client/LiveSession";
import { isLiveInput } from "../../live/inputs/LiveInput";
import { warnAboutInputSetup } from "../../live/inputs/warnAboutInputSetup";
import type { BuildPosition } from "../../live/protocol/channels";
import type { NavigatorBridge } from "../../navigator/NavigatorBridge";
import { Presentation } from "../../types/Presentation";
import { warnOnce } from "../../utils/core/warnOnce";
import { getShownSlides } from "../../utils/presentation/getShownSlides";
import type { BrowserCanvasRenderer } from "./BrowserCanvasRenderer";

/** Connects a presentation to its relay, if it has one, and shows its join screen and reactions. */
export class LiveConnection {
  /** The live session, once it has connected. */
  private session: LiveSession | null = null;
  private overlay: LiveOverlay | null = null;
  /** Where the deck was before Q went to its join slide, to go back to. */
  private beforeJoinSlide: BuildPosition | null = null;

  constructor(
    private readonly renderer: BrowserCanvasRenderer,
    private readonly bridge: NavigatorBridge | null,
    /** Called whenever there's something new to show about the session */
    private readonly onChange: () => void,
  ) {}

  get isLive(): boolean {
    return this.session !== null;
  }

  /** Whether another window went live in place of this one. */
  get isReplaced(): boolean {
    return this.session?.isReplaced ?? false;
  }

  get isJoinScreenShown(): boolean {
    return this.beforeJoinSlide !== null || this.isJoinCodeShown;
  }

  /** Whether the audience page's QR code is over the slides. */
  get isJoinCodeShown(): boolean {
    return this.overlay?.isJoinCodeShown ?? false;
  }

  /** Goes live in this window again, after another window replaced it. */
  takeOver(): void {
    this.session?.takeOver();
  }

  /** Tells the audience and remotes that another build is showing. */
  update(): void {
    this.session?.update();
  }

  /** Shows remotes what's changed on the current build. */
  updatePreview(): void {
    this.session?.updatePreview();
  }

  /** Forgets where to go back to from the join slide, once another slide is showing. */
  leaveJoinSlide(): void {
    this.beforeJoinSlide = null;
  }

  close(): void {
    this.session?.close();
    this.overlay?.destroy();
  }

  /** Connects the deck to its relay, if it has one, loading the code for live talks only then. */
  async start(deckHost: DeckHost, signal: AbortSignal): Promise<void> {
    const { presentation, live } = this.renderer.props;
    if (live === undefined) {
      warnAboutInputs(presentation);
      return;
    }
    const config = await resolveLiveConfig(live, presentation.title);
    if (config === null || signal.aborted) {
      return;
    }
    warnAboutInputSetup(presentation, config.inputs);
    const { LiveSession, createLiveOverlay } = await import("../../live/client/startLive");
    const { container } = this.renderer.state;
    if (signal.aborted || container === null) {
      return;
    }

    const overlay = createLiveOverlay(container);
    const host: LiveHost = {
      ...deckHost,
      renderImage: ({ slide, build }, width) => {
        const canvas = document.createElement("canvas");
        this.renderer.renderCanvas(canvas, slide, build, null, 1, width / presentation.size.width);
        try {
          return canvas.toDataURL("image/jpeg", 0.8);
        } catch {
          return null;
        }
      },
      onChange: () => {
        if (this.isJoinCodeShown) {
          this.showJoinCode();
        }
        this.onChange();
      },
      showReaction: (emoji) => overlay.showReaction(emoji),
      showPointer: (pointer) => overlay.showPointer(pointer),
      onRelayMessage: (message) => this.bridge?.forward(message),
    };

    this.session = new LiveSession(host, config);
    this.overlay = overlay;
    this.bridge?.setLive(this.session);
  }

  /** Shows or hides the join screen, or the deck's own join slide, while the deck is live. */
  setJoinScreen(shown: boolean): void {
    const { live, presentation } = this.renderer.props;
    if (this.overlay === null) {
      return;
    }
    if (shown) {
      this.renderer.setBlank(false);
    }
    if (shown === this.isJoinScreenShown) {
      return;
    }
    const options = typeof live === "object" ? (live.joinScreen ?? {}) : {};
    const slideIndex = options.slide ? presentation.slides.indexOf(options.slide) : -1;
    if (slideIndex !== -1) {
      if (this.beforeJoinSlide !== null) {
        const { slide, build } = this.beforeJoinSlide;
        this.renderer.renderSlide(slide, build);
      } else if (this.renderer.state.slideIndex !== slideIndex) {
        const { slideIndex: slide, buildIndex: build } = this.renderer.state;
        this.renderer.renderSlide(slideIndex, 0);
        this.beforeJoinSlide = { slide, build };
      }
    } else if (shown) {
      this.showJoinCode();
    } else {
      this.overlay.hideJoinCode();
    }
    this.update();
    this.onChange();
  }

  /** Shows the audience page's QR code over the slides, or hides it while there isn't a page. */
  private showJoinCode(): void {
    const { live } = this.renderer.props;
    const audienceUrl = this.session?.getStatus().audienceUrl ?? null;
    if (audienceUrl === null) {
      this.overlay?.hideJoinCode();
    } else {
      this.overlay?.showJoinCode(
        audienceUrl,
        typeof live === "object" ? live.joinScreen : undefined,
      );
    }
  }
}

/** Points out that a deck's inputs can't be answered, since the deck isn't live. */
function warnAboutInputs(presentation: Presentation): void {
  const hasInputs = getShownSlides(presentation).some((slide) => slide.objects.some(isLiveInput));
  if (hasInputs) {
    warnOnce(
      "This presentation has inputs for the audience, but isn't live, so nobody can answer them. " +
        "Set `live: true` on the renderer to go live.",
    );
  }
}
