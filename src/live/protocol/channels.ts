import { InputSpec } from "./inputs";

/**
 * What the presenter and remotes send each other on channels (see `PublishMessage`). Relays pass
 * these on without reading them, but a relay also serves the remote's page, which can be older
 * than the presentation. Add optional fields and actions rather than changing these, and raise
 * `CHANNELS_VERSION` for changes that an older remote would get wrong.
 */
export const CHANNELS_VERSION = 1;

export const CHANNELS = {
  /** Presenter → remotes, kept: the presentation's outline. */
  deck: "deck",
  /** Presenter → everyone, kept: which build is showing. */
  state: "state",
  /** Presenter → remotes, kept: what the remote shows for the current build. */
  remote: "remote",
  /** Presenter → remotes, kept: images of the current and next builds. */
  preview: "preview",
  /** Remote → presenter: a command, like going to the next build. */
  command: "command",
  /** Remote → presenter: where the pointer is. */
  pointer: "pointer",
} as const;

export interface DeckChannel {
  /**
   * The presentation's `CHANNELS_VERSION`, so that an older remote can say that its relay needs
   * updating.
   */
  readonly version: number;
  readonly title: string | null;
  readonly slides: readonly { readonly title: string | null; readonly builds: number }[];
}

/** A build of a slide. Both count from 0, so the first slide's first build is `{ slide: 0, build: 0 }`. */
export interface BuildPosition {
  readonly slide: number;
  readonly build: number;
}

/** An input the remote can open or close, on the current slide or for the whole presentation. */
export interface RemoteInput {
  readonly spec: InputSpec;
  readonly open: boolean;
  /** "talk" for inputs open for the whole presentation; "slide" for ones on the current slide. */
  readonly scope: "slide" | "talk";
}

export interface RemoteChannel extends BuildPosition {
  /** The next build, or `null` at the end of the presentation. */
  readonly next: BuildPosition | null;
  readonly notes: string | null;
  readonly inputs: readonly RemoteInput[];
  /** Whether the presentation is showing sample data rather than real responses. */
  readonly sampleData: boolean;
  /** The audience page's address, if known. */
  readonly audienceUrl: string | null;
  /** Whether the presentation is showing the join screen, with the audience page's QR code. */
  readonly joinScreen: boolean;
  /** Whether the presentation's screen is black. Presentations before 0.20 leave this out. */
  readonly blank?: boolean;
}

export interface PreviewChannel extends BuildPosition {
  /** Data URLs of images, or `null` where there's nothing to show, like after the last build. */
  readonly current: string | null;
  readonly next: string | null;
}

export type CommandChannel =
  /** With `skip`, past the slide's remaining builds. */
  | { readonly action: "next"; readonly skip?: boolean }
  | { readonly action: "previous"; readonly skip?: boolean }
  /** `returning` goes back to where it was, which doesn't start the presentation over. */
  | {
      readonly action: "goto";
      readonly slide: number;
      readonly build: number;
      readonly returning?: boolean;
    }
  /** Opens or closes an input, overriding the slide until the slide changes. */
  | { readonly action: "input"; readonly id: string; readonly open: boolean }
  | { readonly action: "sample-data"; readonly on: boolean }
  | { readonly action: "join-screen"; readonly on: boolean }
  | { readonly action: "blank"; readonly on: boolean };

/** Where the pointer is, as fractions of the slide's width and height, or `null` to hide it. */
export type PointerChannel = { readonly x: number; readonly y: number } | null;
