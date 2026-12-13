/**
 * Mutable state held by presentation for tracking shortcuts to jump between slides.
 *
 */

export interface ShortcutState {
  /** Currently typed text command. */
  textCommand: string | null;

  /** Where the presentation was before the last shortcut was used, to allow going back. */
  previousPosition: ShortcutConfig | null;

  shortcuts: Record<string, ShortcutConfig>;
}

export interface ShortcutConfig {
  readonly slideIndex: number | null;
  readonly buildIndex: number;
}
