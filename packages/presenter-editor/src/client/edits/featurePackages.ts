import type { Feature, MissingPackages } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";

/** The longest that the server can take to start again, in milliseconds */
const RESTART_TIMEOUT = 30_000;
const RESTART_POLL_DELAY = 100;

/** How to offer the packages that a feature needs. */
interface FeatureOffer {
  readonly feature: Feature;
  /** What the packages are called, like "MathJax" */
  readonly name: string;
  /** Says what needs them, before the command that installs them */
  readonly reason: string;
  /** The button that installs them and goes on */
  readonly action: string;
}

/**
 * Runs something once the packages that a feature needs are installed. If they aren't, this offers
 * to install them first, which restarts the presentation.
 */
export async function withFeaturePackages(
  editor: Editor,
  { feature, name, reason, action }: FeatureOffer,
  run: () => Promise<void>,
): Promise<void> {
  const { messages } = editor;
  let missing: MissingPackages | null;
  try {
    missing = await api.getMissingPackages({ feature });
  } catch (error) {
    messages.showError(error);
    return;
  }
  if (missing === null) {
    return run();
  }

  const { command, packages } = missing;
  const install = async () => {
    messages.showMessage(`Installing ${name}…`, false, true);
    try {
      await api.installPackages({ packages });
    } catch (error) {
      messages.showError(error);
      return;
    }
    // The server starts again to use them, which reloads the presentation
    if (!(await waitForRestart(editor))) {
      messages.showMessage(
        `${name} was installed, but the presentation didn’t load again. Restart the editor to use it.`,
        true,
      );
      return;
    }
    messages.hideMessage();
    await run();
  };
  messages.showMessage(
    createElement("div", {}, [
      `${reason}, which needs to be installed: `,
      createElement("code", { className: "command" }, [command]),
    ]),
    true,
    true,
    createElement("button", { className: "primary", onclick: () => void install() }, [action]),
  );
}

/** Waits for the presentation to load again after the server restarts, and returns whether it does. */
async function waitForRestart({ frame }: Editor): Promise<boolean> {
  const before = frame.session;
  const start = performance.now();
  while (frame.session === before) {
    if (performance.now() - start > RESTART_TIMEOUT) {
      return false;
    }
    await new Promise((resolve) => window.setTimeout(resolve, RESTART_POLL_DELAY));
  }
  return frame.waitUntilReady();
}
