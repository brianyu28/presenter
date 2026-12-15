import { randomUUID } from "crypto";

import { AgentEvent, SlidePicture } from "../../shared/protocol";

/** How long the editor's page has to draw a slide, which includes waiting for changes to load */
const DRAW_TIMEOUT = 30_000;
/**
 * How long to wait before asking for a picture, in milliseconds, since a file that was just saved
 * might not have been noticed yet
 */
const SAVE_NOTICE_DELAY = 200;

/** What an agent gets back when it asks to see a slide. */
export type PictureResult = { readonly image: string } | { readonly error: string };

/**
 * Gets pictures of slides for agents from the editor's page, which has the presentation loaded, so
 * they look exactly like what the person sees. The page is asked through the events of the agent
 * that's running, and sends the picture back with `submitPicture`.
 */
export class SlidePictures {
  private onEvent: ((event: AgentEvent) => void) | null = null;
  private readonly waiting = new Map<string, (result: PictureResult) => void>();
  /** When a file that the presentation uses last changed, as a time in milliseconds */
  private changedAt = 0;

  /** Starts sending requests for pictures to the page that's showing an agent's progress. */
  begin(onEvent: (event: AgentEvent) => void): void {
    this.onEvent = onEvent;
  }

  end(): void {
    this.onEvent = null;
    for (const resolve of this.waiting.values()) {
      resolve({ error: "The agent stopped before the slide was drawn." });
    }
    this.waiting.clear();
  }

  /** Notes that a file that the presentation uses changed, so pictures wait for it to load. */
  noticeChange(): void {
    this.changedAt = Date.now();
  }

  async draw(slide: number, build: number | null): Promise<PictureResult> {
    const { onEvent } = this;
    if (onEvent === null) {
      return { error: "Slides can only be drawn while the editor is open." };
    }
    await new Promise((resolve) => setTimeout(resolve, SAVE_NOTICE_DELAY));
    const id = randomUUID();
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.waiting.delete(id);
        resolve({ error: "The editor didn’t draw the slide in time. Try again in a moment." });
      }, DRAW_TIMEOUT);
      this.waiting.set(id, (result) => {
        clearTimeout(timeout);
        this.waiting.delete(id);
        resolve(result);
      });
      onEvent({ type: "picture", id, slide, build, changedAt: this.changedAt });
    });
  }

  /** Takes a picture that the page drew, or why it couldn't. */
  receive({ error, id, image }: SlidePicture): void {
    this.waiting.get(id)?.(
      image === null ? { error: error ?? "The slide couldn’t be drawn." } : { image },
    );
  }
}
