/** An error with a message to show in the editor. */
export class EditorError extends Error {}

/**
 * Part of the code was asked for by where it was in an older version of its file. The same request
 * can work once the presentation has reloaded with the new version.
 */
export class StaleCodeError extends EditorError {
  constructor() {
    super("The code has changed since this was selected. Try again.");
  }
}
