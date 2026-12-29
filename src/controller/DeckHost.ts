import type { LiveInput } from "../live/inputs/LiveInput";
import {
  BuildPosition,
  CHANNELS_VERSION,
  CommandChannel,
  DeckChannel,
} from "../live/protocol/channels";
import { Presentation } from "../types/Presentation";
import type { VariableSession } from "../variables/VariableSession";

/** What controlling a deck needs from the renderer that's presenting it. */
export interface DeckHost {
  readonly presentation: Presentation;
  /** The build that's showing, once any animation to it has finished. */
  position(): BuildPosition;
  next(position: BuildPosition): BuildPosition | null;
  goNext(skipBuilds: boolean): void;
  goPrevious(skipBuilds: boolean): void;
  /** Goes to a build, which starts the presentation over if it's the first, unless returning. */
  goTo(position: BuildPosition, isReturning?: boolean): void;
  /** The values that variables were set to by hand. */
  readonly variables: VariableSession;
  /** Returns a slide's input objects as they are at a build. */
  inputsAt(position: BuildPosition): readonly LiveInput[];
  isJoinScreenShown(): boolean;
  /** Shows or hides the audience page's QR code, while the deck is live. */
  setJoinScreen(shown: boolean): void;
  isBlank(): boolean;
  /** Turns the screen black, or shows the slides again. */
  setBlank(blank: boolean): void;
}

/** The deck's outline, for remotes and navigators. */
export function getDeckChannel(presentation: Presentation): DeckChannel {
  return {
    version: CHANNELS_VERSION,
    title: presentation.title || null,
    slides: presentation.slides.map((slide) => ({
      title: slide.title || null,
      builds: slide.animations.length + 1,
    })),
  };
}

/** Moves a deck for a command from a remote or navigator. */
export function runDeckCommand(host: DeckHost, command: CommandChannel): void {
  switch (command.action) {
    case "next":
      host.goNext(command.skip === true);
      return;
    case "previous":
      host.goPrevious(command.skip === true);
      return;
    case "goto":
      if (Number.isInteger(command.slide) && Number.isInteger(command.build)) {
        host.goTo({ slide: command.slide, build: command.build }, command.returning === true);
      }
      return;
    case "join-screen":
      host.setJoinScreen(command.on === true);
      return;
    case "blank":
      host.setBlank(command.on === true);
      return;
    default:
      return;
  }
}
